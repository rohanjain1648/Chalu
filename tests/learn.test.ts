import { describe, expect, it } from 'vitest';
import { apply, openCase } from '../src/core/case/state.ts';
import type { CaseState } from '../src/core/case/types.ts';
import { learn, nothingLearned, priorsFrom, repeatFaults } from '../src/core/learn/experience.ts';
import { Runtime } from '../src/core/runtime.ts';
import { BASE_PRIORS } from '../src/core/think/beliefs.ts';
import type { CauseId, DockId } from '../src/core/types.ts';

const DAY = 86_400;

/** A closed case on one charger. `by`: who found out what it was. */
function closed(cause: CauseId, by: 'technician' | 'nobody', o: { t?: number; dock?: DockId; station?: string } = {}): CaseState {
  const { t = 0, dock = 'Y4', station = 'S1' } = o;
  const problem = { scope: 'dock', dock, pattern: 'dock_dead', affected: [dock] } as const;
  const c = openCase({ t, type: 'opened', id: 'CH-1', stationId: station, problem: { ...problem, affected: [dock] }, priors: BASE_PRIORS, emptyIn: null });
  if (by === 'technician') apply(c, { t: t + 60, type: 'technician_done', work: [{ cause, dock }] });
  apply(c, { t: t + 400, type: 'test_passed', docks: [dock], stillBad: [] });
  apply(c, { t: t + 400, type: 'closed', cause, how: 'fixed' });
  return c;
}

describe('learning from confirmed repairs', () => {
  it('starts from the catalogue', () => {
    const p = priorsFrom(nothingLearned());
    for (const c of Object.keys(p) as CauseId[]) expect(p[c]).toBeCloseTo(BASE_PRIORS[c], 10);
  });

  it('hardly moves on one case, and follows the evidence after many', () => {
    const l = nothingLearned();
    learn(l, closed('loose_plug', 'technician'));
    expect(priorsFrom(l).loose_plug - BASE_PRIORS.loose_plug).toBeLessThan(0.01);
    for (let i = 0; i < 200; i++) learn(l, closed('loose_plug', 'technician'));
    expect(priorsFrom(l).loose_plug).toBeGreaterThan(0.6);
    expect(Object.values(priorsFrom(l)).reduce((a, b) => a + b)).toBeCloseTo(1, 10);
  });

  it('does not learn from a guess that nobody confirmed', () => {
    const l = nothingLearned();
    for (let i = 0; i < 50; i++) learn(l, closed('charger_dead', 'nobody'));
    expect(priorsFrom(l).charger_dead).toBeCloseTo(BASE_PRIORS.charger_dead, 10);
  });

  it('survives being saved and loaded', () => {
    const l = nothingLearned();
    learn(l, closed('charger_dead', 'technician'));
    expect(priorsFrom(JSON.parse(JSON.stringify(l)))).toEqual(priorsFrom(l));
  });

  it('points out a charger that keeps failing, but not one that met a bad battery', () => {
    const l = nothingLearned();
    for (const d of [1, 4, 9]) learn(l, closed('charger_hung', 'technician', { t: d * DAY }));
    for (const d of [1, 4, 9]) learn(l, closed('battery_locked', 'technician', { t: d * DAY, dock: 'B2' }));
    learn(l, closed('charger_hung', 'technician', { t: 9 * DAY, dock: 'R1' }));
    expect(repeatFaults(l, 10 * DAY)).toEqual([{ stationId: 'S1', dock: 'Y4', times: 3 }]);
    expect(repeatFaults(l, 40 * DAY), 'old faults are forgotten').toEqual([]);
  });

  it('happens by itself while the agent works', () => {
    const r = new Runtime({ seed: 3, partner: { mistakes: 0 } });
    const dock = r.world.busyDock('LXN');
    r.world.break('LXN', { kind: 'charger_hung', dock });
    r.run(90);
    expect(r.agent.cases[0]!.closed?.cause).toBe('charger_hung');
    expect(priorsFrom(r.learned).charger_hung).toBeGreaterThan(BASE_PRIORS.charger_hung);
  });
});
