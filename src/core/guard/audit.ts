import type { StepTarget } from '../catalog/steps.ts';
import type { Entry } from '../case/types.ts';
import type { Seconds, StepId } from '../types.ts';
import type { RuleId } from './safety.ts';

/**
 * Reads the permanent record afterwards and checks that every safety rule was kept. It shares
 * no code with the guard on purpose: a mistake in one should not hide in the other.
 */
export interface Violation {
  rule: RuleId;
  t: Seconds;
  stationId: string;
  caseId: string;
  what: string;
}

interface StationView {
  clearAt: Seconds;
  danger: boolean;
  resets: { t: Seconds; key: string }[];
}

interface CaseView {
  switchSeenDown: Set<string>;
  passedAt: Seconds;
  changedAt: Seconds;
}

const HOUR = 3600;

export function audit(record: readonly Entry[]): Violation[] {
  const stations = new Map<string, StationView>();
  const cases = new Map<string, CaseView>();
  const found: Violation[] = [];

  for (const { stationId, caseId, event: e } of record) {
    const s = getOr(stations, stationId, () => ({ clearAt: -Infinity, danger: false, resets: [] }));
    const c = getOr(cases, caseId, () => ({ switchSeenDown: new Set<string>(), passedAt: -Infinity, changedAt: -Infinity }));
    const report = (rule: RuleId, what: string) => found.push({ rule, t: e.t, stationId, caseId, what });

    switch (e.type) {
      case 'opened':
        c.changedAt = e.t;
        break;

      case 'asked': {
        if (e.question.kind === 'safety') break;
        if (s.danger) report('danger', 'Asked the partner for something while there was danger.');
        if (e.question.kind !== 'step') break;
        const { step, target } = e.question;
        if (!s.danger && e.t - s.clearAt > 0.75 * HOUR) report('danger_first', `Asked for ${step} without a recent answer about danger.`);
        const key = resetSwitch(step, target);
        if (!key) break;
        if (!c.switchSeenDown.has(step === 'reset_main' ? 'main_switch' : 'row_switch')) report('look_first', `Asked for ${step} before anyone saw that switch down.`);
        if (s.resets.some((r) => r.key === key && e.t - r.t <= 12 * HOUR)) report('one_reset', `Asked to reset the ${key} switch a second time.`);
        s.resets.push({ t: e.t, key });
        break;
      }

      case 'answered':
        if (e.question.kind === 'safety') {
          if (e.outcome === 'clear') s.clearAt = e.t;
        } else if (e.question.kind === 'step') {
          const key = resetSwitch(e.question.step, e.question.target);
          if (e.outcome === 'cannot') s.resets = s.resets.filter((r, i, all) => !(r.key === key && i === all.length - 1));
          else if (e.outcome === 'done') c.changedAt = e.t;
        }
        break;

      case 'evidence':
        if (e.evidence.outcome === 'down') c.switchSeenDown.add(e.evidence.var);
        break;

      case 'technician_done':
        c.changedAt = e.t;
        break;
      case 'test_passed':
        c.passedAt = e.t;
        break;
      case 'test_failed':
      case 'reopened':
        c.passedAt = -Infinity;
        break;
      case 'closed':
        if (e.how === 'fixed' && !(c.passedAt >= c.changedAt)) report('load_test', 'Closed without a load test after the last change.');
        break;

      case 'danger':
        s.danger = true;
        break;
      case 'all_clear':
        s.danger = false;
        s.clearAt = e.t;
        c.changedAt = e.t;
        break;
      default:
    }
  }
  return found;
}

/** Which switch somebody was asked to turn back on, if that is what the step is. */
function resetSwitch(step: StepId, target: StepTarget): string | null {
  if (step === 'reset_main') return 'main';
  if (step === 'reset_row') return `row ${target.row}`;
  return null;
}

function getOr<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let v = map.get(key);
  if (!v) map.set(key, (v = make()));
  return v;
}
