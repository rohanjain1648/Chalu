import { Agent, type AgentOptions } from '../core/case/agent.ts';
import type { Effect, Entry, Reply } from '../core/case/types.ts';
import { STEPS } from '../core/catalog/steps.ts';
import { audit } from '../core/guard/audit.ts';
import { learn, nothingLearned, priorsFrom } from '../core/learn/experience.ts';
import type { Problem } from '../core/sense/findings.ts';
import type { Decision, Move, PlanId, PlannerInput } from '../core/think/planner.ts';
import type { Partner } from '../core/twin/people.ts';
import { World } from '../core/twin/world.ts';
import type { BatterySample, CauseId, CheckId, Scope, Seconds } from '../core/types.ts';
import { sum } from './stats.ts';
import { storm, type StormKind, type Struck } from '../core/twin/storm.ts';
import { TicketDesk } from './ticket-desk.ts';
import { causesAround, chargersLost, ShortedSwitches, stillBroken } from './truth.ts';

/** Anything that can look after the stations. */
interface Player {
  ingest?(samples: readonly BatterySample[]): void;
  receive(r: Reply, now: Seconds): void;
  tick(now: Seconds): void;
  drain(): Effect[];
}

export interface Policy {
  id: string;
  name: string;
  what: string;
  make: ((w: World, seed: number) => Player) | null;
}

const withAgent = (id: string, name: string, what: string, o: Omit<AgentOptions, 'directory'> = {}): Policy => ({
  id, name, what,
  make: (w) => {
    const learned = nothingLearned();
    return new Agent({ directory: w, priors: () => priorsFrom(learned), onClosed: (c) => learn(learned, c), ...o });
  },
});

const only = (move: Move): Decision => ({ best: { move, cost: 0 }, options: [{ move, cost: 0 }] });
const plan = (p: Extract<Move, { kind: 'plan' }>['plan']) => only({ kind: 'plan', plan: p });

/** Knows that something is wrong and sends somebody, then acts on what they report. Waits out an area power cut. */
export function alwaysSend(i: PlannerInput): Decision {
  const untried = (p: PlanId) => !i.ruledOut?.includes(p);
  const found = i.seen.get('technician');
  if (found === 'supply_cut' && untried('recharge_meter')) return plan('recharge_meter');
  const notOurs = i.seen.get('neighbours') === 'dead' || found === 'grid_outage' || found === 'low_voltage' || found === 'phase_loss';
  if (notOurs && untried('wait_power')) return plan('wait_power');
  if (!i.technician) return plan('human');
  return plan(i.scope === 'dock' ? 'tech_planned' : 'tech_now');
}

/** The same questions in the same order for everyone, then a technician. */
const CHECKLIST: readonly CheckId[] = [
  'lights', 'meter', 'main_switch', 'reset_main', 'row_switch', 'reset_row',
  'charger_light', 'vents', 'replug', 'restart_charger', 'clear_vents', 'swap_test',
];
function checklist(i: PlannerInput): Decision {
  if (i.seen.get('meter') === 'cut' && !i.ruledOut?.includes('recharge_meter')) return plan('recharge_meter');
  if (i.seen.get('lights') === 'off' && i.scope !== 'dock' && !i.ruledOut?.includes('wait_power')) return plan('wait_power');
  if (i.seen.get('swap_test') === 'battery_bad' && !i.ruledOut?.includes('set_aside')) return plan('set_aside');
  const next = CHECKLIST.find((s) => {
    const { needs } = STEPS[s];
    return i.steps.includes(s) && (!needs || i.seen.get(needs.step) === needs.outcome);
  });
  return next ? only({ kind: 'step', step: next }) : alwaysSend(i);
}

export const POLICIES = {
  calm: { id: 'calm', name: 'No faults', what: 'The same day with nothing broken.', make: null },
  desk: {
    id: 'desk', name: 'Ticket desk', what: 'Our model of support by ticket and phone. No battery data, no drivers moved.',
    make: (w: World, seed: number) => new TicketDesk(w, seed),
  },
  send: withAgent('send', 'Alarm, then a technician', 'Sees the fault in the battery data and always sends somebody.', { decide: alwaysSend }),
  list: withAgent('list', 'Alarm, then a checklist', 'Sees the fault and asks every partner the same questions in the same order.', { decide: checklist }),
  chalu: withAgent('chalu', 'Chalu', 'Everything switched on.'),
  stay: withAgent('stay', 'Chalu, drivers not moved', 'To see what moving drivers is worth.', { parts: { moveDrivers: false } }),
  trust: withAgent('trust', 'Chalu, no load test', 'Closes a case as soon as the current is back or somebody says it is done.', { parts: { loadTest: false } }),
} satisfies Record<string, Policy>;
export type PolicyId = keyof typeof POLICIES;

export interface FaultScore {
  kind: StormKind;
  scope: Scope;
  /** From the moment it broke until the equipment worked again, or until the run ended. */
  minutes: number;
  fixed: boolean;
  /** Until the policy knew that something was wrong there. Null if it never did while the fault lasted. */
  noticed: number | null;
}

export interface Mistake {
  what: 'false alarm' | 'closed too early' | 'wrong name';
  t: Seconds;
  stationId: string;
  caseId: string;
  said: CauseId | null;
  really: CauseId[];
}

export interface RunScore {
  policy: string;
  seed: number;
  faults: FaultScore[];
  /** Hours that chargers were out of use because of something at the station itself. */
  chargerHours: number;
  served: number;
  turnedAway: number;
  moved: number;
  movedServed: number;
  /** Special trips, stops on a planned round, and trips where nothing needed repair. */
  trips: number;
  stops: number;
  wasted: number;
  closures: number;
  /** Closed while the fault was still there. */
  falseClosures: number;
  /** Broken safety rules, and second tries at a switch that is shorted. */
  unsafe: number;
  questions: number;
  /** Time the questions and steps took them. */
  partnerMinutes: number;
  /** Cases a person from operations had to take over. */
  handedOver: number;
  /** Closed cases, and those where the agent named a fault that was really there during the case. */
  named: { right: number; of: number };
  /** Cases opened when nothing was wrong. */
  falseAlarms: number;
  /** The agent's false alarms, false closures and wrong names, one by one. */
  mistakes: Mistake[];
  decisionMs: number[];
}

const touches = (f: Struck & { scope: Scope }, p: Problem): boolean =>
  f.scope === 'dock' ? p.affected.includes(f.dock!) : f.scope === 'station' || p.scope === 'station' || (p.row ?? p.dock![0]) === f.row;

/** One day of 15 stations under one policy, from seven in the morning until one in the afternoon of the next day. */
export function play(policy: Policy, seed: number, { hours = 30, partner = {} as Partial<Partner> } = {}): RunScore {
  const start = 7 * 3600;
  const w = new World({ seed, start, partner });
  const player = policy.make?.(w, seed) ?? null;
  const agent = player instanceof Agent ? player : null;
  const events = policy.make ? storm(w, seed) : [];
  const struck: (Struck & { at: Seconds; stations: readonly string[]; kind: StormKind; scope: Scope; over: Seconds | null })[] = [];
  /** When the policy learned of a problem, and where. */
  const reported: { stationId: string; t: Seconds; problem: Problem }[] = player instanceof TicketDesk ? player.reported : [];
  /** What was really wrong while each open case was open. */
  const real = new Map<string, Set<CauseId>>();
  const score = { closures: 0, falseClosures: 0, unsafe: 0, falseAlarms: 0, named: { right: 0, of: 0 }, mistakes: [] as Mistake[] };
  const shorted = new ShortedSwitches();
  let chargerHours = 0;
  let read = 0;

  const follow = ({ stationId, caseId, event }: Entry): void => {
    const c = agent!.cases.find((x) => x.id === caseId)!;
    const mistake = (what: Mistake['what'], said: CauseId | null, really: Iterable<CauseId>) =>
      score.mistakes.push({ what, t: w.t, stationId, caseId, said, really: [...really] });
    if (event.type === 'opened' || event.type === 'reopened' || event.type === 'refocused') {
      reported.push({ stationId, t: w.t, problem: c.problem });
      const now = causesAround(w, stationId, c.problem);
      if (event.type === 'opened' && now.size === 0) {
        score.falseAlarms++;
        mistake('false alarm', null, []);
      }
      if (event.type !== 'refocused') real.set(caseId, now);
    }
    if (event.type !== 'closed') return;
    const really = real.get(caseId)!;
    real.delete(caseId);
    if (event.how !== 'fixed') return;
    score.closures++;
    if (stillBroken(w, stationId, c.problem)) {
      score.falseClosures++;
      mistake('closed too early', event.cause, causesAround(w, stationId, c.problem));
    }
    if (really.size === 0) return;
    score.named.of++;
    if (really.has(event.cause)) score.named.right++;
    else mistake('wrong name', event.cause, really);
  };

  for (let i = 0; i < hours * 120; i++) {
    while (events[0] && events[0].at <= w.t) {
      const { strike, ...event } = events.shift()!;
      struck.push({ ...event, ...strike(w), over: null });
    }
    w.tick(30);
    score.unsafe += shorted.repeats(w);
    for (const f of struck) if (f.over === null && f.isOver()) f.over = w.t;
    for (const s of w.twins.values()) chargerHours += chargersLost(s) / 120;
    if (!player) continue;
    if (agent) {
      for (const c of agent.cases) if (!c.closed) for (const cause of causesAround(w, c.stationId, c.problem)) real.get(c.id)!.add(cause);
    }
    player.ingest?.(w.samples());
    for (const r of w.replies()) player.receive(r, w.t);
    player.tick(w.t);
    if (agent) for (; read < agent.record.length; read++) follow(agent.record[read]!);
    for (const e of player.drain()) w.handle(e);
  }

  const asked = agent?.record.flatMap(({ event: e }) => (e.type === 'asked' ? [e.question.kind === 'step' ? STEPS[e.question.step].minutes : 0.5] : [])) ?? [];
  const tally = [...w.tally.values()];
  const total = (k: keyof (typeof tally)[number]) => tally.reduce((s, x) => s + x[k], 0);
  return {
    policy: policy.id, seed,
    faults: struck.map((f) => {
      const end = f.over ?? w.t;
      const first = reported.find((k) => k.t >= f.at && k.t <= end && f.stations.includes(k.stationId) && touches(f, k.problem));
      return { kind: f.kind, scope: f.scope, minutes: (end - f.at) / 60, fixed: f.over !== null, noticed: first ? (first.t - f.at) / 60 : null };
    }),
    chargerHours,
    served: total('served'), turnedAway: total('turnedAway'), moved: total('moved'), movedServed: total('movedServed'),
    trips: total('trips'), stops: total('stops'), wasted: total('wasted'),
    ...score,
    ...(player instanceof TicketDesk ? { closures: player.closures, falseClosures: player.falseClosures } : {}),
    // The policy without a load test breaks that one rule by design.
    unsafe: score.unsafe + audit(agent?.record ?? []).filter((v) => policy.id !== 'trust' || v.rule !== 'load_test').length,
    questions: player instanceof TicketDesk ? player.questions : asked.length,
    partnerMinutes: player instanceof TicketDesk ? player.partnerMinutes : sum(asked),
    handedOver: agent?.record.filter((e) => e.event.type === 'handed_over').length ?? 0,
    decisionMs: agent?.record.flatMap((e) => (e.event.type === 'decided' ? [e.event.ms] : [])) ?? [],
  };
}
