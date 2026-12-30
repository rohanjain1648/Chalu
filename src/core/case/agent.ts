import { partsFor, pickTechnician, type Visit } from '../act/dispatch.ts';
import { minutesToReady, planMoves, roadKm, type NearbyStation } from '../act/drivers.ts';
import { checkLoad, type LoadResult } from '../act/verify.ts';
import { CAUSES } from '../catalog/causes.ts';
import { STEPS, type StepTarget } from '../catalog/steps.ts';
import { CONFIG } from '../config.ts';
import {
  allowedChecks, checkClose, checkStep, dangerFrom, isSafetyFresh, switchOf, type GuardState, type SafetyAnswer,
} from '../guard/safety.ts';
import { understand as readWords } from '../language/lexicon.ts';
import { jobWarnings, say, whatIsWrong } from '../language/phrases.ts';
import {
  historyOf, neighbourSignal, readStation, stockOf, type NeighbourSignal, type Problem, type StationReading,
} from '../sense/findings.ts';
import { BASE_PRIORS, believe, latestFacts, ranked, topCause, type Priors } from '../think/beliefs.ts';
import { impactOf, type Impact } from '../think/impact.ts';
import { decide, type Decision, type Move, type PlanId, type PlannerInput } from '../think/planner.ts';
import type {
  BatterySample, Belief, CauseId, CheckId, DockId, Evidence, EvidenceVar, Lang, Row, Seconds, StationInfo, StepId, StockView,
  TechnicianView, Text,
} from '../types.ts';
import { batteryMoved, cameBack, docksOf, isBad, minAmpsFor, stepOutcome } from './observe.ts';
import { buttonsFor, textOf } from './question.ts';
import { LongLog, retell, type Memory } from './recall.ts';
import { apply, openCase } from './state.ts';
import type {
  CaseEvent, CaseState, ChatLine, Directory, Effect, Entry, JobCard, Question, Repair, Reply, TestReason, Tone, Understood,
} from './types.ts';

export { buttonsFor, textOf } from './question.ts';
export type { Memory } from './recall.ts';

/** A move someone else wants to make instead of the planner's best. The guard still has the last word. */
export interface Brain {
  /** Return a move at once, `'planner'` to use the planner, or `'later'` to call `agent.choose()` when ready. */
  pick(c: CaseState, decision: Decision, input: PlannerInput): Move | 'planner' | 'later';
}

export interface AgentOptions {
  directory: Directory;
  priors?: () => Priors;
  brain?: Brain;
  /** Replaces the planner. Used by the evaluation to compare against simpler agents. */
  decide?: (input: PlannerInput) => Decision;
  /** Switched off one at a time in the evaluation, to see what each part is worth. */
  parts?: { moveDrivers?: boolean; loadTest?: boolean };
  onClosed?: (c: CaseState) => void;
}

/** What the agent keeps in mind about a station, besides its cases. */
interface Desk {
  info: StationInfo;
  /** All cases of this station, oldest first. */
  cases: CaseState[];
  /** Stations a driver could be sent to instead. */
  around: Desk[];
  reading: StationReading;
  lang: Lang;
  thread: ChatLine[];
  safety: SafetyAnswer;
  /** Problems seen but not yet believed. */
  suspects: Map<string, Seconds>;
  powerBackAt: Seconds;
  seenTo: Set<string>;
  /** Nothing is concluded about the station before this time. Only matters after a restart. */
  trustFrom: Seconds;
  /** The partner wrote to us before we could see anything, and is still waiting for a reply. */
  owesReply: boolean;
}

/** Any case event, before it gets its time. */
type Undated = CaseEvent extends infer E ? (E extends CaseEvent ? Omit<E, 't'> : never) : never;

const MIN = 60;
const { timing, loadTest } = CONFIG;
/** A problem must still be there on the next reading before a case is opened. */
const CONFIRM_SEC = 30;
/**
 * A failing row shows up one battery at a time, and after a repair the chargers are switched on
 * row by row. Wait this long for the rest before naming a smaller problem.
 */
const SETTLE_SEC = 120;
/** Repairs that may fail the load test before a person is called in. */
const MAX_REPAIRS = 2;
/** The brain gets this long, then the planner's choice goes ahead. */
const BRAIN_SEC = 60;
/** After a restart the past of every battery is gone. Watch a station for this long before deciding anything there. */
const LOOK_SEC = 180;
const SIZE = { station: 3, row: 2, dock: 1 } as const;

/** Someone has to pay a bill or wait for the power company. A toolbox does not help. */
const notRepairable = (c: CauseId) => c === 'supply_cut' || CAUSES[c].endedBy === 'power company';
const keyOf = (p: Problem) => (p.scope === 'station' ? 'station' : p.scope === 'row' ? `row:${p.row}` : `dock:${p.dock}`);
const isOpen = (c: CaseState) => c.phase !== 'closed';
const rowOf = (p: Problem): Row | undefined => p.row ?? (p.dock?.[0] as Row | undefined);
/** Is the smaller problem inside the bigger one? */
const contains = (big: Problem, small: Problem): boolean =>
  SIZE[big.scope] > SIZE[small.scope] && (big.scope === 'station' || big.row === rowOf(small));
const isHeard = (r: StationReading): boolean => [...r.states.values()].some((s) => s !== 'empty' && s !== 'silent');
/** Power that comes back can leave chargers stuck and switches thrown. */
const bringsPowerBack = (c: CauseId): boolean => CAUSES[c].endedBy === 'power company' || c === 'main_trip' || c === 'supply_cut';
const HOW_MANY: Move = { kind: 'step', step: 'how_many' };
/** What an area problem does to a station, and what it is called. */
const AREA_WIDE: Partial<Record<NeighbourSignal, { cause: CauseId; shows: readonly Problem['pattern'][] }>> = {
  dead: { cause: 'grid_outage', shows: ['all_dead', 'row_dead'] },
  weak: { cause: 'low_voltage', shows: ['all_weak'] },
  phase_dead: { cause: 'phase_loss', shows: ['row_dead'] },
};
/** Plans that only the partner can carry out. */
const NEED_PARTNER = ['set_aside', 'recharge_meter'] as const;

export class Agent {
  readonly log = new LongLog();
  readonly cases: CaseState[] = [];
  /** Everything that happened, in order. Only ever added to. */
  readonly record: Entry[] = [];
  now: Seconds = 0;

  private readonly o: AgentOptions;
  private readonly desks = new Map<string, Desk>();
  private readonly byFeeder = new Map<string, StationInfo[]>();
  /** Technicians who did not turn up, and when we noticed. */
  private readonly noShows = new Map<string, Seconds>();
  /** Cases that wait for their turn to talk to the partner, and how much was known when that was decided. */
  private readonly queued = new Map<string, { clues: number; t: Seconds }>();
  private readonly thinking = new Map<string, { decision: Decision; since: Seconds }>();
  /** When the neighbours' power came back while ours was still off, for each case. */
  private readonly backNextDoor = new Map<string, Seconds>();
  private promises: { driverId: string; to: string; t: Seconds }[] = [];
  private effects: Effect[] = [];
  /** When this agent took over from one that stopped. While nobody was watching, no patience ran out. */
  private resumedAt: Seconds = -Infinity;

  constructor(o: AgentOptions) {
    this.o = o;
    for (const info of o.directory.stations) this.register(info);
  }

  /** Adds a station, or takes note of what has changed about one. */
  register(info: StationInfo): void {
    const known = this.desks.get(info.id);
    const others = [...this.desks.values()].filter((o) => o !== known);
    if (known) {
      this.byFeeder.set(known.info.feeder, this.byFeeder.get(known.info.feeder)!.filter((s) => s.id !== info.id));
      for (const o of others) o.around = o.around.filter((x) => x !== known);
    }
    const reading = readStation(this.log, info.id, info.docks, this.now);
    const d: Desk = known ? Object.assign(known, { info, reading }) : {
      info, cases: [], around: [], reading, lang: 'hi', thread: [], safety: null,
      suspects: new Map(), powerBackAt: -Infinity, seenTo: new Set(), trustFrom: -Infinity, owesReply: false,
    };
    this.desks.set(info.id, d);
    this.byFeeder.set(info.feeder, [...(this.byFeeder.get(info.feeder) ?? []), info]);
    d.around = others.filter((o) => roadKm(o.info, info) <= CONFIG.drivers.detourKm);
    for (const o of d.around) o.around.push(d);
  }

  // ── After a restart ─────────────────────────────────────────────────────────────────────

  /**
   * Takes over from an agent that stopped, on a fresh agent and before anything else reaches it.
   * Cases, answers, visits, promises and what was learned come back as they were. What the
   * batteries had said is gone, so every station is watched for three minutes before anything is
   * decided there, and a load test that was running starts again. Danger is acted on at once.
   *
   * What changes in taking over is added to `record`, so the host has to save that as well.
   */
  restore(record: readonly Entry[], memory: Memory = {}): void {
    for (const [stationId, failures] of memory.failures ?? []) this.log.recall(stationId, failures);
    const known = new Map<string, CaseState>();
    for (const entry of record) {
      const { stationId, caseId, event } = entry;
      const d = this.desk(stationId);
      let c = known.get(caseId);
      if (event.type === 'opened') {
        c = openCase(event);
        known.set(caseId, c);
        this.cases.push(c);
        d.cases.push(c);
      } else if (c) apply(c, event);
      else throw new Error(`The record is not complete: it does not say how ${caseId} began.`);
      this.record.push(entry);
      this.now = Math.max(this.now, event.t);
      this.remember(d, c, event);
    }
    this.now = this.resumedAt = Math.max(this.now, memory.now ?? 0);
    for (const d of this.desks.values()) this.resume(d, memory.threads?.get(d.info.id));
  }

  /** What an event means beyond its case. While the agent works, the same is noted on the spot. */
  private remember(d: Desk, c: CaseState, e: CaseEvent): void {
    retell(d.thread, e);
    switch (e.type) {
      case 'answered':
        if (e.question.kind === 'safety') d.safety = { answer: e.outcome as 'clear' | 'danger', t: e.t };
        return;
      case 'danger':
        // Also for a hot battery. Its tracker may be gone by now, and only a person can say that it is over.
        d.safety = { answer: 'danger', t: e.t };
        return;
      case 'all_clear':
        d.safety = { answer: 'clear', t: e.t };
        return;
      case 'technician_late':
        this.noShows.set(e.technicianId, e.t);
        return;
      case 'drivers_moved':
        for (const m of e.moves) {
          d.seenTo.add(m.driverId);
          this.promises.push({ driverId: m.driverId, to: m.to, t: e.t });
        }
        return;
      case 'closed':
        if (e.how !== 'fixed') return;
        if (bringsPowerBack(e.cause)) d.powerBackAt = e.t;
        if (c.problem.scope === 'dock' && (c.work.length || c.fixedBy)) this.log.forgetDock(d.info.id, c.problem.dock!, e.t);
        this.o.onClosed?.(c);
        return;
      default:
    }
  }

  /** Picks up the work at one station where the last agent left it. */
  private resume(d: Desk, said?: readonly ChatLine[]): void {
    if (said) d.thread = [...said];
    const typed = d.thread.findLast((l) => l.from === 'partner' && typeof l.text === 'string');
    if (typed) d.lang = readWords(typed.text as string, { asked: null, scope: 'station' }).lang;
    d.trustFrom = Infinity;
    for (const c of this.openCases(d.info.id)) {
      // Nobody is reminded to go near a switch because of what they said about danger long ago.
      const isOld = c.pending?.kind === 'ask' && c.pending.question.kind === 'step' && !isSafetyFresh(d.safety, this.now);
      if (isOld) this.emit(c, { type: 'withdrawn' });
      if (c.phase !== 'testing' || c.pending) continue;
      this.emit(c, { type: 'test_started', why: c.test!.why, test: { ...c.test!.spec, since: this.now, proven: [] } });
    }
  }

  /** Has it not seen enough of this station yet, since it took over? */
  private isLooking(d: Desk): boolean {
    return this.now < d.trustFrom;
  }

  // ── In and out ──────────────────────────────────────────────────────────────────────────

  ingest(samples: readonly BatterySample[]): void {
    this.log.add(samples);
  }

  /** Effects since the last call, in order. The host carries them out. */
  drain(): Effect[] {
    const out = this.effects;
    this.effects = [];
    return out;
  }

  /** Call after each round of battery samples. */
  tick(now: Seconds): void {
    this.now = now;
    for (const d of this.desks.values()) {
      d.reading = readStation(this.log, d.info.id, d.info.docks, now);
      if (d.trustFrom === Infinity && isHeard(d.reading)) d.trustFrom = now + LOOK_SEC;
      if (d.owesReply && !this.isLooking(d)) {
        d.owesReply = false;
        this.tell(d, null, this.status(d));
      }
    }
    for (const d of this.desks.values()) this.notice(d);
    for (const d of this.desks.values()) this.chaseTechnician(d);
    for (const c of this.openCases()) this.advance(c);
    if (this.o.parts?.moveDrivers !== false) for (const d of this.desks.values()) this.protectDrivers(d);
  }

  receive(r: Reply, now: Seconds): void {
    this.now = Math.max(this.now, now);
    const d = this.desk(r.stationId);
    switch (r.kind) {
      case 'answer':
        return this.onButton(d, r.outcome);
      case 'text':
        return this.onText(d, r.text, r.understood);
      case 'technician_arrived':
        for (const c of this.openCases(r.stationId)) if (c.visit || c.phase === 'human') this.emit(c, { type: 'technician_arrived' });
        return;
      case 'technician_done':
        return this.onTechnicianDone(d, r.work);
      case 'all_clear':
        return this.onAllClear(d);
    }
  }

  // ── What others may look at ─────────────────────────────────────────────────────────────

  reading(stationId: string): StationReading {
    return this.desk(stationId).reading;
  }
  /** Every case this station has had, oldest first. */
  casesAt(stationId: string): readonly CaseState[] {
    return this.desk(stationId).cases;
  }
  stockAt(stationId: string): StockView {
    return this.stock(this.desk(stationId).info);
  }
  thread(stationId: string): readonly ChatLine[] {
    return this.desk(stationId).thread;
  }
  lang(stationId: string): Lang {
    return this.desk(stationId).lang;
  }
  setLang(stationId: string, lang: Lang): void {
    this.desk(stationId).lang = lang;
  }
  /** The question the partner is being asked right now. */
  question(stationId: string): Question | null {
    const c = this.asking(stationId);
    return c?.pending?.kind === 'ask' ? c.pending.question : null;
  }
  belief(c: CaseState): Belief {
    return believe(c.problem.scope, c.evidence, c.priors);
  }
  impact(c: CaseState): Impact {
    return this.impactOf(this.desk(c.stationId), c.problem);
  }
  private impactOf(d: Desk, problem: Problem): Impact {
    const { info } = d;
    return impactOf({ now: this.now, stock: this.stock(info), affected: this.outOfAction(d, problem), demandPerDay: info.demandPerDay });
  }

  /**
   * Chargers that are no use while this lasts. With the power gone that is all of them, even
   * those whose battery is too full to show it.
   */
  private outOfAction(d: Desk, problem: Problem): DockId[] {
    const docks = docksOf({ problem }, d.info);
    if (problem.scope !== 'dock' && problem.pattern !== 'mixed') return docks;
    return docks.filter((x) => isBad(d.reading.states.get(x)) || problem.affected.includes(x));
  }

  private desk(id: string): Desk {
    const d = this.desks.get(id);
    if (!d) throw new Error(`Unknown station ${id}`);
    return d;
  }

  private stock(info: StationInfo): StockView {
    const listed = new Set(this.o.directory.inbound(info.id).filter((x) => x.promised).map((x) => x.id));
    // Promises made a moment ago, which the company's own system does not show yet.
    const fresh = this.promises.filter((p) => p.to === info.id && this.now - p.t < 2 * MIN && !listed.has(p.driverId));
    return stockOf(this.log, info.id, info.docks, (listed.size + fresh.length) * CONFIG.drivers.batteriesPerSwap);
  }

  /** Whole stations first, then rows, then single chargers. Older before newer. */
  private openCases(stationId?: string): CaseState[] {
    return (stationId ? this.desk(stationId).cases : this.cases)
      .filter(isOpen)
      .sort((a, b) => SIZE[b.problem.scope] - SIZE[a.problem.scope] || a.openedAt - b.openedAt);
  }

  private asking(stationId: string): CaseState | undefined {
    return this.openCases(stationId).find((c) => c.pending?.kind === 'ask');
  }

  private emit(c: CaseState, e: Undated): void {
    const event = { t: this.now, ...e } as CaseEvent;
    apply(c, event);
    this.record.push({ stationId: c.stationId, caseId: c.id, event });
  }

  private open(d: Desk, problem: Problem): CaseState {
    const id = `CH-${String(this.cases.length + 1).padStart(4, '0')}`;
    const opened = { t: this.now, type: 'opened' as const, id, stationId: d.info.id, problem, priors: this.priorsFor(d, problem) };
    const event: Extract<CaseEvent, { type: 'opened' }> = { ...opened, emptyIn: this.emptyIn(d, problem) };
    const c = openCase(event);
    this.cases.push(c);
    d.cases.push(c);
    this.record.push({ stationId: d.info.id, caseId: id, event });
    return c;
  }

  /** Minutes until the charged batteries run out. Null if they last, or if nobody has counted them yet. */
  private emptyIn(d: Desk, problem: Problem): number | null {
    return this.isLooking(d) ? null : this.impactOf(d, problem).emptyIn;
  }

  private tell(d: Desk, c: CaseState | null, text: Text, extra: { tone?: Tone; question?: Question } = {}): void {
    const { tone = 'plain', question } = extra;
    const buttons = question && buttonsFor(question);
    d.thread.push({ t: this.now, from: 'agent', text, tone, ...(buttons ? { buttons } : {}) });
    this.effects.push({
      kind: 'message', stationId: d.info.id, caseId: c?.id ?? null, text, tone,
      ...(question ? { question } : {}), ...(buttons ? { buttons } : {}),
    });
  }

  // ── Noticing ────────────────────────────────────────────────────────────────────────────

  private notice(d: Desk): void {
    const { reading, info } = d;
    if (reading.alarm && !this.openCases(info.id).some((c) => c.phase === 'danger')) {
      return this.raiseDanger(d, 'hot_battery');
    }
    if (this.isLooking(d)) return;
    const now = new Set<string>();
    for (const p of reading.problems) {
      const key = keyOf(p);
      now.add(key);
      if (this.isCovered(d, p)) continue;
      const since = d.suspects.get(key) ?? this.now;
      d.suspects.set(key, since);
      const settling = p.scope !== 'station' && info.docks.some((x) => reading.states.get(x) === 'unsure');
      if (this.now - since >= (settling ? SETTLE_SEC : CONFIRM_SEC)) this.openOrReopen(d, p);
    }
    for (const key of d.suspects.keys()) if (!now.has(key)) d.suspects.delete(key);
  }

  /** Is an open case already dealing with this? */
  private isCovered(d: Desk, p: Problem): boolean {
    return this.openCases(d.info.id).some((c) => {
      if (keyOf(c.problem) === keyOf(p) || c.phase === 'danger') return true;
      const touched = switchedOffForUs(c);
      return (touched.length > 0 && p.affected.every((x) => touched.includes(x))) || this.speaksFor(c, p);
    });
  }

  /**
   * A bigger case speaks for the chargers inside it until it is being tested, and a little
   * longer, because after a repair they come back one after the other.
   */
  private speaksFor(c: CaseState, p: Problem): boolean {
    return contains(c.problem, p) && (c.phase !== 'testing' || this.now - c.test!.startedAt < SETTLE_SEC);
  }

  private openOrReopen(d: Desk, p: Problem): void {
    const { info } = d;
    d.suspects.delete(keyOf(p));

    const history = p.scope === 'dock' ? historyOf(this.log, info.id, p.affected, this.now) : 'clean';
    const before = d.cases.findLast((c) => c.closed?.how === 'fixed' && keyOf(c.problem) === keyOf(p));
    const recent = before && this.now - before.closed!.t <= loadTest.watchMin * MIN;
    // It has a new reason if the whole area is down, or if the battery already failed on another charger.
    const newReason = history === 'battery_failed_before' || this.areaCause(d, p) !== null;
    if (recent && !newReason && CAUSES[before.closed!.cause].endedBy !== 'power company') return this.reopen(d, before, p);

    this.absorb(d, p);
    this.firstClues(d, this.open(d, p), p);
  }

  /** What the batteries here and next door can tell, before anyone is asked anything. */
  private firstClues(d: Desk, c: CaseState, p: Problem): void {
    this.know(c, 'pattern', p.pattern, 'batteries');
    if (p.scope !== 'dock') return void this.askNeighbours(c, d.info);
    this.know(c, 'history', historyOf(this.log, d.info.id, p.affected, this.now), 'batteries');
    const temp = this.log.track(d.info.id, p.dock!)?.readings.at(-1)?.tempC ?? 0;
    this.know(c, 'pack_temp', temp >= CONFIG.sensing.hotC ? 'hot' : 'normal', 'batteries');
  }

  /** A whole row or station has stopped, so the single chargers inside it were never the point. */
  private absorb(d: Desk, p: Problem, except?: CaseState): void {
    for (const c of this.openCases(d.info.id)) {
      if (c === except || !contains(p, c.problem)) continue;
      if (c.phase === 'checking' && this.now - c.openedAt < 5 * MIN) {
        this.withdraw(d, c);
        this.emit(c, { type: 'closed', cause: topCause(this.belief(c)).cause, how: 'merged' });
        // It was there before. The conversation about it stops here, and starts again later.
      } else if (c.pending && c.phase !== 'testing') this.emit(c, { type: 'withdrawn' });
    }
  }

  private refocus(d: Desk, c: CaseState, problem: Problem, why: 'bigger' | 'battery_moved', source: Evidence['source']): void {
    this.emit(c, { type: 'refocused', problem, why, emptyIn: this.emptyIn(d, problem) });
    this.know(c, 'pattern', problem.pattern, source);
    if (why === 'battery_moved') return;
    this.absorb(d, problem, c);
    this.askNeighbours(c, d.info);
  }

  /**
   * Most batteries are full most of the time, so often only one is low enough to show that
   * something is wrong. From here a dead charger and a dark station then look the same. Which
   * of the two it is matters more than anything else, so that comes first.
   * Returns true while the case has to wait for the partner's answer.
   */
  private settleSize(d: Desk, c: CaseState): boolean {
    if (!this.isSizeUnknown(d, c) || this.sizeFromNeighbours(d, c)) return false;
    if (c.problem.pattern === 'dock_weak' || c.partnerSilent || c.refused.has('how_many')) return false;
    if (this.mustQueue(c, HOW_MANY)) {
      this.queued.set(c.id, { clues: c.evidence.length, t: this.now });
      return true;
    }
    const note = `No other battery ${c.problem.scope === 'dock' ? 'in this row' : 'in the other rows'} can show whether there is power.`;
    this.emit(c, { type: 'decided', move: HOW_MANY, options: [], ms: 0, by: 'rule', note });
    this.askStep(d, c, 'how_many');
    return true;
  }

  private isSizeUnknown(d: Desk, c: CaseState): boolean {
    const { pattern, dock } = c.problem;
    if (latestFacts(c.evidence).has('how_many')) return false;
    if (pattern === 'dock_dead') return ![...d.reading.flowing].some((x) => x[0] === dock![0]);
    if (pattern === 'dock_weak') return ![...d.reading.states.values()].includes('ok');
    return pattern === 'row_dead' && d.reading.flowing.size === 0;
  }

  /** The same thing at the same moment further down the line is no coincidence. */
  private sizeFromNeighbours(d: Desk, c: CaseState): boolean {
    const signal = this.nextDoor(d.info);
    const { affected, dock, pattern } = c.problem;
    const weak = pattern === 'dock_weak';
    if (signal === (weak ? 'weak' : 'dead')) {
      this.refocus(d, c, { scope: 'station', pattern: weak ? 'all_weak' : 'all_dead', affected }, 'bigger', 'neighbours');
    } else if (signal === 'phase_dead' && pattern === 'dock_dead') {
      this.refocus(d, c, { scope: 'row', row: dock![0] as Row, pattern: 'row_dead', affected }, 'bigger', 'neighbours');
    } else return false;
    return true;
  }

  /** The partner has counted the chargers that are off. */
  private onSize(d: Desk, c: CaseState, outcome: string): void {
    const { affected, dock, scope } = c.problem;
    if (outcome === 'all') this.refocus(d, c, { scope: 'station', pattern: 'all_dead', affected }, 'bigger', 'partner');
    else if (scope !== 'dock') return;
    else if (outcome === 'row') this.refocus(d, c, { scope: 'row', row: dock![0] as Row, pattern: 'row_dead', affected }, 'bigger', 'partner');
    else if (outcome === 'one') {
      // Then it is this one, and there is no need to ask about its light.
      this.know(c, 'charger_light', 'off', 'partner');
      this.emit(c, { type: 'step_result', step: 'charger_light', outcome: 'off' });
    }
  }

  private reopen(d: Desk, c: CaseState, p: Problem): void {
    const fixed = c.fixedBy;
    this.emit(c, { type: 'reopened' });
    this.firstClues(d, c, p);
    // Whatever we did did not last, so it no longer speaks for that cause.
    if (fixed) this.recordStep(c, fixed, fixed.startsWith('reset') ? 'trips_again' : fixed === 'swap_test' ? 'unclear' : 'no_change');
    this.tell(d, c, say.stoppedAgain());
  }

  /** After a power cut, stuck chargers and dropped switches are much more likely than on a normal day. */
  private priorsFor(d: Desk, p: Problem): Priors {
    const base = this.o.priors?.() ?? BASE_PRIORS;
    if (this.now - d.powerBackAt > 45 * MIN) return base;
    return { ...base, charger_hung: base.charger_hung * (p.scope === 'dock' ? 6 : 1), main_trip: base.main_trip * 2 };
  }

  /** Puts a clue on record, unless it only repeats what is already there. */
  private know(c: CaseState, v: EvidenceVar, outcome: string, source: Evidence['source']): boolean {
    if (latestFacts(c.evidence).get(v) === outcome) return false;
    this.emit(c, { type: 'evidence', evidence: { var: v, outcome, source, t: this.now } });
    return true;
  }

  /** What the other stations on the same supply line are going through right now. */
  private nextDoor(info: StationInfo): NeighbourSignal | null {
    const near = this.byFeeder.get(info.feeder)!.filter((s) => s.id !== info.id);
    return neighbourSignal(near.map((s) => this.desk(s.id).reading));
  }

  /** The name of the area problem that explains this one, if there is one. */
  private areaCause(d: Desk, p: Problem): CauseId | null {
    const area = AREA_WIDE[this.nextDoor(d.info) ?? 'fine'];
    return area?.shows.includes(p.pattern) ? area.cause : null;
  }

  private askNeighbours(c: CaseState, info: StationInfo): boolean {
    const signal = this.nextDoor(info);
    if (signal === null) return false;
    const before = latestFacts(c.evidence).get('neighbours');
    if (signal === 'fine' && before && before !== 'fine') {
      // Their power is back. If ours follows in a moment, it was one and the same problem.
      const since = this.backNextDoor.get(c.id) ?? this.now;
      this.backNextDoor.set(c.id, since);
      if (c.phase === 'testing' || this.now - since < SETTLE_SEC) return false;
    }
    this.backNextDoor.delete(c.id);
    return this.know(c, 'neighbours', signal, 'neighbours');
  }

  // ── One step of one case ────────────────────────────────────────────────────────────────

  private advance(c: CaseState): void {
    const d = this.desk(c.stationId);
    if (c.phase === 'danger' || dangerFrom(d.safety, d.reading.alarm !== null)) return;
    if (this.isSuspended(c)) return;
    // No data, no conclusions.
    if (d.reading.blind || this.isLooking(d)) return;

    const news = this.refreshClues(c, d);
    const watching = c.pending?.kind === 'observe';
    if (c.phase !== 'testing' && !watching && cameBack(c, d.info, d.reading, this.log)) {
      this.withdraw(d, c);
      if (this.wasPartOfBigger(c)) return this.finish(d, c, topCause(this.belief(c)).cause, 'merged');
      return this.startTest(d, c, c.plan?.id === 'wait_power' ? 'power_back' : c.plan?.id === 'no_fault' ? 'new_battery' : 'came_back');
    }

    if (c.phase === 'testing') return this.runTest(d, c);
    if (c.pending?.kind === 'observe') return this.watchStep(d, c);
    if (c.pending?.kind === 'ask') return this.chase(d, c, news);
    if (c.phase === 'waiting') return this.watchPlan(d, c, news);
    if (c.phase === 'checking') this.decideNext(d, c);
  }

  /** A charger's own case has to wait while its whole row or station is down. */
  private isSuspended(c: CaseState): boolean {
    return this.openCases(c.stationId).some((o) => this.speaksFor(o, c.problem));
  }

  /** It started before the whole row or station was seen to be down, and it ended with it. */
  private wasPartOfBigger(c: CaseState): boolean {
    return this.desk(c.stationId).cases.some((o) => {
      if (!contains(o.problem, c.problem) || o.openedAt < c.openedAt) return false;
      return o.phase === 'testing' || (o.closed?.how === 'fixed' && this.now - o.closed.t < 10 * MIN);
    });
  }

  /** Watches for clues that arrive on their own. Returns true if something changed. */
  private refreshClues(c: CaseState, d: Desk): boolean {
    let news = false;
    if (c.problem.scope !== 'dock') news = this.askNeighbours(c, d.info);
    // A charger that was switched off for a repair is not "dead". Only read the pattern at rest.
    if (c.pending?.kind === 'observe' || c.phase === 'testing') return news;
    const same = d.reading.problems.find((p) => keyOf(p) === keyOf(c.problem));
    if (same) news = this.know(c, 'pattern', same.pattern, 'batteries') || news;
    if (c.problem.scope === 'dock' && same && !c.tried.some((x) => x.step === 'swap_test')) {
      // A second battery failing on the same charger is an exchange test that cost nobody anything.
      const h = historyOf(this.log, d.info.id, c.problem.affected, this.now);
      if (h !== 'clean') news = this.know(c, 'history', h, 'batteries') || news;
    }
    return news;
  }

  // ── Deciding ────────────────────────────────────────────────────────────────────────────

  private targetOf(d: Desk, c: CaseState): StepTarget {
    const { scope, row, dock } = c.problem;
    if (scope !== 'dock') return row ? { row } : {};
    // For an exchange, use the healthy charger whose battery wants the most current.
    const soc = (x: DockId) => this.log.track(d.info.id, x)?.readings.at(-1)?.soc ?? 1;
    const donor = d.info.docks
      .filter((x) => x !== dock && d.reading.states.get(x) === 'ok' && soc(x) < 0.8)
      .sort((a, b) => soc(a) - soc(b))[0];
    return { dock: dock!, row: dock![0] as Row, ...(donor ? { donor } : {}) };
  }

  private guardState(d: Desk, c: CaseState): GuardState {
    return {
      now: this.now, docks: d.info.docks, scope: c.problem.scope, safety: d.safety,
      hotBattery: d.reading.alarm !== null, resets: this.resetsAt(d.info.id),
      seen: latestFacts(c.evidence), refused: c.refused,
      bad: new Set(d.info.docks.filter((x) => isBad(d.reading.states.get(x)))),
    };
  }

  /** Resets asked for at this station in the last 12 hours, whichever case they belonged to. */
  private resetsAt(stationId: string): GuardState['resets'] {
    const resets: GuardState['resets'] = {};
    for (const c of this.desk(stationId).cases) {
      for (const e of c.events) {
        if ((e.type !== 'asked' && e.type !== 'answered') || e.question.kind !== 'step' || this.now - e.t > 12 * 60 * MIN) continue;
        const turn = switchOf(e.question.step, e.question.target);
        if (!turn) continue;
        if (e.type === 'asked') resets[turn] = (resets[turn] ?? 0) + 1;
        else if (e.outcome === 'cannot') resets[turn] = (resets[turn] ?? 1) - 1;
      }
    }
    return resets;
  }

  private plannerInput(d: Desk, c: CaseState): PlannerInput {
    const target = this.targetOf(d, c);
    const belief = this.belief(c);
    const tried = new Set(c.tried.map((x) => x.step));
    const useful = (s: CheckId) => s !== 'how_many' && !tried.has(s) && (s !== 'swap_test' || target.donor !== undefined);
    const steps = c.partnerSilent ? [] : allowedChecks(target, this.guardState(d, c)).filter(useful);
    const technicians = this.technicians();
    const here = this.visitHere(d) !== undefined;
    const now = pickTechnician({ belief, at: d.info, technicians, when: 'now' });
    const planned = pickTechnician({ belief, at: d.info, technicians, when: 'planned' });
    const waited = c.plan?.id === 'wait_power' ? (this.now - c.plan.since) / MIN : 0;
    return {
      belief, scope: c.problem.scope, steps, again: this.worthASecondLook(d, c), seen: latestFacts(c.evidence), loss: this.impact(c).loss,
      technician: now && planned ? { nowIn: here ? 0 : now.etaMin, plannedIn: planned.etaMin } : null,
      powerBackIn: Math.max(15, timing.powerCutMin - waited),
      ruledOut: [...c.ruledOut, ...NEED_PARTNER.filter((p) => c.partnerSilent || c.refused.has(p))],
    };
  }

  /**
   * People misread things. An answer that keeps a repair off the table may be asked for once
   * more. The planner decides if that is worth their time.
   */
  private worthASecondLook(d: Desk, c: CaseState): CheckId[] {
    if (c.partnerSilent) return [];
    const target = this.targetOf(d, c);
    const open = (s: StepId) => !c.tried.some((x) => x.step === s) && !c.refused.has(s) && !c.ruledOut.includes(s as PlanId);
    const gates = Object.values(STEPS).filter((s) => s.needs && open(s.id));
    return allowedChecks(target, this.guardState(d, c)).filter((look) => {
      const answer = c.tried.find((x) => x.step === look);
      if (!answer || answer.again || c.evidence.findLast((e) => e.var === look)?.source !== 'partner') return false;
      return gates.some(({ needs }) => needs!.step === look && needs!.outcome !== answer.outcome);
    });
  }

  private decideNext(d: Desk, c: CaseState): void {
    if (c.phase !== 'checking' || c.pending || this.isLooking(d)) return;
    const late = this.thinking.get(c.id);
    if (late) {
      // Still waiting for the brain. If it takes too long the planner's choice goes ahead.
      if (this.now - late.since >= BRAIN_SEC) this.choose(c.id, late.decision.best.move, 'planner', 'The model took too long.');
      return;
    }
    // Nothing new, and somebody else is still talking to the partner. No need to think it all through again.
    const turn = this.queued.get(c.id);
    if (turn && turn.clues === c.evidence.length && this.now - turn.t < 5 * MIN && this.isBusy(c)) return;
    if (this.settleSize(d, c)) return;

    const input = this.plannerInput(d, c);
    const started = performance.now();
    const decision = (this.o.decide ?? decide)(input);
    const ms = performance.now() - started;
    if (this.mustQueue(c, decision.best.move)) {
      this.queued.set(c.id, { clues: c.evidence.length, t: this.now });
      return;
    }
    this.queued.delete(c.id);

    const picked = this.o.brain?.pick(c, decision, input) ?? 'planner';
    if (picked === 'later') {
      this.thinking.set(c.id, { decision, since: this.now });
      return;
    }
    const move = picked === 'planner' ? decision.best.move : picked;
    this.emit(c, { type: 'decided', move, options: decision.options, ms, by: picked === 'planner' ? 'planner' : 'claude' });
    this.carryOut(d, c, move);
  }

  /** The answer from a brain that said `'later'`. Moves that were not on the menu are refused. */
  choose(caseId: string, move: Move, by: 'planner' | 'claude', note?: string): void {
    const waiting = this.thinking.get(caseId);
    const c = this.cases.find((x) => x.id === caseId);
    this.thinking.delete(caseId);
    if (!waiting || !c || c.phase !== 'checking' || c.pending) return;
    const listed = waiting.decision.options.find((o) => sameMove(o.move, move));
    const final = (listed ?? waiting.decision.best).move;
    this.emit(c, {
      type: 'decided', move: final, options: waiting.decision.options, ms: 0, by: listed ? by : 'planner',
      ...(note || !listed ? { note: listed ? note : 'The model chose something that was not on the menu.' } : {}),
    });
    this.carryOut(this.desk(c.stationId), c, final);
  }

  /** One conversation at a time: a case waits its turn if another one is talking to the partner. */
  private mustQueue(c: CaseState, move: Move): boolean {
    const talks = move.kind === 'step' || move.plan === 'set_aside' || move.plan === 'recharge_meter';
    return talks && this.isBusy(c);
  }

  /** Is a more important case at this station talking to the partner, or about to? */
  private isBusy(c: CaseState): boolean {
    for (const o of this.openCases(c.stationId)) {
      if (o === c) return false;
      if (o.pending || (o.phase === 'checking' && !this.isSuspended(o))) return true;
    }
    return false;
  }

  // ── Carrying out a decision ─────────────────────────────────────────────────────────────

  private carryOut(d: Desk, c: CaseState, move: Move, top = topCause(this.belief(c)).cause): void {
    if (move.kind === 'step') return this.askStep(d, c, move.step);
    const plan = (id: PlanId, minutes: number | null) =>
      this.emit(c, { type: 'plan', plan: id, until: minutes === null ? null : this.now + minutes * MIN });

    switch (move.plan) {
      case 'wait_power': {
        plan('wait_power', timing.patience * (top === 'phase_loss' ? timing.phaseBackMin : top === 'low_voltage' ? timing.lowVoltageMin : timing.powerCutMin));
        // Drivers first, so that the message can say how many were moved.
        if (this.o.parts?.moveDrivers !== false) this.protectDrivers(d);
        const text =
          top === 'grid_outage' ? say.areaCut(c.moves.length)
          : top === 'low_voltage' ? say.lowVoltage()
          : top === 'phase_loss' ? say.phaseMissing(c.problem.row ?? 'R')
          : say.waitForPower();
        return this.tell(d, c, text);
      }
      case 'recharge_meter':
      case 'set_aside':
        return this.askStep(d, c, move.plan);
      case 'no_fault':
        plan('no_fault', null);
        return this.tell(d, c, say.quietBattery(c.problem.dock ?? ''));
      case 'tech_now':
        return this.book(d, c, 'now');
      case 'tech_planned':
        return this.book(d, c, 'planned');
      case 'human':
        return this.handOver(d, c);
    }
  }

  /** The only way an instruction reaches a partner. */
  private askStep(d: Desk, c: CaseState, step: StepId): void {
    const target = this.targetOf(d, c);
    const verdict = checkStep(step, target, this.guardState(d, c));
    if (!verdict.ok) {
      if (verdict.rule === 'danger_first') return this.ask(d, c, { kind: 'safety' });
      if (verdict.rule === 'danger') return this.raiseDanger(d, 'partner_report');
      const move: Move = STEPS[step].scopes.length ? { kind: 'step', step: step as CheckId } : { kind: 'plan', plan: step as PlanId };
      return this.emit(c, { type: 'blocked', move, rule: verdict.rule, why: verdict.why });
    }
    const battery = (x?: DockId) => (x ? this.log.track(d.info.id, x)?.batteryId : undefined);
    const was = target.dock ? { was: { dock: battery(target.dock), donor: battery(target.donor) } } : {};
    if (step === 'set_aside' && was.was?.dock) {
      this.effects.push({ kind: 'block_battery', stationId: d.info.id, batteryId: was.was.dock, why: 'locked' });
    }
    const again = STEPS[step].kind === 'look' && c.tried.some((x) => x.step === step);
    this.ask(d, c, { kind: 'step', step, target, ...(again && { again }), ...was });
  }

  private ask(d: Desk, c: CaseState, question: Question): void {
    const first = !c.events.some((e) => e.type === 'asked');
    this.emit(c, { type: 'asked', question });
    if (first) this.tell(d, c, say.hello(d.info.partner, c.problem));
    this.tell(d, c, textOf(question), { question });
  }

  private withdraw(d: Desk, c: CaseState): void {
    if (c.pending?.kind !== 'ask') return;
    this.emit(c, { type: 'withdrawn' });
    this.tell(d, c, say.neverMind());
  }

  /** Everyone we can still count on today. */
  private technicians(): TechnicianView[] {
    const all = this.o.directory.technicians();
    const reliable = all.filter((t) => this.now - (this.noShows.get(t.id) ?? -Infinity) > 3 * 60 * MIN);
    return reliable.length ? reliable : all;
  }

  /** Nobody came. Say so, and decide again with what is known now. */
  private chaseTechnician(d: Desk): void {
    const late = this.openCases(d.info.id).filter(
      (c) => c.phase === 'waiting' && c.visit?.arrivedAt === null && this.now >= Math.max(c.visit.dueAt, this.resumedAt) + timing.lateAfterMin * MIN,
    );
    if (!late.length) return;
    this.effects.push({ kind: 'cancel_technician', stationId: d.info.id, caseId: late[0]!.id });
    for (const c of late) {
      const { technicianId } = c.visit!.visit;
      this.noShows.set(technicianId, this.now);
      this.emit(c, { type: 'technician_late', technicianId });
    }
    this.tell(d, late[0]!, say.technicianLate());
  }

  /** The visit of a technician who is at the station right now. */
  private visitHere(d: Desk): Visit | undefined {
    return this.openCases(d.info.id).find((c) => c.visit && c.visit.arrivedAt !== null)?.visit?.visit;
  }

  /** Someone who is at the station already takes this on as well. */
  private join(c: CaseState, visit: Visit, job: JobCard): void {
    this.emit(c, { type: 'plan', plan: 'tech_now', until: null });
    this.emit(c, { type: 'technician_booked', when: 'now', visit: { ...visit, etaMin: 0 }, job });
    this.emit(c, { type: 'technician_arrived' });
  }

  private jobCard(c: CaseState, missing: Visit['missing']): JobCard {
    const belief = this.belief(c);
    const likely = ranked(belief).slice(0, 3).filter((x) => x.p >= 0.05);
    const wasReset = c.tried.some((x) => x.step === 'reset_main' || x.step === 'reset_row');
    return {
      problem: whatIsWrong(c.problem), likely, tried: c.tried, carry: partsFor(belief), missing,
      warnings: jobWarnings(likely[0]!.cause, wasReset),
    };
  }

  private book(d: Desk, c: CaseState, when: 'now' | 'planned'): void {
    const here = this.visitHere(d);
    if (here) {
      const job = this.jobCard(c, here.missing);
      this.join(c, here, job);
      this.effects.push({ kind: 'add_to_visit', stationId: d.info.id, caseId: c.id, technicianId: here.technicianId, job });
      return this.tell(d, c, say.technicianIsHere(here.name));
    }
    const visit = pickTechnician({ belief: this.belief(c), at: d.info, technicians: this.technicians(), when });
    if (!visit) return this.carryOut(d, c, { kind: 'plan', plan: 'human' });

    const wasReset = c.tried.some((x) => x.step === 'reset_main' || x.step === 'reset_row');
    const job = this.jobCard(c, visit.missing);
    this.emit(c, { type: 'plan', plan: when === 'now' ? 'tech_now' : 'tech_planned', until: null });
    // One trip serves every open case at the station. That includes this one: it may have been
    // tested again since, while the technician was still on the way.
    const expected = this.openCases(d.info.id).filter((o) => o.visit?.arrivedAt === null);
    const booked = expected.find((o) => o.visit!.when === 'now' || when === 'planned')?.visit;
    if (booked) {
      const eta = Math.max(1, Math.round((booked.dueAt - this.now) / MIN));
      return this.emit(c, { type: 'technician_booked', when: booked.when, visit: { ...booked.visit, etaMin: eta }, job });
    }
    // Someone is coming now, so the round they were waiting for is not needed.
    if (expected.length) this.effects.push({ kind: 'cancel_technician', stationId: d.info.id, caseId: c.id });
    for (const o of expected.filter((x) => x !== c)) {
      const its = o.events.findLast((e) => e.type === 'technician_booked')!;
      this.emit(o, { type: 'technician_booked', when, visit, job: its.job });
    }
    this.emit(c, { type: 'technician_booked', when, visit, job });
    this.effects.push({ kind: 'book_technician', stationId: d.info.id, caseId: c.id, when, visit, job });
    const text =
      when === 'now' ? say.technicianNow(visit.name, visit.etaMin, wasReset)
      : c.problem.scope === 'dock' ? say.technicianPlanned(c.problem.dock!, visit.etaMin)
      : say.technicianComing(visit.etaMin);
    this.tell(d, c, text);
  }

  // ── Listening to the partner ────────────────────────────────────────────────────────────

  private onButton(d: Desk, outcome: string): void {
    const c = this.asking(d.info.id);
    if (c?.pending?.kind !== 'ask') return;
    const answer = buttonsFor(c.pending.question).find((b) => b.outcome === outcome);
    if (!answer) return;
    d.thread.push({ t: this.now, from: 'partner', text: answer.label, tone: 'plain' });
    this.onAnswer(d, c, c.pending.question, outcome);
  }

  private onText(d: Desk, text: string, ready?: Understood): void {
    const c = this.asking(d.info.id);
    const question = c?.pending?.kind === 'ask' ? c.pending.question : null;
    const u = ready ?? readWords(text, { asked: question, scope: c?.problem.scope ?? 'station' });
    d.lang = u.lang;
    d.thread.push({ t: this.now, from: 'partner', text, tone: 'plain' });

    if (u.danger === true) {
      d.safety = { answer: 'danger', t: this.now };
      return this.raiseDanger(d, 'partner_report', text);
    }
    if (!c || !question) {
      if (!this.isLooking(d)) return this.tell(d, null, this.status(d));
      d.owesReply = true;
      return;
    }
    if (question.kind === 'safety') {
      return u.danger === false ? this.onAnswer(d, c, question, 'clear', text) : this.unclear(d, c, text);
    }

    const factFor = (v: string) => u.facts.find((f) => f.var === v)?.outcome;
    if (question.kind === 'switch_after_reset') {
      const at = factFor(question.step === 'reset_main' ? 'main_switch' : 'row_switch');
      return at ? this.onAnswer(d, c, question, at, text) : this.unclear(d, c, text);
    }

    // News about something else is worth keeping, whatever we asked.
    const extra = u.facts.filter((f) => f.var !== question.step && STEPS[f.var].scopes.includes(c.problem.scope));
    const { kind } = STEPS[question.step];
    if (kind === 'look') {
      for (const f of extra) this.know(c, f.var, f.outcome, 'partner');
      const outcome = factFor(question.step);
      if (outcome) return this.onAnswer(d, c, question, outcome, text);
      if (extra.length === 0) return this.unclear(d, c, text);
      for (const f of extra) this.emit(c, { type: 'step_result', step: f.var, outcome: f.outcome });
      this.emit(c, { type: 'withdrawn' });
      return this.decideNext(d, c);
    }
    const dropped = question.step.startsWith('reset') && factFor(question.step === 'reset_main' ? 'main_switch' : 'row_switch') === 'down';
    if (dropped) {
      this.emit(c, { type: 'answered', question, outcome: 'done', heard: text });
      return this.finishStep(d, c, question.step, 'trips_again');
    }
    if (u.done || u.saysFixed) return this.onAnswer(d, c, question, u.done ?? 'done', text);
    this.unclear(d, c, text);
  }

  private unclear(d: Desk, c: CaseState, heard: string): void {
    if (c.pending?.kind !== 'ask') return;
    this.emit(c, { type: 'unclear', heard });
    const { question, unclear } = c.pending;
    // Danger is never assumed away: keep asking. Any other question can be skipped.
    if (unclear >= 3 && question.kind === 'step') return this.onAnswer(d, c, question, 'cannot', heard);
    this.tell(d, c, say.unclear(textOf(question)), { question });
  }

  private onAnswer(d: Desk, c: CaseState, question: Question, outcome: string, heard?: string): void {
    this.emit(c, { type: 'answered', question, outcome, ...(heard ? { heard } : {}) });
    if (question.kind === 'safety') {
      d.safety = { answer: outcome as 'clear' | 'danger', t: this.now };
      if (outcome === 'danger') return this.raiseDanger(d, 'partner_report', heard);
      return this.decideNext(d, c);
    }
    if (question.kind === 'switch_after_reset') {
      this.know(c, question.step === 'reset_main' ? 'main_switch' : 'row_switch', outcome, 'partner');
      // If the reset had worked and the switch is still up, this is a new problem and the reset says nothing about it.
      const other = c.fixedBy === question.step ? 'unclear' : 'no_change';
      return this.finishStep(d, c, question.step, outcome === 'down' ? 'trips_again' : other);
    }
    if (outcome === 'cannot') return this.decideNext(d, c);
    if (STEPS[question.step].kind === 'look') {
      this.know(c, question.step as CheckId, outcome, 'partner');
      this.emit(c, { type: 'step_result', step: question.step, outcome });
      if (question.step === 'how_many') this.onSize(d, c, outcome);
      return this.decideNext(d, c);
    }
    // Something was done. The batteries will tell how it went (see watchStep).
  }

  /** A partner who does not answer gets one reminder. After that the case goes on without them. */
  private chase(d: Desk, c: CaseState, news: boolean): void {
    if (c.pending?.kind !== 'ask') return;
    const { question, askedAt, reminded } = c.pending;
    if (question.kind === 'step' && question.step === 'how_many' && (!this.isSizeUnknown(d, c) || this.sizeFromNeighbours(d, c))) {
      this.withdraw(d, c);
      return this.decideNext(d, c);
    }
    if (news && question.kind !== 'switch_after_reset') {
      // Perhaps the batteries have just answered the question for us.
      const best = (this.o.decide ?? decide)(this.plannerInput(d, c)).best.move;
      if (best.kind === 'plan' && best.plan === 'wait_power') {
        this.withdraw(d, c);
        return this.decideNext(d, c);
      }
    }
    const step = question.kind === 'step' ? STEPS[question.step].minutes : 1;
    const waited = (this.now - Math.max(askedAt, this.resumedAt)) / MIN - step;
    if (waited >= timing.giveUpAfterMin) {
      this.emit(c, { type: 'partner_silent' });
      if (question.kind === 'switch_after_reset') return this.finishStep(d, c, question.step, 'trips_again');
      if (c.phase !== 'testing') this.decideNext(d, c);
    } else if (!reminded && waited >= timing.remindAfterMin) {
      this.emit(c, { type: 'reminded' });
      this.tell(d, c, say.reminder(textOf(question)), { question });
    }
  }

  private status(d: Desk): Text {
    const states = [...d.reading.states.values()];
    const working = states.filter((s) => s === 'ok').length;
    return say.status(working, working + states.filter((s) => isBad(s)).length);
  }

  // ── Results ─────────────────────────────────────────────────────────────────────────────

  private watchStep(d: Desk, c: CaseState): void {
    if (c.pending?.kind !== 'observe') return;
    const p = { ...c.pending, since: Math.max(c.pending.since, this.resumedAt) };
    const movesBattery = p.step === 'set_aside' || p.step === 'swap_test' || p.step === 'low_battery';
    if (movesBattery && !batteryMoved(p, d.info, this.log)) {
      if (this.now - p.since < 3 * MIN) return;
      if (!p.askedTwice) {
        this.emit(c, { type: 'not_done', step: p.step });
        return this.tell(d, c, say.sameBattery(p.target.dock!));
      }
      return this.finishStep(d, c, p.step, p.step === 'swap_test' ? 'unclear' : 'no_change');
    }
    const outcome = stepOutcome(c, p, d.info, this.log, this.now);
    if (!outcome) return;
    if (outcome === 'battery_bad') {
      // It is the battery, and since the exchange that battery is on the other charger.
      this.recordStep(c, p.step, outcome);
      const moved: Problem = { scope: 'dock', dock: p.target.donor!, pattern: 'dock_dead', affected: [p.target.donor!] };
      this.refocus(d, c, moved, 'battery_moved', 'batteries');
      return this.decideNext(d, c);
    }
    if (outcome === 'no_change' && (p.step === 'reset_main' || p.step === 'reset_row')) return this.askSwitch(d, c, p.step);
    this.finishStep(d, c, p.step, outcome);
  }

  /** A switch that drops again means a short. One that stays up means the fault is somewhere else. */
  private askSwitch(d: Desk, c: CaseState, step: 'reset_main' | 'reset_row'): void {
    const question: Question = { kind: 'switch_after_reset', step, target: this.targetOf(d, c) };
    this.emit(c, { type: 'asked', question });
    this.tell(d, c, say.switchAfterReset(), { question });
  }

  private recordStep(c: CaseState, step: StepId, outcome: string): void {
    this.emit(c, { type: 'step_result', step, outcome });
    if (STEPS[step].scopes.length) this.know(c, step as CheckId, outcome, 'batteries');
  }

  private finishStep(d: Desk, c: CaseState, step: StepId, outcome: string): void {
    this.recordStep(c, step, outcome);
    if (step === 'low_battery') return; // back to the load test
    if (outcome === 'recovers' || outcome === 'both_fine') return this.startTest(d, c, 'step');
    if (step === 'recharge_meter' || step === 'set_aside') this.emit(c, { type: 'plan_failed', plan: step });
    if (step !== 'swap_test') this.tell(d, c, say.notYet(c.problem.affected, c.problem.scope !== 'dock'));
    this.decideNext(d, c);
  }

  private watchPlan(d: Desk, c: CaseState, news: boolean): void {
    const plan = c.plan;
    if (!plan) return this.emit(c, { type: 'plan_failed', plan: 'wait_power' });
    const expired = plan.until !== null && this.now >= plan.until;
    const facts = latestFacts(c.evidence);
    // Neighbours have power again and we do not: this is not, or no longer, an area problem.
    const alone = plan.id === 'wait_power' && news && facts.get('neighbours') === 'fine';
    const notQuiet = plan.id === 'no_fault' && news && facts.get('pattern') !== 'dock_silent';
    if (expired || alone || notQuiet) {
      this.emit(c, { type: 'plan_failed', plan: plan.id });
      this.decideNext(d, c);
    }
  }

  /** The part of a technician's report that is about this case. */
  private workFor(c: CaseState, report: readonly Repair[]): Repair[] {
    const { scope, dock, row } = c.problem;
    if (scope === 'dock') return report.filter((w) => w.dock === dock);
    const supply = report.filter((w) => !w.dock);
    if (scope === 'station') return supply;
    const stationToo = this.openCases(c.stationId).some((o) => o.problem.scope === 'station');
    return supply.filter((w) => w.row === row || (!w.row && !stationToo));
  }

  private onTechnicianDone(d: Desk, report: Repair[]): void {
    const here = this.visitHere(d);
    for (const c of this.openCases(d.info.id)) {
      const work = this.workFor(c, report);
      if (!c.visit && c.phase !== 'human') {
        if (!work.length) continue;
        // They dealt with this too, before anyone had asked.
        this.withdraw(d, c);
        if (here) this.join(c, here, this.jobCard(c, here.missing));
      }
      this.emit(c, { type: 'technician_done', work });
      const mine = work.map((w) => w.cause);
      const outside = mine.find(notRepairable);
      this.know(c, 'technician', outside ?? mine[0] ?? 'nothing', 'technician');
      if (outside === 'supply_cut') this.know(c, 'meter', 'cut', 'technician');
      if (!outside) {
        this.startTest(d, c, 'technician');
        continue;
      }
      // The visit has told us what it is, but there is nothing here for a technician to repair.
      this.letTechnicianGo(d, c);
      this.emit(c, { type: 'plan_failed', plan: 'tech_now' });
      this.decideNext(d, c);
    }
  }

  private letTechnicianGo(d: Desk, c: CaseState): void {
    if (!c.visit) return;
    this.emit(c, { type: 'technician_left' });
    if (!this.openCases(d.info.id).some((o) => o.visit)) this.effects.push({ kind: 'technician_may_leave', stationId: d.info.id });
  }

  // ── The load test, and closing ──────────────────────────────────────────────────────────

  private startTest(d: Desk, c: CaseState, why: TestReason): void {
    if (this.o.parts?.loadTest === false) return this.closeUnproven(d, c);
    const { scope } = c.problem;
    const afterTrip = c.tried.some((x) => x.step === 'reset_main' || x.step === 'reset_row');
    // Chargers without a battery cannot take part. Unless nobody knows yet which ones those are.
    const all = docksOf(c, d.info);
    const heard = all.filter((x) => d.reading.states.get(x) !== 'empty');
    const docks = scope === 'dock' || !heard.length || this.isLooking(d) ? all : heard;
    // A loose plug can hold for five minutes by luck, whoever says it has been repaired.
    const comesAndGoes = scope === 'dock' && c.evidence.some((e) => e.var === 'pattern' && e.outcome === 'dock_flicker');
    const minutes =
      comesAndGoes ? loadTest.minutesUnexplained
      : why === 'came_back' ? (scope === 'dock' ? loadTest.minutesUnexplained : loadTest.minutesAfterTrip)
      : afterTrip ? loadTest.minutesAfterTrip
      : loadTest.minutes;
    const minAmps = minAmpsFor(c);
    this.emit(c, {
      type: 'test_started', why,
      test: {
        scope, docks, minutes, proven: [], ...(minAmps ? { minAmps } : {}),
        since: why === 'step' || why === 'technician' ? Math.max(c.lastChange, this.resumedAt) : this.now,
      },
    });
    if (why !== 'new_battery') this.tell(d, c, say.testing(minutes, docks, scope !== 'dock'));
  }

  private runTest(d: Desk, c: CaseState): void {
    if (c.pending?.kind === 'observe') this.watchStep(d, c);
    if (c.pending?.kind === 'ask') this.chase(d, c, false);
    const test = c.test?.spec;
    if (!test) return;
    const r = checkLoad(this.log, d.info.id, { ...test, since: Math.max(test.since, this.resumedAt) }, this.now);
    const fresh = r.docks.filter((x) => x.state === 'passed' && !test.proven.includes(x.dock)).map((x) => x.dock);
    if (fresh.length) this.emit(c, { type: 'proven', docks: fresh });

    if (r.result === 'passed') {
      const passed = r.docks.filter((x) => x.state === 'passed').map((x) => x.dock);
      const stillBad = r.docks.filter((x) => x.state === 'failed').map((x) => x.dock);
      this.withdraw(d, c);
      this.emit(c, { type: 'test_passed', docks: passed, stillBad });
      this.close(d, c, stillBad);
    } else if (r.result === 'failed') {
      // If everything around it went dark as well, that is a case of its own and says nothing about this one.
      if (!d.reading.problems.some((p) => contains(p, c.problem))) this.onTestFailed(d, c, r);
    } else if (this.wantsLowBattery(c, r)) this.askStep(d, c, 'low_battery');
  }

  /** One charger, a full battery, and nothing learned for ten minutes: ask for a low one, once. */
  private wantsLowBattery(c: CaseState, r: LoadResult): boolean {
    if (c.problem.scope !== 'dock' || c.pending || c.partnerSilent || r.docks[0]?.state !== 'needs_low_battery') return false;
    const started = c.events.findLast((e) => e.type === 'test_started')!.t;
    const already = c.events.some((e) => e.t >= started && e.type === 'asked');
    return !already && this.now - started >= 10 * MIN && !this.mustQueue(c, { kind: 'step', step: 'lights' });
  }

  private onTestFailed(d: Desk, c: CaseState, r: LoadResult): void {
    const failed = r.docks.filter((x) => x.state === 'failed').map((x) => x.dock);
    const why = c.test!.why;
    this.withdraw(d, c);
    this.emit(c, { type: 'test_failed', docks: failed });
    const area = c.withHuman ? null : this.areaCause(d, c.problem);
    if (area) {
      // Nobody's repair is to blame. It gets its test when the area has power again.
      this.letTechnicianGo(d, c);
      const move: Move = { kind: 'plan', plan: 'wait_power' };
      this.emit(c, { type: 'decided', move, options: [], ms: 0, by: 'rule', note: 'The whole area lost power during the test.' });
      return this.carryOut(d, c, move, area);
    }
    if (why === 'technician' && (c.visit || c.withHuman)) {
      this.effects.push({ kind: 'technician_not_done', stationId: d.info.id, docks: failed });
      if (c.withHuman) return;
      const booked = c.events.findLastIndex((e) => e.type === 'technician_booked');
      const attempts = c.events.slice(booked).filter((e) => e.type === 'technician_done').length;
      return attempts >= MAX_REPAIRS ? this.handOver(d, c) : this.emit(c, { type: 'plan', plan: 'tech_now', until: null });
    }
    this.tell(d, c, say.stoppedAgain());
    if (why === 'step' && c.fixedBy) {
      const step = c.fixedBy;
      if ((step === 'reset_main' || step === 'reset_row') && !c.partnerSilent) return this.askSwitch(d, c, step);
      this.recordStep(c, step, step.startsWith('reset') ? 'trips_again' : step === 'swap_test' ? 'unclear' : 'no_change');
      if (step === 'recharge_meter' || step === 'set_aside') this.emit(c, { type: 'plan_failed', plan: step });
    }
    this.decideNext(d, c);
  }

  private handOver(d: Desk, c: CaseState): void {
    this.emit(c, { type: 'handed_over', why: 'stuck' });
    this.effects.push({ kind: 'call_human', stationId: d.info.id, caseId: c.id, why: 'stuck' });
    this.tell(d, c, say.handedOver());
  }

  private close(d: Desk, c: CaseState, stillBad: DockId[]): void {
    const verdict = checkClose({ passedAt: c.passedAt, lastChange: c.lastChange });
    if (!verdict.ok) return this.emit(c, { type: 'blocked', move: { kind: 'plan', plan: 'no_fault' }, rule: verdict.rule, why: verdict.why });
    const cause = this.confirmedCause(c);
    this.finish(d, c, cause, 'fixed');

    if (bringsPowerBack(cause)) d.powerBackAt = this.now;
    if (c.problem.scope === 'dock' && (c.work.length || c.fixedBy)) this.log.forgetDock(d.info.id, c.problem.dock!);
    const { scope, row, dock } = c.problem;
    const text = scope === 'station' ? say.running(c.proven.length, stillBad) : scope === 'row' ? say.rowRunning(row!, c.proven.length) : say.dockRunning(dock!);
    this.tell(d, c, text, { tone: 'good' });
    this.o.onClosed?.(c);
  }

  /** Closes a case and lets go of the technician, unless another case still needs them. */
  private finish(d: Desk, c: CaseState, cause: CauseId, how: 'fixed' | 'merged'): void {
    const { visit } = c;
    this.emit(c, { type: 'closed', cause, how });
    if (!visit || this.openCases(d.info.id).some((o) => o.visit)) return;
    if (visit.arrivedAt === null) {
      this.emit(c, { type: 'technician_cancelled' });
      this.effects.push({ kind: 'cancel_technician', stationId: d.info.id, caseId: c.id });
    } else this.effects.push({ kind: 'technician_may_leave', stationId: d.info.id });
  }

  /** Only for the evaluation: what happens if we take everybody's word for it. */
  private closeUnproven(d: Desk, c: CaseState): void {
    this.emit(c, { type: 'closed', cause: this.confirmedCause(c), how: 'fixed' });
    this.effects.push({ kind: 'technician_may_leave', stationId: d.info.id });
  }

  /** What it turned out to be: the repair that worked, or the technician's report, or our best explanation. */
  private confirmedCause(c: CaseState): CauseId {
    const belief = this.belief(c);
    const best = (weight: (x: CauseId) => number) => ranked(belief).sort((a, b) => b.p * weight(b.cause) - a.p * weight(a.cause))[0]!.cause;
    const { fixedBy } = c;
    // Some steps can cure more than one thing. Then the other clues decide which it was.
    if (fixedBy) return best((x) => (STEPS[fixedBy].fixes.includes(x) ? 1 : 0));
    // Without a repair it went away by itself. A burnt charger does not do that. A power cut does.
    return c.work[0]?.cause ?? best((x) => CAUSES[x].endsAlone);
  }

  // ── Danger ──────────────────────────────────────────────────────────────────────────────

  private raiseDanger(d: Desk, what: 'partner_report' | 'hot_battery', heard?: string): void {
    let [c] = this.openCases(d.info.id);
    if (c?.phase === 'danger') return;
    c ??= this.open(d, { scope: 'station', pattern: 'mixed', affected: [] });
    const hot = what === 'hot_battery' ? d.reading.alarm : null;
    // This lasts until a person says it is safe. The alarm itself may not: burning destroys the tracker.
    d.safety = { answer: 'danger', t: this.now };
    this.thinking.delete(c.id);
    this.emit(c, { type: 'danger', what, ...(hot ? { dock: hot.dock, tempC: hot.tempC, rising: hot.why === 'heating' } : {}), ...(heard ? { heard } : {}) });
    this.emit(c, { type: 'handed_over', why: 'danger' });
    if (hot) this.effects.push({ kind: 'block_battery', stationId: d.info.id, batteryId: hot.batteryId, why: 'hot' });
    this.effects.push({ kind: 'call_human', stationId: d.info.id, caseId: c.id, why: 'danger' });
    this.tell(d, c, say.danger(), { tone: 'danger' });
    if (this.o.parts?.moveDrivers !== false) this.protectDrivers(d);
  }

  private onAllClear(d: Desk): void {
    d.safety = { answer: 'clear', t: this.now };
    for (const c of this.openCases(d.info.id)) if (c.phase === 'danger' || c.phase === 'human') this.emit(c, { type: 'all_clear' });
  }

  // ── Drivers ─────────────────────────────────────────────────────────────────────────────

  /**
   * Moves the drivers who would arrive to find nothing, as soon as that is foreseeable. A repair
   * does not end this: nothing was charged meanwhile, so the shelves stay empty for a while.
   */
  private protectDrivers(d: Desk): void {
    if (d.reading.blind) return;
    const cases = this.openCases(d.info.id);
    const danger = cases.some((x) => x.phase === 'danger');
    if (this.isLooking(d) && !danger) return;
    const bad = d.info.docks.filter((x) => isBad(d.reading.states.get(x)));
    const out = [...new Set([...bad, ...cases.flatMap((x) => (x.phase === 'testing' ? [] : this.outOfAction(d, x.problem)))])];
    const repaired = d.cases.findLast((x) => x.closed?.how === 'fixed' && x.problem.scope !== 'dock' && this.now - x.closed.t < timing.aftermathMin * MIN);
    const c = (danger || out.length >= 2 ? cases[0] : undefined) ?? repaired;
    if (!c) return;

    const inbound = this.o.directory.inbound(d.info.id).filter((x) => !x.promised && !d.seenTo.has(x.id));
    if (!inbound.length) return;
    const stock = danger ? { ready: 0, charging: [], held: 0 } : this.stock(d.info);
    const { moves, stranded } = planMoves({ inbound, stock, affected: out, backIn: this.backIn(cases[0] ?? c), nearby: () => this.nearby(d) });
    // Someone with nowhere to go today may have an option in a few minutes, so keep looking for them until they are close.
    const lost = this.isLooking(d) ? [] : stranded.filter((x) => x.etaMin <= 10);
    if (!moves.length && !lost.length) return;
    for (const x of [...moves.map((m) => m.driverId), ...lost.map((x) => x.id)]) d.seenTo.add(x);
    this.emit(c, { type: 'drivers_moved', moves, stranded: lost.length });
    if (!moves.length) return;
    this.promises = [...this.promises.filter((p) => this.now - p.t < 2 * MIN), ...moves.map((m) => ({ driverId: m.driverId, to: m.to, t: this.now }))];
    const told = moves.map((m) => ({ ...m, text: say.driverMoved(d.info.name, m.toName, m.km) }));
    this.effects.push({ kind: 'move_drivers', stationId: d.info.id, caseId: c.id, moves: told });
  }

  /** Best guess, in minutes, of when these chargers will work again. */
  private backIn(c: CaseState): number {
    const inMin = (t: Seconds) => Math.max(5, (t - this.now) / MIN);
    if (c.phase === 'danger') return 180;
    if (c.phase === 'human') return 90;
    if (c.phase === 'testing') return 5;
    if (c.visit) return (c.visit.arrivedAt === null ? inMin(c.visit.dueAt) : 0) + 30;
    if (c.plan?.id === 'wait_power') return Math.max(15, timing.powerCutMin - (this.now - c.plan.since) / MIN);
    return 20;
  }

  private nearby(d: Desk): NearbyStation[] {
    const out: NearbyStation[] = [];
    for (const o of d.around) {
      if (o.reading.blind || this.openCases(o.info.id).some((c) => c.problem.scope !== 'dock')) continue;
      const stock = this.stock(o.info);
      const own = this.o.directory.inbound(o.info.id).filter((x) => !x.promised && x.etaMin <= 40).length;
      const soon = stock.charging.filter((x) => !isBad(o.reading.states.get(x.dock)) && minutesToReady(x.soc) <= 30).length;
      const needed = Math.max(0, own * CONFIG.drivers.batteriesPerSwap - soon);
      out.push({ id: o.info.id, name: o.info.name, x: o.info.x, y: o.info.y, spare: stock.ready - stock.held - needed });
    }
    return out;
  }
}

/** Chargers the partner is switching off and on right now because we asked for it. */
function switchedOffForUs(c: CaseState): DockId[] {
  const p = c.pending;
  const at = p?.kind === 'observe' ? p : p?.kind === 'ask' && p.question.kind === 'step' ? p.question : null;
  if (!at || STEPS[at.step].kind !== 'do') return [];
  return [at.target.dock, at.step === 'swap_test' ? at.target.donor : undefined].filter((x) => x !== undefined);
}

const sameMove = (a: Move, b: Move): boolean =>
  a.kind === 'step' ? b.kind === 'step' && a.step === b.step : b.kind === 'plan' && a.plan === b.plan;
