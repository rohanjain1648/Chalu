import { randomBytes } from 'node:crypto';
import type { Question } from '../core/case/types.ts';
import type { Runtime } from '../core/runtime.ts';
import { Session, type Command } from '../core/session.ts';
import { behaviourOf, type PartnerAs } from '../core/twin/people.ts';
import type { Claude, ClaudeStatus } from './claude.ts';

/** What is going on around a city, besides the city itself. */
export interface Facts {
  /** How many people have the partner's phone open. */
  phones: number;
  /** Messages that Claude is reading right now. */
  reading: readonly Message[];
  /** Null: nobody but the word list reads them. */
  claude: ClaudeStatus | null;
}
export interface Message {
  station: string;
  text: string;
}

/** Real milliseconds between two looks at the clock. */
const BEAT_MS = 100;
/** The rest of a beat is for answering requests. With too much to do, every city runs slower. */
const WORK_MS = 60;
/** A city costs about 1 MB at first and 5 MB after a long evening. */
const MOST = 100;
const IDLE_MS = 30 * 60_000;

/** Somebody who has a room open on a screen or on a phone. */
export class Guest {
  readonly as: 'screen' | 'phone';
  /** False as soon as they have left or the room is closed. */
  here = true;
  private readonly onLeave: () => void;
  private ring: ((news: boolean) => void) | null = null;

  constructor(as: 'screen' | 'phone', onLeave: () => void) {
    this.as = as;
    this.onLeave = onLeave;
  }

  /** Waits until something has changed. False: nothing has, in all this time. */
  news(atMostMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.ring?.(false), atMostMs);
      this.ring = (news) => {
        clearTimeout(timer);
        this.ring = null;
        resolve(news);
      };
    });
  }
  call(): void {
    this.ring?.(true);
  }
  leave(): void {
    if (!this.here) return;
    this.here = false;
    this.onLeave();
    this.call();
  }
}

/** One city that several screens share, and the phone of its partner. */
export class Room {
  readonly id = newId();
  readonly session: Session;
  /** What everybody sees and what goes on around it, as JSON. Up to date while somebody is here. */
  view = '';
  facts = '';
  /** Since when nobody has been here or done anything. */
  idleSince = performance.now();

  private readonly claude: Claude | null;
  private helper: ReturnType<Claude['brain']>;
  private readonly guests = new Set<Guest>();
  private advancedAt = 0;
  private reading: readonly Message[] = [];
  private conversation: Promise<void> = Promise.resolve();
  /** How many messages wait for Claude, with the one it is reading. */
  waiting = 0;
  /** What was on stage when we last looked. */
  private scene: { runtime: Runtime; focus: string; story: boolean };
  /** The partner played on the phone, and who they were before. */
  private played: { station: string; before: PartnerAs } | null = null;

  constructor(claude: Claude | null) {
    this.claude = claude;
    this.session = new Session({
      agent: { brain: { pick: (c, decision, input) => this.helper?.brain.pick(c, decision, input) ?? 'planner' } },
      isBusy: () => this.reading.length > 0 || (this.helper?.busy() ?? false),
    });
    this.scene = { runtime: this.session.runtime, focus: this.session.focus, story: false };
    this.hire();
  }

  /** Every agent gets a helper of its own, so an answer for an agent that is gone has nowhere to go. */
  private hire(): void {
    const { agent } = this.session.runtime;
    this.helper = this.claude?.brain((caseId, move, by, note) => {
      agent.choose(caseId, move, by, note);
      this.look();
    });
  }

  // ── People coming and going ─────────────────────────────────────────────────────────────

  get isWatched(): boolean {
    return this.guests.size > 0;
  }
  private get phones(): number {
    return [...this.guests].filter((g) => g.as === 'phone').length;
  }

  join(as: Guest['as']): Guest {
    const guest = new Guest(as, () => {
      this.guests.delete(guest);
      this.idleSince = performance.now();
      this.look();
    });
    // The city stood still while nobody was here.
    if (!this.isWatched) this.advancedAt = performance.now();
    this.guests.add(guest);
    if (as === 'phone') this.handOver();
    this.look();
    return guest;
  }

  close(): void {
    for (const g of [...this.guests]) g.leave();
  }

  /** The phone shows the station everybody is looking at, and its holder is the partner there. */
  private handOver(): void {
    const { session, played } = this;
    const station = session.focus;
    const { partners } = session.runtime.world;
    const as = (id: string) => behaviourOf(partners.get(id)!);
    // Taking part would stop the story.
    if (this.phones === 0 || this.scene.story) return;
    if (played && played.station !== station && as(played.station) === 'me') session.do({ do: 'partner', station: played.station, as: played.before });
    if (as(station) === 'me') return;
    this.played = { station, before: as(station) };
    session.do({ do: 'partner', station, as: 'me' });
  }

  // ── Time and commands ───────────────────────────────────────────────────────────────────

  /** Lets the time pass that has gone by since the last call. */
  advance(): void {
    const now = performance.now();
    const moved = this.session.advance(now - this.advancedAt);
    this.advancedAt = now;
    if (moved) this.look();
  }

  /** Done at once, except for a message that Claude reads first. */
  do(c: Command): Promise<void> {
    this.idleSince = performance.now();
    if (c.do !== 'say' || !this.claude) {
      this.session.do(c);
      this.look();
      return Promise.resolve();
    }
    // One after the other: what the second message means depends on what the first one did.
    const { claude } = this;
    const { runtime } = this.session;
    this.waiting++;
    this.conversation = this.conversation.then(() => this.hear(c, claude, runtime)).finally(() => this.waiting--);
    return this.conversation;
  }

  private async hear(c: Message & { do: 'say' }, claude: Claude, runtime: Runtime): Promise<void> {
    // If the city was started again, the one who was spoken to is gone.
    const isOver = () => this.session.runtime !== runtime;
    if (isOver()) return;
    const { agent, world } = runtime;
    const question = agent.question(c.station);
    const message = { station: c.station, text: c.text };
    this.reading = [...this.reading, message];
    this.look();
    const understood = await claude.read(c.text, { question, station: world.twin(c.station).info });
    this.reading = this.reading.filter((m) => m !== message);
    if (!isOver()) {
      // "Done" belongs to the question they had in front of them, not to one that came later.
      const late = !isSame(question, agent.question(c.station));
      this.session.do(c, (understood && late ? { ...understood, done: null, saysFixed: false } : understood) ?? undefined);
    }
    this.look();
  }

  /** Call after anything that may have changed what people see. */
  private look(): void {
    const { session } = this;
    if (session.runtime !== this.scene.runtime) {
      this.hire();
      this.played = null;
    }
    let view = session.view();
    const scene = { runtime: session.runtime, focus: session.focus, story: view.story !== null };
    const isNew = scene.runtime !== this.scene.runtime || scene.focus !== this.scene.focus || scene.story !== this.scene.story;
    this.scene = scene;
    if (isNew) {
      this.handOver();
      view = session.view();
    }
    const facts: Facts = { phones: this.phones, reading: this.reading, claude: this.claude?.status() ?? null };
    const [viewNow, factsNow] = [JSON.stringify(view), JSON.stringify(facts)];
    if (viewNow === this.view && factsNow === this.facts) return;
    this.view = viewNow;
    this.facts = factsNow;
    for (const g of this.guests) g.call();
  }
}

/** All cities that are open at the moment, driven by one clock. */
export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly o: { claude: Claude | null; most: number; idleMs: number };
  private readonly timer: NodeJS.Timeout;

  constructor(o: { claude?: Claude | null; most?: number; idleMs?: number } = {}) {
    this.o = { claude: o.claude ?? null, most: o.most ?? MOST, idleMs: o.idleMs ?? IDLE_MS };
    this.timer = setInterval(() => this.beat(), BEAT_MS);
  }

  get size(): number {
    return this.rooms.size;
  }
  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  /** The room with this id, or a new one if there is none any more. Null: there is no space. */
  enter(id?: string): Room | null {
    const known = id === undefined ? undefined : this.rooms.get(id);
    if (known) return known;
    if (this.rooms.size >= this.o.most) {
      const empty = [...this.rooms.values()].filter((r) => !r.isWatched).sort((a, b) => a.idleSince - b.idleSince)[0];
      if (!empty) return null;
      this.forget(empty);
    }
    const room = new Room(this.o.claude);
    this.rooms.set(room.id, room);
    return room;
  }

  /** Whoever did not get a turn is first in the next round. */
  private beat(): void {
    const started = performance.now();
    for (const room of [...this.rooms.values()]) {
      if (!room.isWatched) {
        if (started - room.idleSince >= this.o.idleMs) this.forget(room);
        continue;
      }
      if (performance.now() - started >= WORK_MS) return;
      room.advance();
      this.rooms.delete(room.id);
      this.rooms.set(room.id, room);
    }
  }

  private forget(room: Room): void {
    this.rooms.delete(room.id);
    room.close();
  }

  stop(): void {
    clearInterval(this.timer);
    for (const room of [...this.rooms.values()]) this.forget(room);
  }
}

/** Digits and letters that cannot be mistaken for each other, in case somebody has to type them. */
const LETTERS = '23456789abcdefghijkmnpqrstuvwxyz';
const newId = () => Array.from(randomBytes(16), (b) => LETTERS[b % LETTERS.length]).join('');

const isSame = (a: Question | null, b: Question | null) => JSON.stringify(a) === JSON.stringify(b);
