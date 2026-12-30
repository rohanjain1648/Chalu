import { describe, expect, it } from 'vitest';
import { BatteryLog } from '../src/core/sense/battery-log.ts';
import { neighbourSignal, readStation } from '../src/core/sense/findings.ts';
import type { BatterySample, DockId } from '../src/core/types.ts';

const DOCKS = ['R', 'Y', 'B'].flatMap((r) => [1, 2, 3, 4].map((n) => `${r}${n}` as DockId));

/** Feeds one reading per charger every 30 s. `amps` decides what each charger shows at each step. */
function feed(
  log: BatteryLog,
  steps: number,
  amps: (dock: DockId, step: number) => number | null,
  opt: { station?: string; from?: number; soc?: (d: DockId) => number; battery?: (d: DockId) => string; temp?: number | ((d: DockId, step: number) => number) } = {},
): number {
  const { station = 'S1', from = 0, soc = () => 0.4, battery = (d) => `bat-${d}`, temp = 40 } = opt;
  let t = from;
  for (let i = 0; i < steps; i++) {
    t = from + i * 30;
    const samples: BatterySample[] = [];
    for (const dock of DOCKS) {
      const a = amps(dock, i);
      if (a !== null) samples.push({ t, stationId: station, batteryId: battery(dock), dock, amps: a, volts: 52, soc: soc(dock), tempC: typeof temp === 'number' ? temp : temp(dock, i) });
    }
    log.add(samples);
  }
  return t;
}
const read = (log: BatteryLog, now: number, station = 'S1') => readStation(log, station, DOCKS, now);

describe('reading a station from its batteries', () => {
  it('sees nothing wrong when every battery draws what it should', () => {
    const log = new BatteryLog();
    const now = feed(log, 6, () => 25);
    expect(read(log, now)).toMatchObject({ pattern: null, affected: [] });
  });

  it('waits for three zero readings in a row before believing a charger is dead', () => {
    const log = new BatteryLog();
    feed(log, 5, () => 25);
    let now = feed(log, 2, (d) => (d === 'Y4' ? 0 : 25), { from: 150 });
    expect(read(log, now).pattern).toBeNull();
    now = feed(log, 1, (d) => (d === 'Y4' ? 0 : 25), { from: 210 });
    expect(read(log, now)).toMatchObject({ pattern: 'dock_dead', scope: 'dock', affected: ['Y4'] });
  });

  it('does not blame a charger for a battery that is already full', () => {
    const log = new BatteryLog();
    const now = feed(log, 6, (d) => (d === 'Y4' ? 0 : 25), { soc: (d) => (d === 'Y4' ? 0.99 : 0.4) });
    expect(read(log, now).pattern).toBeNull();
  });

  it('does not let an old reading vouch for a charger whose battery has filled up since', () => {
    const log = new BatteryLog();
    feed(log, 6, () => 25, { soc: (d) => (d === 'R1' ? 0.87 : 0.4) });
    // R1 is nearly full now, so its zero proves nothing about the charger. But it stopped with the others.
    const now = feed(log, 4, (d) => (d[0] === 'R' ? 0 : 25), { from: 180, soc: (d) => (d === 'R1' ? 0.95 : 0.4) });
    const r = read(log, now);
    expect(r.states.get('R1')).toBe('idle');
    expect(r.problems).toEqual([{ scope: 'row', row: 'R', pattern: 'row_dead', affected: ['R1', 'R2', 'R3', 'R4'] }]);
  });

  it('never mistakes silence for zero current', () => {
    const log = new BatteryLog();
    feed(log, 4, () => 25);
    const now = feed(log, 12, (d) => (d === 'B2' ? null : 25), { from: 120 });
    expect(read(log, now)).toMatchObject({ pattern: 'dock_silent', affected: ['B2'] });
  });

  it('calls a whole station silent, not dead, when every tracker drops out together', () => {
    const log = new BatteryLog();
    feed(log, 4, () => 25);
    const r = read(log, 120 + 600);
    expect(r.pattern).toBe('dock_silent');
    expect(r.affected).toHaveLength(12);
  });

  it('tells a whole station apart from one row', () => {
    const dead = new BatteryLog();
    let now = feed(dead, 5, () => 0);
    expect(read(dead, now)).toMatchObject({ pattern: 'all_dead', scope: 'station' });

    const row = new BatteryLog();
    now = feed(row, 5, (d) => (d.startsWith('Y') ? 0 : 25));
    expect(read(row, now)).toMatchObject({ pattern: 'row_dead', scope: 'row', row: 'Y', affected: ['Y1', 'Y2', 'Y3', 'Y4'] });
  });

  it('sees a dark station when only two batteries were hungry and both stopped at once', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'R1' || d === 'B3' ? 0.4 : 1);
    feed(log, 6, (d) => (soc(d) < 1 ? 25 : 0), { soc });
    const now = feed(log, 4, () => 0, { from: 180, soc });
    expect(read(log, now)).toMatchObject({ pattern: 'all_dead', scope: 'station', affected: ['R1', 'B3'] });
  });

  it('counts batteries that only drew a trickle when the current stopped', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'R1' ? 0.4 : d === 'B3' ? 0.93 : 1);
    const amps: Partial<Record<DockId, number>> = { R1: 25, B3: 4.5 };
    feed(log, 6, (d) => amps[d] ?? 0, { soc });
    const now = feed(log, 4, () => 0, { from: 180, soc });
    expect(read(log, now)).toMatchObject({ pattern: 'all_dead', affected: ['R1', 'B3'] });
  });

  it('treats two chargers that stop at different times as two problems', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'R1' || d === 'B3' ? 0.4 : 1);
    feed(log, 6, (d) => (soc(d) < 1 ? 25 : 0), { soc });
    const now = feed(log, 12, (d, i) => (d === 'B3' && i < 7 ? 25 : 0), { from: 180, soc });
    expect(read(log, now).problems.map((p) => p.dock)).toEqual(['R1', 'B3']);
  });

  it('does not take a battery that fills up for one that lost its power', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'R1' ? 0.4 : 0.99);
    feed(log, 6, (d) => (d === 'R1' ? 25 : 2.2), { soc });
    const now = feed(log, 4, () => 0, { from: 180, soc });
    expect(read(log, now)).toMatchObject({ pattern: 'dock_dead', affected: ['R1'] });
  });

  it('does not take batteries that stopped because they are full for a row without power', () => {
    // The electronics inside a battery may cut the current the moment one of its cells is full.
    const log = new BatteryLog();
    const full = (d: DockId) => (d[0] === 'R' ? 0.4 : 0.9);
    feed(log, 6, (d) => (d[0] === 'R' ? 25 : 9), { soc: full });
    const now = feed(log, 4, (d) => (d[0] === 'R' ? 25 : 0), { from: 180, soc: (d) => (d[0] === 'R' ? 0.4 : 1) });
    expect(read(log, now).problems).toEqual([]);
  });

  it('knows a row has power as long as one battery on it draws a trickle', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'Y3' ? 0.95 : 0.4);
    const now = feed(log, 6, (d) => (d === 'Y1' || d === 'Y2' || d === 'Y4' ? 0 : d === 'Y3' ? 3.4 : 25), { soc });
    const r = read(log, now);
    expect(r.flowing.has('Y3')).toBe(true);
    expect(r.problems.map((p) => p.scope)).toEqual(['dock', 'dock', 'dock']);
  });

  it('does not call a charger dead while its nearly full battery still draws current', () => {
    const log = new BatteryLog();
    // Power comes back just as the battery gets too full to count.
    feed(log, 5, (d) => (d === 'Y1' ? 0 : 25), { soc: (d) => (d === 'Y1' ? 0.9 : 0.4) });
    const now = feed(log, 1, (d) => (d === 'Y1' ? 5.6 : 25), { from: 150, soc: (d) => (d === 'Y1' ? 0.912 : 0.4) });
    expect(read(log, now).states.get('Y1')).toBe('idle');
  });

  it('separates weak current from none, for one charger and for all of them', () => {
    const all = new BatteryLog();
    let now = feed(all, 5, () => 11);
    expect(read(all, now).pattern).toBe('all_weak');

    const one = new BatteryLog();
    now = feed(one, 5, (d) => (d === 'R3' ? 9 : 25));
    expect(read(one, now)).toMatchObject({ pattern: 'dock_weak', affected: ['R3'] });
  });

  it('takes two weak chargers with no healthy one in sight for a weak supply', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'Y1' || d === 'Y2' ? 0.4 : 1);
    const now = feed(log, 5, (d) => (soc(d) < 1 ? 10 : 0), { soc });
    expect(read(log, now)).toMatchObject({ pattern: 'all_weak', scope: 'station' });
  });

  it('recognises current that comes and goes', () => {
    const log = new BatteryLog();
    const now = feed(log, 10, (d, i) => (d === 'R1' && i % 3 === 0 ? 0 : 25));
    expect(read(log, now)).toMatchObject({ pattern: 'dock_flicker', affected: ['R1'] });
  });

  it('judges a new battery on its own readings, not on the one before it', () => {
    const log = new BatteryLog();
    feed(log, 6, (d) => (d === 'Y1' ? 0 : 25));
    const now = feed(log, 3, () => 25, { from: 180, battery: (d) => (d === 'Y1' ? 'fresh' : `bat-${d}`) });
    expect(read(log, now).pattern).toBeNull();
  });

  it('remembers a charger that already failed with another battery', () => {
    const log = new BatteryLog();
    feed(log, 12, (d) => (d === 'Y1' ? 0 : 25));
    const now = feed(log, 6, (d) => (d === 'Y1' ? 0 : 25), { from: 360, battery: (d) => (d === 'Y1' ? 'fresh' : `bat-${d}`) });
    expect(read(log, now).history).toBe('dock_failed_before');
  });

  it('remembers a battery that already failed on another charger', () => {
    const log = new BatteryLog();
    feed(log, 12, (d) => (d === 'Y1' ? 0 : 25), { battery: (d) => (d === 'Y1' ? 'bad' : `bat-${d}`) });
    const now = feed(log, 6, (d) => (d === 'R2' ? 0 : 25), {
      from: 360,
      battery: (d) => (d === 'R2' ? 'bad' : d === 'Y1' ? 'other' : `bat-${d}`),
    });
    expect(read(log, now)).toMatchObject({ affected: ['R2'], history: 'battery_failed_before' });
  });

  it('flags an unusually hot pack on the affected charger', () => {
    const log = new BatteryLog();
    const now = feed(log, 5, (d) => (d === 'R2' ? 0 : 25), { temp: 53 });
    expect(read(log, now).packTemp).toBe('hot');
  });
});

describe('awkward feeds', () => {
  it('ignores repeated and late readings', () => {
    const log = new BatteryLog();
    const now = feed(log, 6, () => 25);
    feed(log, 3, () => 0); // the same battery again, with older timestamps
    expect(read(log, now).pattern).toBeNull();
  });

  it('takes the most serious problem first and keeps the others in mind', () => {
    const log = new BatteryLog();
    const now = feed(log, 8, (d) => (d === 'R1' ? 0 : d === 'B3' ? 9 : 25));
    expect(read(log, now)).toMatchObject({ pattern: 'dock_dead', affected: ['R1'], alsoBad: ['B3'] });
  });

  it('forgets a charger once its battery has moved to another one', () => {
    const log = new BatteryLog();
    feed(log, 5, () => 25);
    // R1's battery turns up on R2, and nothing takes its place on R1.
    const now = feed(log, 14, (d) => (d === 'R1' ? null : 25), { from: 150, battery: (d) => (d === 'R2' ? 'bat-R1' : `bat-${d}`) });
    expect(read(log, now).pattern).toBeNull();
  });

  it('raises the alarm for a very hot pack, whichever charger it is on', () => {
    const log = new BatteryLog();
    const now = feed(log, 3, () => 25, { temp: 61 });
    expect(read(log, now).alarm).toMatchObject({ tempC: 61, why: 'hot' });
  });

  it('raises the alarm for a pack that heats up without any current, long before it is very hot', () => {
    const heatsUp = (d: DockId, step: number) => (d === 'B3' ? 40 + step : 40);
    const log = new BatteryLog();
    let now = feed(log, 3, (d) => (d === 'B3' ? 0 : 25), { temp: heatsUp });
    expect(read(log, now).alarm).toBeNull();
    now = feed(log, 1, (d) => (d === 'B3' ? 0 : 25), { from: 90, temp: (d) => heatsUp(d, 3) });
    expect(read(log, now).alarm).toEqual({ dock: 'B3', batteryId: 'bat-B3', tempC: 43, why: 'heating' });
  });

  it('knows that a pack warms up while it charges, and that a little warmth is nothing', () => {
    const charging = new BatteryLog();
    expect(read(charging, feed(charging, 8, () => 25, { temp: (_, step) => 38 + step })).alarm).toBeNull();
    const idle = new BatteryLog();
    expect(read(idle, feed(idle, 8, () => 0, { temp: (_, step) => 38 + step * 0.3 })).alarm).toBeNull();
  });

  it('can look only at what happened after a repair', () => {
    const log = new BatteryLog();
    feed(log, 6, (d) => (d === 'Y4' ? 0 : 25));
    const now = feed(log, 1, () => 25, { from: 180 });
    expect(readStation(log, 'S1', DOCKS, now, 180).states.get('Y4')).toBe('ok');
  });
});

describe('several problems at once', () => {
  it('lists each dead row and each other bad charger as its own problem', () => {
    const log = new BatteryLog();
    const now = feed(log, 8, (d) => (d.startsWith('Y') || d === 'R2' ? 0 : d === 'B1' ? 9 : 25));
    expect(read(log, now).problems).toEqual([
      { scope: 'row', row: 'Y', pattern: 'row_dead', affected: ['Y1', 'Y2', 'Y3', 'Y4'] },
      { scope: 'dock', dock: 'R2', pattern: 'dock_dead', affected: ['R2'] },
      { scope: 'dock', dock: 'B1', pattern: 'dock_weak', affected: ['B1'] },
    ]);
  });

  it('has one problem, not twelve, when the whole station is dark', () => {
    const log = new BatteryLog();
    const now = feed(log, 5, () => 0);
    expect(read(log, now).problems).toHaveLength(1);
  });

  it('admits it is blind when most trackers go quiet, instead of blaming the chargers', () => {
    const log = new BatteryLog();
    feed(log, 4, () => 25);
    const r = read(log, 120 + 600);
    expect(r.blind).toBe(true);
    expect(r.problems).toEqual([]);
  });
});

describe('asking the neighbours', () => {
  const near = ['S2', 'S3'];
  const signal = (log: BatteryLog, now: number) => neighbourSignal(near.map((id) => read(log, now, id)));
  const setup = (amps: (d: DockId) => number) => {
    const log = new BatteryLog();
    let now = 0;
    for (const station of near) now = feed(log, 5, amps, { station });
    return signal(log, now);
  };

  it('says whether stations on the same line are dead, weak, missing a phase, or fine', () => {
    expect(setup(() => 0)).toBe('dead');
    expect(setup(() => 10)).toBe('weak');
    expect(setup((d) => (d.startsWith('Y') ? 0 : 25))).toBe('phase_dead');
    expect(setup(() => 25)).toBe('fine');
  });

  it('does not call a neighbour fine when the only battery that could tell has nothing', () => {
    const log = new BatteryLog();
    const soc = (d: DockId) => (d === 'R1' ? 0.4 : 1);
    const now = feed(log, 5, () => 0, { station: 'S2', soc });
    expect(signal(log, now)).toBe('dead');
    // One charger is broken there, but another has current. The line is live.
    const live = new BatteryLog();
    feed(live, 5, (d) => (d === 'B2' ? 4 : 0), { station: 'S2', soc: (d) => (d === 'R1' ? 0.4 : d === 'B2' ? 0.94 : 1) });
    expect(signal(live, now)).toBe('fine');
  });

  it('admits it does not know when no neighbour has a battery worth reading', () => {
    expect(signal(new BatteryLog(), 0)).toBeNull();
    expect(neighbourSignal([])).toBeNull();
  });
});
