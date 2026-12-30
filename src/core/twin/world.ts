import type { Directory, Effect, Question, Repair, Reply } from '../case/types.ts';
import { CAUSES } from '../catalog/causes.ts';
import { STEPS, type StepTarget } from '../catalog/steps.ts';
import { driversPerMinute } from '../think/impact.ts';
import type { BatterySample, CheckId, DockId, InboundDriver, Point, Row, Seconds, StationInfo, StepId, TechnicianView } from '../types.ts';
import { ROWS } from '../types.ts';
import { act, inWords, look, possibleAnswers, seesDanger, type Partner } from './people.ts';
import { DRIVER_NAMES, STATIONS, TECHNICIANS, type TechnicianSpec } from './places.ts';
import { between, pick, rng, wait, type Rng } from './rng.ts';
import { Feeder, StationTwin, type Fault } from './station.ts';

const MIN = 60;
/** Two drivers may both be called Irfan. */
const INITIALS = 'ABDGHJKLMNPRSTVY';
const KM_PER_MIN = 0.25;
/** Assumed: chance that somebody who misread a switch or a meter misreads it again when asked to look once more. */
const MISREAD_AGAIN = 0.3;
const ROAD = 1.3;
const km = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) * ROAD;

export interface Driver {
  id: string;
  name: string;
  /** Where they are heading now, and where they were going first. */
  to: string;
  first: string;
  from: Point;
  leftAt: Seconds;
  arriveAt: Seconds;
  rangeKm: number;
  promised: boolean;
}

interface Job {
  stationId: string;
  when: 'now' | 'planned';
  /** A planned job is done on the technician's round, not earlier. */
  notBefore: Seconds;
  from: Point;
  leftAt: Seconds;
  arriveAt: Seconds;
  /** Set on arrival. */
  doneAt: Seconds | null;
  reported: boolean;
  leaveBy: Seconds;
}

export interface Technician extends TechnicianSpec {
  /** Where they are heading, or what they are working on. */
  job: Job | null;
  queue: Job[];
  /** Phone off, van broken down. Never arrives anywhere. */
  lost: boolean;
}

export interface Tally {
  served: number;
  turnedAway: number;
  /** Drivers sent to another station, and how many of those got their batteries there. */
  moved: number;
  movedServed: number;
  /** Special trips by a technician, stops on a planned round, and visits with nothing to fix. */
  trips: number;
  stops: number;
  wasted: number;
}

export interface WorldOptions {
  seed: number;
  /** Time of day to start at. */
  start?: Seconds;
  stations?: readonly StationInfo[];
  technicians?: readonly TechnicianSpec[];
  partner?: Partial<Partner>;
  /** Chance that a charger locks up when power comes back. */
  surge?: number;
}

/** The simulated city. It knows what is really broken, and never tells the agent. */
export class World implements Directory {
  t: Seconds;
  readonly stations: readonly StationInfo[];
  readonly twins = new Map<string, StationTwin>();
  readonly feeders = new Map<string, Feeder>();
  readonly partners = new Map<string, Partner>();
  readonly technicianList: Technician[];
  readonly tally = new Map<string, Tally>();
  drivers: Driver[] = [];
  /** Physical changes, for the screen and for scoring. The agent never reads this. */
  readonly diary: { t: Seconds; stationId: string; what: string; row?: Row }[] = [];

  private readonly surge: number;
  private readonly arrivals: Rng;
  private readonly people: Rng;
  private readonly things: Rng;
  private readonly busyDay = new Map<string, number>();
  private timers: { at: Seconds; run: () => void }[] = [];
  private outbox: Reply[] = [];
  private asking = new Map<string, symbol>();
  private readonly misread = new Set<string>();
  private driverCount = 0;
  private moves = 0;
  private sorted = { list: [] as Driver[], count: 0, moves: 0, by: new Map<string, Driver[]>() };

  constructor(o: WorldOptions) {
    this.t = o.start ?? 11 * 3600;
    this.stations = o.stations ?? STATIONS;
    this.surge = o.surge ?? 0.06;
    this.arrivals = rng(o.seed * 7919 + 1);
    this.people = rng(o.seed * 104_729 + 2);
    this.things = rng(o.seed * 1_299_709 + 3);
    this.stations.forEach((info, i) => {
      if (!this.feeders.has(info.feeder)) this.feeders.set(info.feeder, new Feeder(info.feeder));
      this.twins.set(info.id, new StationTwin(info, this.feeders.get(info.feeder)!, rng(o.seed * 31 + i * 977 + 5)));
      this.partners.set(info.id, { mode: 'auto', absent: false, bluffs: false, mistakes: 0.06, ...o.partner });
      this.tally.set(info.id, { served: 0, turnedAway: 0, moved: 0, movedServed: 0, trips: 0, stops: 0, wasted: 0 });
      this.busyDay.set(info.id, between(this.arrivals, 0.85, 1.2));
    });
    this.technicianList = (o.technicians ?? TECHNICIANS).map((t) => ({ ...t, parts: { ...t.parts }, job: null, queue: [], lost: false }));
    // Drivers who set out before the clock starts.
    for (let t = this.t - 60 * MIN; t < this.t; t += MIN) this.newDrivers(t, 1);
    this.drivers = this.drivers.filter((d) => d.arriveAt > this.t);
  }

  twin(stationId: string): StationTwin {
    const s = this.twins.get(stationId);
    if (!s) throw new Error(`No station ${stationId}`);
    return s;
  }

  // ── What the agent is allowed to look up ────────────────────────────────────────────────

  technicians(): TechnicianView[] {
    return this.technicianList.map((t) => ({
      id: t.id, name: t.name, x: t.x, y: t.y, skills: t.skills, parts: t.parts,
      busyFor: this.busyFor(t),
      plannedIn: this.plannedIn(t),
    }));
  }

  /** What a dispatcher would estimate: minutes until this technician can set out for something urgent. */
  private busyFor(t: Technician): number {
    const waiting = 45 * t.queue.filter((j) => j.when === 'now').length;
    if (!t.job) return waiting;
    if (t.job.doneAt !== null) return waiting + (t.job.reported ? 10 : Math.max(5, (t.job.doneAt - this.t) / MIN) + 10);
    // They turn round for something urgent, unless they are already on their way to something urgent.
    return t.job.when === 'planned' ? waiting : waiting + (t.job.arriveAt - this.t) / MIN + 30;
  }

  private plannedIn(t: Technician): number {
    const round = this.nextRound(t);
    return (round - this.t) / MIN + 35 * t.queue.filter((j) => j.notBefore === round).length;
  }

  private nextRound(t: TechnicianSpec): Seconds {
    const day = Math.floor(this.t / 86_400) * 86_400;
    const times = [0, 1].flatMap((d) => t.rounds.map((h) => day + d * 86_400 + h * 3600));
    return times.find((x) => x > this.t + 30 * MIN)!;
  }

  inbound(stationId: string): InboundDriver[] {
    return this.headingTo(stationId)
      .map((d) => ({
        id: d.id, name: d.name, stationId, ...this.position(d), etaMin: (d.arriveAt - this.t) / MIN,
        rangeKm: d.rangeKm, promised: d.promised,
      }));
  }

  /** Sorted by destination again only when somebody has set out, arrived or been moved. */
  private headingTo(stationId: string): readonly Driver[] {
    const s = this.sorted;
    if (s.list !== this.drivers || s.count !== s.list.length || s.moves !== this.moves) {
      const by = new Map<string, Driver[]>();
      for (const d of this.drivers) {
        const same = by.get(d.to);
        if (same) same.push(d);
        else by.set(d.to, [d]);
      }
      this.sorted = { list: this.drivers, count: this.drivers.length, moves: this.moves, by };
    }
    return this.sorted.by.get(stationId) ?? [];
  }

  position(d: Driver): Point {
    const to = this.twin(d.to).info;
    const done = Math.min(1, Math.max(0, (this.t - d.leftAt) / Math.max(1, d.arriveAt - d.leftAt)));
    return { x: d.from.x + (to.x - d.from.x) * done, y: d.from.y + (to.y - d.from.y) * done };
  }

  // ── Time ────────────────────────────────────────────────────────────────────────────────

  tick(dt: Seconds): void {
    this.t += dt;
    const due = this.timers.filter((x) => x.at <= this.t).sort((a, b) => a.at - b.at);
    this.timers = this.timers.filter((x) => x.at > this.t);
    for (const x of due) x.run();

    for (const s of this.twins.values()) s.tick(dt);
    this.newDrivers(this.t, dt / MIN);
    for (const d of this.drivers.filter((x) => x.arriveAt <= this.t)) this.arrive(d);
    this.drivers = this.drivers.filter((d) => d.arriveAt > this.t);
    for (const t of this.technicianList) this.progress(t);
  }

  samples(): BatterySample[] {
    const out: BatterySample[] = [];
    for (const s of this.twins.values()) out.push(...s.samples(this.t));
    return out;
  }

  /** Replies from partners and technicians since the last call. */
  replies(): Reply[] {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  after(minutes: number, run: () => void): void {
    this.timers.push({ at: this.t + minutes * MIN, run });
  }

  private note(stationId: string, what: string, row?: Row): void {
    this.diary.push({ t: this.t, stationId, what, ...(row && { row }) });
  }

  // ── Drivers ─────────────────────────────────────────────────────────────────────────────

  private newDrivers(t: Seconds, minutes: number): void {
    for (const s of this.stations) {
      let expected = driversPerMinute(s.demandPerDay * this.busyDay.get(s.id)!, t + 40 * MIN) * minutes;
      while (expected > 0) {
        if (this.arrivals() < expected) this.newDriver(s, t);
        expected -= 1;
      }
    }
  }

  private newDriver(s: StationInfo, t: Seconds): void {
    const lead = between(this.arrivals, 25, 55);
    const away = (lead * KM_PER_MIN) / ROAD;
    const angle = between(this.arrivals, 0, 2 * Math.PI);
    // Drivers wander on their way, so the straight line to the station is shorter than the ride.
    const reach = Math.min(away, between(this.arrivals, 0.8, 4));
    this.drivers.push({
      id: `D${++this.driverCount}`,
      name: `${pick(this.arrivals, DRIVER_NAMES)} ${INITIALS[(this.driverCount * 7) % INITIALS.length]}.`,
      to: s.id,
      first: s.id,
      from: { x: s.x + reach * Math.cos(angle), y: s.y + reach * Math.sin(angle) },
      leftAt: t,
      arriveAt: t + lead * MIN,
      rangeKm: reach * ROAD + between(this.arrivals, 1.5, 9),
      promised: false,
    });
  }

  private arrive(d: Driver): void {
    const ok = this.twin(d.to).serve(d.promised ? 2 : 0);
    const tally = this.tally.get(d.first)!;
    if (ok) {
      tally.served++;
      if (d.to !== d.first) tally.movedServed++;
    } else tally.turnedAway++;
  }

  // ── What the agent makes happen ─────────────────────────────────────────────────────────

  handle(e: Effect): void {
    switch (e.kind) {
      case 'message':
        if (e.question) this.ask(e.stationId, e.question);
        return;
      case 'move_drivers':
        for (const m of e.moves) this.move(m.driverId, m.to);
        return;
      case 'book_technician':
        this.send(e.visit.technicianId, e.stationId, e.when);
        return;
      case 'add_to_visit':
        for (const t of this.technicianList) {
          const { job } = t;
          if (job?.stationId !== e.stationId || job.doneAt === null) continue;
          const more = this.t + this.workMinutes(t, this.twin(e.stationId)) * MIN;
          Object.assign(job, { reported: false, doneAt: job.reported ? more : Math.max(job.doneAt, more) });
        }
        return;
      case 'cancel_technician':
        for (const t of this.technicianList) {
          t.queue = t.queue.filter((j) => j.stationId !== e.stationId);
          if (t.job?.stationId === e.stationId && t.job.doneAt === null) t.job = null;
        }
        return;
      case 'technician_may_leave':
        for (const t of this.technicianList) if (t.job?.stationId === e.stationId && t.job.reported) t.job = null;
        return;
      case 'technician_not_done':
        for (const t of this.technicianList) {
          if (t.job?.stationId === e.stationId && t.job.reported) Object.assign(t.job, { reported: false, doneAt: this.t + 12 * MIN });
        }
        return;
      case 'call_human':
        if (e.why === 'danger') this.after(wait(this.people, 45, 0.3), () => this.makeSafe(e.stationId));
        else this.after(10, () => this.takeOver(e.stationId));
        return;
      case 'block_battery':
        return;
    }
  }

  private move(driverId: string, to: string): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (!d) return;
    const here = this.position(d);
    Object.assign(d, { from: here, leftAt: this.t, arriveAt: this.t + (km(here, this.twin(to).info) / KM_PER_MIN) * MIN, to, promised: true });
    this.moves++;
    this.twin(to).held += 2;
    this.tally.get(d.first)!.moved++;
  }

  // ── The partner ─────────────────────────────────────────────────────────────────────────

  private ask(stationId: string, q: Question): void {
    const p = this.partners.get(stationId)!;
    const token = Symbol();
    this.asking.set(stationId, token);
    if (p.mode === 'human' || p.absent) return;
    const doing = q.kind === 'step' && STEPS[q.step].kind === 'do';
    const minutes = doing ? STEPS[q.step].minutes * between(this.people, 0.6, 1.2) : wait(this.people, 0.6, 0.5);
    this.after(minutes, () => {
      if (this.asking.get(stationId) !== token || p.mode === 'human') return;
      this.answer(stationId, q);
    });
  }

  private answer(stationId: string, q: Question): void {
    const p = this.partners.get(stationId)!;
    const s = this.twin(stationId);
    let outcome: string;
    if (q.kind === 'safety') outcome = seesDanger(s) ? 'danger' : 'clear';
    else if (q.kind === 'switch_after_reset') outcome = look(s, q.step === 'reset_main' ? 'main_switch' : 'row_switch', q.target, this.people);
    else if (STEPS[q.step].kind === 'do') {
      if (!p.bluffs) this.perform(stationId, q.step, q.target);
      outcome = 'done';
    } else outcome = look(s, q.step as CheckId, q.target, this.people);

    // People mix things up. Nobody is wrong about smoke in this model, and nobody forgets what they just did.
    if (q.kind === 'step' && outcome !== 'done') {
      // Who misread something once is more likely to misread it again.
      const what = `${stationId} ${q.step}`;
      const chance = q.again && this.misread.has(what) ? Math.max(p.mistakes, MISREAD_AGAIN) : p.mistakes;
      this.misread.delete(what);
      if (this.people() < chance) {
        outcome = pick(this.people, possibleAnswers(q).filter((x) => x !== outcome));
        this.misread.add(what);
      }
    }
    const words = this.people() < 0.5 ? inWords(q, outcome, this.people) : null;
    this.outbox.push(words ? { kind: 'text', stationId, text: words } : { kind: 'answer', stationId, outcome });
  }

  /** Does a step for real. Also called when a person plays the partner. */
  perform(stationId: string, step: StepId, target: StepTarget): void {
    const s = this.twin(stationId);
    if (step === 'recharge_meter') this.after(wait(this.things, 10, 0.4), () => s.rechargeMeter());
    act(s, step, target);
    this.note(stationId, step, target.row);
  }

  // ── Technicians ─────────────────────────────────────────────────────────────────────────

  private nearest(stationId: string): Technician {
    const at = this.twin(stationId).info;
    const minutes = (t: Technician) => this.busyFor(t) + km(t, at) / 0.35;
    return this.technicianList.filter((t) => !t.lost).sort((a, b) => minutes(a) - minutes(b))[0] ?? this.technicianList[0]!;
  }

  /** Someone from operations gets on the phone, pays the meter if that is all it is, or sends help. */
  private takeOver(stationId: string): void {
    const s = this.twin(stationId);
    if (s.meterCut) this.perform(stationId, 'recharge_meter', {});
    else if (!this.technicianList.some((t) => !t.lost && t.job?.stationId === stationId)) return this.send(this.nearest(stationId).id, stationId, 'now');
    // Somebody is on it. Look again later.
    this.after(30, () => {
      if (s.meterCut || this.faultsAt(s).length) this.takeOver(stationId);
    });
  }

  private send(technicianId: string, stationId: string, when: 'now' | 'planned'): void {
    const t = this.technicianList.find((x) => x.id === technicianId)!;
    t.queue.push({
      stationId, when, notBefore: when === 'planned' ? this.nextRound(t) : this.t,
      from: { x: t.x, y: t.y }, leftAt: this.t, arriveAt: Infinity, doneAt: null, reported: false, leaveBy: Infinity,
    });
  }

  /** Urgent jobs first, then the round. */
  private nextJob(t: Technician): void {
    const minutesTo = (j: Job) => km(t, this.twin(j.stationId).info) / 0.35;
    const next =
      t.queue.find((j) => j.when === 'now') ?? t.queue.find((j) => j.notBefore - (minutesTo(j) + 10) * MIN <= this.t);
    if (!next) return;
    t.queue = t.queue.filter((j) => j !== next);
    const travel = minutesTo(next) * between(this.people, 1, 1.4) + 5;
    t.job = Object.assign(next, {
      from: { x: t.x, y: t.y }, leftAt: this.t, arriveAt: Math.max(next.notBefore, this.t + travel * MIN),
    });
  }

  private progress(t: Technician): void {
    if (t.lost) return;
    const onTheWay = t.job && this.t < t.job.arriveAt;
    if (onTheWay && t.job!.when === 'planned' && t.queue.some((j) => j.when === 'now')) {
      t.queue.unshift(t.job!);
      t.job = null;
    }
    if (!t.job) this.nextJob(t);
    const job = t.job;
    if (!job || this.t < job.arriveAt) return;
    const s = this.twin(job.stationId);
    if (job.doneAt === null) {
      Object.assign(t, { x: s.info.x, y: s.info.y });
      const faults = this.faultsAt(s);
      const tally = this.tally.get(s.info.id)!;
      tally[job.when === 'now' ? 'trips' : 'stops']++;
      if (faults.length === 0) tally.wasted++;
      job.doneAt = this.t + this.workMinutes(t, s) * MIN;
      this.outbox.push({ kind: 'technician_arrived', stationId: s.info.id });
      return;
    }
    if (!job.reported && this.t >= job.doneAt) {
      // Now and then the first repair is not enough. The load test is there to catch it.
      const botched = job.leaveBy === Infinity && this.people() < 0.07;
      const work = this.findings(s);
      if (!botched) for (const f of work) this.repair(s, f);
      job.reported = true;
      job.leaveBy = this.t + 45 * MIN;
      this.outbox.push({ kind: 'technician_done', stationId: s.info.id, work });
      this.note(s.info.id, botched ? 'technician_botched' : 'technician_repair');
    } else if (job.reported && this.t >= job.leaveBy) t.job = null;
  }

  /** How long this technician needs for everything that is wrong here, fetching a part included. */
  private workMinutes(t: Technician, s: StationTwin): number {
    const faults = this.faultsAt(s);
    const longest = Math.max(10, ...faults.map((f) => CAUSES[f.cause].repairMin));
    const fetch = faults.some((f) => CAUSES[f.cause].part && !t.parts[CAUSES[f.cause].part!]) ? 90 : 0;
    return longest * between(this.people, 0.8, 1.3) + fetch;
  }

  /** What a technician on site can tell: what they can repair, and what is wrong with the supply. */
  private findings(s: StationTwin): Repair[] {
    const out = this.faultsAt(s);
    if (s.meterCut) out.push({ cause: 'supply_cut' });
    else if (!s.feeder.live) out.push({ cause: 'grid_outage' });
    else if (s.feeder.volts < 190) out.push({ cause: 'low_voltage' });
    else for (const row of ROWS) if (!s.feeder.phases[row] || s.rows[row].phaseBroken) out.push({ cause: 'phase_loss', row });
    return out;
  }

  /** Everything that is really wrong at a station and that a technician could deal with. */
  faultsAt(s: StationTwin): Repair[] {
    const out: Repair[] = [];
    if (s.burnt) out.push({ cause: 'other' });
    if (s.main.short) out.push({ cause: 'wiring_fault' });
    else if (!s.main.up) out.push({ cause: 'main_trip' });
    for (const row of ROWS) {
      if (s.rows[row].short) out.push({ cause: 'wiring_fault', row });
      else if (!s.rows[row].up) out.push({ cause: 'row_trip', row });
    }
    for (const d of s.dockList()) {
      if (d.charger.dead) out.push({ cause: 'charger_dead', dock: d.id });
      if (d.charger.hung) out.push({ cause: 'charger_hung', dock: d.id });
      if (d.charger.covered) out.push({ cause: 'charger_hot', dock: d.id });
      if (d.plugLoose) out.push({ cause: 'loose_plug', dock: d.id });
      if (d.battery?.locked) out.push({ cause: 'battery_locked', dock: d.id });
      if (d.battery?.silent) out.push({ cause: 'tracker_silent', dock: d.id });
    }
    return out;
  }

  private repair(s: StationTwin, f: Repair): void {
    switch (f.cause) {
      case 'other':
      case 'wiring_fault':
      case 'main_trip':
      case 'row_trip':
        return s.repairWiring();
      case 'charger_dead':
        return s.replaceCharger(f.dock!);
      case 'charger_hung':
        return s.restartCharger(f.dock!);
      case 'charger_hot':
        return s.clearVents(f.dock!);
      case 'loose_plug':
        return s.replacePlug(f.dock!);
      case 'battery_locked':
        return s.setAside(f.dock!);
      case 'tracker_silent':
        return s.replaceTracker(f.dock!);
      default:
    }
  }

  // ── Things that go wrong ────────────────────────────────────────────────────────────────

  break(stationId: string, f: Fault): void {
    const s = this.twin(stationId);
    s.inject(f);
    this.note(stationId, f.kind);
    if (f.kind === 'phase_loss') this.after(wait(this.things, 90, 0.4), () => s.phaseBack(f.row));
  }

  /** A charger that is hard at work, so that a fault on it shows straight away. */
  busyDock(stationId: string): DockId {
    const working = this.twin(stationId).dockList().filter((d) => d.amps > 15 && (d.battery?.soc ?? 1) < 0.7);
    return pick(this.things, working.length ? working : this.twin(stationId).dockList()).id;
  }

  /** Power off for every station on a line. */
  areaCut(feederId: string, minutes = wait(this.things, 45, 0.5)): void {
    const f = this.feeders.get(feederId)!;
    f.cut();
    this.after(minutes, () => this.powerBack(feederId));
  }

  powerBack(feederId: string): void {
    const f = this.feeders.get(feederId)!;
    if (f.live && f.volts >= 190 && ROWS.every((r) => f.phases[r])) return;
    f.restore();
    for (const s of this.twins.values()) {
      if (s.feeder !== f) continue;
      for (const d of s.dockList()) if (this.things() < this.surge) d.charger.hung = true;
    }
  }

  lowVoltage(feederId: string, minutes = wait(this.things, 60, 0.4)): void {
    this.feeders.get(feederId)!.volts = 165;
    this.after(minutes, () => this.powerBack(feederId));
  }

  phaseCut(feederId: string, row: Row, minutes = wait(this.things, 70, 0.4)): void {
    this.feeders.get(feederId)!.phases[row] = false;
    this.after(minutes, () => this.powerBack(feederId));
  }

  /** Someone from operations has dealt with a danger on site. */
  makeSafe(stationId: string): void {
    const s = this.twin(stationId);
    s.smoke = false;
    for (const d of s.dockList()) if (d.battery && (d.battery.heating || d.battery.tempC >= 55)) s.setAside(d.id);
    this.outbox.push({ kind: 'all_clear', stationId });
    this.note(stationId, 'made_safe');
  }
}
