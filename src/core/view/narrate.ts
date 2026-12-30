import { CAUSES } from '../catalog/causes.ts';
import { DANGER_QUESTION, STEPS } from '../catalog/steps.ts';
import type { CaseEvent, Question } from '../case/types.ts';
import { partName } from '../language/phrases.ts';
import type { CheckId } from '../types.ts';
import { answerText, clueText, howLong, listed, lower, many, moveName, problemName } from './words.ts';

/** What kind of thing happened. The screen gives each its own mark. */
export type LineKind = 'sensed' | 'decided' | 'asked' | 'heard' | 'acted' | 'tested' | 'good' | 'guard' | 'danger';
export interface Line {
  kind: LineKind;
  text: string;
}

const line = (kind: LineKind, text: string): Line => ({ kind, text });
/** A few chargers by name, many by number. */
const some = (docks: readonly string[]) => (docks.length > 5 ? many(docks.length, 'charger') : listed(docks));

/** One entry of the permanent record as a sentence. Null for entries that only repeat what another one says. */
export function narrate(e: CaseEvent, partner: string): Line | null {
  switch (e.type) {
    case 'opened':
      // A danger can open a case at a station where every charger works.
      return e.problem.affected.length ? line('sensed', `${problemName(e.problem)}.`) : null;
    case 'evidence': {
      const { var: v, outcome, source } = e.evidence;
      // The pattern is in the opening line, and answers and results get lines of their own.
      if (v === 'pattern' || source === 'partner' || source === 'technician' || outcome === 'clean' || outcome === 'normal') return null;
      return v in STEPS ? null : line('sensed', clueText(v, outcome));
    }
    case 'refocused':
      return line('sensed', e.why === 'battery_moved' ? `The fault moved with the battery, which is on ${e.problem.dock} now.` : `It is bigger than it looked. ${problemName(e.problem)}.`);
    case 'decided':
      if (e.note) return line('decided', `${moveName(e.move)}. ${e.note}`);
      return e.move.kind === 'step' ? null : line('decided', `Decided: ${lower(moveName(e.move))}.`);
    case 'blocked':
      return line('guard', `Stopped by a safety rule. ${e.why}`);
    case 'asked':
      return line('asked', asked(e.question, partner));
    case 'reminded':
      return line('asked', `Reminded ${partner}.`);
    case 'unclear':
      return line('heard', `Did not understand “${e.heard}”. Asked again.`);
    case 'answered':
      return line('heard', `${partner}: ${e.heard ? `“${e.heard}”` : `${answered(e.question, e.outcome)}.`}`);
    case 'not_done':
      return line('sensed', `${partner} said it was done, but the same battery is still there.`);
    case 'withdrawn':
      return line('decided', 'Took the question back. The batteries have answered it.');
    case 'partner_silent':
      return line('heard', `No answer from ${partner}. Carrying on without them.`);
    case 'step_result':
      return STEPS[e.step].kind === 'do' && STEPS[e.step].scopes.length ? line('sensed', clueText(e.step as CheckId, e.outcome)) : null;
    case 'plan':
      return null;
    case 'plan_failed':
      return line('decided', `That did not settle it: ${lower(moveName({ kind: 'plan', plan: e.plan }))}. Looking again.`);
    case 'technician_booked': {
      const { name, etaMin, carry } = e.visit;
      const parts = carry.length ? ` Bringing: ${listed(carry.map((p) => partName(p).en))}.` : '';
      const when = etaMin === 0 ? `${name} is here and takes this on too.` : e.when === 'now' ? `${name} is on the way, ${howLong(etaMin)}.` : `On ${name}’s next round, in ${howLong(etaMin)}.`;
      return line('acted', when + parts);
    }
    case 'technician_cancelled':
      return line('acted', 'The technician is no longer needed.');
    case 'technician_late':
      return line('acted', 'The technician did not turn up. Arranging it again.');
    case 'technician_arrived':
      return line('acted', 'The technician has arrived.');
    case 'technician_done': {
      const found = e.work.map((w) => lower(CAUSES[w.cause].name) + (w.dock ? ` on ${w.dock}` : w.row ? ` in row ${w.row}` : ''));
      return line('acted', found.length ? `The technician found: ${listed(found)}.` : 'The technician found nothing to repair here.');
    }
    case 'technician_left':
      return line('acted', 'The technician may go. There is nothing here to repair.');
    case 'drivers_moved': {
      const lost = e.stranded ? ` No station in reach for ${many(e.stranded, 'driver')}.` : '';
      if (!e.moves.length) return line('acted', lost.trim());
      return line('acted', `Sent ${many(e.moves.length, 'driver')} elsewhere: ${listed(e.moves.map((m) => `${m.driverName} to ${m.toName}`))}.${lost}`);
    }
    case 'test_started':
      return line('tested', `Current is back. Load test: ${many(e.test.minutes, 'minute')} without a break.`);
    case 'proven':
      return line('tested', `${some(e.docks)} passed.`);
    case 'test_passed':
      return e.stillBad.length ? line('tested', `Still no current on ${some(e.stillBad)}.`) : null;
    case 'test_failed':
      return line('tested', `The load test failed on ${e.docks.length ? some(e.docks) : 'every charger'}.`);
    case 'closed':
      if (e.how === 'merged') return line('decided', 'Closed. This was part of a bigger problem.');
      return line('good', `Closed. It was this: ${lower(CAUSES[e.cause].name)}.`);
    case 'reopened':
      return line('sensed', 'It has stopped again, so the case is open again.');
    case 'danger':
      return line('danger', `${dangerText(e, partner)}. Everyone out.`);
    case 'handed_over':
      return line(e.why === 'danger' ? 'danger' : 'acted', e.why === 'danger' ? 'Our team has been called.' : 'Handed over to a person.');
    case 'all_clear':
      return line('good', 'Our team says the station is safe again.');
  }
}

function dangerText(e: Extract<CaseEvent, { type: 'danger' }>, partner: string): string {
  if (e.what === 'partner_report') return `${partner} reports danger${e.heard ? `: “${e.heard}”` : ''}`;
  const temperature = `${Math.round(e.tempC ?? 0)} °C`;
  return e.rising ? `The battery on ${e.dock} takes no current and still gets hotter, ${temperature} by now` : `The battery on ${e.dock} is at ${temperature}`;
}

function asked(q: Question, partner: string): string {
  if (q.kind === 'safety') return `Asked ${partner} about smoke, water, heat and smell first.`;
  if (q.kind === 'switch_after_reset') return `Asked ${partner} if the switch is still up.`;
  const { id, kind, name } = STEPS[q.step];
  if (id === 'low_battery') return `Asked ${partner} for a low battery on ${q.target.dock}, to test the charger.`;
  if (q.again) return `That answer does not fit the rest. Asked ${partner} to look again: ${lower(name)}.`;
  return kind === 'look' ? `Asked ${partner} to look: ${lower(name)}.` : `Asked ${partner}: ${lower(name)}.`;
}

function answered(q: Question, outcome: string): string {
  if (q.kind === 'safety') return DANGER_QUESTION.answers.find((a) => a.outcome === outcome)?.label.en ?? outcome;
  return answerText(q.kind === 'step' ? q.step : 'main_switch', outcome);
}
