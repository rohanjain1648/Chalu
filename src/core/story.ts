import type { Agent } from './case/agent.ts';
import type { CaseState } from './case/types.ts';
import type { World } from './twin/world.ts';
import type { DockId, Seconds } from './types.ts';

/**
 * A guided tour: one lunch hour at one station, told in short captions. Nothing is recorded.
 * Every scene makes something happen in the live simulation and ends when the agent has dealt
 * with it, so the story changes if the agent does.
 */
export interface Stage {
  world: World;
  agent: Agent;
  /** Filled in as the story goes on. */
  charger?: DockId;
}

export interface Scene {
  say: (s: Stage) => string;
  begin?: (s: Stage) => void;
  /** Go on when this is true and the caption has been up long enough to read. */
  until: (s: Stage, since: Seconds) => boolean;
  /** Simulated minutes after which the story goes on regardless. */
  atMost: number;
}

export const STORY_STATION = 'LXN';
export const STORY_SEED = 11;
export const STORY_START = 12.25 * 3600;

const minutes = (m: number) => (s: Stage, since: Seconds) => s.world.t - since >= m * 60;
const cases = (s: Stage) => s.agent.casesAt(STORY_STATION);
const station = (s: Stage) => cases(s).find((c) => c.problem.scope === 'station');
const single = (s: Stage) => cases(s).find((c) => c.problem.dock === s.charger);
const asked = (c: CaseState | undefined, ...steps: string[]) =>
  c?.events.some((e) => e.type === 'asked' && e.question.kind === 'step' && (steps.length === 0 || steps.includes(e.question.step))) ?? false;
const partner = (s: Stage) => s.world.twin(STORY_STATION).info.partner;

/** A busy morning has used up most of the charged batteries. */
function busyMorning({ world }: Stage): void {
  let kept = 0;
  world.twin(STORY_STATION).dockList().forEach((d, i) => {
    if (!d.battery) return;
    if (d.battery.soc >= 0.85 && kept++ < 3) d.battery.soc = 0.97;
    else if (d.battery.soc >= 0.6) d.battery.soc = 0.3 + 0.045 * ((i * 5) % 9);
  });
}

export const STORY: readonly Scene[] = [
  {
    say: () => 'Laxmi Nagar at lunchtime. Few charged batteries are left and drivers keep coming. Every battery reports its own current. That is all Chalu can see.',
    begin: busyMorning, until: minutes(1.5), atMost: 5,
  },
  {
    say: (s) => `The main switch drops. ${partner(s)} has not noticed yet, and nobody has called.`,
    begin: ({ world }) => world.break(STORY_STATION, { kind: 'main_trip' }),
    until: (s) => station(s) !== undefined, atMost: 6,
  },
  {
    say: () => 'Chalu has noticed. Every charger stopped at once, and the neighbours on the same supply line still have power. So the fault is inside this station.',
    until: minutes(0.5), atMost: 3,
  },
  {
    say: (s) => {
      const n = station(s)?.moves.length ?? 0;
      return `${n === 1 ? 'One driver' : `${n} drivers`} would have arrived to find nothing. They are already on their way to other stations, where batteries are held for them.`;
    },
    until: (s) => asked(station(s)), atMost: 8,
  },
  {
    say: (s) => `${partner(s)} was asked about smoke, water, heat and smell first. Then only what can change the decision. Every option has a price in rupees, and the cheapest goes first.`,
    until: (s) => asked(station(s), 'reset_main'), atMost: 15,
  },
  {
    say: () => 'The switch was seen down, so one careful reset is allowed. If it drops again, nobody may push it up a second time. That is a fixed rule.',
    until: (s) => station(s)?.phase === 'testing', atMost: 12,
  },
  {
    say: () => 'The current is back, but the sign still says closed. First the chargers have to carry real load for ten minutes. One of them has not survived the jolt.',
    begin: (s) => {
      s.charger = s.world.busyDock(STORY_STATION);
      s.world.break(STORY_STATION, { kind: 'charger_dead', dock: s.charger });
    },
    until: (s) => station(s)?.phase === 'closed', atMost: 40,
  },
  {
    say: (s) => `चालू. Running again, proven by the batteries and not by anybody’s word. The charger that did not come back, ${s.charger}, has a case of its own.`,
    until: (s) => asked(single(s)), atMost: 15,
  },
  {
    say: () => 'Is it the charger, its plug or the battery on it? Exchanging two batteries settles that, and the answer is read from the current.',
    until: (s) => single(s)?.visit !== null && single(s)?.visit !== undefined, atMost: 40,
  },
  {
    say: (s) => {
      const v = single(s)?.visit;
      return `It needs replacing, but one charger does not stop a station. A special trip would cost more than it saves, so ${v?.visit.name ?? 'a technician'} brings a spare on the next planned round.`;
    },
    until: minutes(2), atMost: 5,
  },
  {
    say: () => 'Now you. Click any charger or switch to break it. Answer as the partner, or say it is fixed when it is not.',
    until: minutes(0), atMost: 1,
  },
];
