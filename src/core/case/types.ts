import type { Answer, StepTarget } from '../catalog/steps.ts';
import type { DriverMove } from '../act/drivers.ts';
import type { Visit } from '../act/dispatch.ts';
import type { LoadTest } from '../act/verify.ts';
import type { RuleId } from '../guard/safety.ts';
import type { Problem } from '../sense/findings.ts';
import type { Priors } from '../think/beliefs.ts';
import type { Move, Option, PlanId } from '../think/planner.ts';
import type {
  CauseId, CheckId, DockId, Evidence, InboundDriver, Part, Row, Seconds, StationInfo, StepId, TechnicianView, Text,
} from '../types.ts';

// ── What reaches the agent, besides battery samples ───────────────────────────────────────

/** Company systems the agent can look things up in. */
export interface Directory {
  readonly stations: readonly StationInfo[];
  technicians(): TechnicianView[];
  inbound(stationId: string): InboundDriver[];
}

export type Question =
  | { kind: 'safety' }
  /** `again`: a second look. `was`: batteries on the two chargers when we asked, to tell later whether they were moved. */
  | { kind: 'step'; step: StepId; target: StepTarget; again?: true; was?: { dock?: string; donor?: string } }
  | { kind: 'switch_after_reset'; step: 'reset_main' | 'reset_row'; target: StepTarget };

/** What a technician found, and where: at one charger, in one row, or otherwise at the main supply. */
export interface Repair {
  cause: CauseId;
  dock?: DockId;
  row?: Row;
}

export type Reply =
  /** The partner pressed a button under the last question. */
  | { kind: 'answer'; stationId: string; outcome: string }
  /** The partner typed or spoke. `understood` is filled in when a language model has read it first. */
  | { kind: 'text'; stationId: string; text: string; understood?: Understood }
  | { kind: 'technician_arrived'; stationId: string }
  | { kind: 'technician_done'; stationId: string; work: Repair[] }
  /** A person has dealt with a danger or taken over, and hands the station back. */
  | { kind: 'all_clear'; stationId: string };

/** What a message from the partner means, whoever worked it out. */
export interface Understood {
  lang: 'hi' | 'en';
  /** True: signs of danger. False: the partner says there are none. Null: not mentioned. */
  danger: boolean | null;
  facts: { var: CheckId; outcome: string }[];
  /** Did they do what was asked? */
  done: 'done' | 'cannot' | null;
  /** They say the station works again. Never taken as proof. */
  saysFixed: boolean;
  /** Chargers they mention. */
  docks: DockId[];
}

// ── What the agent can make happen ────────────────────────────────────────────────────────

export interface JobCard {
  problem: Text;
  likely: { cause: CauseId; p: number }[];
  tried: { step: CheckId; outcome: string }[];
  carry: Part[];
  missing: Part[];
  warnings: Text[];
}

export type Tone = 'plain' | 'good' | 'danger';

export type Effect =
  | { kind: 'message'; stationId: string; caseId: string | null; text: Text; tone: Tone; question?: Question; buttons?: readonly Answer[] }
  | { kind: 'book_technician'; stationId: string; caseId: string; when: 'now' | 'planned'; visit: Visit; job: JobCard }
  /** Someone is at the station already. They get this job as well. */
  | { kind: 'add_to_visit'; stationId: string; caseId: string; technicianId: string; job: JobCard }
  | { kind: 'cancel_technician'; stationId: string; caseId: string }
  /** The load test passed, so the technician may leave. Or it failed, so they may not. */
  | { kind: 'technician_may_leave'; stationId: string }
  | { kind: 'technician_not_done'; stationId: string; docks: DockId[] }
  /** `text`: what to tell each driver. */
  | { kind: 'move_drivers'; stationId: string; caseId: string; moves: (DriverMove & { text: Text })[] }
  | { kind: 'block_battery'; stationId: string; batteryId: string; why: 'locked' | 'hot' }
  | { kind: 'call_human'; stationId: string; caseId: string; why: 'danger' | 'stuck' };

// ── The record of a case ──────────────────────────────────────────────────────────────────

export type TestReason = 'step' | 'technician' | 'power_back' | 'came_back' | 'new_battery';

export type CaseEvent = { t: Seconds } & (
  | { type: 'opened'; id: string; stationId: string; problem: Problem; priors: Priors; emptyIn: number | null }
  | { type: 'evidence'; evidence: Evidence }
  /** The problem is not where, or not as small as, it first seemed. */
  | { type: 'refocused'; problem: Problem; why: 'bigger' | 'battery_moved'; emptyIn: number | null }
  /** `rule`: there was nothing to weigh up. */
  | { type: 'decided'; move: Move; options: Option[]; ms: number; by: 'planner' | 'claude' | 'rule'; note?: string }
  | { type: 'blocked'; move: Move; rule: RuleId; why: string }
  | { type: 'asked'; question: Question }
  | { type: 'reminded' }
  | { type: 'unclear'; heard: string }
  | { type: 'answered'; question: Question; outcome: string; heard?: string }
  /** The batteries show that a step reported as done was not done. */
  | { type: 'not_done'; step: StepId }
  | { type: 'withdrawn' }
  | { type: 'partner_silent' }
  | { type: 'step_result'; step: StepId; outcome: string }
  | { type: 'plan'; plan: PlanId; until: Seconds | null }
  | { type: 'plan_failed'; plan: PlanId }
  | { type: 'technician_booked'; when: 'now' | 'planned'; visit: Visit; job: JobCard }
  | { type: 'technician_cancelled' }
  /** Nobody came, long after they should have. */
  | { type: 'technician_late'; technicianId: string }
  | { type: 'technician_arrived' }
  /** `work`: what they found, and repaired where a repair was possible. */
  | { type: 'technician_done'; work: Repair[] }
  | { type: 'technician_left' }
  | { type: 'drivers_moved'; moves: DriverMove[]; stranded: number }
  | { type: 'test_started'; test: LoadTest; why: TestReason }
  /** Chargers that passed so far. */
  | { type: 'proven'; docks: DockId[] }
  | { type: 'test_passed'; docks: DockId[]; stillBad: DockId[] }
  | { type: 'test_failed'; docks: DockId[] }
  | { type: 'closed'; cause: CauseId; how: 'fixed' | 'merged' }
  | { type: 'reopened' }
  /** `rising`: not very hot yet, but heating up without any current. */
  | { type: 'danger'; what: 'partner_report' | 'hot_battery'; dock?: DockId; tempC?: number; rising?: boolean; heard?: string }
  | { type: 'handed_over'; why: 'danger' | 'stuck' }
  | { type: 'all_clear' }
);

/** One line of the permanent record, in the order things happened. */
export interface Entry {
  stationId: string;
  caseId: string;
  event: CaseEvent;
}

/** `checking`: finding out. `waiting`: a plan is running. `testing`: the load test decides. */
export type Phase = 'checking' | 'waiting' | 'testing' | 'danger' | 'human' | 'closed';

export type Pending =
  | { kind: 'ask'; question: Question; askedAt: Seconds; reminded: boolean; unclear: number }
  | { kind: 'observe'; step: StepId; target: StepTarget; was?: { dock?: string; donor?: string }; since: Seconds; askedTwice: boolean };

export interface CaseState {
  id: string;
  stationId: string;
  problem: Problem;
  priors: Priors;
  openedAt: Seconds;
  phase: Phase;
  pending: Pending | null;
  evidence: Evidence[];
  /** `again`: looked at a second time. */
  tried: { step: CheckId; outcome: string; again?: true }[];
  refused: Set<StepId>;
  ruledOut: PlanId[];
  partnerSilent: boolean;
  /** A person has taken over. Stays set until the case closes or they hand it back. */
  withHuman: boolean;
  plan: { id: PlanId; since: Seconds; until: Seconds | null } | null;
  decision: Extract<CaseEvent, { type: 'decided' }> | null;
  visit: { when: 'now' | 'planned'; visit: Visit; dueAt: Seconds; arrivedAt: Seconds | null; doneAt: Seconds | null } | null;
  work: Repair[];
  moves: DriverMove[];
  stranded: number;
  test: { spec: LoadTest; why: TestReason; startedAt: Seconds } | null;
  /** When the load test passed. */
  passedAt: Seconds | null;
  /** The last time anyone may have changed something at the station. */
  lastChange: Seconds;
  /** The step whose result brought the current back. */
  fixedBy: StepId | null;
  /** Chargers that passed the load test, and those that need a case of their own. */
  proven: DockId[];
  closed: { t: Seconds; cause: CauseId; how: 'fixed' | 'merged' } | null;
  reopened: number;
  events: CaseEvent[];
}

/** One line of the conversation with a partner. */
export interface ChatLine {
  t: Seconds;
  from: 'agent' | 'partner';
  text: Text | string;
  tone: Tone;
  buttons?: readonly Answer[];
}
