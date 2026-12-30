import type { CaseState } from '../case/types.ts';
import { CAUSES, CAUSE_IDS, EXPERIENCE } from '../catalog/causes.ts';
import { CONFIG } from '../config.ts';
import type { Priors } from '../think/beliefs.ts';
import type { CauseId, DockId, Seconds } from '../types.ts';

/** What the agent has learned from repairs that somebody confirmed. Plain data, so it can be saved. */
export interface Learned {
  counts: Partial<Record<CauseId, number>>;
  faults: { stationId: string; dock: DockId; t: Seconds }[];
}

export const nothingLearned = (): Learned => ({ counts: {}, faults: [] });

/** Did a repair or a report settle what it was? A case that got better by itself teaches nothing. */
function isConfirmed(c: CaseState): boolean {
  if (c.closed?.how !== 'fixed') return false;
  const { cause } = c.closed;
  return c.fixedBy !== null || c.work.some((w) => w.cause === cause) || CAUSES[cause].endedBy === 'power company';
}

export function learn(l: Learned, c: CaseState): void {
  if (!isConfirmed(c)) return;
  const { cause, t } = c.closed!;
  l.counts[cause] = (l.counts[cause] ?? 0) + 1;
  const { dock } = c.problem;
  if (dock && CAUSES[cause].skill === 'charger') l.faults.push({ stationId: c.stationId, dock, t });
}

/**
 * The catalogue's odds count as much as EXPERIENCE cases. Every confirmed repair adds one more,
 * so after a few hundred cases the company's own history has taken over.
 */
export function priorsFrom(l: Learned): Priors {
  const total = EXPERIENCE + Object.values(l.counts).reduce((a, b) => a + b, 0);
  return Object.fromEntries(
    CAUSE_IDS.map((c) => [c, (CAUSES[c].prior * EXPERIENCE + (l.counts[c] ?? 0)) / total]),
  ) as Priors;
}

const REPEAT = 3;

/** Chargers that were repaired three times or more in the last two weeks. Replacing one is cheaper than a fourth visit. */
export function repeatFaults(l: Learned, now: Seconds): { stationId: string; dock: DockId; times: number }[] {
  const since = now - CONFIG.sensing.rememberDays * 86_400;
  const times = new Map<string, { stationId: string; dock: DockId; times: number }>();
  for (const { stationId, dock, t } of l.faults) {
    if (t < since) continue;
    const key = `${stationId} ${dock}`;
    const x = times.get(key) ?? { stationId, dock, times: 0 };
    x.times++;
    times.set(key, x);
  }
  return [...times.values()].filter((x) => x.times >= REPEAT).sort((a, b) => b.times - a.times);
}
