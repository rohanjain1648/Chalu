import type { Effect, Question, Reply } from '../core/case/types.ts';
import { roadKm } from '../core/act/drivers.ts';
import { STEPS } from '../core/catalog/steps.ts';
import { CONFIG } from '../core/config.ts';
import { understand } from '../core/language/lexicon.ts';
import type { Problem } from '../core/sense/findings.ts';
import { rng, wait, type Rng } from '../core/twin/rng.ts';
import type { World } from '../core/twin/world.ts';
import { ROWS, type CauseId, type DockId, type Row, type Scope, type Seconds, type StepId } from '../core/types.ts';
import { causesOf, stillBroken } from './truth.ts';

/**
 * Our own model of repair without an agent: the partner notices, raises a ticket, waits for a
 * call, follows a few instructions, and somebody comes if that does not help. It is not a
 * description of Battery Smart's process, which we have not seen. The times below are
 * assumptions, chosen to be kind to the ticket desk: the partner always reports at once,
 * answers every call, and the person on the phone never misunderstands.
 */
export const DESK = {
  /** Middle estimate, in minutes, until the partner notices. */
  noticeMin: { station: 6, row: 15, dock: 60 } satisfies Record<Scope, number>,
  /** Middle estimate, in minutes, from raising a ticket to the first call. */
  firstCallMin: 20,
  /** How long to wait for the power company before sending someone. */
  waitForPowerMin: 90,
};

const MIN = 60;

interface Ticket {
  stationId: string;
  problem: Problem;
  stage: 'queue' | 'call' | 'check' | 'power' | 'visit';
  /** When the current stage ends by itself. */
  until: Seconds;
}

export class TicketDesk {
  readonly tickets: Ticket[] = [];
  closures = 0;
  falseClosures = 0;
  questions = 0;
  partnerMinutes = 0;
  /** What partners reported and when, for measuring how long noticing takes. */
  readonly reported: { stationId: string; t: Seconds; problem: Problem }[] = [];

  private readonly w: World;
  private readonly r: Rng;
  private readonly seen = new Map<string, Seconds>();
  private effects: Effect[] = [];

  constructor(w: World, seed: number) {
    this.w = w;
    this.r = rng(seed * 409 + 77);
  }

  drain(): Effect[] {
    const out = this.effects;
    this.effects = [];
    return out;
  }

  tick(now: Seconds): void {
    for (const s of this.w.stations) this.notice(s.id, now);
    for (const t of [...this.tickets]) {
      // The partner says so when it starts working again.
      if (t.stage !== 'call' && t.stage !== 'visit' && !stillBroken(this.w, t.stationId, t.problem)) this.close(t);
      else if (now >= t.until) this.next(t);
    }
  }

  private notice(stationId: string, now: Seconds): void {
    const problems = visible(this.w, stationId);
    const keys = new Set<string>();
    for (const p of problems) {
      const key = `${stationId} ${p.scope} ${p.row ?? p.dock ?? ''}`;
      keys.add(key);
      if (this.tickets.some((t) => t.stationId === stationId && covers(t.problem, p))) continue;
      const at = this.seen.get(key) ?? now + wait(this.r, DESK.noticeMin[p.scope], 0.5) * MIN;
      this.seen.set(key, at);
      if (now < at) continue;
      this.seen.delete(key);
      this.reported.push({ stationId, t: now, problem: p });
      this.tickets.push({ stationId, problem: p, stage: 'queue', until: now + wait(this.r, DESK.firstCallMin, 0.6) * MIN });
    }
    for (const key of this.seen.keys()) if (key.startsWith(`${stationId} `) && !keys.has(key)) this.seen.delete(key);
  }

  private next(t: Ticket): void {
    switch (t.stage) {
      case 'queue':
        if (this.tickets.some((x) => x !== t && x.stationId === t.stationId && x.stage === 'call')) return;
        return this.ask(t, t.problem.scope === 'station' ? 'lights' : t.problem.scope === 'row' ? 'row_switch' : 'restart_charger');
      case 'check':
      case 'power':
        return this.send(t);
      default:
    }
  }

  private ask(t: Ticket, step: StepId): void {
    const { row, dock } = t.problem;
    const question: Question = { kind: 'step', step, target: { ...(row ? { row } : {}), ...(dock ? { dock, row: dock[0] as Row } : {}) } };
    t.stage = 'call';
    t.until = Infinity;
    this.asked.set(t.stationId, { t, question });
    this.questions++;
    this.partnerMinutes += STEPS[step].minutes;
    this.effects.push({ kind: 'message', stationId: t.stationId, caseId: null, text: { hi: '', en: '' }, tone: 'plain', question });
  }
  private readonly asked = new Map<string, { t: Ticket; question: Question }>();

  receive(r: Reply, now: Seconds): void {
    if (r.kind === 'technician_done') return this.visited(r.stationId, new Set(r.work.map((w) => w.cause)));
    if (r.kind !== 'answer' && r.kind !== 'text') return;
    const call = this.asked.get(r.stationId);
    if (!call || call.question.kind !== 'step') return;
    this.asked.delete(r.stationId);
    const { t, question } = call;
    const { step } = question;
    const heard = r.kind === 'text' ? understand(r.text, { asked: question, scope: t.problem.scope }) : null;
    const answer = r.kind === 'answer' ? r.outcome : (heard!.done ?? heard!.facts.find((f) => f.var === step)?.outcome ?? '');

    const waitFor = (stage: 'check' | 'power', minutes: number) => Object.assign(t, { stage, until: now + minutes * MIN });
    if (step === 'lights') return answer === 'off' ? void waitFor('power', DESK.waitForPowerMin) : this.ask(t, 'main_switch');
    if (step === 'main_switch' || step === 'row_switch') {
      return answer === 'down' ? this.ask(t, step === 'main_switch' ? 'reset_main' : 'reset_row') : this.send(t);
    }
    waitFor(step === 'recharge_meter' ? 'power' : 'check', step === 'recharge_meter' ? DESK.waitForPowerMin : 5);
  }

  private send(t: Ticket): void {
    t.stage = 'visit';
    t.until = Infinity;
    const when = t.problem.scope === 'dock' ? 'planned' : 'now';
    // One trip serves every ticket at the station.
    const coming = this.tickets.some((x) => x !== t && x.stationId === t.stationId && x.stage === 'visit');
    if (coming) return;
    const at = this.w.twin(t.stationId).info;
    const eta = (x: ReturnType<World['technicians']>[number]) => (when === 'planned' ? x.plannedIn : x.busyFor + roadKm(x, at) / CONFIG.technicianKmPerMin);
    const best = this.w.technicians().sort((a, b) => eta(a) - eta(b))[0]!;
    this.effects.push({
      kind: 'book_technician', stationId: t.stationId, caseId: '', when,
      visit: { technicianId: best.id, name: best.name, etaMin: eta(best), carry: [], missing: [] },
      job: { problem: { hi: '', en: '' }, likely: [], tried: [], carry: [], missing: [], warnings: [] },
    });
  }

  private visited(stationId: string, found: ReadonlySet<CauseId>): void {
    this.effects.push({ kind: 'technician_may_leave', stationId });
    for (const t of this.tickets.filter((x) => x.stationId === stationId)) {
      if (t.problem.scope !== 'dock' && found.has('supply_cut')) this.ask(t, 'recharge_meter');
      // Nothing to repair. The ticket stays open until the power company is done.
      else if (t.problem.scope !== 'dock' && (found.has('grid_outage') || found.has('phase_loss'))) Object.assign(t, { stage: 'power', until: Infinity });
      // The technician says it is done, and the ticket is closed on that.
      else this.close(t);
    }
  }

  private close(t: Ticket): void {
    this.closures++;
    if (stillBroken(this.w, t.stationId, t.problem)) this.falseClosures++;
    this.tickets.splice(this.tickets.indexOf(t), 1);
    if (this.asked.get(t.stationId)?.t === t) this.asked.delete(t.stationId);
  }
}

const covers = (a: Problem, b: Problem) =>
  a.scope === 'station' || (a.scope === b.scope && a.row === b.row && a.dock === b.dock) || (a.scope === 'row' && b.dock?.[0] === a.row);

/** What somebody standing in the shop would see. Weak current and silent trackers are not among it. */
function visible(w: World, stationId: string): Problem[] {
  const s = w.twin(stationId);
  const dark = ROWS.filter((r) => !s.powered(r));
  if (dark.length === 3) return [{ scope: 'station', pattern: 'all_dead', affected: [] }];
  const out: Problem[] = dark.map((row) => ({ scope: 'row', row, pattern: 'row_dead', affected: [] }));
  for (const d of s.dockList()) {
    if (dark.includes(d.row) || (d.battery?.soc ?? 1) > 0.9) continue;
    const p: Problem = { scope: 'dock', dock: d.id as DockId, pattern: 'dock_dead', affected: [d.id] };
    if ([...causesOf(w, stationId, p)].some((c) => c !== 'tracker_silent')) out.push(p);
  }
  return out;
}
