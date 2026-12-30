import { describe, expect, it } from 'vitest';
import { audit } from '../../src/core/guard/audit.ts';
import { asked, at, make, of, settle } from './helpers.ts';

describe('safety', () => {
  it('resets a shorted switch once, then leaves it down and sends a technician now', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = make(seed);
      r.run(5);
      r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
      settle(r, 8 * 60);
      const [c] = at(r);
      expect(asked(c!).filter((s) => s === 'reset_main').length).toBeLessThanOrEqual(1);
      expect(c!.visit?.when).toBe('now');
    }
  });

  it('asks about danger before the first instruction', () => {
    const r = make(2);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 120);
    const questions = of(at(r)[0]!, 'asked').map((e) => e.question.kind);
    expect(questions[0]).toBe('safety');
    expect(questions.filter((q) => q === 'safety')).toHaveLength(1);
  });

  it('stops everything when a battery overheats, calls people, and clears the road', () => {
    const r = make(3);
    r.run(5);
    r.world.break('LXN', { kind: 'battery_hot', dock: 'Y4' });
    r.run(20);
    const c = at(r).find((x) => of(x, 'danger').length)!;
    expect(c.phase).toBe('danger');
    const from = c.events.findIndex((e) => e.type === 'danger');
    expect(c.events.slice(from).some((e) => e.type === 'asked')).toBe(false);
    expect(of(c, 'handed_over')[0]?.why).toBe('danger');
    expect(r.world.drivers.filter((d) => d.to === 'LXN')).toHaveLength(0);
  });

  it('recognises a pack that heats up by itself before it is hot, and sends nobody to it', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = make(seed);
      r.run(5);
      const dock = r.world.busyDock('LXN');
      r.world.break('LXN', { kind: 'battery_hot', dock });
      r.run(4);
      const c = at(r).find((x) => of(x, 'danger').length)!;
      expect(of(c, 'danger')[0]).toMatchObject({ what: 'hot_battery', dock, rising: true });
      expect(of(c, 'danger')[0]!.tempC).toBeLessThan(50);
      expect(asked(c)).toEqual([]);
    }
  });

  it('starts again only after a person says it is safe', () => {
    const r = make(3);
    r.run(5);
    r.world.break('LXN', { kind: 'battery_hot', dock: 'Y4' });
    r.run(200);
    const danger = at(r).find((x) => of(x, 'danger').length)!;
    expect(of(danger, 'all_clear')).toHaveLength(1);
    expect(danger.closed).not.toBeNull();
  });

  it('keeps everyone away from a hot battery that stops reporting, until a person says it is safe', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = make(seed);
      r.run(5);
      // Two other cases, one of them waiting for its turn to talk to the partner.
      const first = r.world.busyDock('LXN');
      const second = r.world.twin('LXN').dockList().find((d) => d.amps > 15 && d.id !== first && d.id !== 'Y4')!.id;
      for (const dock of [first, second]) r.world.break('LXN', { kind: 'charger_dead', dock });
      r.world.break('LXN', { kind: 'battery_hot', dock: 'Y4' });
      for (let i = 0; i < 40 && !at(r).some((c) => c.phase === 'danger'); i++) r.step();
      // Burning destroys the tracker, and with it the reading that raised the alarm.
      r.world.twin('LXN').docks.Y4!.battery!.silent = true;
      r.run(120);
      const events = at(r).flatMap((c) => c.events).sort((a, b) => a.t - b.t);
      const danger = events.find((e) => e.type === 'danger')!.t;
      const safe = events.find((e) => e.type === 'all_clear')?.t ?? Infinity;
      expect(events.filter((e) => e.type === 'asked' && e.t > danger && e.t < safe), `seed ${seed}`).toEqual([]);
      expect(audit(r.agent.record), `seed ${seed}`).toEqual([]);
    }
  });

  it('takes the word "smoke" seriously at any moment', () => {
    const r = make(4, { mode: 'human' });
    r.run(5);
    r.say('LXN', 'bhai charger se dhuan aa raha hai');
    expect(at(r)[0]!.phase).toBe('danger');
  });
});
