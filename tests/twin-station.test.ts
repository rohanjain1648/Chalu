import { describe, expect, it } from 'vitest';
import { Feeder, StationTwin } from '../src/core/twin/station.ts';
import { rng } from '../src/core/twin/rng.ts';
import type { DockId } from '../src/core/types.ts';

const MIN = 60;

function station(seed = 1) {
  const feeder = new Feeder('F1');
  const s = new StationTwin(
    { id: 'S1', name: 'Test', partner: 'Test', feeder: 'F1', x: 0, y: 0, demandPerDay: 86, docks: StationTwin.dockIds(8) },
    feeder,
    rng(seed),
  );
  for (const d of s.dockList()) d.battery!.soc = 0.4; // every battery wants full current
  return { s, feeder };
}
function run(s: StationTwin, minutes: number) {
  for (let t = 0; t < minutes * MIN; t += 30) s.tick(30);
}
const amps = (s: StationTwin, id: DockId) => s.docks[id]!.amps;
const all = (s: StationTwin) => s.dockList().map((d) => d.amps);

describe('station physics', () => {
  it('charges a low battery at close to 25 A and barely feeds a full one', () => {
    const { s } = station();
    s.docks.R1!.battery!.soc = 0.99;
    run(s, 1);
    expect(amps(s, 'R2')).toBeGreaterThan(22);
    expect(amps(s, 'R1')).toBeLessThan(4);
  });

  it('fills an empty battery in about two hours', () => {
    const { s } = station();
    s.docks.R1!.battery!.soc = 0.15;
    run(s, 80);
    expect(s.docks.R1!.battery!.soc).toBeLessThan(0.9);
    run(s, 55);
    expect(s.docks.R1!.battery!.soc).toBeGreaterThan(0.9);
  });

  it('goes completely dead on a power cut and comes back with it', () => {
    const { s, feeder } = station();
    feeder.cut();
    run(s, 1);
    expect(Math.max(...all(s))).toBe(0);
    feeder.restore();
    run(s, 1);
    expect(Math.min(...all(s))).toBeGreaterThan(20);
  });

  it('comes back after one reset when the main switch only tripped', () => {
    const { s } = station();
    s.inject({ kind: 'main_trip' });
    run(s, 1);
    expect(Math.max(...all(s))).toBe(0);
    s.resetMain();
    run(s, 1);
    expect(Math.min(...all(s))).toBeGreaterThan(20);
  });

  it('drops the switch again when there is a real short', () => {
    const { s } = station();
    s.inject({ kind: 'wiring_fault', where: 'main' });
    s.resetMain();
    run(s, 1);
    expect(s.main.up).toBe(false);
    expect(Math.max(...all(s))).toBe(0);
  });

  it('loses only one row when a row switch drops or a phase goes missing', () => {
    for (const fault of [{ kind: 'row_trip', row: 'Y' }, { kind: 'phase_loss', row: 'Y' }] as const) {
      const { s } = station();
      s.inject(fault);
      run(s, 1);
      expect(amps(s, 'Y3')).toBe(0);
      expect(amps(s, 'R3')).toBeGreaterThan(20);
      expect(amps(s, 'B3')).toBeGreaterThan(20);
    }
  });

  it('moves the fault with a locked battery, and leaves it behind with a dead charger', () => {
    const locked = station().s;
    locked.inject({ kind: 'battery_locked', dock: 'Y4' });
    locked.exchange('Y4', 'R2');
    run(locked, 1);
    expect(amps(locked, 'Y4')).toBeGreaterThan(20);
    expect(amps(locked, 'R2')).toBe(0);

    const dead = station().s;
    dead.inject({ kind: 'charger_dead', dock: 'Y4' });
    dead.exchange('Y4', 'R2');
    run(dead, 1);
    expect(amps(dead, 'Y4')).toBe(0);
    expect(amps(dead, 'R2')).toBeGreaterThan(20);
  });

  it('clears a stuck charger with a restart, but not a dead one', () => {
    const { s } = station();
    s.inject({ kind: 'charger_hung', dock: 'R1' });
    s.inject({ kind: 'charger_dead', dock: 'R2' });
    run(s, 1);
    expect(amps(s, 'R1')).toBe(0);
    s.restartCharger('R1');
    s.restartCharger('R2');
    run(s, 1);
    expect(amps(s, 'R1')).toBeGreaterThan(20);
    expect(amps(s, 'R2')).toBe(0);
  });

  it('makes current come and go with a loose plug until it is pushed in', () => {
    const { s } = station();
    s.inject({ kind: 'loose_plug', dock: 'B2' });
    const seen: number[] = [];
    for (let i = 0; i < 24; i++) {
      s.tick(30);
      seen.push(amps(s, 'B2'));
    }
    expect(seen.filter((a) => a === 0).length).toBeGreaterThan(3);
    expect(seen.filter((a) => a > 20).length).toBeGreaterThan(3);
    s.replug('B2');
    run(s, 5);
    expect(amps(s, 'B2')).toBeGreaterThan(20);
  });

  it('slows a covered charger once it heats up, and recovers it after cooling', () => {
    const { s } = station();
    s.inject({ kind: 'charger_hot', dock: 'B5' });
    s.docks.B5!.battery!.soc = 0.1;
    run(s, 30);
    expect(amps(s, 'B5')).toBeGreaterThan(1);
    expect(amps(s, 'B5')).toBeLessThan(15);
    s.clearVents('B5');
    run(s, 12);
    expect(amps(s, 'B5')).toBeGreaterThan(20);
  });

  it('weakens every charger on low voltage without killing them', () => {
    const { s, feeder } = station();
    feeder.volts = 165;
    run(s, 1);
    for (const a of all(s)) {
      expect(a).toBeGreaterThan(3);
      expect(a).toBeLessThan(16);
    }
  });

  it('hears nothing from a silent tracker even though the battery is charging', () => {
    const { s } = station();
    s.inject({ kind: 'tracker_silent', dock: 'R6' });
    run(s, 1);
    expect(amps(s, 'R6')).toBeGreaterThan(20);
    expect(s.samples(0).some((x) => x.dock === 'R6')).toBe(false);
  });

  it('keeps hearing from batteries during a power cut, because they power themselves', () => {
    const { s, feeder } = station();
    feeder.cut();
    run(s, 1);
    expect(s.samples(0).length).toBeGreaterThan(20);
  });

  it('serves a driver with two ready batteries, and turns them away with fewer', () => {
    const { s } = station();
    s.docks.R1!.battery!.soc = 0.95;
    expect(s.serve(0)).toBe(false);
    s.docks.R2!.battery!.soc = 0.97;
    expect(s.serve(0)).toBe(true);
    expect(s.docks.R1!.battery!.soc).toBeLessThan(0.4);
    expect(s.docks.R2!.battery!.soc).toBeLessThan(0.4);
  });

  it('does not hand a held battery to a driver it was not kept for', () => {
    const { s } = station();
    s.docks.R1!.battery!.soc = 0.95;
    s.docks.R2!.battery!.soc = 0.97;
    s.held = 2;
    expect(s.serve(0)).toBe(false);
    expect(s.serve(2)).toBe(true);
    expect(s.held).toBe(0);
  });
});
