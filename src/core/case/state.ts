import type { CheckId, Seconds, StepId } from '../types.ts';
import { STEPS } from '../catalog/steps.ts';
import type { CaseEvent, CaseState } from './types.ts';

type Opened = Extract<CaseEvent, { type: 'opened' }>;

function start(e: Opened): CaseState {
  return {
    id: e.id, stationId: e.stationId, problem: e.problem, priors: e.priors, openedAt: e.t,
    phase: 'checking', pending: null, evidence: [], tried: [], refused: new Set(), ruledOut: [],
    partnerSilent: false, withHuman: false, plan: null, decision: null, visit: null, work: [], moves: [], stranded: 0,
    test: null, passedAt: null, lastChange: e.t, fixedBy: null, proven: [], closed: null, reopened: 0, events: [e],
  };
}

const kindOf = (name: string) => (Object.hasOwn(STEPS, name) ? STEPS[name as StepId].kind : null);

/** What people saw is only true for a while. These have to be looked at again before anyone acts on them. */
function forget(s: CaseState, stale: (name: string) => boolean): void {
  s.evidence = s.evidence.filter((x) => !stale(x.var));
  s.tried = s.tried.filter((x) => !stale(x.step));
  s.refused = new Set([...s.refused].filter((x) => !stale(x)));
}

/** The only place a case changes. Everything the agent knows about a case follows from its events. */
export function apply(s: CaseState, e: CaseEvent): void {
  s.events.push(e);
  switch (e.type) {
    case 'opened':
      throw new Error('A case is opened once');
    case 'evidence':
      s.evidence.push(e.evidence);
      return;
    case 'refocused':
      s.problem = e.problem;
      return;
    case 'decided':
      s.decision = e;
      return;
    case 'asked':
      // Asking for a low battery is part of the load test, not a new line of enquiry.
      if (!(e.question.kind === 'step' && e.question.step === 'low_battery')) s.phase = 'checking';
      s.pending = { kind: 'ask', question: e.question, askedAt: e.t, reminded: false, unclear: 0 };
      return;
    case 'reminded':
      if (s.pending?.kind === 'ask') s.pending.reminded = true;
      return;
    case 'unclear':
      if (s.pending?.kind === 'ask') s.pending.unclear++;
      return;
    case 'answered': {
      s.pending = null;
      s.partnerSilent = false;
      const q = e.question;
      if (q.kind === 'step') {
        if (e.outcome === 'cannot') s.refused.add(q.step);
        else if (STEPS[q.step].kind === 'do') {
          s.pending = { kind: 'observe', step: q.step, target: q.target, was: q.was, since: e.t, askedTwice: false };
          s.lastChange = e.t;
        }
      }
      return;
    }
    case 'not_done':
      if (s.pending?.kind === 'observe') Object.assign(s.pending, { since: e.t, askedTwice: true });
      return;
    case 'withdrawn':
      s.pending = null;
      return;
    case 'partner_silent':
      s.pending = null;
      s.partnerSilent = true;
      return;
    case 'step_result': {
      s.pending = null;
      const again = STEPS[e.step].kind === 'look' && s.tried.some((x) => x.step === e.step);
      s.tried = s.tried.filter((x) => x.step !== e.step);
      if (STEPS[e.step].scopes.length) s.tried.push({ step: e.step as CheckId, outcome: e.outcome, ...(again && { again }) });
      if (e.step === 'recharge_meter') forget(s, (x) => x === 'meter');
      // A low battery proves a repair. It never is the repair.
      if (e.step === 'low_battery') return;
      if (e.outcome === 'recovers' || e.outcome === 'both_fine') s.fixedBy = e.step;
      else if (s.fixedBy === e.step) s.fixedBy = null;
      return;
    }
    case 'plan':
      s.phase = 'waiting';
      s.plan = { id: e.plan, since: e.t, until: e.until };
      return;
    case 'plan_failed':
      s.phase = 'checking';
      s.plan = null;
      s.ruledOut.push(e.plan);
      // Power that comes back can throw a switch that was up before.
      if (e.plan === 'wait_power') forget(s, (x) => kindOf(x) === 'look');
      return;
    case 'technician_booked':
      s.visit = { when: e.when, visit: e.visit, dueAt: e.t + e.visit.etaMin * 60, arrivedAt: null, doneAt: null };
      return;
    case 'technician_cancelled':
    case 'technician_left':
      s.visit = null;
      return;
    case 'technician_late':
      s.phase = 'checking';
      s.visit = null;
      s.plan = null;
      return;
    case 'technician_arrived':
      if (s.visit) s.visit.arrivedAt = e.t;
      return;
    case 'technician_done':
      if (s.visit) s.visit.doneAt = e.t;
      s.work = e.work;
      s.lastChange = e.t;
      s.fixedBy = null;
      return;
    case 'drivers_moved':
      s.moves.push(...e.moves);
      s.stranded += e.stranded;
      return;
    case 'test_started':
      s.phase = 'testing';
      s.pending = null;
      s.plan = null;
      s.passedAt = null;
      s.test = { spec: e.test, why: e.why, startedAt: e.t };
      return;
    case 'proven':
      if (s.test) s.test.spec = { ...s.test.spec, proven: [...s.test.spec.proven, ...e.docks] };
      return;
    case 'test_passed':
      s.passedAt = e.t;
      s.proven = e.docks;
      return;
    case 'test_failed':
      s.phase = s.withHuman ? 'human' : 'checking';
      s.pending = null;
      s.test = null;
      s.passedAt = null;
      if (s.visit) s.visit.doneAt = null;
      return;
    case 'closed':
      s.phase = 'closed';
      s.pending = null;
      s.closed = { t: e.t, cause: e.cause, how: e.how };
      return;
    case 'reopened':
      // The same thing again, perhaps for a new reason. Only what was tried still counts.
      forget(s, (x) => kindOf(x) !== 'do');
      Object.assign(s, {
        phase: 'checking', closed: null, test: null, plan: null, visit: null, passedAt: null,
        ruledOut: [], partnerSilent: false, work: [], fixedBy: null,
      });
      s.reopened++;
      return;
    case 'danger':
      s.phase = 'danger';
      s.pending = null;
      return;
    case 'handed_over':
      if (e.why === 'stuck') {
        s.phase = 'human';
        s.withHuman = true;
      }
      return;
    case 'all_clear':
      s.phase = 'checking';
      s.withHuman = false;
      s.lastChange = e.t;
      return;
    case 'blocked': {
      const step = e.move.kind === 'step' ? e.move.step : e.move.plan;
      if (kindOf(step)) s.refused.add(step as StepId);
      return;
    }
  }
}

/** Rebuilds a case from its record. What an auditor, or a restarted server, would do. */
export function replay(events: readonly CaseEvent[]): CaseState {
  const [first, ...rest] = events;
  if (first?.type !== 'opened') throw new Error('A case record starts with "opened"');
  const s = start(first);
  for (const e of rest) apply(s, e);
  return s;
}

export const openCase = start;

/** Minutes from the first sign of the fault to the proven fix, or until now. */
export function minutesOpen(s: CaseState, now: Seconds): number {
  return ((s.closed?.t ?? now) - s.openedAt) / 60;
}
