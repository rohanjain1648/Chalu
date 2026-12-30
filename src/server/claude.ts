import type { Brain } from '../core/case/agent.ts';
import type { Question, Understood } from '../core/case/types.ts';
import type { Move } from '../core/think/planner.ts';
import type { StationInfo } from '../core/types.ts';
import { brainOf } from './claude/decide.ts';
import { lineFrom, MODEL, type Limits } from './claude/line.ts';
import { read } from './claude/read.ts';

export interface ClaudeStatus {
  model: string;
  /** Does it also choose between the moves on the menu, or only read messages? */
  decides: boolean;
  calls: number;
  failed: number;
  lastProblem: string | null;
}

/** Claude, where a language model helps. Everything works without it. */
export interface Claude {
  /**
   * Reads what a partner typed or said. The result is already merged with the word list and
   * checked against the answers that are possible. Null: use the word list alone (no answer in
   * time, a refusal, an error). Never rejects.
   */
  read(text: string, about: { question: Question | null; station: StationInfo }): Promise<Understood | null>;
  /**
   * A brain for one agent, or undefined if Claude only reads. `choose` is called when an answer
   * is there; the agent still checks the move against its menu and the guard.
   */
  brain(choose: (caseId: string, move: Move, by: 'claude', note?: string) => void): { brain: Brain; busy(): boolean } | undefined;
  status(): ClaudeStatus;
}

/**
 * Null without credentials, or with CLAUDE=off. CLAUDE=on: use it even if we cannot see any
 * credentials, because the SDK may. BRAIN=claude: let it choose between the moves as well.
 */
export function claudeFrom(env: NodeJS.ProcessEnv, limits?: Partial<Limits>): Claude | null {
  const line = lineFrom(env, limits);
  if (!line) return null;
  const decides = env.BRAIN?.trim().toLowerCase() === 'claude';
  return {
    read: (text, about) => read(line, text, about),
    brain: (choose) => (decides ? brainOf(line, choose) : undefined),
    status: () => ({ model: MODEL, decides, calls: line.calls, failed: line.failed, lastProblem: line.lastProblem }),
  };
}
