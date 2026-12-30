import { describe, expect, it } from 'vitest';
import { NEAR, asked, at, make, of, onlyHungry, settle } from './helpers.ts';

describe('an area power cut', () => {
  it('is recognised without bothering anyone, and nobody is sent', () => {
    const r = make(7);
    r.run(5);
    r.world.areaCut('North 1', 55);
    r.run(40);
    for (const id of ['LXN', 'SKP', 'NRV']) {
      const [c] = at(r, id);
      expect(c!.plan?.id, id).toBe('wait_power');
      expect(of(c!, 'asked'), id).toHaveLength(0);
      expect(of(c!, 'technician_booked'), id).toHaveLength(0);
    }
    // Stations on other lines are not dragged into it.
    expect(at(r, 'PRV')).toHaveLength(0);
    r.run(40);
    for (const id of ['LXN', 'SKP', 'NRV']) expect(at(r, id)[0]!.closed?.cause, id).toBe('grid_outage');
  });

  it('gives our own power a moment to follow the neighbours before looking for a fault here', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const r = make(seed);
      r.run(5);
      r.world.areaCut('North 1', 50);
      r.run(49);
      r.world.twin('LXN').meterCut = true;
      r.run(2.5);
      r.world.twin('LXN').meterCut = false;
      settle(r, 60);
      const [c] = at(r);
      expect(asked(c!), `seed ${seed}`).toEqual([]);
      expect(c!.closed?.cause, `seed ${seed}`).toBe('grid_outage');
    }
  });

  it('looks for a fault here when the neighbours have power again and we do not', () => {
    const r = make(3);
    r.run(5);
    r.world.areaCut('North 1', 50);
    r.run(49);
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 90);
    const [c] = at(r);
    expect(asked(c!)).toContain('main_switch');
    expect(c!.closed?.cause).toBe('main_trip');
  });

  it('looks again when the power is back next door but not here, because returning power can throw a switch', () => {
    for (const seed of [5, 6, 7]) {
      const r = make(seed);
      for (const id of ['SKP', 'NRV']) onlyHungry(r, id); // nobody next door can tell
      r.world.areaCut('North 1', 60);
      r.run(59);
      const [c] = at(r);
      expect(c!.plan?.id, `seed ${seed}`).toBe('wait_power');
      const before = asked(c!);
      expect(before.length, `seed ${seed}`).toBeGreaterThan(0);
      r.world.break('LXN', { kind: 'main_trip' });
      for (const d of r.world.twin('SKP').dockList()) d.battery!.soc = 0.4;
      settle(r, 60);
      expect(asked(c!).slice(before.length), `seed ${seed}`).toContain('main_switch');
      expect(c!.closed?.cause, `seed ${seed}`).toBe('main_trip');
      expect(of(c!, 'technician_booked'), `seed ${seed}`).toHaveLength(0);
    }
  });

  it('gets a case of its own soon after a repair, because the repair is not to blame', () => {
    const r = make(10);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 90);
    r.run(10);
    r.world.areaCut('North 1', 40);
    r.run(70);
    expect(at(r).map((c) => c.closed?.cause)).toEqual(['main_trip', 'grid_outage']);
    expect(at(r)[0]!.reopened).toBe(0);
  });

  it('moves drivers to stations that still have power', () => {
    const r = make(8);
    r.run(5);
    r.world.areaCut('North 1', 90);
    r.run(60);
    const moves = r.agent.cases.flatMap((c) => c.moves);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((m) => ['PRV', 'GTC', 'PDN'].includes(m.to))).toBe(true);
    r.run(40);
    const t = [...r.world.tally.values()].reduce((s, x) => ({ moved: s.moved + x.moved, ok: s.ok + x.movedServed }), { moved: 0, ok: 0 });
    // A promise to a driver has to be kept. A few may still be on the road.
    const riding = r.world.drivers.filter((d) => d.promised).length;
    expect(t.ok + riding).toBe(t.moved);
  });

  it('never promises the same battery to two drivers', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = make(seed, {}, 12 * 3600);
      r.run(5);
      r.world.areaCut('North 1', 90);
      for (let i = 0; i < 160; i++) {
        r.step();
        for (const id of ['PRV', 'GTC', 'PDN']) {
          const s = r.world.twin(id);
          // Batteries report their charge in tenths of a percent, so 89.96% reads as ready.
          const ready = s.dockList().filter((d) => (d.battery?.soc ?? 0) >= 0.8995).length;
          expect(s.held, `seed ${seed}, ${id}`).toBeLessThanOrEqual(ready);
        }
      }
    }
  });

  it('says so honestly when there is nowhere to send drivers', () => {
    const r = make(9);
    r.run(5);
    for (const f of new Set(NEAR.map((s) => s.feeder))) r.world.areaCut(f, 120);
    r.run(90);
    expect(r.agent.cases.flatMap((c) => c.moves)).toEqual([]);
    expect(r.agent.cases.some((c) => c.stranded > 0)).toBe(true);
  });
});

describe('what a stoppage costs', () => {
  it('counts every charger as lost when the station is dark, not only those with a hungry battery', () => {
    const r = make(21, { mode: 'human' }, 16 * 3600);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(100);
    const [c] = at(r);
    // Close to a third of the day's drivers come between six in the evening and nine in the morning.
    const { demandPerDay } = r.world.twin('LXN').info;
    expect(r.agent.impact(c!).turnedAway(15 * 60)).toBeGreaterThan(0.2 * demandPerDay);
  });

  it('does not leave a dark station for the next morning', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const r = make(seed, {}, 17 * 3600);
      r.run(5);
      r.world.break('LXN', { kind: 'unlisted' });
      settle(r, 4 * 60);
      expect(at(r)[0]!.closed, `seed ${seed}`).not.toBeNull();
    }
  });
});

describe('when the data stops', () => {
  it('opens nothing and closes nothing while it is blind', () => {
    const r = make(14);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    for (let i = 0; i < 120 && at(r)[0]?.phase !== 'testing'; i++) r.step();
    const twin = r.world.twin('LXN');
    for (const d of twin.dockList()) d.battery!.silent = true;
    r.run(30);
    expect(at(r)).toHaveLength(1);
    expect(at(r)[0]!.closed).toBeNull();
    for (const d of twin.dockList()) d.battery!.silent = false;
    r.run(20);
    expect(at(r)[0]!.closed).not.toBeNull();
  });
});
