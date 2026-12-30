import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { Brain } from '../../core/case/agent.ts';
import type { CaseState } from '../../core/case/types.ts';
import { CAUSES } from '../../core/catalog/causes.ts';
import { STEPS } from '../../core/catalog/steps.ts';
import { ranked } from '../../core/think/beliefs.ts';
import type { Decision, Move, PlannerInput } from '../../core/think/planner.ts';
import { clueText, howLong, moveName, problemName } from '../../core/view/words.ts';
import type { Line } from './line.ts';

const FORM = betaZodOutputFormat(z.object({ choice: z.number(), why: z.string() }));
const LONGEST_REASON = 160;

const SYSTEM = `You help an agent that gets battery-swap stations in India working again. Drivers of electric rickshaws come to a station to exchange empty batteries for full ones. Its chargers stand in three rows, and each row hangs on one of the three supply lines. When chargers stop, drivers are turned away and lose their earnings.

The agent has noticed a fault. You get what is known: the clues and who they come from, how likely each cause is, what waiting costs, and a numbered menu of the moves that are allowed right now. Choose one entry of the menu.

The amount after a move is what the agent expects everything from here on to cost if it starts with that move: lost business, trips, the partner's time, and the price of guessing wrong. It comes from the likelihoods, three steps ahead, so entry 1 is the right choice unless the clues show something that the numbers leave out. Examples are clues that contradict each other, or an answer from the partner that is probably a mistake: about one answer in fifteen is. If two entries cost nearly the same, take the one that troubles the partner less.

Smoke, fire and hot batteries are dealt with before you are asked, and a safety check follows your choice. You cannot add a move or change one.

choice: the number of the entry.
why: the reason in one plain English sentence of at most 20 words, for the people who read the record later. Use only what is written in the case.`;

const rupees = (x: number) => `₹${Math.round(x).toLocaleString('en-IN')}`;

/** The case in words. What the partner wrote is left out on purpose: here are only facts that were checked against a list. */
function describe(c: CaseState, { options }: Decision, { seen, belief, loss, technician }: PlannerInput): string {
  const source = new Map(c.evidence.map((e) => [e.var, e.source]));
  const list = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join('\n')}` : '');
  return [
    `Problem: ${problemName(c.problem)}. The case has been open for ${howLong((c.events.at(-1)!.t - c.openedAt) / 60)}.`,
    list('Clues, and who they come from:', [...seen].map(([v, outcome]) => `- ${clueText(v, outcome)} (${source.get(v)})`)),
    list('What did not work out:', [
      ...[...c.refused].map((s) => `- The partner cannot do this: ${STEPS[s].name}`),
      ...c.ruledOut.map((plan) => `- ${moveName({ kind: 'plan', plan })}`),
      ...(c.partnerSilent ? ['- The partner does not answer.'] : []),
    ]),
    list('What it may be:', ranked(belief).filter((x) => x.p >= 0.02).map(({ cause, p }) => `- ${Math.round(p * 100)}% ${CAUSES[cause].name}. ${CAUSES[cause].meaning}`)),
    `What is lost if it goes on for another half hour: ${rupees(loss(30))}. One hour: ${rupees(loss(60))}. Two hours: ${rupees(loss(120))}.`,
    technician ? `A technician can be there in ${howLong(technician.nowIn)}, or on the next round in ${howLong(technician.plannedIn)}.` : 'No technician can come today.',
    list('Menu:', options.map((o, i) => `${i + 1}. ${moveName(o.move)} (${rupees(o.cost)})`)),
  ].filter(Boolean).join('\n\n');
}

const oneLine = (why: string) => why.replace(/\s+/g, ' ').trim().slice(0, LONGEST_REASON) || undefined;

/** See Claude.brain in ../claude.ts. */
export function brainOf(line: Line, choose: (caseId: string, move: Move, by: 'claude', note?: string) => void): { brain: Brain; busy(): boolean } {
  /** The newest question about each case. The answer to an older one is about things as they were. */
  const newest = new Map<string, object>();
  let open = 0;

  const brain: Brain = {
    pick(c, decision, input) {
      const { options } = decision;
      if (options.length < 2 || !line.isFree) return 'planner';
      const mine = {};
      newest.set(c.id, mine);
      open++;
      const answer = line.ask({
        system: SYSTEM,
        text: describe(c, decision, input),
        form: FORM,
        maxTokens: 3000,
        timeout: line.limits.decideMs,
        use: ({ choice, why }) => {
          const option = options[choice - 1];
          return option ? { move: option.move, why: oneLine(why) } : null;
        },
      });
      void answer
        .then((a) => {
          open--;
          if (newest.get(c.id) !== mine) return;
          newest.delete(c.id);
          // Without an answer the agent goes ahead with the planner's choice when its minute is over.
          if (a) choose(c.id, a.move, 'claude', a.why);
        })
        .catch((e: unknown) => console.error(`Claude has chosen for ${c.id}, but it could not be done:`, e));
      return 'later';
    },
  };
  return { brain, busy: () => open > 0 };
}
