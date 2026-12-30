import { CONFIG } from '../config.ts';
import type { BatteryLog } from '../sense/battery-log.ts';
import { readStation, type DockState, type StationReading } from '../sense/findings.ts';
import type { DockId, Row, Seconds, StationInfo } from '../types.ts';
import type { CaseState, Pending } from './types.ts';

/** What the batteries say happened. Pure functions: no memory, no side effects. */

const BAD: readonly DockState[] = ['dead', 'weak', 'flicker'];
export const isBad = (s: DockState | undefined): boolean => s !== undefined && BAD.includes(s);

/** Every charger that this case is responsible for. */
export function docksOf(c: Pick<CaseState, 'problem'>, info: StationInfo): DockId[] {
  const { scope, row, dock } = c.problem;
  if (scope === 'dock') return [dock!];
  return scope === 'row' ? info.docks.filter((d) => (d[0] as Row) === row) : [...info.docks];
}

const isWeakProblem = (c: CaseState) => c.problem.pattern === 'dock_weak' || c.problem.pattern === 'all_weak';
/** See LoadTest.minAmps. */
export const minAmpsFor = (c: CaseState): number | undefined =>
  isWeakProblem(c) ? CONFIG.loadTest.weakNeeds * CONFIG.charging.fullAmps : undefined;

/**
 * Does this row or station have power again? Three chargers with current say so, or two for a
 * row. Fewer will do when there are no more batteries that want any.
 */
function hasPowerBack(c: CaseState, docks: readonly DockId[], info: StationInfo, r: Pick<StationReading, 'states' | 'flowing'>, log: BatteryLog): boolean {
  const wanting = docks.filter((d) => (log.track(info.id, d)?.readings.at(-1)?.expected ?? 0) >= CONFIG.sensing.showsPowerAmps);
  const needed = Math.max(1, Math.min(c.problem.scope === 'station' ? 3 : 2, wanting.length));
  // After low voltage, some current is not enough.
  const back = docks.filter((d) => (isWeakProblem(c) ? r.states.get(d) === 'ok' : r.flowing.has(d))).length;
  return back >= needed && back > docks.filter((d) => isBad(r.states.get(d))).length;
}

/** Has the current come back without any step of ours? */
export function cameBack(c: CaseState, info: StationInfo, reading: StationReading, log: BatteryLog): boolean {
  const docks = docksOf(c, info);
  if (c.problem.scope === 'dock') {
    if (reading.states.get(docks[0]!) !== 'ok') return false;
    const last = log.track(info.id, docks[0]!)?.readings.at(-1);
    return (last?.expected ?? 0) >= (minAmpsFor(c) ?? 0);
  }
  return hasPowerBack(c, docks, info, reading, log);
}

type Observed = Extract<Pending, { kind: 'observe' }>;

/** Result of a step, read from battery current. Null while it is too early to say. */
export function stepOutcome(c: CaseState, p: Observed, info: StationInfo, log: BatteryLog, now: Seconds): string | null {
  const elapsed = now - p.since;
  const reading = readStation(log, info.id, info.docks, now, p.since + 1);
  const { states } = reading;
  if (p.step === 'swap_test') return exchangeOutcome(p, info, log, states, elapsed);

  const docks = docksOf(c, info);
  const ok = docks.filter((d) => states.get(d) === 'ok');
  const bad = docks.filter((d) => isBad(states.get(d)));
  const patience = p.step === 'recharge_meter' ? 40 * 60 : 120;

  if (c.problem.scope === 'dock') {
    // A plug that makes contact now and then needs a longer look.
    const settle = c.problem.pattern === 'dock_flicker' ? 240 : 60;
    if (ok.length && elapsed >= settle) return 'recovers';
    if (bad.length && elapsed >= patience) return 'no_change';
    // The battery is nearly full. The load test will ask for one that is not.
    return elapsed > 6 * 60 ? 'recovers' : null;
  }
  if (hasPowerBack(c, docks, info, reading, log)) return 'recovers';
  return elapsed >= patience && (bad.length > 0 || elapsed > 10 * 60) ? 'no_change' : null;
}

function exchangeOutcome(
  p: Observed, info: StationInfo, log: BatteryLog, states: ReadonlyMap<DockId, DockState>, elapsed: number,
): string | null {
  const { dock, donor } = p.target;
  const a = states.get(dock!);
  const b = states.get(donor!);
  const known = (s: DockState | undefined) => s === 'ok' || isBad(s);
  if (batteryMoved(p, info, log) && known(a) && known(b) && elapsed >= 150) {
    if (a === 'ok') return b === 'ok' ? 'both_fine' : 'battery_bad';
    return b === 'ok' ? 'charger_bad' : 'unclear';
  }
  return elapsed > 7 * 60 ? 'unclear' : null;
}

/** The partner says a battery was changed. Is there really another one on the charger? */
export function batteryMoved(p: Observed, info: StationInfo, log: BatteryLog): boolean {
  const now = log.track(info.id, p.target.dock!)?.batteryId;
  return now !== undefined && now !== p.was?.dock;
}
