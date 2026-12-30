import { CONFIG } from '../config.ts';
import type { DockId, Row, Scope, Seconds, StockView } from '../types.ts';
import { ROWS } from '../types.ts';
import { cutOffAt, isDead, isFlowing, isTelling, type BatteryLog, type Reading } from './battery-log.ts';

/**
 * `idle`: the battery is nearly full, so it proves nothing either way.
 * `unsure`: something changed but not for long enough to believe it.
 * `empty`: no battery there, as far as we know.
 */
export type DockState = 'ok' | 'weak' | 'dead' | 'flicker' | 'silent' | 'idle' | 'unsure' | 'empty';

export type Pattern =
  | 'all_dead' | 'all_weak' | 'row_dead' | 'dock_dead' | 'dock_flicker' | 'dock_weak' | 'dock_silent' | 'mixed';

/** One thing that is wrong. A station can have several at the same time. */
export interface Problem {
  scope: Scope;
  row?: Row;
  dock?: DockId;
  pattern: Pattern;
  /** Chargers that show it right now. */
  affected: DockId[];
}

export interface StationReading {
  /** Most serious first: the whole station, then rows, then single chargers. */
  problems: Problem[];
  /** The leading pattern. Null when nothing looks wrong. */
  pattern: Pattern | null;
  scope: Scope | null;
  row?: Row;
  affected: DockId[];
  /** Chargers with a different, less serious problem. */
  alsoBad: DockId[];
  /** Most trackers have gone quiet. We cannot tell what is happening, and say so. */
  blind: boolean;
  states: Map<DockId, DockState>;
  /** Chargers with current right now, however little. They have power, whatever else may be wrong. */
  flowing: Set<DockId>;
  history: 'battery_failed_before' | 'dock_failed_before' | 'clean';
  packTemp: 'hot' | 'normal';
  /** A battery that people have to stay away from. */
  alarm: { dock: DockId; batteryId: string; tempC: number; why: 'hot' | 'heating' } | null;
}

const { sensing } = CONFIG;
const FLICKER_WINDOW = 10;
const SERIOUS_FIRST = ['dead', 'flicker', 'weak', 'silent'] as const;

export function dockState(readings: readonly Reading[], now: Seconds, since = -Infinity): DockState {
  const last = readings.at(-1);
  if (!last) return 'empty';
  if (now - last.t > sensing.silentAfterSec) return 'silent';

  // What a battery drew before it filled up says nothing about the charger now.
  if (!readings.slice(-sensing.readingsToBelieve).some(isTelling)) return 'idle';
  const telling: Reading[] = [];
  for (let i = readings.length - 1; i >= 0 && telling.length < FLICKER_WINDOW && readings[i]!.t >= since; i--) {
    if (isTelling(readings[i]!)) telling.unshift(readings[i]!);
  }
  if (telling.length === 0) return 'idle';

  let changes = 0;
  for (let i = 1; i < telling.length; i++) if (isFlowing(telling[i]!) !== isFlowing(telling[i - 1]!)) changes++;
  if (changes >= 3) return 'flicker';
  // Current again, on a battery that has become too full to judge the charger by.
  if (isDead(telling)) return isFlowing(last) ? 'idle' : 'dead';

  const share = (r: Reading) => r.amps / r.expected;
  if (share(telling.at(-1)!) >= sensing.workingShare) return 'ok';
  const lastFew = telling.slice(-sensing.readingsToBelieve);
  const weak = lastFew.length === sensing.readingsToBelieve && lastFew.every((r) => share(r) < sensing.workingShare);
  return weak ? 'weak' : 'unsure';
}

/** Turns raw battery readings into one named pattern. `since` ignores everything before a repair. */
export function readStation(
  log: BatteryLog,
  stationId: string,
  docks: readonly DockId[],
  now: Seconds,
  since?: Seconds,
): StationReading {
  const states = new Map<DockId, DockState>();
  const flowing = new Set<DockId>();
  const cutOff = new Map<DockId, Seconds>();
  let alarm: StationReading['alarm'] = null;
  for (const dock of docks) {
    const track = log.track(stationId, dock);
    states.set(dock, dockState(track?.readings ?? [], now, since));
    const last = track?.readings.at(-1);
    if (!last || now - last.t > sensing.silentAfterSec) continue;
    const why = last.tempC >= sensing.dangerC ? 'hot' : isSelfHeating(track!.readings) ? 'heating' : null;
    if (why && last.tempC > (alarm?.tempC ?? 0)) alarm = { dock, batteryId: track!.batteryId, tempC: last.tempC, why };
    if (isFlowing(last) && now - last.t <= CONFIG.sampleEverySec) flowing.add(dock);
    const at = cutOffAt(track!.readings);
    if (at !== null) cutOff.set(dock, at);
  }

  const heard = docks.filter((d) => states.get(d) !== 'empty');
  const blind = heard.length > 0 && heard.filter((d) => states.get(d) === 'silent').length >= heard.length / 2;
  const problems = findProblems(docks, states, flowing, cutOff);

  const first = problems[0];
  const affected = problems.filter((p) => p.scope !== 'dock' ? p === first : p.pattern === first!.pattern).flatMap((p) => p.affected);
  const history = first?.scope === 'dock' ? historyOf(log, stationId, affected, now) : 'clean';
  const hot = affected.some((d) => (log.track(stationId, d)?.readings.at(-1)?.tempC ?? 0) >= sensing.hotC);
  return {
    problems: blind ? problems.filter((p) => p.pattern !== 'dock_silent') : problems,
    pattern: first?.pattern ?? null,
    scope: first?.scope ?? null,
    ...(first?.row ? { row: first.row } : {}),
    affected,
    alsoBad: problems.flatMap((p) => p.affected).filter((d) => !affected.includes(d)),
    blind,
    states,
    flowing,
    history,
    packTemp: hot ? 'hot' : 'normal',
    alarm,
  };
}

/** Without current a battery cools down. One that keeps getting warmer makes its own heat. */
function isSelfHeating(readings: readonly Reading[]): boolean {
  const lately = readings.slice(-sensing.selfHeatingReadings);
  return (
    lately.length === sensing.selfHeatingReadings &&
    !lately.some(isFlowing) &&
    lately.at(-1)!.tempC - lately[0]!.tempC >= sensing.selfHeatingC
  );
}

const rowOf = (d: DockId) => d[0] as Row;
const rowsIn = (docks: readonly DockId[]) => new Set(docks.map(rowOf)).size;

function findProblems(
  docks: readonly DockId[],
  states: ReadonlyMap<DockId, DockState>,
  flowing: ReadonlySet<DockId>,
  cutOff: ReadonlyMap<DockId, Seconds>,
): Problem[] {
  const inState = (...wanted: DockState[]) => docks.filter((d) => wanted.includes(states.get(d)!));
  const telling = inState('ok', 'weak', 'dead', 'flicker');
  const dead = inState('dead');
  const weak = inState('weak');

  /** Chargers of this group that lost their supply. Empty as long as one of the group still has current. */
  const withoutPower = (group: readonly DockId[]): DockId[] => {
    if (group.some((d) => flowing.has(d))) return [];
    const latest = Math.max(...group.map((d) => cutOff.get(d) ?? -Infinity));
    const together = group.filter((d) => (cutOff.get(d) ?? -Infinity) >= latest - sensing.togetherSec);
    const deadHere = group.filter((d) => states.get(d) === 'dead');
    // Two batteries that stop in the same moment say as much as three that are simply off.
    if (deadHere.length < 3 && !(Number.isFinite(latest) && together.length >= 2)) return [];
    return group.filter((d) => deadHere.includes(d) || (Number.isFinite(latest) && together.includes(d)));
  };

  const dark = withoutPower(docks);
  if (rowsIn(dark) > 1) return [{ scope: 'station', pattern: 'all_dead', affected: dark }];
  if (weak.length >= 2 && weak.length >= dead.length && weak.length + dead.length >= 0.75 * telling.length) {
    return [{ scope: 'station', pattern: 'all_weak', affected: inState('weak', 'dead') }];
  }

  const problems: Problem[] = [];
  const covered = new Set<DockId>();
  for (const row of ROWS) {
    const affected = withoutPower(docks.filter((d) => rowOf(d) === row));
    if (!affected.length) continue;
    problems.push({ scope: 'row', row, pattern: 'row_dead', affected });
    for (const d of affected) covered.add(d);
  }

  const failing = inState('dead', 'weak', 'flicker').filter((d) => !covered.has(d));
  if (failing.length >= 4 && failing.length >= 0.4 * telling.length) {
    return [{ scope: 'station', pattern: 'mixed', affected: inState('dead', 'weak', 'flicker') }];
  }
  for (const state of SERIOUS_FIRST) {
    for (const dock of inState(state)) {
      if (!covered.has(dock)) problems.push({ scope: 'dock', dock, pattern: `dock_${state}`, affected: [dock] });
    }
  }
  return problems;
}

/** Has one of these batteries failed on another charger, or one of these chargers with another battery? */
export function historyOf(log: BatteryLog, stationId: string, affected: readonly DockId[], now: Seconds): StationReading['history'] {
  const failures = log.failures(stationId, now);
  let dockFailed = false;
  for (const dock of affected) {
    const batteryId = log.track(stationId, dock)?.batteryId;
    if (failures.some((f) => f.batteryId === batteryId && f.dock !== dock)) return 'battery_failed_before';
    if (failures.some((f) => f.dock === dock && f.batteryId !== batteryId)) dockFailed = true;
  }
  return dockFailed ? 'dock_failed_before' : 'clean';
}

export type NeighbourSignal = 'dead' | 'phase_dead' | 'weak' | 'fine';

/** What other stations on the same supply line are going through. Null when none of them can tell. */
export function neighbourSignal(near: readonly StationReading[]): NeighbourSignal | null {
  const votes: Record<NeighbourSignal, number> = { fine: 0, dead: 0, weak: 0, phase_dead: 0 };
  for (const { pattern, states, flowing } of near) {
    if (pattern === 'all_weak') votes.weak++;
    else if (flowing.size) votes[pattern === 'row_dead' ? 'phase_dead' : 'fine']++;
    // No current anywhere. That only means something if a battery there wants some.
    else if ([...states.values()].includes('dead')) votes.dead++;
  }
  const [best, count] = (Object.entries(votes) as [NeighbourSignal, number][]).reduce((a, b) => (b[1] > a[1] ? b : a));
  return count > 0 ? best : null;
}

/** Batteries on hand, from their own last report. */
export function stockOf(log: BatteryLog, stationId: string, docks: readonly DockId[], held: number): StockView {
  const stock: StockView = { ready: 0, charging: [], held };
  for (const dock of docks) {
    const last = log.track(stationId, dock)?.readings.at(-1);
    if (!last) continue;
    if (last.soc >= CONFIG.charging.readySoc) stock.ready++;
    else stock.charging.push({ dock, soc: last.soc });
  }
  return stock;
}
