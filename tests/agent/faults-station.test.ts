import { describe, expect, it } from 'vitest';
import type { Runtime } from '../../src/core/runtime.ts';
import type { CauseId } from '../../src/core/types.ts';
import { at, make, of, settle } from './helpers.ts';

describe('one fault at a time, on a row or a whole station', () => {
  const faults: [CauseId, (r: Runtime) => void][] = [
    ['main_trip', (r) => r.world.break('LXN', { kind: 'main_trip' })],
    ['row_trip', (r) => r.world.break('LXN', { kind: 'row_trip', row: 'Y' })],
    ['supply_cut', (r) => r.world.break('LXN', { kind: 'supply_cut' })],
    ['wiring_fault', (r) => r.world.break('LXN', { kind: 'wiring_fault', where: 'main' })],
    ['wiring_fault', (r) => r.world.break('LXN', { kind: 'wiring_fault', where: 'B' })],
    ['grid_outage', (r) => r.world.areaCut('North 1', 50)],
    ['low_voltage', (r) => r.world.lowVoltage('North 1', 50)],
    ['phase_loss', (r) => r.world.phaseCut('North 1', 'R', 50)],
  ];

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
