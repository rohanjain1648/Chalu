import { describe, expect, it } from 'vitest';
import type { Runtime } from '../../src/core/runtime.ts';
import { at, make } from './helpers.ts';

describe('naming the problem', () => {
  const faults: [string, (r: Runtime) => void][] = [
    ['station', (r) => r.world.break('LXN', { kind: 'main_trip' })],
    ['station', (r) => r.world.areaCut('North 1', 60)],
    ['station', (r) => r.world.lowVoltage('North 1', 60)],
    ['row', (r) => r.world.break('LXN', { kind: 'row_trip', row: 'Y' })],
    ['row', (r) => r.world.phaseCut('North 1', 'B', 60)],
  ];
  it.each(faults)('opens one case for the whole %s, not one per charger', (scope, breakIt) => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = make(seed);
      r.run(6);
      breakIt(r);
      r.run(6);
      expect(at(r).map((c) => c.problem.scope), `seed ${seed}`).toEqual([scope]);
    }
  });
});
