import { describe, expect, it } from 'vitest';
import { CAUSE_IDS } from '../src/core/catalog/causes.ts';
import { likelihood, outcomesOf } from '../src/core/catalog/likelihoods.ts';
import { CHECK_IDS, STEPS } from '../src/core/catalog/steps.ts';
import { CONFIG } from '../src/core/config.ts';
import { believe } from '../src/core/think/beliefs.ts';
import { impactOf } from '../src/core/think/impact.ts';
import { decide, type Move, type PlannerInput } from '../src/core/think/planner.ts';
import type { Belief, CheckId, DockId, Evidence, EvidenceVar, Scope } from '../src/core/types.ts';

const DOCKS = ['R', 'Y', 'B'].flatMap((r) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${r}${n}` as DockId));
const NOON = 12 * 3600;

/** A normal station at noon: six batteries ready, the rest spread between 20% and 88%. */
function impact(affected: DockId[], now = NOON) {
  const charging = DOCKS.slice(6).map((dock, i) => ({ dock, soc: 0.2 + (0.68 * i) / 17 }));
  return impactOf({ now, stock: { ready: 6, charging, held: 0 }, affected, demandPerDay: 90 });
}

function situation(scope: Scope, facts: [EvidenceVar, string][], over: Partial<PlannerInput> = {}): PlannerInput {
  const evidence: Evidence[] = facts.map(([v, outcome], i) => ({ var: v, outcome, source: 'batteries', t: i }));
  const used = new Set(facts.map(([v]) => v));
  const affected = scope === 'station' ? DOCKS : scope === 'row' ? DOCKS.filter((d) => d[0] === 'Y') : (['Y4'] as DockId[]);
  return {
    belief: believe(scope, evidence),
    scope,
    steps: CHECK_IDS.filter((s) => STEPS[s].scopes.includes(scope) && !used.has(s)),
    seen: new Map(facts),
    loss: impact(affected).loss,
    technician: { nowIn: 35, plannedIn: 240 },
    powerBackIn: 45,
    ...over,
  };
}
const plan = (...a: Parameters<typeof situation>) => decide(situation(...a));

/** The same three-step lookahead, written to be obvious and not to be fast. */
function stepCostTheLongWay(i: PlannerInput, step: CheckId, depth = 3): number {
  const { minutes } = STEPS[step];
  let cost = CONFIG.money.partnerInterrupted + minutes * CONFIG.money.partnerMinute;
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  for (const outcome of outcomesOf(step)) {
    const p = total(CAUSE_IDS.map((c) => i.belief[c] * likelihood(step, outcome, c, i.scope)));
    if (p < 1e-5) continue;
    // A second answer takes the place of the first.
    const first = i.again?.includes(step) ? i.seen.get(step)! : null;
    const joint = CAUSE_IDS.map((c) => (i.belief[c] * likelihood(step, outcome, c, i.scope)) / (first ? likelihood(step, first, c, i.scope) : 1));
    const later: PlannerInput = {
      ...i,
      belief: Object.fromEntries(CAUSE_IDS.map((c, k) => [c, joint[k]! / total(joint)])) as Belief,
      steps: i.steps.filter((s) => s !== step),
      again: i.again?.filter((s) => s !== step),
      seen: new Map([...i.seen, [step, outcome]]),
      loss: (m) => i.loss(m + minutes),
    };
    const usable = depth === 1 ? [] : [...later.steps, ...(later.again ?? [])].filter((s) => !STEPS[s].needs || later.seen.get(STEPS[s].needs!.step) === STEPS[s].needs!.outcome);
    cost += p * (outcome === 'recovers' || outcome === 'both_fine'
      ? later.loss(0)
      : Math.min(decide({ ...later, steps: [], again: [] }).best.cost, ...usable.map((s) => stepCostTheLongWay(later, s, depth - 1))));
  }
  return cost;
}
const name = (m: Move) => (m.kind === 'step' ? m.step : m.plan);

describe('what a stoppage costs', () => {
  it('is nothing if it lasts no time, and never falls as it gets longer', () => {
    const { loss } = impact(DOCKS);
    expect(loss(0)).toBe(0);
    let before = 0;
    for (let min = 0; min <= 720; min += 7) {
      expect(loss(min)).toBeGreaterThanOrEqual(before);
      before = loss(min);
    }
  });

  it('is far higher for a whole station than for one charger', () => {
    expect(impact(DOCKS).loss(120)).toBeGreaterThan(1500);
    expect(impact(['Y4']).loss(120)).toBeLessThan(120);
  });

  it('is higher at noon than at night', () => {
    expect(impact(DOCKS, NOON).loss(90)).toBeGreaterThan(3 * impact(DOCKS, 2 * 3600).loss(90));
  });

  it('knows when the charged stock will run out', () => {
    const { emptyIn } = impact(DOCKS);
    // Three drivers can be served from six batteries, and about seven an hour come at noon.
    expect(emptyIn).toBeGreaterThan(15);
    expect(emptyIn).toBeLessThan(45);
  });
});

describe('choosing the next move', () => {
  it('waits, and asks the partner nothing, when the whole area is dark', () => {
    expect(name(plan('station', [['pattern', 'all_dead'], ['neighbours', 'dead']]).best.move)).toBe('wait_power');
  });

  it('asks a quick question before sending anyone when only this station is dark', () => {
    const d = plan('station', [['pattern', 'all_dead'], ['neighbours', 'fine']]);
    expect(d.best.move.kind).toBe('step');
    expect(STEPS[(d.best.move as { step: CheckId }).step].kind).toBe('look');
  });

  it('never suggests a reset before someone has seen the switch down', () => {
    const before = plan('station', [['pattern', 'all_dead'], ['neighbours', 'fine']]);
    expect(before.options.map((o) => name(o.move))).not.toContain('reset_main');
    const after = plan('station', [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'down']]);
    expect(name(after.best.move)).toBe('reset_main');
  });

  it('sends a technician now when a short has shut the whole station', () => {
    const d = plan('station', [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'down'], ['reset_main', 'trips_again']]);
    expect(name(d.best.move)).toBe('tech_now');
  });

  it('leaves one dead charger for the next planned visit', () => {
    const d = plan('dock', [['pattern', 'dock_dead'], ['swap_test', 'charger_bad'], ['restart_charger', 'no_change'], ['charger_light', 'off']]);
    expect(name(d.best.move)).toBe('tech_planned');
  });

  it('sets the battery aside when the battery is the problem', () => {
    const d = plan('dock', [['pattern', 'dock_dead'], ['swap_test', 'battery_bad']]);
    expect(name(d.best.move)).toBe('set_aside');
  });

  it('never suggests paying a bill before someone has read the meter', () => {
    const facts: [EvidenceVar, string][] = [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'up'], ['lights', 'off']];
    expect(plan('station', facts).options.map((o) => name(o.move))).not.toContain('recharge_meter');
    expect(plan('station', [...facts, ['meter', 'normal']]).options.map((o) => name(o.move))).not.toContain('recharge_meter');
  });

  it('asks the partner to recharge the meter when the meter says so', () => {
    const d = plan('station', [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'up'], ['meter', 'cut']]);
    expect(name(d.best.move)).toBe('recharge_meter');
  });

  it('does not send anyone for a battery that has only gone quiet', () => {
    const d = plan('dock', [['pattern', 'dock_silent'], ['charger_light', 'on']]);
    expect(name(d.best.move)).toBe('no_fault');
  });

  it('prices every option and lists the cheapest first', () => {
    const { best, options } = plan('row', [['pattern', 'row_dead'], ['neighbours', 'fine']]);
    expect(options[0]).toEqual(best);
    for (let i = 1; i < options.length; i++) expect(options[i]!.cost).toBeGreaterThanOrEqual(options[i - 1]!.cost);
    expect(options.length).toBeGreaterThanOrEqual(4);
    expect(options.every((o) => Number.isFinite(o.cost))).toBe(true);
  });

  it('hands over to a person when no technician can come and nothing is left to try', () => {
    const facts: [EvidenceVar, string][] = [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'down'], ['reset_main', 'trips_again']];
    expect(name(plan('station', facts, { technician: null, steps: [] }).best.move)).toBe('human');
  });

  it('stops waiting for the power company once waiting has been ruled out', () => {
    const facts: [EvidenceVar, string][] = [['pattern', 'row_dead'], ['neighbours', 'fine'], ['row_switch', 'up']];
    expect(name(plan('row', facts, { ruledOut: ['wait_power'] }).best.move)).toBe('tech_now');
  });

  it('asks for a second look when one answer stands in the way of the likely repair', () => {
    // One dead row, neighbours fine, and yet the switch is said to be up. People misread things.
    const row: [EvidenceVar, string][] = [['pattern', 'row_dead'], ['neighbours', 'fine'], ['row_switch', 'up']];
    expect(name(plan('row', row, { again: ['row_switch'] }).best.move)).toBe('row_switch');
    const station: [EvidenceVar, string][] = [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'up'], ['lights', 'on'], ['meter', 'normal']];
    expect(name(plan('station', station, { steps: [], again: ['main_switch', 'meter'] }).best.move)).toBe('main_switch');
  });

  it('does not ask twice when the first answer fits what the batteries show', () => {
    const outage: [EvidenceVar, string][] = [['pattern', 'all_dead'], ['neighbours', 'dead'], ['main_switch', 'up']];
    expect(name(plan('station', outage, { again: ['main_switch'] }).best.move)).toBe('wait_power');
    const phase: [EvidenceVar, string][] = [['pattern', 'row_dead'], ['neighbours', 'phase_dead'], ['row_switch', 'up']];
    expect(name(plan('row', phase, { again: ['row_switch'] }).best.move)).toBe('wait_power');
  });

  it('prices a wrong wait with the time the agent would really wait', () => {
    const belief = Object.fromEntries(CAUSE_IDS.map((c) => [c, c === 'other' ? 1 : 0])) as Belief;
    const wait = (powerBackIn: number) =>
      plan('row', [], { belief, steps: [], loss: (m) => m, powerBackIn }).options.find((o) => name(o.move) === 'wait_power')!.cost;
    expect(wait(45) - wait(20)).toBeCloseTo(25 * CONFIG.timing.patience, 6);
  });

  it('gives every step the price a full three-step lookahead gives it', () => {
    const cases = [
      situation('station', [['pattern', 'all_dead'], ['neighbours', 'fine']], { steps: ['lights', 'meter', 'main_switch', 'reset_main'] }),
      situation('dock', [['pattern', 'dock_dead']], { steps: ['charger_light', 'vents', 'swap_test', 'restart_charger', 'clear_vents'] }),
      situation('row', [['pattern', 'row_dead'], ['neighbours', 'fine'], ['row_switch', 'up']], { again: ['row_switch'] }),
      situation('station', [['pattern', 'all_dead'], ['neighbours', 'fine'], ['main_switch', 'up']], { steps: ['lights', 'reset_main'], again: ['main_switch'] }),
    ];
    for (const i of cases) {
      const steps = decide(i).options.flatMap((o) => (o.move.kind === 'step' ? [{ step: o.move.step, cost: o.cost }] : []));
      expect(steps.length).toBeGreaterThan(0);
      for (const { step, cost } of steps) expect(cost).toBeCloseTo(stepCostTheLongWay(i, step), 6);
    }
  });

  it('does not grow slow as steps are added', () => {
    // The real speed is measured by `npm run bench`. This only catches a search that explodes, on any machine.
    const facts: [EvidenceVar, string][] = [['pattern', 'dock_dead']];
    const times = Array.from({ length: 15 }, () => {
      const start = performance.now();
      plan('dock', facts);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    expect(times[7]).toBeLessThan(150);
  });
});
