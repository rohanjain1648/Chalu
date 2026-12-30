import type { Partner } from '../core/twin/people.ts';
import { play, POLICIES, type PolicyId, type RunScore } from './play.ts';

/** One simulated day under one policy. */
export interface Task {
  id: number;
  policy: PolicyId;
  seed: number;
  partner?: Partial<Partner>;
}
export interface Done {
  id: number;
  score: RunScore;
}

// Runs in a process of its own, so that a day uses one core and many days use all of them.
process.on('message', ({ id, policy, seed, partner }: Task) => {
  process.send!({ id, score: play(POLICIES[policy], seed, { partner }) } satisfies Done);
});
