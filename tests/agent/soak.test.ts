import { describe, expect, it } from 'vitest';
import { replay } from '../../src/core/case/state.ts';
import { audit } from '../../src/core/guard/audit.ts';
import { Runtime } from '../../src/core/runtime.ts';
import { storm } from '../../src/core/twin/storm.ts';

/** A whole day in which far more breaks than ever would, all over the city at once. */
describe.each([301, 302])('bad day %i', (seed) => {
  const r = new Runtime({ seed, start: 7 * 3600 });
  const events = storm(r.world, seed);
  while (r.world.t < 22 * 3600) {
    while (events[0] && events[0].at <= r.world.t) events.shift()!.strike(r.world);
    r.step();
  }
  const { cases, record } = r.agent;

  it('breaks no safety rule', () => {
    expect(cases.length).toBeGreaterThan(20);
    expect(audit(record)).toEqual([]);
  });

  it('can rebuild every case from its record', () => {
    for (const c of cases) expect(replay(structuredClone(c.events))).toEqual(c);
  });

  it('keeps its promise to every driver it moved', () => {
    const moved = [...r.world.tally.values()];
    const total = (k: 'moved' | 'movedServed') => moved.reduce((s, x) => s + x[k], 0);
    const onTheRoad = r.world.drivers.filter((d) => d.promised).length;
    expect(total('moved')).toBeGreaterThan(0);
    expect(total('movedServed') + onTheRoad).toBe(total('moved'));
  });

  it('leaves nothing open except visits planned for the next morning', () => {
    const open = cases.filter((c) => !c.closed);
    expect(open.filter((c) => c.visit === null && c.plan?.id !== 'wait_power').map((c) => [c.id, c.phase, c.plan?.id])).toEqual([]);
  });
});
