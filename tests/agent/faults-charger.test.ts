import { describe, expect, it } from 'vitest';
import type { Runtime } from '../../src/core/runtime.ts';
import type { CauseId } from '../../src/core/types.ts';
import { at, make, of, settle } from './helpers.ts';

describe('one fault at a time, on a single charger', () => {
  const faults: [CauseId, (r: Runtime) => void][] = [
    ['charger_dead', (r) => r.world.break('LXN', { kind: 'charger_dead', dock: r.world.busyDock('LXN') })],
    ['charger_hung', (r) => r.world.break('LXN', { kind: 'charger_hung', dock: r.world.busyDock('LXN') })],
    ['charger_hot', (r) => r.world.break('LXN', { kind: 'charger_hot', dock: r.world.busyDock('LXN') })],
    ['loose_plug', (r) => r.world.break('LXN', { kind: 'loose_plug', dock: r.world.busyDock('LXN') })],
    ['battery_locked', (r) => r.world.break('LXN', { kind: 'battery_locked', dock: r.world.busyDock('LXN') })],
    ['tracker_silent', (r) => r.world.break('LXN', { kind: 'tracker_silent', dock: r.world.busyDock('LXN') })],
  ];

  it('does not trust five good minutes from a charger whose current comes and goes', () => {
    // Nobody ever touches the plug, so every "done" is a bluff that the plug may back up for a while.
    let tested = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const r = make(seed, { bluffs: true });
      r.run(6);
      const dock = r.world.busyDock('LXN');
      r.world.break('LXN', { kind: 'loose_plug', dock });
      r.run(180);
      for (const c of at(r)) {
        const flicker = c.events.findIndex((e) => e.type === 'evidence' && e.evidence.var === 'pattern' && e.evidence.outcome === 'dock_flicker');
        if (flicker < 0) continue;
        for (const t of of({ ...c, events: c.events.slice(flicker) }, 'test_started')) {
          expect(t.test.minutes, `seed ${seed}, after ${t.why}`).toBe(15);
          if (t.why === 'step' || t.why === 'technician') tested++;
        }
      }
    }
    expect(tested, 'enough happened for this test to mean something').toBeGreaterThan(3);
  });

  it.each(faults)('finds %s, gets it fixed and proves it', (cause, breakIt) => {
    let right = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = make(seed);
      r.run(6);
      expect(at(r), 'no false alarm before anything broke').toHaveLength(0);
      breakIt(r);
      settle(r, 14 * 60);
      const [c] = at(r);
      expect(c, `seed ${seed}: noticed`).toBeDefined();
      expect(c!.closed, `seed ${seed}: closed`).not.toBeNull();
      // Whatever it was called, the station must really work again.
      const twin = r.world.twin('LXN');
      if (cause !== 'tracker_silent') expect(r.world.faultsAt(twin), `seed ${seed}: really fixed`).toEqual([]);
      expect(of(c!, 'test_passed').length, `seed ${seed}: proven`).toBeGreaterThan(0);
      if (c!.closed!.cause === cause) right++;
    }
    expect(right, 'names the right cause').toBeGreaterThanOrEqual(4);
  });
});
