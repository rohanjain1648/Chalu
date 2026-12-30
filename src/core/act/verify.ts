import { CONFIG } from '../config.ts';
import { isFlowing, type BatteryLog, type Reading } from '../sense/battery-log.ts';
import type { DockId, Scope, Seconds } from '../types.ts';

/** The only thing that can close a case. Read from battery current, never from anyone's word. */
export interface LoadTest {
  scope: Scope;
  /** Chargers that have to prove themselves. */
  docks: readonly DockId[];
  /** Readings before this moment do not count. */
  since: Seconds;
  /** Unbroken minutes of good current that count as proof. */
  minutes: number;
  /** Chargers that have already passed. Their battery may have left with a driver since. */
  proven: readonly DockId[];
  /**
   * Only batteries that should draw at least this much count. Higher for a charger that was
   * weak: a nearly full battery asks for so little that a weak charger can still satisfy it.
   */
  minAmps?: number;
}

export type DockProof = 'passed' | 'running' | 'failed' | 'needs_low_battery' | 'no_signal';

export interface DockResult {
  dock: DockId;
  state: DockProof;
  /** Unbroken minutes of good current so far. */
  minutes: number;
  amps: number;
  expected: number;
}

export interface LoadResult {
  result: 'passed' | 'running' | 'failed';
  docks: DockResult[];
}

/** A longer gap between two readings breaks the run: we do not know what happened in between. */
const MAX_GAP = 120;
const good = (r: Reading) => r.amps >= CONFIG.loadTest.share * r.expected;

export function checkLoad(log: BatteryLog, stationId: string, test: LoadTest, now: Seconds): LoadResult {
  const docks = test.docks.map((dock) => checkDock(log.track(stationId, dock)?.readings ?? [], dock, test, now));
  const count = (s: DockProof) => docks.filter((d) => d.state === s).length;
  const passed = count('passed');
  const failed = count('failed');
  const running = count('running');

  if (test.scope === 'dock') {
    return { docks, result: failed ? 'failed' : passed === docks.length ? 'passed' : 'running' };
  }
  // For a row or a station the question is whether power is back. Single chargers that stay
  // dead get a case of their own. But one good charger is not enough to speak for the rest,
  // unless no other low battery turns up for a long time.
  const needed = Math.min(test.scope === 'station' ? 3 : 2, docks.length);
  // No current anywhere: the power has gone again, however few batteries are low enough to
  // count, and however many chargers had proved themselves before.
  const dark = !test.docks.some((d) => {
    const last = log.track(stationId, d)?.readings.at(-1);
    return last && isFlowing(last);
  });
  if (dark && failed > 0) return { docks, result: 'failed' };
  const waitedLong = now - test.since >= (test.minutes + CONFIG.loadTest.fewBatteriesMin) * 60;
  if (running === 0 && passed >= (waitedLong ? 1 : needed) && passed >= failed) return { docks, result: 'passed' };
  const lost = running === 0 && failed > passed && failed >= needed;
  return { docks, result: lost ? 'failed' : 'running' };
}

function checkDock(all: readonly Reading[], dock: DockId, test: LoadTest, now: Seconds): DockResult {
  const readings = all.filter((r) => r.t > test.since);
  const last = readings.at(-1);
  const result = (state: DockProof, minutes = 0): DockResult => ({
    dock, state, minutes, amps: last?.amps ?? 0, expected: last?.expected ?? 0,
  });
  if (test.proven.includes(dock)) return result('passed', test.minutes);
  if (!last || now - last.t > MAX_GAP) return result('no_signal');

  const tells = (r: Reading) => r.expected >= (test.minAmps ?? CONFIG.sensing.tellingAmps);
  const telling = readings.filter(tells);
  if (!tells(last)) return result('needs_low_battery');

  let start: Reading | null = null;
  let before: Reading | null = null;
  for (const r of telling) {
    if (!good(r)) start = null;
    else if (!start || !before || r.t - before.t > MAX_GAP) start = r;
    before = r;
  }
  if (start) {
    const minutes = (last.t - start.t) / 60;
    return result(minutes >= test.minutes ? 'passed' : 'running', minutes);
  }
  const lately = telling.slice(-CONFIG.sensing.readingsToBelieve);
  return result(lately.length === CONFIG.sensing.readingsToBelieve && !lately.some(good) ? 'failed' : 'running');
}
