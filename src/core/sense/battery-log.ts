import { CONFIG, expectedAmps } from '../config.ts';
import type { BatterySample, DockId, Seconds } from '../types.ts';

export interface Reading {
  t: Seconds;
  amps: number;
  soc: number;
  tempC: number;
  /** Least current this battery should draw on a healthy charger. */
  expected: number;
}

/** The battery now on one charger, and what it has reported since it was put there. */
export interface Track {
  batteryId: string;
  readings: Reading[];
}

/** A battery that drew nothing on a charger while the rest of the station was fine. */
export interface Failure {
  batteryId: string;
  dock: DockId;
  t: Seconds;
}

interface StationLog {
  docks: Map<DockId, Track>;
  /** Which charger each battery was last seen on. */
  where: Map<string, DockId>;
  failures: Failure[];
}

/** 20 minutes at one reading every 30 seconds: enough for the longest load test. */
const KEEP = 40;

/** A reading says something about the charger only if the battery should be drawing current. */
export const isTelling = (r: Reading): boolean => r.expected >= CONFIG.sensing.tellingAmps;

/** Current is flowing, however little. */
export const isFlowing = (r: Reading): boolean => r.amps > CONFIG.sensing.zeroAmps;

/** When the current was cut off, if it was. Null for a battery that is simply full, or was never charging. */
export function cutOffAt(readings: readonly Reading[]): Seconds | null {
  const last = readings.at(-1);
  if (!last || last.expected < CONFIG.sensing.showsPowerAmps) return null;
  let i = readings.length;
  while (i > 0 && !isFlowing(readings[i - 1]!)) i--;
  const before = readings[i - 1];
  if (!before || readings.length - i < CONFIG.sensing.readingsToBelieve) return null;
  return before.amps >= CONFIG.sensing.cutOffFromAmps ? readings[i]!.t : null;
}

export function isDead(readings: readonly Reading[]): boolean {
  const n = CONFIG.sensing.readingsToBelieve;
  const last = readings.slice(-n);
  return last.length === n && last.every((r) => isTelling(r) && r.amps <= CONFIG.sensing.zeroAmps);
}

/** Short memory of what every battery has reported. The agent's only window on a station. */
export class BatteryLog {
  private readonly stations = new Map<string, StationLog>();

  add(samples: readonly BatterySample[]): void {
    const touched = new Set<StationLog>();
    for (const s of samples) {
      let st = this.stations.get(s.stationId);
      if (!st) this.stations.set(s.stationId, (st = { docks: new Map(), where: new Map(), failures: [] }));

      let track = st.docks.get(s.dock);
      if (track?.batteryId !== s.batteryId) {
        st.docks.set(s.dock, (track = { batteryId: s.batteryId, readings: [] }));
      }
      // Networks repeat and reorder messages. Only a newer reading counts.
      const last = track.readings.at(-1);
      if (last && s.t <= last.t) continue;

      const before = st.where.get(s.batteryId);
      if (before !== s.dock) {
        if (before && st.docks.get(before)?.batteryId === s.batteryId) st.docks.delete(before);
        st.where.set(s.batteryId, s.dock);
      }
      track.readings.push({ t: s.t, amps: s.amps, soc: s.soc, tempC: s.tempC, expected: expectedAmps(s.soc) });
      if (track.readings.length > KEEP) track.readings.shift();
      touched.add(st);
    }
    for (const st of touched) noteFailures(st);
  }

  track(stationId: string, dock: DockId): Track | undefined {
    return this.stations.get(stationId)?.docks.get(dock);
  }

  failures(stationId: string, now: Seconds): readonly Failure[] {
    const oldest = now - CONFIG.sensing.rememberDays * 86_400;
    return this.stations.get(stationId)?.failures.filter((f) => f.t >= oldest) ?? [];
  }

  /** A confirmed repair wipes the slate for that charger. */
  forgetDock(stationId: string, dock: DockId): void {
    const st = this.stations.get(stationId);
    if (st) st.failures = st.failures.filter((f) => f.dock !== dock);
  }
}

function noteFailures(st: StationLog): void {
  const dead: [DockId, Track][] = [];
  let working = 0;
  for (const [dock, track] of st.docks) {
    if (isDead(track.readings)) dead.push([dock, track]);
    else {
      const last = track.readings.at(-1);
      if (last && isTelling(last) && last.amps > CONFIG.sensing.zeroAmps) working++;
    }
  }
  // In a power cut every charger reads zero. That says nothing about any one of them.
  if (dead.length === 0 || dead.length > working) return;
  for (const [dock, { batteryId, readings }] of dead) {
    const known = st.failures.find((f) => f.dock === dock && f.batteryId === batteryId);
    if (known) known.t = readings.at(-1)!.t;
    else st.failures.push({ batteryId, dock, t: readings.at(-1)!.t });
  }
}
