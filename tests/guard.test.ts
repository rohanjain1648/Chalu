import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STEPS, STEP_IDS } from '../src/core/catalog/steps.ts';
import { allowedChecks, checkClose, checkStep, dangerFrom, type GuardState } from '../src/core/guard/safety.ts';
import type { CheckId, DockId, EvidenceVar, StepId } from '../src/core/types.ts';

const DOCKS: DockId[] = ['R1', 'R2', 'Y1', 'Y2', 'B1', 'B2'];
const state = (over: Partial<GuardState> = {}): GuardState => ({
  now: 10_000,
  docks: DOCKS,
  scope: 'station',
  safety: { answer: 'clear', t: 9_900 },
  hotBattery: false,
  resets: {},
  seen: new Map<EvidenceVar, string>([['main_switch', 'down'], ['row_switch', 'down']]),
  refused: new Set<StepId>(),
  bad: new Set<DockId>(),
  ...over,
});
const rule = (v: ReturnType<typeof checkStep>) => (v.ok ? 'ok' : v.rule);

describe('safety guard', () => {
  it('lets a safe, known step through', () => {
    expect(rule(checkStep('reset_main', {}, state()))).toBe('ok');
  });

  it('refuses anything that is not in the catalogue', () => {
    for (const made_up of ['open_charger', 'bypass_mcb', 'touch the busbar', '', 'constructor', '__proto__']) {
      expect(rule(checkStep(made_up, {}, state()))).toBe('unknown_step');
    }
  });

  it('asks about danger before anything else, and again when the answer is old', () => {
    expect(rule(checkStep('lights', {}, state({ safety: null })))).toBe('danger_first');
    expect(rule(checkStep('lights', {}, state({ safety: { answer: 'clear', t: 10_000 - 46 * 60 } })))).toBe('danger_first');
  });

  it('stops everything when the partner reports danger or a pack is too hot', () => {
    expect(rule(checkStep('lights', {}, state({ safety: { answer: 'danger', t: 9_990 } })))).toBe('danger');
    expect(rule(checkStep('restart_charger', { dock: 'Y1' }, state({ scope: 'dock', hotBattery: true })))).toBe('danger');
  });

  it('allows one reset of a switch and never a second', () => {
    expect(rule(checkStep('reset_main', {}, state({ resets: { main: 1 } })))).toBe('one_reset');
    expect(rule(checkStep('reset_row', { row: 'Y' }, state({ scope: 'row', resets: { Y: 1 } })))).toBe('one_reset');
    expect(rule(checkStep('reset_row', { row: 'R' }, state({ scope: 'row', resets: { Y: 1 } })))).toBe('ok');
  });

  it('does not touch a switch nobody has looked at', () => {
    expect(rule(checkStep('reset_main', {}, state({ seen: new Map() })))).toBe('look_first');
    expect(rule(checkStep('reset_main', {}, state({ seen: new Map([['main_switch', 'up']]) })))).toBe('look_first');
  });

  it('does not ask for a bill to be paid before someone has read the meter', () => {
    expect(checkStep('recharge_meter', {}, state())).toMatchObject({ ok: false, rule: 'look_first' });
    expect(checkStep('recharge_meter', {}, state({ seen: new Map([['meter', 'cut']]) })).ok).toBe(true);
  });

  it('respects a partner who will not do a step', () => {
    expect(rule(checkStep('replug', { dock: 'Y1' }, state({ scope: 'dock', refused: new Set(['replug']) })))).toBe('refused');
  });

  it('needs a real charger, and a healthy one for the exchange', () => {
    expect(rule(checkStep('replug', {}, state({ scope: 'dock' })))).toBe('bad_target');
    expect(rule(checkStep('replug', { dock: 'Y9' }, state({ scope: 'dock' })))).toBe('bad_target');
    expect(rule(checkStep('swap_test', { dock: 'Y1' }, state({ scope: 'dock' })))).toBe('bad_target');
    expect(rule(checkStep('swap_test', { dock: 'Y1', donor: 'Y1' }, state({ scope: 'dock' })))).toBe('bad_target');
    expect(rule(checkStep('swap_test', { dock: 'Y1', donor: 'R1' }, state({ scope: 'dock', bad: new Set(['R1']) })))).toBe('bad_target');
    expect(rule(checkStep('swap_test', { dock: 'Y1', donor: 'R1' }, state({ scope: 'dock' })))).toBe('ok');
  });

  it('lets the partner count dark chargers whether the problem is one charger or a whole row', () => {
    expect(rule(checkStep('how_many', { row: 'Y' }, state({ scope: 'row' })))).toBe('ok');
    expect(rule(checkStep('how_many', { dock: 'Y1', row: 'Y' }, state({ scope: 'dock' })))).toBe('ok');
    expect(rule(checkStep('how_many', { row: 'Y' }, state({ scope: 'dock' })))).toBe('bad_target');
  });

  it('only closes a case on a load test that passed after the last thing anyone did', () => {
    expect(checkClose({ passedAt: null, lastChange: 100 })).toMatchObject({ ok: false, rule: 'load_test' });
    expect(checkClose({ passedAt: 90, lastChange: 100 })).toMatchObject({ ok: false, rule: 'load_test' });
    expect(checkClose({ passedAt: 120, lastChange: 100 })).toEqual({ ok: true });
  });

  it('knows a danger when it sees one', () => {
    expect(dangerFrom(null, false)).toBeNull();
    expect(dangerFrom(null, true)).toBe('hot_battery');
    expect(dangerFrom({ answer: 'danger', t: 1 }, false)).toBe('partner_report');
  });
});

describe('safety guard, whatever anyone throws at it', () => {
  const anyState = fc.record({
    now: fc.constant(10_000),
    docks: fc.constant(DOCKS),
    scope: fc.constantFrom('station' as const, 'row' as const, 'dock' as const),
    safety: fc.option(fc.record({ answer: fc.constantFrom('clear' as const, 'danger' as const), t: fc.integer({ min: 0, max: 10_000 }) })),
    hotBattery: fc.boolean(),
    resets: fc.dictionary(fc.constantFrom('main', 'R', 'Y', 'B'), fc.integer({ min: 0, max: 3 })),
    seen: fc
      .dictionary(fc.constantFrom('main_switch', 'row_switch'), fc.constantFrom('up', 'down'))
      .map((o) => new Map(Object.entries(o)) as Map<EvidenceVar, string>),
    refused: fc.subarray([...STEP_IDS]).map((a) => new Set(a)),
    bad: fc.subarray(DOCKS).map((a) => new Set(a)),
  }) as fc.Arbitrary<GuardState>;
  const anyStep = fc.oneof(fc.constantFrom<string>(...STEP_IDS), fc.string());
  const anyTarget = fc.record({
    dock: fc.option(fc.constantFrom<DockId>(...DOCKS, 'Y9'), { nil: undefined }),
    row: fc.option(fc.constantFrom('R' as const, 'Y' as const, 'B' as const), { nil: undefined }),
    donor: fc.option(fc.constantFrom<DockId>(...DOCKS), { nil: undefined }),
  });

  it('never lets a step past a danger, a missing check, a second reset or a refusal', () => {
    fc.assert(
      fc.property(anyStep, anyTarget, anyState, (step, target, s) => {
        if (!checkStep(step, target, s).ok) return;
        const known = STEPS[step as StepId];
        expect(known).toBeDefined();
        expect(s.safety?.answer).toBe('clear');
        expect(s.hotBattery).toBe(false);
        expect(s.refused.has(step as StepId)).toBe(false);
        if (step === 'reset_main') expect(s.resets.main ?? 0).toBe(0);
        if (step === 'reset_row') expect(s.resets[target.row!] ?? 0).toBe(0);
        if (known!.needs) expect(s.seen.get(known!.needs.step)).toBe(known!.needs.outcome);
      }),
      { numRuns: 5000 },
    );
  });

  it('offers the planner only checks that would pass the guard', () => {
    fc.assert(
      fc.property(anyState, fc.constantFrom<DockId>(...DOCKS), (s, dock) => {
        const target = { dock, row: dock[0] as 'R' | 'Y' | 'B', donor: 'B2' as DockId };
        for (const id of allowedChecks(target, s) satisfies CheckId[]) {
          const verdict = checkStep(id, target, s);
          // A reset may be offered before the switch has been seen: the planner knows it must look first.
          expect(verdict.ok || verdict.rule === 'look_first' || verdict.rule === 'danger_first').toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('considers the same checks before the danger question is answered as after it', () => {
    for (const [scope, target] of [['station', {}], ['row', { row: 'Y' }], ['dock', { dock: 'Y1', donor: 'R1' }]] as const) {
      const after = allowedChecks(target, state({ scope }));
      expect(allowedChecks(target, state({ scope, safety: null }))).toEqual(after);
      expect(allowedChecks(target, state({ scope, safety: { answer: 'clear', t: 0 } }))).toEqual(after);
      expect(allowedChecks(target, state({ scope, safety: { answer: 'danger', t: 9_900 } }))).toEqual([]);
      expect(allowedChecks(target, state({ scope, safety: null, hotBattery: true }))).toEqual([]);
    }
  });
});

describe('the words themselves', () => {
  const forbidden = /\b(open|unscrew|remove the cover|wire|busbar|bypass|tape|screwdriver)\b/i;
  it('never tell a partner to open anything or touch a wire', () => {
    for (const id of STEP_IDS) {
      const { en } = STEPS[id].ask({ dock: 'Y4', row: 'Y', donor: 'R1' });
      const risky = en.replace(/do not open[^.]*\./gi, '');
      expect(risky, id).not.toMatch(forbidden);
    }
  });

  it('switch a charger off before anyone handles its plug or battery', () => {
    for (const id of ['swap_test', 'replug', 'set_aside'] as const) {
      const { en, hi } = STEPS[id].ask({ dock: 'Y4', donor: 'R1' });
      expect(en.toLowerCase().indexOf('switch off')).toBeGreaterThanOrEqual(0);
      expect(en.toLowerCase().indexOf('switch off')).toBeLessThan(en.search(/plug|take that battery|Exchange/));
      expect(hi).toContain('बंद कीजिए');
    }
  });
});
