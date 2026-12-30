import { STEPS, type StepTarget } from './catalog/steps.ts';
import type { AgentOptions } from './case/agent.ts';
import type { CaseState, Understood } from './case/types.ts';
import { Runtime } from './runtime.ts';
import { STORY, STORY_SEED, STORY_START, STORY_STATION, type Stage } from './story.ts';
import { PARTNERS, type PartnerAs } from './twin/people.ts';
import type { Fault } from './twin/station.ts';
import { storm, type StormEvent } from './twin/storm.ts';
import type { World } from './twin/world.ts';
import type { DockId, Lang, Row, Seconds, StepId } from './types.ts';
import { ROWS } from './types.ts';
import { snapshot, type Snapshot } from './view/snapshot.ts';

/** Everything a person at the screen can do. */
export type Command =
  | { do: 'break'; station: string; fault: Fault }
  | { do: 'smoke'; station: string }
  /** Somebody simply puts it right, without being asked and without telling anyone. */
  | { do: 'hands'; station: string; step: StepId; target: StepTarget }
  | { do: 'area'; feeder: string; what: 'cut' | 'weak' | 'back' }
  /** `really: false`: they say "done" and have done nothing. */
  | { do: 'answer'; station: string; outcome: string; really?: boolean }
  | { do: 'say'; station: string; text: string }
  | { do: 'partner'; station: string; as: PartnerAs }
  | { do: 'language'; station: string; lang: Lang }
  | { do: 'no_show'; technician: string }
  | { do: 'look'; station: string }
  | { do: 'clock'; speed: Speed }
  | { do: 'story'; play: boolean }
  | { do: 'bad_evening' }
  | { do: 'restart' };

export type Speed = 'pause' | 'play' | 'fast';

export interface SessionView extends Snapshot {
  clock: {
    speed: Speed;
    /** Simulated seconds per real second right now. */
    pace: number;
    /** The clock is slow because somebody has to answer. */
    yourTurn: boolean;
  };
  story: { scene: number; of: number; say: string } | null;
}

/** Simulated seconds per real second, by what is going on. Waiting is not worth watching. */
const PACE = { yourTurn: 5, talking: 20, quiet: 40, working: 50, testing: 60, waiting: 150 };
const FAST = 5;
const TICK = 30;
/** A page that was in the background does not have to catch up. */
const LONGEST_SLICE_MS = 1000;
/** Real milliseconds to read one word of a caption. */
const PER_WORD_MS = 270;
/** These do not interrupt the story. */
const HARMLESS: readonly Command['do'][] = ['clock', 'look', 'language', 'story'];

/**
 * One simulated city that somebody is playing with: a clock, commands and a view. The same
 * class runs inside the page and on the server.
 */
export class Session {
  runtime: Runtime;
  focus = STORY_STATION;
  speed: Speed = 'play';

  private readonly agentOptions: Omit<AgentOptions, 'directory'> | undefined;
  /** Something outside is still thinking, so the clock runs in real time. See server/claude. */
  private readonly isBusy: () => boolean;
  private seed: number;
  private owed: Seconds = 0;
  private weather: StormEvent[] = [];
  private playing: { scene: number; since: Seconds; readMs: number; stage: Stage } | null = null;

  constructor(o: { seed?: number; agent?: Omit<AgentOptions, 'directory'>; isBusy?: () => boolean } = {}) {
    this.seed = o.seed ?? 1;
    this.agentOptions = o.agent;
    this.isBusy = o.isBusy ?? (() => false);
    this.runtime = this.fresh(this.seed);
  }

  private fresh(seed: number): Runtime {
    return new Runtime({ seed, start: STORY_START, partner: PARTNERS.helpful, ...(this.agentOptions ? { agent: this.agentOptions } : {}) });
  }

  // ── Time ────────────────────────────────────────────────────────────────────────────────

  /** Lets real time pass. Returns true if the simulated world moved on. */
  advance(realMs: number): boolean {
    const ms = Math.min(realMs, LONGEST_SLICE_MS);
    if (this.speed === 'pause') return false;
    if (this.playing && this.playing.readMs > 0) {
      this.playing.readMs -= ms;
      return false;
    }
    this.owed += (ms / 1000) * this.pace();
    let moved = false;
    while (this.owed >= TICK) {
      this.owed -= TICK;
      this.tick();
      moved = true;
      if (this.playing && this.playing.readMs > 0) this.owed = 0;
    }
    return moved;
  }

  private tick(): void {
    const { world } = this.runtime;
    while (this.weather[0] && this.weather[0].at <= world.t) this.weather.shift()!.strike(world);
    this.runtime.step(TICK);
    this.tellStory();
  }

  pace(): number {
    if (this.speed === 'pause') return 0;
    if (this.isBusy()) return 1;
    if (this.isYourTurn()) return PACE.yourTurn;
    return this.natural() * (this.speed === 'fast' ? FAST : 1);
  }

  private natural(): number {
    const { agent, world } = this.runtime;
    const open = agent.casesAt(this.focus).filter((c) => c.phase !== 'closed');
    if (open.length) return Math.min(...open.map((c, _, all) => paceOf(c, all)));
    // Something has just broken and nobody knows yet.
    const twin = world.twin(this.focus);
    const broken = world.faultsAt(twin).length > 0 || twin.meterCut || twin.smoke || ROWS.some((r) => !twin.powered(r));
    return broken ? PACE.talking : PACE.quiet;
  }

  private isYourTurn(): boolean {
    const { agent, world } = this.runtime;
    return world.partners.get(this.focus)!.mode === 'human' && agent.question(this.focus) !== null;
  }

  // ── The story ───────────────────────────────────────────────────────────────────────────

  private tellStory(): void {
    if (!this.playing) return;
    const { scene, since, stage } = this.playing;
    const { until, atMost } = STORY[scene]!;
    if (until(stage, since) || stage.world.t - since >= atMost * 60) this.startScene(scene + 1, stage);
  }

  private startScene(scene: number, stage: Stage): void {
    const next = STORY[scene];
    if (!next) {
      this.playing = null;
      return;
    }
    next.begin?.(stage);
    this.playing = { scene, stage, since: stage.world.t, readMs: next.say(stage).split(' ').length * PER_WORD_MS };
  }

  // ── Commands ────────────────────────────────────────────────────────────────────────────

  do(c: Command, understood?: Understood): void {
    const { runtime } = this;
    const { world, agent } = runtime;
    if (!isPossible(world, c)) return;
    if (!HARMLESS.includes(c.do)) this.playing = null;
    switch (c.do) {
      case 'break':
        return world.break(c.station, c.fault);
      case 'smoke':
        world.twin(c.station).smoke = true;
        return;
      case 'hands':
        return world.perform(c.station, c.step, c.target);
      case 'area':
        if (c.what === 'cut') return world.areaCut(c.feeder);
        return c.what === 'weak' ? world.lowVoltage(c.feeder) : world.powerBack(c.feeder);
      case 'answer':
        return runtime.answer(c.station, c.outcome, { really: c.really ?? true });
      case 'say':
        return runtime.say(c.station, c.text, understood);
      case 'partner':
        Object.assign(world.partners.get(c.station)!, PARTNERS[c.as]);
        return;
      case 'language':
        return agent.setLang(c.station, c.lang);
      case 'no_show':
        world.technicianList.find((t) => t.id === c.technician)!.lost = true;
        return;
      case 'look':
        this.focus = c.station;
        return;
      case 'clock':
        this.speed = c.speed;
        return;
      case 'story':
        if (!c.play) {
          this.playing = null;
          return;
        }
        this.begin(this.fresh(STORY_SEED));
        this.focus = STORY_STATION;
        this.startScene(0, { world: this.runtime.world, agent: this.runtime.agent });
        return;
      case 'bad_evening':
        this.weather = storm(world, ++this.seed, { from: world.t + 60, to: world.t + 100 * 60, perStation: 0.8 });
        return;
      case 'restart':
        return this.begin(this.fresh(++this.seed));
    }
  }

  private begin(runtime: Runtime): void {
    this.runtime = runtime;
    this.weather = [];
    this.playing = null;
    this.owed = 0;
    this.speed = 'play';
  }

  view(): SessionView {
    const { agent, world, learned } = this.runtime;
    const p = this.playing;
    return {
      ...snapshot(agent, world, this.focus, world, learned),
      clock: { speed: this.speed, pace: this.pace(), yourTurn: this.isYourTurn() },
      story: p && { scene: p.scene + 1, of: STORY.length, say: STORY[p.scene]!.say(p.stage) },
    };
  }
}

function paceOf(c: CaseState, open: readonly CaseState[]): number {
  const q = c.pending?.kind === 'ask' ? c.pending.question : null;
  if (q) return q.kind === 'step' && STEPS[q.step].kind === 'do' ? PACE.working : PACE.talking;
  if (c.pending) return PACE.working;
  if (c.phase === 'testing') return PACE.testing;
  // A smaller problem that waits for its turn does not slow the bigger one down.
  if (c.phase === 'checking') return open.length > 1 ? PACE.testing : PACE.talking;
  return PACE.waiting;
}

/** Commands come from outside. One that names something that does not exist is dropped. */
function isPossible(world: World, c: Command): boolean {
  if ('station' in c && !world.twins.has(c.station)) return false;
  const isDock = (station: string, d: DockId | undefined) => d !== undefined && world.twin(station).info.docks.includes(d);
  const isRow = (r: Row | undefined) => r !== undefined && ROWS.includes(r);
  switch (c.do) {
    case 'break':
      if ('dock' in c.fault) return isDock(c.station, c.fault.dock) && world.twin(c.station).docks[c.fault.dock]!.battery !== null;
      if ('row' in c.fault) return isRow(c.fault.row);
      return !('where' in c.fault) || c.fault.where === 'main' || isRow(c.fault.where);
    case 'hands': {
      const { kind, scopes } = STEPS[c.step];
      if (kind !== 'do') return false;
      if (c.step === 'swap_test') return isDock(c.station, c.target.dock) && isDock(c.station, c.target.donor);
      if (scopes.includes('dock') || c.step === 'set_aside' || c.step === 'low_battery') return isDock(c.station, c.target.dock);
      return !scopes.includes('row') || isRow(c.target.row);
    }
    case 'area':
      return world.feeders.has(c.feeder);
    case 'no_show':
      return world.technicianList.some((t) => t.id === c.technician);
    default:
      return true;
  }
}
