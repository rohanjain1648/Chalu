import { describe, expect, it } from 'vitest';
import { CAUSES, CAUSE_IDS } from '../src/core/catalog/causes.ts';
import { LIKELIHOOD, likelihood, outcomesOf, percentages } from '../src/core/catalog/likelihoods.ts';
import { CHECK_IDS, STEPS, STEP_IDS } from '../src/core/catalog/steps.ts';

const target = { dock: 'Y4', row: 'Y', donor: 'R2' } as const;

describe('fault catalogue', () => {
  it('gives every cause a full probability row for every kind of evidence', () => {
    // A row that does not sum to 1 silently favours or punishes a cause.
    for (const v of Object.keys(LIKELIHOOD) as (keyof typeof LIKELIHOOD)[]) {
      for (const cause of CAUSE_IDS) {
        const total = percentages(v, cause).reduce((sum, p) => sum + p, 0);
        expect(total, `${v} given ${cause}`).toBe(100);
        expect(percentages(v, cause), `${v} given ${cause}`).toHaveLength(outcomesOf(v).length);
      }
    }
  });

  it('never lets one piece of evidence rule a cause out completely', () => {
    // A zero could never be recovered from, however wrong the first answer was.
    for (const v of Object.keys(LIKELIHOOD) as (keyof typeof LIKELIHOOD)[]) {
      for (const cause of CAUSE_IDS) {
        for (const o of outcomesOf(v)) expect(likelihood(v, o, cause)).toBeGreaterThan(0);
      }
    }
  });

  it('starts from priors that sum to 1', () => {
    expect(CAUSE_IDS.reduce((s, c) => s + CAUSES[c].prior, 0)).toBeCloseTo(1, 9);
  });

  it('can say every step and every answer in Hindi and in English', () => {
    for (const id of STEP_IDS) {
      const step = STEPS[id];
      for (const text of [step.ask(target), ...step.answers.map((a) => a.label)]) {
        expect(text.hi, id).toMatch(/[\u0900-\u097F]/);
        expect(text.en, id).toMatch(/[A-Za-z]/);
        expect(text.hi + text.en, id).not.toContain('undefined');
      }
    }
  });

  it('only offers answers the likelihood table understands', () => {
    for (const id of CHECK_IDS) {
      if (STEPS[id].readFrom !== 'partner') continue;
      const known = outcomesOf(id);
      for (const a of STEPS[id].answers) expect(known, `${id}:${a.outcome}`).toContain(a.outcome);
    }
  });
});
