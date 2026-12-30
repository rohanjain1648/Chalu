import { CAUSES, CAUSE_IDS } from '../catalog/causes.ts';
import { likelihood, outcomesOf } from '../catalog/likelihoods.ts';
import { STEPS } from '../catalog/steps.ts';
import { CONFIG } from '../config.ts';
import type { Belief, CauseId, CheckId, EvidenceVar, Scope } from '../types.ts';

/**
 * Chooses the next move by expected cost in rupees, looking three steps ahead.
 * Method: decision-theoretic troubleshooting (Heckerman, Breese and Rommelse, 1995).
 */
export type PlanId = 'tech_now' | 'tech_planned' | 'wait_power' | 'recharge_meter' | 'set_aside' | 'no_fault' | 'human';
/** `again`: a second look, because the first answer does not fit the rest. */
export type Move = { kind: 'step'; step: CheckId; again?: true } | { kind: 'plan'; plan: PlanId };

export interface Option {
  move: Move;
  /** Expected total cost of making this move and then playing on as well as possible. */
  cost: number;
}

export interface Decision {
  best: Option;
  /** Every move that was considered, cheapest first. */
  options: Option[];
}

export interface PlannerInput {
  belief: Belief;
  scope: Scope;
  /** Steps the safety guard allows and that have not been tried. */
  steps: readonly CheckId[];
  /** Looks whose first answer is on record in `seen`, and that may be asked once more. */
  again?: readonly CheckId[];
  /** Answers on record, for steps that need an earlier answer. */
  seen: ReadonlyMap<EvidenceVar, string>;
  /** Rupees lost if the fault lasts this many minutes from now. */
  loss: (minutes: number) => number;
  /** Minutes until a technician could be there. Null when nobody can come. */
  technician: { nowIn: number; plannedIn: number } | null;
  /** Expected minutes until an area power cut ends. */
  powerBackIn: number;
  /** Plans that were tried and did not work out. */
  ruledOut?: readonly PlanId[];
}

const { money, timing } = CONFIG;
const DEPTH = 3;
const NEVER = 720;

const PLANS: Record<Scope, readonly PlanId[]> = {
  station: ['tech_now', 'tech_planned', 'wait_power', 'recharge_meter', 'human'],
  row: ['tech_now', 'tech_planned', 'wait_power', 'human'],
  dock: ['tech_now', 'tech_planned', 'set_aside', 'no_fault', 'human'],
};

const partnerTime = (minutes: number) => money.partnerInterrupted + minutes * money.partnerMinute;

export function decide(input: PlannerInput): Decision {
  const { scope, steps, seen, loss, technician } = input;
  const plans = PLANS[scope].filter(
    (p) => (technician || (p !== 'tech_now' && p !== 'tech_planned')) && !input.ruledOut?.includes(p),
  );
  const costs = planCosts(input, plans);

  const again = input.again ?? [];
  const tables = [...steps, ...again].map((id, i) => {
    const { minutes, needs } = STEPS[id];
    // A second answer takes the place of the first, so the first one is taken out of the belief.
    const first = again.includes(id) ? seen.get(id)! : null;
    const outcomes = outcomesOf(id).map((outcome, j) => {
      const given = CAUSE_IDS.map((c) => likelihood(id, outcome, c, scope));
      return {
        outcome,
        code: i * 8 + j + 1,
        fixed: outcome === 'recovers' || outcome === 'both_fine',
        given,
        update: first === null ? given : CAUSE_IDS.map((c, k) => given[k]! / likelihood(id, first, c, scope)),
      };
    });
    return { id, minutes, needs, outcomes, price: partnerTime(minutes) };
  });
  type StepTable = (typeof tables)[number];

  const priced = new Map<number, number>();
  const planCost = (b: readonly number[], t: number, i: number) => dot(b, costs(t)[i]!);

  const stepCost = (b: readonly number[], t: number, depth: number, s: StepTable, left: readonly StepTable[], known: Known): number => {
    const after = t + s.minutes;
    const rest = left.filter((x) => x !== s);
    let cost = s.price;
    for (const o of s.outcomes) {
      const p = dot(b, o.given);
      if (p < 1e-5) continue;
      if (o.fixed) cost += p * loss(after);
      else {
        // The same answers in another order lead to the same place, so each place is priced once.
        const answers = { step: s.id, outcome: o.outcome, code: o.code, before: known };
        const place = placeOf(answers);
        let v = priced.get(place);
        if (v === undefined) priced.set(place, (v = value(updated(b, o.update), after, depth - 1, rest, answers)));
        cost += p * v;
      }
    }
    return cost;
  };

  const allowed = (s: { needs?: StepTable['needs'] }, known: Known) => !s.needs || recall(known, seen, s.needs.step) === s.needs.outcome;
  const planAllowed = (p: PlanId, known: Known) => p !== 'recharge_meter' || allowed(STEPS.recharge_meter, known);

  const value = (b: readonly number[], t: number, depth: number, left: readonly StepTable[], known: Known): number => {
    let best = Infinity;
    for (let i = 0; i < plans.length; i++) if (planAllowed(plans[i]!, known)) best = Math.min(best, planCost(b, t, i));
    if (depth > 0) {
      for (const s of left) if (allowed(s, known)) best = Math.min(best, stepCost(b, t, depth, s, left, known));
    }
    return best;
  };

  const b = CAUSE_IDS.map((c) => input.belief[c]);
  const options: Option[] = [
    ...plans
      .map((plan, i): Option => ({ move: { kind: 'plan', plan }, cost: planCost(b, 0, i) }))
      .filter((o) => o.move.kind !== 'plan' || planAllowed(o.move.plan, null)),
    ...tables
      .filter((s) => allowed(s, null))
      .map((s): Option => ({ move: { kind: 'step', step: s.id, ...(again.includes(s.id) && { again: true as const }) }, cost: stepCost(b, 0, DEPTH, s, tables, null) })),
  ].sort((x, y) => x.cost - y.cost);
  return { best: options[0]!, options };
}

/** Answers imagined so far on one branch of the lookahead. `code` is a number for this answer to this step. */
type Known = { step: CheckId; outcome: string; code: number; before: Known } | null;

/** One number for a set of up to three answers, whatever their order. */
function placeOf(k: NonNullable<Known>): number {
  const [a, b, c] = [k.code, k.before?.code ?? 0, k.before?.before?.code ?? 0];
  const [low, high] = [Math.min(a, b, c), Math.max(a, b, c)];
  return (low * 128 + (a + b + c - low - high)) * 128 + high;
}

function recall(known: Known, seen: ReadonlyMap<EvidenceVar, string>, step: CheckId): string | undefined {
  for (let k = known; k; k = k.before) if (k.step === step) return k.outcome;
  return seen.get(step);
}

function updated(b: readonly number[], by: readonly number[]): number[] {
  const joint = b.map((p, i) => p * by[i]!);
  const total = joint.reduce((x, y) => x + y, 0);
  return joint.map((x) => x / total);
}

function dot(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** Cost of settling on a plan at minute `t`, for each cause that might turn out to be the real one. */
function planCosts(input: PlannerInput, plans: readonly PlanId[]): (t: number) => number[][] {
  const { loss, technician, powerBackIn } = input;

  const visit = (t: number, arrivesIn: number, trip: number, c: CauseId) => trip + loss(t + arrivesIn + CAUSES[c].repairMin);
  const cheapestVisit = (t: number, c: CauseId) =>
    technician
      ? Math.min(visit(t, technician.nowIn, money.technicianNow, c), visit(t, technician.plannedIn, money.technicianPlanned, c))
      : loss(t + NEVER);

  /** What it would cost from here if this is the cause and we act on it. */
  const known = (c: CauseId, t: number): number => {
    switch (c) {
      case 'grid_outage':
        return loss(t + powerBackIn);
      case 'low_voltage': // chargers still work, slowly
        return 0.5 * loss(t + timing.lowVoltageMin);
      case 'phase_loss':
        return loss(t + timing.phaseBackMin);
      case 'supply_cut':
        return partnerTime(10) + loss(t + timing.afterRechargeMin);
      case 'battery_locked':
        return partnerTime(5) + loss(t + 5);
      case 'tracker_silent':
        return 0;
      case 'main_trip':
      case 'row_trip':
        return partnerTime(4) + loss(t + 4);
      case 'charger_hung':
      case 'loose_plug':
        return partnerTime(3) + loss(t + 3);
      case 'charger_hot':
        return partnerTime(13) + loss(t + 13);
      case 'wiring_fault':
      case 'charger_dead':
      case 'other':
        return cheapestVisit(t, c);
    }
  };

  /**
   * After a plan that turns out to be wrong we are not suddenly wiser. The honest price of a
   * wrong guess is the delay plus the visit that settles it, whatever it is.
   */
  const afterWrongGuess = (c: CauseId, t: number): number =>
    CAUSES[c].endedBy === 'power company' ? known(c, t) : cheapestVisit(t, c);

  const price = (plan: PlanId, c: CauseId, t: number): number => {
    const notOurs = CAUSES[c].endedBy === 'power company';
    switch (plan) {
      case 'tech_now':
      case 'tech_planned': {
        const [trip, arrives] = plan === 'tech_now' ? [money.technicianNow, technician!.nowIn] : [money.technicianPlanned, technician!.plannedIn];
        return notOurs || c === 'tracker_silent' ? trip + known(c, t) : visit(t, arrives, trip, c);
      }
      case 'wait_power':
        return notOurs ? known(c, t) : afterWrongGuess(c, t + timing.patience * powerBackIn);
      case 'recharge_meter':
        return c === 'supply_cut' ? known(c, t) : partnerTime(10) + afterWrongGuess(c, t + 20);
      case 'set_aside':
        return c === 'battery_locked' ? known(c, t) : money.batteryPulledForNothing + partnerTime(5) + afterWrongGuess(c, t + 10);
      case 'no_fault':
        return c === 'tracker_silent' ? 0 : money.missedFault + afterWrongGuess(c, t + 240);
      case 'human':
        return money.humanTakesOver + (CAUSES[c].endedBy === 'technician' ? loss(t + 120) : known(c, t + 30));
    }
  };

  // Only a few different times come up in one decision, so each column is worked out once.
  const cache = new Map<number, number[][]>();
  return (t) => {
    let table = cache.get(t);
    if (!table) cache.set(t, (table = plans.map((plan) => CAUSE_IDS.map((c) => price(plan, c, t)))));
    return table;
  };
}
