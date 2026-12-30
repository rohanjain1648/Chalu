import { CAUSES, CAUSE_IDS } from '../catalog/causes.ts';
import { likelihood } from '../catalog/likelihoods.ts';
import type { Belief, CauseId, Evidence, EvidenceVar, Scope } from '../types.ts';

export type Priors = Readonly<Record<CauseId, number>>;

export const BASE_PRIORS = Object.fromEntries(CAUSE_IDS.map((id) => [id, CAUSES[id].prior])) as Priors;

/** A fault that shuts whole stations is a poor explanation for one charger, but not an impossible one. */
const OUT_OF_SCOPE = 0.02;

/** The newest outcome for each clue. Repeated readings are not extra proof. */
export function latestFacts(evidence: readonly Evidence[]): Map<EvidenceVar, string> {
  const facts = new Map<EvidenceVar, string>();
  for (const e of evidence) facts.set(e.var, e.outcome);
  return facts;
}

/** Chance of each cause given everything on record. Always recomputed from scratch. */
export function believe(scope: Scope, evidence: readonly Evidence[], priors: Priors = BASE_PRIORS): Belief {
  return fromFacts(scope, latestFacts(evidence), priors);
}

function fromFacts(scope: Scope, facts: ReadonlyMap<EvidenceVar, string>, priors: Priors): Belief {
  const b = {} as Belief;
  let total = 0;
  for (const c of CAUSE_IDS) {
    let p = priors[c] * (CAUSES[c].scopes.includes(scope) ? 1 : OUT_OF_SCOPE);
    for (const [v, outcome] of facts) p *= likelihood(v, outcome, c, scope);
    b[c] = p;
    total += p;
  }
  for (const c of CAUSE_IDS) b[c] /= total;
  return b;
}

export function topCause(b: Belief): { cause: CauseId; p: number } {
  const cause = CAUSE_IDS.reduce((a, c) => (b[c] > b[a] ? c : a));
  return { cause, p: b[cause] };
}

export function ranked(b: Belief): { cause: CauseId; p: number }[] {
  return CAUSE_IDS.map((cause) => ({ cause, p: b[cause] })).sort((x, y) => y.p - x.p);
}

export interface Clue {
  var: EvidenceVar;
  outcome: string;
  source: Evidence['source'];
  /** Doublings of the odds of the leading cause that this clue is responsible for. Negative: it points away. */
  effect: number;
}

/** Why the leading cause leads: each clue's effect is measured by taking that clue away. */
export function whatMattered(scope: Scope, evidence: readonly Evidence[], priors: Priors = BASE_PRIORS): Clue[] {
  const facts = latestFacts(evidence);
  const source = new Map(evidence.map((e) => [e.var, e.source]));
  const { cause, p } = topCause(fromFacts(scope, facts, priors));
  const logOdds = (x: number) => Math.log2(x / Math.max(1 - x, 1e-12));
  return [...facts]
    .map(([v, outcome]) => {
      const without = new Map(facts);
      without.delete(v);
      const effect = logOdds(p) - logOdds(fromFacts(scope, without, priors)[cause]);
      return { var: v, outcome, source: source.get(v)!, effect };
    })
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
}
