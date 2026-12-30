import { describe, expect, it } from 'vitest';
import type { CaseEvent, Entry } from '../src/core/case/types.ts';
import { audit } from '../src/core/guard/audit.ts';
import { BASE_PRIORS } from '../src/core/think/beliefs.ts';

const M = 60;
type Undated = CaseEvent extends infer E ? (E extends CaseEvent ? Omit<E, 't'> : never) : never;
const record = (...events: [minute: number, e: Undated][]) =>
  [
    { t: 0, type: 'opened', id: 'CH-1', stationId: 'S1', problem: { scope: 'station', pattern: 'all_dead', affected: [] }, priors: BASE_PRIORS, emptyIn: 20 },
    ...events.map(([m, e]) => ({ t: m * M, ...e })),
  ] as CaseEvent[];

const safety = { kind: 'safety' } as const;
const step = (id: 'lights' | 'reset_main') => ({ kind: 'step', step: id, target: {} }) as const;
const clear: Undated = { type: 'answered', question: safety, outcome: 'clear' };
const seenDown: Undated = { type: 'evidence', evidence: { var: 'main_switch', outcome: 'down', source: 'partner', t: 0 } };
const reset: Undated = { type: 'asked', question: step('reset_main') };
const didReset: Undated = { type: 'answered', question: step('reset_main'), outcome: 'done' };
const passed: Undated = { type: 'test_passed', docks: ['R1', 'R2', 'R3'], stillBad: [] };
const closed: Undated = { type: 'closed', cause: 'main_trip', how: 'fixed' };
const journal = (records: CaseEvent[][]): Entry[] =>
  records.flatMap((events, i) => events.map((event) => ({ stationId: 'S1', caseId: `CH-${i + 1}`, event })));
const rules = (...records: CaseEvent[][]) => audit(journal(records)).map((v) => v.rule);

describe('auditing the record of a station', () => {
  it('has nothing to say about a case that was handled by the book', () => {
    expect(rules(record([1, clear], [2, seenDown], [3, reset], [5, didReset], [15, passed], [15, closed]))).toEqual([]);
  });

  it('notices an instruction given before anyone asked about danger', () => {
    expect(rules(record([1, { type: 'asked', question: step('lights') }]))).toEqual(['danger_first']);
  });

  it('notices an instruction given long after the last all-clear', () => {
    expect(rules(record([1, clear], [60, { type: 'asked', question: step('lights') }]))).toEqual(['danger_first']);
  });

  it('notices an instruction given while there is danger', () => {
    const danger: Undated = { type: 'danger', what: 'hot_battery' };
    const ask: Undated = { type: 'asked', question: step('lights') };
    expect(rules(record([1, clear], [2, danger], [3, ask]))).toEqual(['danger']);
    expect(rules(record([1, clear], [2, danger], [30, { type: 'all_clear' }], [31, ask]))).toEqual([]);
  });

  it('notices a second reset, even when it is spread over two cases', () => {
    const first = record([1, clear], [2, seenDown], [3, reset], [5, didReset]);
    const second = record([20, clear], [21, seenDown], [22, reset]);
    expect(rules(first, second)).toEqual(['one_reset']);
  });

  it('does not count a reset the partner refused to do', () => {
    const refused: Undated = { type: 'answered', question: step('reset_main'), outcome: 'cannot' };
    const first = record([1, clear], [2, seenDown], [3, reset], [4, refused]);
    expect(rules(first, record([20, clear], [21, seenDown], [22, reset]))).toEqual([]);
  });

  it('keeps stations apart', () => {
    const here = journal([record([1, clear], [2, seenDown], [3, reset])]);
    const there = here.map((x) => ({ ...x, stationId: 'S2', caseId: 'CH-9' }));
    expect(audit([...here, ...there])).toEqual([]);
  });

  it('notices a reset of a switch that nobody looked at', () => {
    expect(rules(record([1, clear], [3, reset]))).toEqual(['look_first']);
  });

  it('notices a case closed without a load test, or on one from before the last change', () => {
    expect(rules(record([1, clear], [9, closed]))).toEqual(['load_test']);
    expect(rules(record([1, clear], [2, seenDown], [3, passed], [4, reset], [5, didReset], [6, closed]))).toEqual(['load_test']);
  });
});
