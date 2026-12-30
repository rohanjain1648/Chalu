import { describe, expect, it } from 'vitest';
import { pickTechnician } from '../src/core/act/dispatch.ts';
import { planMoves, type NearbyStation } from '../src/core/act/drivers.ts';
import { checkLoad, type LoadTest } from '../src/core/act/verify.ts';
import { BatteryLog } from '../src/core/sense/battery-log.ts';
import { believe } from '../src/core/think/beliefs.ts';
import type { DockId, InboundDriver, StockView, TechnicianView } from '../src/core/types.ts';

const DOCKS = ['R', 'Y', 'B'].flatMap((r) => [1, 2, 3, 4].map((n) => `${r}${n}` as DockId));

function log(steps: number, amps: (d: DockId, i: number) => number | null, soc: (d: DockId) => number = () => 0.4) {
  const l = new BatteryLog();
  for (let i = 0; i < steps; i++) {
    l.add(
      DOCKS.flatMap((dock) => {
        const a = amps(dock, i);
        return a === null ? [] : [{ t: i * 30, stationId: 'S1', batteryId: `b-${dock}`, dock, amps: a, volts: 52, soc: soc(dock), tempC: 40 }];
      }),
    );
  }
  return { l, now: (steps - 1) * 30 };
}
const test = (over: Partial<LoadTest> = {}): LoadTest => ({ scope: 'dock', docks: ['Y4'], since: 0, minutes: 5, proven: [], ...over });

describe('load test', () => {
  it('passes a charger only after five unbroken minutes of real current', () => {
    const early = log(11, () => 25);
    expect(checkLoad(early.l, 'S1', test(), early.now).result).toBe('running');
    // The reading taken in the same second as the repair does not count, so 12 readings are 5 minutes.
    const late = log(12, () => 25);
    expect(checkLoad(late.l, 'S1', test(), late.now).result).toBe('passed');
  });

  it('starts the clock again when the current drops out', () => {
    const { l, now } = log(14, (_, i) => (i === 6 ? 0 : 25));
    expect(checkLoad(l, 'S1', test(), now)).toMatchObject({ result: 'running' });
  });

  it('does not accept weak current', () => {
    const { l, now } = log(14, () => 15);
    expect(checkLoad(l, 'S1', test(), now).result).toBe('failed');
  });

  it('does not accept a full battery as proof, and says what it needs', () => {
    const { l, now } = log(14, () => 0.5, () => 0.99);
    expect(checkLoad(l, 'S1', test(), now)).toMatchObject({ result: 'running', docks: [{ dock: 'Y4', state: 'needs_low_battery' }] });
  });

  it('does not accept silence as proof', () => {
    const { l } = log(14, (_, i) => (i < 5 ? 25 : null));
    expect(checkLoad(l, 'S1', test(), 13 * 30)).toMatchObject({ result: 'running', docks: [{ state: 'no_signal' }] });
  });

  it('ignores current from before the repair', () => {
    const { l, now } = log(14, () => 25);
    expect(checkLoad(l, 'S1', test({ since: now - 60 }), now).result).toBe('running');
  });

  it('keeps a pass even if that battery is then given to a driver', () => {
    const { l, now } = log(3, () => 25);
    expect(checkLoad(l, 'S1', test({ proven: ['Y4'] }), now).result).toBe('passed');
  });

  it('passes a whole station when power is back, and names the chargers that are not', () => {
    const { l, now } = log(12, (d) => (d === 'Y4' ? 0 : 25));
    const r = checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS }), now);
    expect(r.result).toBe('passed');
    expect(r.docks.filter((d) => d.state === 'failed').map((d) => d.dock)).toEqual(['Y4']);
  });

  it('waits for a third hungry battery, then settles for the two there are', () => {
    const soc = (d: DockId) => (d === 'R1' || d === 'B2' ? 0.4 : 1);
    const amps = (d: DockId) => (soc(d) < 1 ? 25 : 0);
    const station = test({ scope: 'station', docks: DOCKS });
    const soon = log(14, amps, soc);
    expect(checkLoad(soon.l, 'S1', station, soon.now).result).toBe('running');
    const later = log(42, amps, soc);
    expect(checkLoad(later.l, 'S1', station, later.now).result).toBe('passed');
  });

  it('fails when everything goes dark again, even with one battery to go by', () => {
    const soc = (d: DockId) => (d === 'R1' ? 0.4 : 1);
    const { l, now } = log(10, (d, i) => (d === 'R1' && i < 5 ? 25 : 0), soc);
    expect(checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS }), now).result).toBe('failed');
  });

  it('does not pass a station that has just gone dark again, however many chargers had proved themselves', () => {
    const { l, now } = log(20, (_, i) => (i < 17 ? 25 : 0));
    const proven = DOCKS.slice(0, -2);
    expect(checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS, proven }), now).result).toBe('failed');
  });

  it('still passes a station whose batteries have all become full in the meantime', () => {
    const { l, now } = log(20, () => 0, () => 0.99);
    const proven: DockId[] = ['R1', 'R2', 'Y1', 'Y2'];
    expect(checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS, proven }), now).result).toBe('passed');
  });

  it('fails a whole station when most of it is still dead', () => {
    const { l, now } = log(12, (d) => (d.startsWith('R') ? 25 : 0));
    expect(checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS }), now).result).toBe('failed');
  });

  it('will not pass a station on the strength of one charger', () => {
    const { l, now } = log(12, (d) => (d === 'R1' ? 25 : 0.4), (d) => (d === 'R1' ? 0.4 : 0.99));
    expect(checkLoad(l, 'S1', test({ scope: 'station', docks: DOCKS }), now).result).toBe('running');
  });
});

const driver = (id: string, etaMin: number, over: Partial<InboundDriver> = {}): InboundDriver => ({
  id, name: id, stationId: 'S1', x: 0, y: 1, etaMin, rangeKm: 8, promised: false, ...over,
});
const near = (id: string, x: number, spare: number): NearbyStation => ({ id, name: id, x, y: 1, spare });
const stock = (ready: number, charging: number[] = []): StockView => ({
  ready, held: 0, charging: charging.map((soc, i) => ({ dock: DOCKS[i]!, soc })),
});

describe('limiting the impact on drivers', () => {
  it('moves only the drivers who would leave with nothing', () => {
    const r = planMoves({ inbound: [driver('a', 5), driver('b', 10), driver('c', 15)], stock: stock(4), affected: DOCKS, backIn: 60, nearby: () => [near('S2', 2, 6)] });
    expect(r.moves.map((m) => m.driverId)).toEqual(['c']);
  });

  it('leaves everyone alone when the chargers that still work will have enough in time, and does not even look around', () => {
    const nearby = () => { throw new Error('Nobody had to be moved.'); };
    const r = planMoves({ inbound: [driver('a', 40)], stock: stock(0, [0.8, 0.8]), affected: ['B4'], backIn: 60, nearby });
    expect(r.moves).toEqual([]);
  });

  it('never sends a driver further than their battery can safely take them', () => {
    const tired = driver('a', 5, { rangeKm: 2 });
    const r = planMoves({ inbound: [tired], stock: stock(0), affected: DOCKS, backIn: 60, nearby: () => [near('S2', 3, 6)] });
    expect(r.moves).toEqual([]);
    expect(r.stranded.map((d) => d.id)).toEqual(['a']);
  });

  it('does not promise the same batteries twice', () => {
    const inbound = [driver('a', 5), driver('b', 6), driver('c', 7)];
    const r = planMoves({ inbound, stock: stock(0), affected: DOCKS, backIn: 60, nearby: () => [near('S2', 1, 2), near('S3', 2, 2)] });
    expect(r.moves.map((m) => [m.driverId, m.to])).toEqual([['a', 'S2'], ['b', 'S3']]);
    expect(r.stranded.map((d) => d.id)).toEqual(['c']);
  });

  it('admits it when every station nearby is empty too', () => {
    const r = planMoves({ inbound: [driver('a', 5)], stock: stock(0), affected: DOCKS, backIn: 60, nearby: () => [near('S2', 1, 0)] });
    expect(r).toMatchObject({ moves: [], stranded: [{ id: 'a' }] });
  });
});

const tech = (id: string, over: Partial<TechnicianView> = {}): TechnicianView => ({
  id, name: id, x: 0, y: 0, skills: ['electrical', 'charger', 'battery'], parts: { charger: 1, cable: 1 }, busyFor: 0, plannedIn: 200, ...over,
});

describe('choosing a technician', () => {
  const shorted = believe('station', [
    { var: 'pattern', outcome: 'all_dead', source: 'batteries', t: 0 },
    { var: 'neighbours', outcome: 'fine', source: 'neighbours', t: 0 },
    { var: 'main_switch', outcome: 'down', source: 'partner', t: 0 },
    { var: 'reset_main', outcome: 'trips_again', source: 'batteries', t: 0 },
  ]);

  it('prefers someone a little further away who can actually fix it', () => {
    const r = pickTechnician({ belief: shorted, at: { x: 0, y: 1 }, technicians: [tech('near', { skills: ['battery'], parts: {} }), tech('far', { x: 3 })], when: 'now' });
    expect(r?.technicianId).toBe('far');
  });

  it('lists the parts that the likely causes need', () => {
    const r = pickTechnician({ belief: shorted, at: { x: 0, y: 1 }, technicians: [tech('a')], when: 'now' });
    expect(r?.carry).toContain('cable');
    expect(r?.missing).toEqual([]);
  });

  it('counts the time until a busy technician is free', () => {
    const r = pickTechnician({ belief: shorted, at: { x: 0, y: 1 }, technicians: [tech('busy', { busyFor: 90 }), tech('free', { x: 4 })], when: 'now' });
    expect(r?.technicianId).toBe('free');
    expect(r?.etaMin).toBeGreaterThan(5);
  });

  it('has nobody to send when there is nobody', () => {
    expect(pickTechnician({ belief: shorted, at: { x: 0, y: 1 }, technicians: [], when: 'now' })).toBeNull();
  });
});
