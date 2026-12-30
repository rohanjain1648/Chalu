import { describe, expect, it } from 'vitest';
import type { Runtime } from '../../src/core/runtime.ts';
import { asked, at, make, of, settle } from './helpers.ts';

describe('with a technician on site', () => {
  /** A partner who gets every answer wrong, so that somebody has to come. */
  const misread = (r: Runtime) => {
    for (let i = 0; i < 40 && !at(r)[0]?.visit; i++) {
      r.step();
      const q = r.agent.question('LXN');
      if (q?.kind === 'safety') r.answer('LXN', 'clear');
      else if (q?.kind === 'step') r.answer('LXN', { lights: 'on', meter: 'normal', main_switch: 'up' }[q.step as string] ?? 'cannot');
    }
  };

  it('never books a second technician for a case that already has one coming', () => {
    let booked = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = make(seed, { bluffs: true });
      r.run(6);
      r.world.break('LXN', { kind: 'loose_plug', dock: r.world.busyDock('LXN') });
      for (let i = 0; i < 5 * 120; i++) {
        r.step();
        const jobs = r.world.technicianList.flatMap((t) => [...t.queue, ...(t.job && t.job.doneAt === null ? [t.job] : [])]).filter((j) => j.stationId === 'LXN');
        expect(jobs.length, `seed ${seed}, minute ${i / 2}`).toBeLessThanOrEqual(1);
        booked = Math.max(booked, jobs.length);
      }
    }
    expect(booked).toBe(1);
  });

  it('learns from what they find, even when there is nothing for them to repair', () => {
    const r = make(17, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'supply_cut' });
    misread(r);
    const [c] = at(r);
    expect(c!.visit?.when).toBe('now');
    for (let i = 0; i < 400 && !of(c!, 'technician_done').length; i++) r.step();
    expect(of(c!, 'technician_done')[0]!.work).toEqual([{ cause: 'supply_cut' }]);
    r.step();
    expect(r.agent.question('LXN')).toMatchObject({ kind: 'step', step: 'recharge_meter' });
    expect(r.world.technicianList.every((t) => t.job === null), 'free for the next job').toBe(true);
    r.answer('LXN', 'done');
    settle(r, 90);
    expect(c!.closed?.cause).toBe('supply_cut');
  });

  it('chases a technician who does not turn up, and sends someone else', () => {
    const r = make(20);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    for (let i = 0; i < 100 && !at(r)[0]?.visit; i++) r.step();
    const [c] = at(r);
    const first = c!.visit!.visit.technicianId;
    r.world.technicianList.find((t) => t.id === first)!.lost = true;
    settle(r, 6 * 60);
    expect(of(c!, 'technician_late')).toHaveLength(1);
    expect(of(c!, 'technician_booked').map((e) => e.visit.technicianId)).toEqual([first, expect.not.stringMatching(first)]);
    expect(c!.closed?.cause).toBe('wiring_fault');
  });

  it('gives the station a moment to come back after a repair before asking about a part of it', () => {
    for (const seed of [1, 2, 3]) {
      const r = make(seed);
      r.run(5);
      r.world.phaseCut('North 1', 'Y', 20);
      r.run(6);
      const [row] = at(r);
      expect(row!.plan?.id, `seed ${seed}`).toBe('wait_power');
      r.world.break('LXN', { kind: 'unlisted' });
      for (let i = 0; i < 800 && !of(at(r)[1] ?? row!, 'technician_done').length; i++) r.step();
      expect(at(r)[1]!.problem.scope, `seed ${seed}`).toBe('station');
      row!.plan!.until = r.world.t - 1; // the wait for the missing phase ran out in the meantime
      const before = asked(row!);
      settle(r, 60);
      expect(asked(row!), `seed ${seed}`).toEqual(before);
      expect(row!.closed, `seed ${seed}`).not.toBeNull();
    }
  });

  it('does not hold the technician responsible when the area loses power during the test', () => {
    const r = make(1);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    for (let i = 0; i < 800 && at(r)[0]?.test?.why !== 'technician'; i++) r.step();
    r.run(3);
    r.world.areaCut('North 1', 45);
    r.run(6);
    const [c] = at(r);
    expect(c!.plan?.id).toBe('wait_power');
    expect(c!.visit).toBeNull();
    expect(r.world.technicianList.every((t) => t.job === null), 'free for the next job').toBe(true);
    settle(r, 90);
    expect(of(c!, 'technician_done')).toHaveLength(1);
    expect(c!.closed?.cause).toBe('wiring_fault');
  });

  it('asks the technician who is already there to look at a new problem as well', () => {
    for (const seed of [1, 2, 3]) {
      const r = make(seed);
      r.run(5);
      const dock = r.world.busyDock('LXN');
      r.world.break('LXN', { kind: 'charger_dead', dock });
      for (let i = 0; i < 2000 && at(r)[0]?.visit?.arrivedAt == null; i++) r.step();
      r.world.break('LXN', { kind: 'unlisted' });
      r.run(4);
      settle(r, 6 * 60);
      expect(at(r).map((c) => c.closed?.cause), `seed ${seed}`).toEqual(['charger_dead', 'other']);
      const { trips, stops } = r.world.tally.get('LXN')!;
      expect(trips + stops, `seed ${seed}`).toBe(1);
    }
  });

  it('does not credit a row with the repair of the whole station', () => {
    let seen = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = make(seed);
      r.run(5);
      r.world.break('LXN', { kind: 'phase_loss', row: 'B' });
      for (let i = 0; i < 100 && !at(r)[0]?.visit; i++) r.step();
      const [row] = at(r);
      if (!row?.visit) continue;
      r.world.break('LXN', { kind: 'unlisted' });
      r.run(3);
      r.world.twin('LXN').phaseBack('B'); // by itself, while nobody can see it
      settle(r, 6 * 60);
      // Sometimes the technician was due anyway, or the row's own case grew to the size of the station.
      const [, station] = at(r);
      if (!station || !of(row, 'technician_done').length) continue;
      seen++;
      expect(station.closed?.cause, `seed ${seed}`).toBe('other');
      expect(row.closed?.cause, `seed ${seed}`).toBe('phase_loss');
    }
    expect(seen).toBeGreaterThan(3);
  });

  it('settles a fault that is in no catalogue', () => {
    const r = make(18);
    r.run(5);
    r.world.break('LXN', { kind: 'unlisted' });
    settle(r, 6 * 60);
    expect(at(r)[0]!.closed?.cause).toBe('other');
    expect(r.world.faultsAt(r.world.twin('LXN'))).toEqual([]);
  });

  it('calls a person after two repairs that did not hold', () => {
    const r = make(19);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    const done = () => r.world.diary.filter((d) => d.what.startsWith('technician_')).length;
    for (let i = 0, n = 0; i < 600 && at(r)[0]?.phase !== 'human'; i++) {
      r.step();
      if (done() > n) r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
      n = done();
    }
    const [c] = at(r);
    expect(c!.phase).toBe('human');
    expect(of(c!, 'technician_done')).toHaveLength(2);
    expect(of(c!, 'handed_over').map((e) => e.why)).toEqual(['stuck']);
    // The technician stays until it works, and the case still closes only on a load test.
    settle(r, 6 * 60);
    expect(c!.closed).not.toBeNull();
    expect(of(c!, 'test_passed')).toHaveLength(1);
  });
});
