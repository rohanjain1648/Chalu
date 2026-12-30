import { describe, expect, it } from 'vitest';
import { believe, topCause, whatMattered } from '../src/core/think/beliefs.ts';
import type { Evidence, EvidenceVar, Scope } from '../src/core/types.ts';

const seen = (...facts: [EvidenceVar, string][]): Evidence[] =>
  facts.map(([v, outcome], i) => ({ var: v, outcome, source: 'batteries', t: i }));
const top = (scope: Scope, ...facts: [EvidenceVar, string][]) => topCause(believe(scope, seen(...facts)));

describe('beliefs', () => {
  it('always add up to one and never rule anything out completely', () => {
    const b = believe('station', seen(['pattern', 'all_dead'], ['neighbours', 'dead'], ['lights', 'off'], ['meter', 'blank']));
    expect(Object.values(b).reduce((x, y) => x + y)).toBeCloseTo(1, 9);
    expect(Math.min(...Object.values(b))).toBeGreaterThan(0);
  });

  it('tells an area power cut from a tripped switch by looking at the neighbours', () => {
    expect(top('station', ['pattern', 'all_dead'], ['neighbours', 'dead'])).toMatchObject({ cause: 'grid_outage' });
    expect(top('station', ['pattern', 'all_dead'], ['neighbours', 'fine'])).toMatchObject({ cause: 'main_trip' });
  });

  it('is nearly certain of a power cut when the neighbours are down too', () => {
    expect(top('station', ['pattern', 'all_dead'], ['neighbours', 'dead']).p).toBeGreaterThan(0.95);
  });

  it('does not count the same reading twice', () => {
    const once = believe('dock', seen(['pattern', 'dock_dead']));
    const often = believe('dock', seen(['pattern', 'dock_dead'], ['pattern', 'dock_dead'], ['pattern', 'dock_dead']));
    expect(often).toEqual(once);
  });

  it('lets a newer answer replace an older one', () => {
    const changed = believe('station', seen(['pattern', 'all_dead'], ['main_switch', 'up'], ['main_switch', 'down']));
    expect(changed).toEqual(believe('station', seen(['pattern', 'all_dead'], ['main_switch', 'down'])));
  });

  it('survives one wrong answer from the partner', () => {
    // The partner says the lights are on, but every other sign points to an area power cut.
    expect(top('station', ['pattern', 'all_dead'], ['neighbours', 'dead'], ['lights', 'on']).cause).toBe('grid_outage');
  });

  it('admits it may be something it has no name for when nothing fits', () => {
    const nothingFits = seen(['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'up'], ['lights', 'on'], ['meter', 'normal']);
    expect(believe('station', nothingFits).other).toBeGreaterThan(0.35);
    // But it is not the first thing to think of.
    expect(believe('station', seen(['pattern', 'all_dead'])).other).toBeLessThan(0.05);
  });

  it('switches from "tripped" to "short" when the switch drops again', () => {
    const facts: [EvidenceVar, string][] = [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'down']];
    expect(top('station', ...facts).cause).toBe('main_trip');
    expect(top('station', ...facts, ['reset_main', 'trips_again']).cause).toBe('wiring_fault');
  });

  it('separates a bad battery from a bad charger after the exchange test', () => {
    expect(top('dock', ['pattern', 'dock_dead'], ['swap_test', 'battery_bad']).cause).toBe('battery_locked');
    const charger = believe('dock', seen(['pattern', 'dock_dead'], ['swap_test', 'charger_bad']));
    expect(charger.charger_dead + charger.charger_hung).toBeGreaterThan(0.85);
  });

  it('does not blame the grid for one silent battery', () => {
    const b = believe('dock', seen(['pattern', 'dock_silent']));
    expect(topCause(b).cause).toBe('tracker_silent');
    expect(b.grid_outage).toBeLessThan(0.01);
  });

  it('can say which clue moved it most', () => {
    const facts = seen(['pattern', 'all_dead'], ['neighbours', 'dead'], ['pack_temp', 'normal']);
    const why = whatMattered('station', facts);
    expect(why[0]!.var).toBe('neighbours');
    expect(why[0]!.effect).toBeGreaterThan(0);
    expect(Math.abs(why.find((w) => w.var === 'pack_temp')!.effect)).toBeLessThan(0.1);
  });
});
