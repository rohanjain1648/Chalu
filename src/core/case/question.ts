import { DANGER_QUESTION, STEPS, type Answer } from '../catalog/steps.ts';
import { say } from '../language/phrases.ts';
import type { Text } from '../types.ts';
import type { Question } from './types.ts';

export function textOf(q: Question): Text {
  if (q.kind === 'safety') return DANGER_QUESTION.ask;
  if (q.kind === 'switch_after_reset') return say.switchAfterReset();
  const text = STEPS[q.step].ask(q.target);
  return q.again ? say.lookAgain(text) : text;
}

export function buttonsFor(q: Question): readonly Answer[] {
  if (q.kind === 'safety') return DANGER_QUESTION.answers;
  if (q.kind === 'switch_after_reset') return STEPS.main_switch.answers;
  return STEPS[q.step].answers;
}
