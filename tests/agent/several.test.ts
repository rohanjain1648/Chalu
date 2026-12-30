import { describe, expect, it } from 'vitest';
import { asked, at, make, of, settle } from './helpers.ts';

describe('more than one thing at a time', () => {
  it('brings the station back first, then deals with the charger that stayed dead', () => {
    const r = make(11);
    r.run(5);
    r.world.break('LXN', { kind: 'charger_dead', dock: 'Y4' });
    r.world.twin('LXN').docks.Y4!.battery!.soc = 0.3;
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(60);
    const [station, charger] = at(r);
    expect(station!.problem.scope).toBe('station');
    expect(station!.closed?.cause).toBe('main_trip');
    expect(charger!.problem).toMatchObject({ scope: 'dock', dock: 'Y4' });
    // One charger out of 24 is not worth a special trip.
    expect(charger!.visit?.when).toBe('planned');
  });

  it('is not fooled by a second fault during the load test', () => {
    const r = make(12);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    for (let i = 0; i < 120 && at(r)[0]?.phase !== 'testing'; i++) r.step();
    expect(at(r)[0]!.phase).toBe('testing');
    r.world.break('LXN', { kind: 'supply_cut' });
    r.run(6);
    expect(at(r)[0]!.closed).toBeNull();
    settle(r, 6 * 60);
    expect(at(r)).toHaveLength(1);
    expect(r.world.twin('LXN').meterCut).toBe(false);
    // The switch had stayed up. Asking took a minute, assuming would have cost a visit.
    expect(at(r)[0]!.closed?.cause).toBe('supply_cut');
    expect(of(at(r)[0]!, 'technician_booked')).toHaveLength(0);
  });

  it('opens the case again when a repair does not last', () => {
    const r = make(13);
    r.run(5);
    const dock = r.world.busyDock('LXN');
    r.world.break('LXN', { kind: 'charger_hung', dock });
    settle(r, 120);
    expect(at(r)[0]!.closed).not.toBeNull();
    r.world.twin('LXN').docks[dock]!.battery!.soc = 0.3;
    r.world.break('LXN', { kind: 'charger_dead', dock });
    r.run(8);
    expect(at(r)).toHaveLength(1);
    expect(at(r)[0]!.reopened).toBe(1);
    expect(at(r)[0]!.closed).toBeNull();
  });

  it('looks again when a problem comes back, instead of trusting what it saw the first time', () => {
    for (const seed of [1, 2, 3]) {
      const r = make(seed);
      r.run(5);
      r.world.break('LXN', { kind: 'supply_cut' });
      settle(r, 120);
      const [c] = at(r);
      expect(c!.closed?.cause, `seed ${seed}`).toBe('supply_cut');
      const before = c!.events.length;
      r.run(10);
      r.world.break('LXN', { kind: 'unlisted' });
      r.run(30);
      expect(c!.reopened, `seed ${seed}`).toBe(1);
      const later = asked({ ...c!, events: c!.events.slice(before) });
      // The meter was empty an hour ago. It was paid since then, so what does it say now?
      expect(later, `seed ${seed}`).toContain('meter');
      expect(later, `seed ${seed}`).not.toContain('recharge_meter');
      expect(c!.visit?.when, `seed ${seed}`).toBe('now');
    }
  });

  it('names the new reason when a station stops again after a repair', () => {
    const r = make(1);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    settle(r, 6 * 60);
    const [c] = at(r);
    expect(c!.closed?.cause).toBe('wiring_fault');
    r.run(20);
    r.world.break('LXN', { kind: 'supply_cut' });
    r.run(4);
    settle(r, 120);
    expect(at(r)).toHaveLength(1);
    expect(c!.reopened).toBe(1);
    expect(c!.closed?.cause).toBe('supply_cut');
  });

  it('does not fail the test of one charger because the whole station went dark', () => {
    let seen = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = make(seed);
      r.run(5);
      const dock = r.world.busyDock('LXN');
      r.world.break('LXN', { kind: 'charger_hung', dock });
      for (let i = 0; i < 80 && at(r)[0]?.phase !== 'testing'; i++) r.step();
      if (at(r)[0]?.phase !== 'testing') continue;
      seen++;
      r.step();
      r.world.break('LXN', { kind: 'main_trip' });
      settle(r, 120);
      const [one] = at(r);
      expect(of(one!, 'test_failed'), `seed ${seed}`).toEqual([]);
      expect(one!.closed?.cause, `seed ${seed}`).toBe('charger_hung');
    }
    expect(seen).toBeGreaterThan(2);
  });

  it('reads the meter again when paying did not bring the power back', () => {
    const r = make(2);
    r.run(5);
    r.world.break('LXN', { kind: 'supply_cut' });
    r.world.break('LXN', { kind: 'unlisted' });
    settle(r, 300);
    const [c] = at(r);
    expect(asked(c!).filter((s) => s === 'recharge_meter')).toHaveLength(1);
    expect(asked(c!).filter((s) => s === 'meter')).toHaveLength(2);
    // A dark station does not wait for the afternoon round.
    expect(of(c!, 'technician_booked')[0]?.when).toBe('now');
    expect(c!.closed?.cause).toBe('other');
  });

  it('keeps the technician on site when the load test fails after the repair', () => {
    let seen = 0;
    for (let seed = 1; seed < 60 && !seen; seed++) {
      const r = make(seed);
      r.run(5);
      r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
      settle(r, 6 * 60);
      if (!r.world.diary.some((d) => d.what === 'technician_botched')) continue;
      seen++;
      const [c] = at(r);
      expect(of(c!, 'test_failed').length).toBeGreaterThan(0);
      expect(of(c!, 'technician_done').length).toBe(2);
      expect(c!.closed).not.toBeNull();
      expect(r.world.faultsAt(r.world.twin('LXN'))).toEqual([]);
    }
    expect(seen).toBe(1);
  });
});
