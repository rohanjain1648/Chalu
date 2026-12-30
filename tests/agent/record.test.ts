import { describe, expect, it } from 'vitest';
import { apply, openCase, replay } from '../../src/core/case/state.ts';
import { BASE_PRIORS } from '../../src/core/think/beliefs.ts';
import type { DockId } from '../../src/core/types.ts';
import { make, of } from './helpers.ts';

describe('the record', () => {
  it('can rebuild every case from its events alone', () => {
    const r = make(15);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'R' });
    r.world.break('GTC', { kind: 'loose_plug', dock: r.world.busyDock('GTC') as DockId });
    r.world.areaCut('East 2', 40);
    r.run(240);
    expect(r.agent.cases.length).toBeGreaterThanOrEqual(3);
    for (const c of r.agent.cases) expect(replay(structuredClone(c.events))).toEqual(c);
  });

  it('includes what the guard refused, so that a rebuilt case does not try it again either', () => {
    const problem = { scope: 'station', pattern: 'all_dead', affected: [] } as const;
    const c = openCase({ t: 0, type: 'opened', id: 'CH-1', stationId: 'LXN', problem: { ...problem, affected: [] }, priors: BASE_PRIORS, emptyIn: null });
    apply(c, { t: 1, type: 'blocked', move: { kind: 'step', step: 'reset_main' }, rule: 'one_reset', why: '' });
    apply(c, { t: 2, type: 'blocked', move: { kind: 'plan', plan: 'recharge_meter' }, rule: 'look_first', why: '' });
    apply(c, { t: 3, type: 'blocked', move: { kind: 'plan', plan: 'no_fault' }, rule: 'load_test', why: '' });
    expect([...c.refused]).toEqual(['reset_main', 'recharge_meter']);
  });

  it('only trusts what people saw until things may have changed', () => {
    const problem = { scope: 'station' as const, pattern: 'all_dead' as const, affected: [] };
    const start = () => {
      const c = openCase({ t: 0, type: 'opened', id: 'CH-1', stationId: 'LXN', problem, priors: BASE_PRIORS, emptyIn: null });
      const seen = { neighbours: 'dead', main_switch: 'up', meter: 'cut', reset_main: 'no_change' } as const;
      for (const [v, outcome] of Object.entries(seen)) {
        apply(c, { t: 1, type: 'evidence', evidence: { var: v as keyof typeof seen, outcome, source: 'partner', t: 1 } });
      }
      return c;
    };
    const known = (c: ReturnType<typeof start>) => c.evidence.map((e) => e.var);
    const paid = start();
    apply(paid, { t: 2, type: 'step_result', step: 'recharge_meter', outcome: 'no_change' });
    expect(known(paid)).toEqual(['neighbours', 'main_switch', 'reset_main']);
    const waited = start();
    apply(waited, { t: 2, type: 'plan_failed', plan: 'wait_power' });
    expect(known(waited)).toEqual(['neighbours', 'reset_main']);
    const again = start();
    apply(again, { t: 2, type: 'reopened' });
    expect(known(again)).toEqual(['reset_main']);
  });

  it('plays out exactly the same way from the same seed', () => {
    const go = () => {
      const r = make(16);
      r.run(5);
      r.world.break('LXN', { kind: 'main_trip' });
      r.run(60);
      return JSON.stringify(r.agent.cases.map((c) => c.events.map(({ ...e }) => ('ms' in e ? { ...e, ms: 0 } : e))));
    };
    expect(go()).toBe(go());
  });
});
