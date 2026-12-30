import { CHECK_IDS, STEPS, type StepTarget } from '../catalog/steps.ts';
import type { CheckId, DockId, EvidenceVar, Row, Scope, Seconds, StepId } from '../types.ts';

/**
 * Stands between every decision and the outside world. It trusts nobody: not the planner, not
 * the language model, not the partner's word that a repair worked. Plain rules, no learning.
 * docs/SAFETY.md explains each one.
 */
export type RuleId =
  | 'unknown_step'
  | 'danger'
  | 'danger_first'
  | 'refused'
  | 'bad_target'
  | 'look_first'
  | 'one_reset'
  | 'load_test';

export type Verdict = { ok: true } | { ok: false; rule: RuleId; why: string };

export type SafetyAnswer = { answer: 'clear' | 'danger'; t: Seconds } | null;

export interface GuardState {
  now: Seconds;
  docks: readonly DockId[];
  scope: Scope;
  safety: SafetyAnswer;
  /** A battery is very hot, or heating up by itself. */
  hotBattery: boolean;
  /** Resets already made, by switch. Survives the reopening of a case. */
  resets: Partial<Record<'main' | Row, number>>;
  seen: ReadonlyMap<EvidenceVar, string>;
  refused: ReadonlySet<StepId>;
  /** Chargers that are not healthy, so not fit to help in an exchange test. */
  bad: ReadonlySet<DockId>;
}

/** The danger question is asked again when the answer is older than this. */
const CLEAR_FOR_SEC = 45 * 60;
const OK: Verdict = { ok: true };
const no = (rule: RuleId, why: string): Verdict => ({ ok: false, rule, why });

export function dangerFrom(safety: SafetyAnswer, hotBattery: boolean): 'partner_report' | 'hot_battery' | null {
  if (safety?.answer === 'danger') return 'partner_report';
  return hotBattery ? 'hot_battery' : null;
}

export const isSafetyFresh = (safety: SafetyAnswer, now: Seconds): boolean =>
  safety?.answer === 'clear' && now - safety.t <= CLEAR_FOR_SEC;

/** May this step be asked of the partner right now? */
export function checkStep(stepId: string, target: StepTarget, s: GuardState): Verdict {
  if (!Object.hasOwn(STEPS, stepId)) return no('unknown_step', 'Not on the list of safe steps.');
  const step = STEPS[stepId as StepId];

  if (dangerFrom(s.safety, s.hotBattery)) return no('danger', 'There may be danger at the station. Nobody goes near it.');
  if (!isSafetyFresh(s.safety, s.now)) return no('danger_first', 'Ask about smoke, water, heat and smell first.');
  if (s.refused.has(step.id)) return no('refused', 'The partner has said they cannot do this.');

  const bad = targetProblem(step.id, step.scopes, target, s);
  if (bad) return no('bad_target', bad);
  if (step.needs && s.seen.get(step.needs.step) !== step.needs.outcome) {
    return no('look_first', step.id === 'recharge_meter' ? 'Nobody has read the meter.' : 'Nobody has seen this switch down.');
  }
  const turn = switchOf(step.id, target);
  if (turn && (s.resets[turn] ?? 0) >= 1) {
    return no('one_reset', 'This switch was already reset once. If it dropped again there is a real fault behind it.');
  }
  return OK;
}

function targetProblem(id: StepId, scopes: readonly Scope[], t: StepTarget, s: GuardState): string | null {
  if (scopes.length && !scopes.includes(s.scope)) return 'This step does not fit the size of the problem.';
  const needsDock = (s.scope === 'dock' && scopes.includes('dock')) || id === 'set_aside' || id === 'low_battery';
  if (needsDock && (!t.dock || !s.docks.includes(t.dock))) return 'No such charger at this station.';
  if (scopes.includes('row') && !t.row) return 'Which row?';
  if (id === 'swap_test') {
    if (!t.donor || !s.docks.includes(t.donor)) return 'An exchange needs a second charger.';
    if (t.donor === t.dock || s.bad.has(t.donor)) return 'The second charger must be a healthy one.';
  }
  return null;
}

/** The switch a step operates, if any. */
export function switchOf(step: StepId, target: StepTarget): 'main' | Row | null {
  if (step === 'reset_main') return 'main';
  return step === 'reset_row' ? (target.row ?? null) : null;
}

/**
 * Checks the planner may consider. Ones that only lack a look at the switch stay in, because
 * the planner can ask for that look first. So do all others while the danger question is still
 * open, because it is always asked before any of them.
 */
export function allowedChecks(target: StepTarget, s: GuardState): CheckId[] {
  const asked: GuardState = s.safety?.answer === 'danger' ? s : { ...s, safety: { answer: 'clear', t: s.now } };
  return CHECK_IDS.filter((id) => {
    const verdict = checkStep(id, target, asked);
    if (verdict.ok) return true;
    if (verdict.rule !== 'look_first') return false;
    const turn = switchOf(id, target);
    return !turn || (s.resets[turn] ?? 0) === 0;
  });
}

/** Nobody's word closes a case. The current has to have come back after the last thing anyone did. */
export function checkClose(c: { passedAt: Seconds | null; lastChange: Seconds }): Verdict {
  if (c.passedAt === null) return no('load_test', 'The chargers have not passed a load test.');
  if (c.passedAt < c.lastChange) return no('load_test', 'Something changed after the load test. Test again.');
  return OK;
}
