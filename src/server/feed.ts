import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { roadKm } from '../core/act/drivers.ts';
import { Agent } from '../core/case/agent.ts';
import type { ChatLine, Directory, Effect, Entry, Reply, Understood } from '../core/case/types.ts';
import { CAUSE_IDS } from '../core/catalog/causes.ts';
import { CONFIG } from '../core/config.ts';
import { understand as readWords } from '../core/language/lexicon.ts';
import { learn, nothingLearned, priorsFrom } from '../core/learn/experience.ts';
import type { Failure } from '../core/sense/battery-log.ts';
import { ROWS, type BatterySample, type CauseId, type DockId, type InboundDriver, type Lang, type Part, type Point, type Seconds, type Skill, type StationInfo } from '../core/types.ts';
import { snapshot } from '../core/view/snapshot.ts';
import type { Claude } from './claude.ts';
import { openLog, readWhole, writeWhole } from './store.ts';

export interface FeedOptions {
  /** Callers must send it as `Authorization: Bearer <token>`. */
  token: string;
  /** Folder for the case log, one line per event. */
  dir: string;
  claude?: Claude | null;
  /** Seconds since the epoch. Replaced in tests. */
  now?: () => Seconds;
}

// ── Time and place ────────────────────────────────────────────────────────────────────────
//
// The core counts seconds and reads the time of day as `t % 86400`. So that this is the time of
// day in India and the date is kept, the feed gives it Unix time plus five and a half hours.
// Nothing outside this file ever sees such a number: outside, a time is ISO 8601 or Unix seconds.

const IST = 19_800;
const DAY = 86_400;
const iso = (t: Seconds) => `${new Date(Math.round(t) * 1000).toISOString().slice(0, 19)}+05:30`;
const dayOf = (t: Seconds) => new Date(t * 1000).toISOString().slice(0, 10);

/** The core wants kilometres on a flat map. Anywhere in India a distance on this one is at most 7% off. */
const KM_PER_DEGREE = 111.2;
const EAST = KM_PER_DEGREE * Math.cos((22.5 * Math.PI) / 180);
const toMap = ({ lat, lon }: { lat: number; lon: number }): Point => ({ x: (lon - 79) * EAST, y: (lat - 22.5) * KM_PER_DEGREE });
const toEarth = ({ x, y }: Point) => ({ lat: +(y / KM_PER_DEGREE + 22.5).toFixed(6), lon: +(x / EAST + 79).toFixed(6) });

const MOMENTS = new Set(['since', 'until', 'openedAt']);

/** Anything from the core, with times and places the way the outside knows them. */
function outside(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(outside);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (key === 't' && typeof v === 'number') out.at = iso(v);
    else out[key] = MOMENTS.has(key) && typeof v === 'number' ? iso(v) : outside(v);
  }
  if (typeof out.x !== 'number' || typeof out.y !== 'number') return out;
  const { x, y, ...rest } = out;
  return { ...rest, ...toEarth({ x: x as number, y: y as number }) };
}

// ── What may come in ──────────────────────────────────────────────────────────────────────

const LARGEST_BODY = 4 * 1024 * 1024;
const FUTURE_SEC = 60;
const id = z.string().trim().min(1).max(100);
const name = z.string().trim().min(1).max(200);
const dockId = z.string().regex(/^[RYB][1-9]\d?$/, 'has to be a row and a number, such as R1 or B12').transform((s) => s as DockId);
// The two ranges do not overlap, so latitude and longitude the wrong way round are always noticed.
const place = { lat: z.number().min(6).max(38), lon: z.number().min(68).max(98) };

const at = z.unknown().transform((v, ctx): Seconds => {
  const bad = (message: string) => (ctx.issues.push({ code: 'custom', message, input: v }), z.NEVER);
  if (typeof v === 'number') {
    if (v > 1e11) return bad('is in milliseconds, it seems. Send Unix seconds or ISO 8601');
    return v > 1e9 ? v + IST : bad('has to be Unix seconds or ISO 8601');
  }
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) return bad('has to be Unix seconds or ISO 8601');
  if (!z.iso.datetime({ offset: true }).safeParse(v).success) return bad('needs a date, a time and a time zone, such as 2027-01-15T12:30:00+05:30');
  return Date.parse(v) / 1000 + IST;
});

const Stations = z.strictObject({
  stations: z.array(z.strictObject({
    id, name, partner: name, feeder: name, ...place,
    docks: z.array(dockId).min(1).max(99).refine((d) => new Set(d).size === d.length, 'names a charger twice'),
    demandPerDay: z.number().min(0).max(5000),
  })).min(1).max(5000),
});
const Technicians = z.strictObject({
  technicians: z.array(z.strictObject({
    id, name, ...place,
    skills: z.array(z.enum(['electrical', 'charger', 'battery'] satisfies Skill[])),
    parts: z.partialRecord(z.enum(['charger', 'switch', 'plug', 'cable', 'tracker'] satisfies Part[]), z.number().int().min(0)),
    freeAt: at.optional(),
    rounds: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'has to be a time of day in India, such as 10:30')).min(1).max(24),
  })).max(5000),
});
const Drivers = z.strictObject({
  drivers: z.array(z.strictObject({
    id, name, stationId: id, ...place, arrivesAt: at, rangeKm: z.number().min(0).max(500), promised: z.boolean().default(false),
  })).max(10_000),
});
const Samples = z.strictObject({
  samples: z.array(z.strictObject({
    at, stationId: id, dock: dockId, batteryId: id,
    amps: z.number().min(-500).max(500),
    volts: z.number().min(0).max(1000).optional(),
    soc: z.number().min(0, 'is a share from 0 to 1, not percent').max(1, 'is a share from 0 to 1, not percent'),
    tempC: z.number().min(-40).max(400),
  })).min(1).max(5000),
});
const common = { id, stationId: id };
const Replies = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('answer'), answerTo: z.number().int().positive(), outcome: name }),
  z.strictObject({ ...common, kind: z.literal('text'), text: z.string().trim().min(1).max(1000) }),
  z.strictObject({ ...common, kind: z.literal('technician_arrived') }),
  z.strictObject({
    ...common, kind: z.literal('technician_done'),
    work: z.array(z.strictObject({ cause: z.enum(CAUSE_IDS as [CauseId, ...CauseId[]]), dock: dockId.optional(), row: z.enum(ROWS).optional() })).max(99),
  }),
  z.strictObject({ ...common, kind: z.literal('all_clear') }),
]);
type Incoming = z.output<typeof Replies>;
const Ack = z.strictObject({ upTo: z.number().int().min(0) });
const cursor = z.coerce.number().int().min(0);
const Page = z.strictObject({ after: cursor.optional(), limit: cursor.min(1).max(1000).default(200) });

/** Something the caller got wrong, or that we cannot do now. */
class Refusal extends Error {
  readonly status: ContentfulStatusCode;
  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.status = status;
  }
}

function check<T extends z.ZodType>(shape: T, value: unknown): z.output<T> {
  const r = shape.safeParse(value);
  if (r.success) return r.data;
  const { issues } = r.error;
  const said = issues.slice(0, 5).map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  throw new Refusal(400, `${said.join('; ')}${issues.length > 5 ? `; and ${issues.length - 5} more` : ''}`);
}

async function bodyOf<T extends z.ZodType>(c: Context, shape: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = JSON.parse(await c.req.text());
  } catch (e) {
    if (e instanceof SyntaxError) throw new Refusal(400, 'The body has to be JSON.');
    throw e;
  }
  return check(shape, body);
}

// ── What is kept ──────────────────────────────────────────────────────────────────────────

type Sent = Effect & { id: number; t: Seconds; lang?: Lang };
type Result = { accepted: true } | { accepted: false; why: string };

/** Everything that one request or one look at the batteries led to. It is on the disk before anybody hears of it. */
interface Line {
  t: Seconds;
  reply?: { id: string; said: string; result: Result };
  /** What the partner said, as it stands in the conversation. */
  heard?: { stationId: string; line: ChatLine };
  entries?: Entry[];
  effects?: Sent[];
  /** All a station's known failures, whenever there is another one or one was repaired. */
  failures?: Record<string, readonly Failure[]>;
  ack?: number;
}

interface Technician extends Point {
  id: string;
  name: string;
  skills: Skill[];
  parts: Partial<Record<Part, number>>;
  freeAt: Seconds;
  /** Seconds after midnight. */
  rounds: number[];
}
interface Network {
  stations: StationInfo[];
  technicians: Technician[];
  /** When the list of technicians came in. */
  listedAt: Seconds;
}

type Heading = Omit<InboundDriver, 'etaMin'> & { arrivesAt: Seconds };

const TICK_SEC = 30;
/** Where drivers were longer ago than this says nothing about where they are. */
const DRIVERS_FRESH_SEC = 600;
/** Assumed: how long an urgent job takes, until the company's own list says otherwise. */
const JOB_MIN = 45;
/** A round this close has been planned already. */
const ROUND_NOTICE_MIN = 30;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = (fs: readonly Failure[]) => fs.map((f) => `${f.dock} ${f.batteryId}`).join();

/** The door for real stations: samples and replies in, messages and bookings out. Mounted at /api/feed. */
export function feed(o: FeedOptions): { routes: Hono; stop(): void } {
  if (!o.token.trim()) throw new Error('The feed needs a token.');
  const claude = o.claude ?? null;
  const unix = o.now ?? (() => Date.now() / 1000);
  let latest: Seconds = 0;
  /** In the core's seconds. Never goes back, whatever happens to the clock of this computer. */
  const now = () => (latest = Math.max(latest, unix() + IST));

  mkdirSync(o.dir, { recursive: true });
  const networkFile = join(o.dir, 'network.json');
  let network = readWhole<Network>(networkFile) ?? { stations: [], technicians: [], listedAt: 0 };
  let byId = new Map(network.stations.map((s) => [s.id, s]));
  const log = openLog<Line>(o.dir);

  // ── What the agent can look up ──

  let drivers = { listedAt: 0, to: new Map<string, Heading[]>() };
  /** Our own urgent bookings that the company's list does not show yet. */
  let booked: { technicianId: string; stationId: string; until: Seconds }[] = [];

  const directory: Directory = {
    get stations() {
      return network.stations;
    },
    technicians: () => {
      const t = now();
      return network.technicians.map(({ freeAt, rounds, ...who }) => {
        const until = Math.max(freeAt, ...booked.filter((b) => b.technicianId === who.id).map((b) => b.until));
        const midnight = Math.floor(t / DAY) * DAY;
        const next = Math.min(...[0, DAY].flatMap((d) => rounds.map((r) => midnight + d + r)).filter((r) => r > t + ROUND_NOTICE_MIN * 60));
        return { ...who, busyFor: Math.max(0, (until - t) / 60), plannedIn: (next - t) / 60 };
      });
    },
    inbound: (stationId) => {
      const t = now();
      if (t - drivers.listedAt > DRIVERS_FRESH_SEC) return [];
      return (drivers.to.get(stationId) ?? []).filter((d) => d.arrivesAt > t).map(({ arrivesAt, ...d }) => ({ ...d, etaMin: (arrivesAt - t) / 60 }));
    },
  };

  /** What our own effects change in the lists above, until the company sends new ones. */
  function expect(e: Sent): void {
    if (e.kind === 'book_technician' && e.when === 'now') {
      booked.push({ technicianId: e.visit.technicianId, stationId: e.stationId, until: e.t + (e.visit.etaMin + JOB_MIN) * 60 });
    } else if (e.kind === 'cancel_technician' || e.kind === 'technician_may_leave') {
      booked = booked.filter((b) => b.stationId !== e.stationId);
    } else if (e.kind === 'move_drivers') {
      for (const m of e.moves) {
        const from = drivers.to.get(e.stationId) ?? [];
        const d = from.find((x) => x.id === m.driverId);
        const to = byId.get(m.to);
        if (!d || !to) continue;
        drivers.to.set(e.stationId, from.filter((x) => x !== d));
        const moved = { ...d, stationId: m.to, promised: true, arrivesAt: e.t + (roadKm(d, to) / CONFIG.drivers.kmPerMin) * 60 };
        drivers.to.set(m.to, [...(drivers.to.get(m.to) ?? []), moved]);
      }
    }
  }

  // ── The agent, and what has to be written down about it ──

  const learned = nothingLearned();
  let helper: ReturnType<Claude['brain']>;
  const agent = new Agent({
    directory,
    priors: () => priorsFrom(learned),
    onClosed: (c) => learn(learned, c),
    brain: { pick: (c, decision, input) => helper?.brain.pick(c, decision, input) ?? 'planner' },
  });
  helper = claude?.brain((caseId, move, by, note) => quietly(() => step(() => agent.choose(caseId, move, by, note))));

  const effects: Sent[] = [];
  let acknowledged = 0;
  const replies = new Map<string, { said: string; result: Result | Promise<Result> }>();
  const failures = new Map<string, string>();
  /** Set once something could not be written. What the agent knows is then ahead of the record, so only a restart helps. */
  let isStuck = false;

  /** Lets the agent do something, and writes down what came of it before anybody can read it. */
  function step(act: () => void, more: Pick<Line, 'reply'> & { from?: string; known?: number } = {}): void {
    if (isStuck) throw new Refusal(503, 'The record cannot be written. Look at the disk, then restart the server.');
    const { from, reply, known = agent.record.length } = more;
    const said = from ? agent.thread(from).length : 0;
    let isDone = false;
    try {
      act();
      isDone = true;
    } finally {
      const line: Line = { t: agent.now, ...(reply && isDone && { reply }) };
      const heard = from && agent.thread(from)[said];
      if (heard && heard.from === 'partner') line.heard = { stationId: from, line: heard };
      const entries = agent.record.slice(known);
      if (entries.length) line.entries = entries;
      const out = agent.drain().map((e, i): Sent => ({ id: effects.length + i + 1, t: agent.now, ...e, ...(e.kind === 'message' && { lang: agent.lang(e.stationId) }) }));
      if (out.length) line.effects = out;
      for (const s of network.stations) {
        const all = agent.log.failures(s.id, agent.now);
        const key = keyOf(all);
        if (key === (failures.get(s.id) ?? '')) continue;
        failures.set(s.id, key);
        (line.failures ??= {})[s.id] = all;
      }
      if (Object.keys(line).length > 1) write(line);
      for (const e of out) {
        effects.push(e);
        expect(e);
      }
    }
  }

  function write(line: Line): void {
    try {
      log.append(dayOf(line.t), line);
    } catch (e) {
      isStuck = true;
      console.error('The feed has stopped, because its record cannot be written.', e);
      throw new Refusal(503, 'The record cannot be written. Look at the disk, then restart the server.');
    }
  }

  // ── After a restart ──

  const restored = log.lines.flatMap((l) => l.entries ?? []);
  if (log.lines.length) {
    const threads = new Map<string, ChatLine[]>();
    const say = (stationId: string, line: ChatLine) => threads.set(stationId, [...(threads.get(stationId) ?? []), line]);
    const failed = new Map<string, readonly Failure[]>();
    for (const l of log.lines) {
      latest = Math.max(latest, l.t);
      if (l.reply) replies.set(l.reply.id, l.reply);
      if (l.heard) say(l.heard.stationId, l.heard.line);
      for (const e of l.effects ?? []) {
        effects.push(e);
        if (e.t >= network.listedAt) expect(e);
        if (e.kind === 'message') say(e.stationId, { t: e.t, from: 'agent', text: e.text, tone: e.tone, ...(e.buttons && { buttons: e.buttons }) });
      }
      for (const [s, all] of Object.entries(l.failures ?? {})) failed.set(s, all);
      acknowledged = Math.max(acknowledged, l.ack ?? 0);
    }
    for (const [s, all] of failed) failures.set(s, keyOf(all));
    // What was there before is on the disk already. Only what taking over adds has to be written.
    step(() => agent.restore(restored, { now: now(), threads, failures: failed }), { known: restored.length });
  }

  // ── The clock ──

  let ticked = -1;
  function beat(): void {
    const t = now();
    const round = Math.floor(t / TICK_SEC);
    if (round <= ticked || isStuck) return;
    ticked = round;
    step(() => agent.tick(t));
  }
  function quietly(act: () => void): void {
    try {
      act();
    } catch (e) {
      if (!(e instanceof Refusal)) console.error(e);
    }
  }
  const timer = setInterval(() => quietly(beat), 1000);
  timer.unref();

  // ── Samples ──

  /** The time of the newest reading of each charger and of each battery. */
  const newest = new Map<string, Seconds>();

  function takeSamples(samples: z.output<typeof Samples>['samples']) {
    samples.forEach((s, i) => {
      const station = byId.get(s.stationId);
      if (!station) throw new Refusal(404, `samples.${i}: there is no station ${s.stationId}. Send it to /stations first.`);
      if (!station.docks.includes(s.dock)) throw new Refusal(400, `samples.${i}: ${s.stationId} has no charger ${s.dock}.`);
    });
    const t = now();
    const count = { accepted: 0, late: 0, future: 0 };
    const good: BatterySample[] = [];
    for (const { at: when, volts = 0, ...s } of [...samples].sort((a, b) => a.at - b.at)) {
      const keys = [`dock ${s.stationId} ${s.dock}`, `battery ${s.batteryId}`];
      if (when > t + FUTURE_SEC) count.future++;
      else if (keys.some((k) => when <= (newest.get(k) ?? -Infinity))) count.late++;
      else {
        for (const k of keys) newest.set(k, when);
        good.push({ ...s, volts, t: when });
        count.accepted++;
      }
    }
    agent.ingest(good);
    return count;
  }

  // ── Replies ──

  const knownStation = (stationId: string): StationInfo => {
    const s = byId.get(stationId);
    if (!s) throw new Refusal(404, `There is no station ${stationId}.`);
    return s;
  };

  /** The same reply twice does nothing the second time, also while the first one is still being read. */
  async function takeReply(r: Incoming): Promise<Result> {
    const station = knownStation(r.stationId);
    if (r.kind === 'technician_done') {
      const unknown = r.work.find((w) => w.dock && !station.docks.includes(w.dock));
      if (unknown) throw new Refusal(400, `${station.id} has no charger ${unknown.dock}.`);
    }
    const said = createHash('sha256').update(JSON.stringify(r)).digest('base64url');
    const before = replies.get(r.id);
    if (before && before.said !== said) throw new Refusal(409, `Another reply has had the id ${r.id}.`);
    if (before) return before.result;
    const result = act(r, station, said);
    replies.set(r.id, { said, result });
    try {
      const done = await result;
      replies.set(r.id, { said, result: done });
      return done;
    } catch (e) {
      replies.delete(r.id);
      throw e;
    }
  }

  async function act(r: Incoming, station: StationInfo, said: string): Promise<Result> {
    const { id: replyId } = r;
    const done = (result: Result, reply?: Reply): Result => {
      step(() => reply && agent.receive(reply, now()), { reply: { id: replyId, said, result }, from: r.stationId });
      return result;
    };
    const stationId = r.stationId;
    if (r.kind === 'text') return done({ accepted: true }, { kind: 'text', stationId, text: r.text, ...(await readText(r.text, station)) });
    if (r.kind === 'technician_done') {
      return done({ accepted: true }, { kind: r.kind, stationId, work: r.work.map(({ cause, dock, row }) => ({ cause, ...(dock && { dock }), ...(row && { row }) })) });
    }
    if (r.kind !== 'answer') return done({ accepted: true }, { kind: r.kind, stationId });

    const asked = effects[r.answerTo - 1];
    if (asked?.kind !== 'message' || asked.stationId !== stationId || !asked.question) throw new Refusal(400, `answerTo: ${r.answerTo} is not a question to ${stationId}.`);
    const button = asked.buttons?.find((b) => b.outcome === r.outcome);
    if (!button) throw new Refusal(400, `outcome: has to be one of ${asked.buttons?.map((b) => b.outcome).join(', ')}`);
    const open = agent.casesAt(stationId).find((c) => c.pending?.kind === 'ask')?.pending;
    if (open?.kind === 'ask' && same(open.question, asked.question) && asked.t >= open.askedAt) {
      return done({ accepted: true }, { kind: 'answer', stationId, outcome: r.outcome });
    }
    // A sign of danger is never too late.
    if (asked.question.kind === 'safety' && r.outcome === 'danger') {
      const lang = agent.lang(stationId);
      const understood: Understood = { lang, danger: true, facts: [], done: null, saysFixed: false, docks: [] };
      return done({ accepted: true }, { kind: 'text', stationId, text: button.label[lang], understood });
    }
    return done({ accepted: false, why: 'This question is no longer open.' });
  }

  /** The word list comes first: who writes of smoke does not wait for a language model. */
  async function readText(text: string, station: StationInfo): Promise<{ understood?: Understood }> {
    if (!claude) return {};
    const question = agent.question(station.id);
    const words = readWords(text, { asked: question, scope: 'station' });
    if (words.danger === true) return {};
    const understood = await claude.read(text, { question, station });
    if (same(question, agent.question(station.id))) return understood ? { understood } : {};
    // Meanwhile we have asked something else, and this is not the answer to that.
    return { understood: { ...(understood ?? words), done: null, saysFixed: false } };
  }

  // ── The routes ──

  const digest = (s: string) => createHash('sha256').update(s).digest();
  const wanted = digest(`Bearer ${o.token}`);
  const routes = new Hono();

  routes.use('*', async (c, next) => {
    if (!timingSafeEqual(digest(c.req.header('Authorization') ?? ''), wanted)) {
      return c.json({ error: 'A valid token is needed.' }, 401, { 'WWW-Authenticate': 'Bearer' });
    }
    if (isStuck) return c.json({ error: 'The record cannot be written. Look at the disk, then restart the server.' }, 503);
    // Whoever reads gets what is true now. Whoever sends has it looked at straight away.
    if (c.req.method === 'GET') beat();
    await next();
    if (c.req.method !== 'GET') quietly(beat);
  });
  routes.use('*', bodyLimit({ maxSize: LARGEST_BODY, onError: (c) => c.json({ error: 'That is too much at once. Send smaller batches.' }, 413) }));
  routes.onError((e, c) => {
    if (e instanceof Refusal) return c.json({ error: e.message }, e.status);
    console.error(e);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  const keep = (n: Network) => {
    writeWhole(networkFile, n);
    network = n;
    byId = new Map(n.stations.map((s) => [s.id, s]));
  };

  routes.put('/stations', async (c) => {
    const { stations } = await bodyOf(c, Stations);
    const news = new Map(byId);
    for (const { lat, lon, ...s } of stations) {
      const gone = byId.get(s.id)?.docks.filter((d) => !s.docks.includes(d)) ?? [];
      if (gone.length && agent.casesAt(s.id).some((x) => x.phase !== 'closed')) {
        throw new Refusal(409, `${s.id} has an open case, so ${gone.join(', ')} cannot be taken away now.`);
      }
      news.set(s.id, { ...s, ...toMap({ lat, lon }) });
    }
    keep({ ...network, stations: [...news.values()] });
    for (const s of stations) agent.register(byId.get(s.id)!);
    return c.json({ stations: byId.size });
  });

  routes.put('/technicians', async (c) => {
    const { technicians } = await bodyOf(c, Technicians);
    booked = [];
    keep({
      ...network,
      listedAt: now(),
      technicians: technicians.map(({ lat, lon, freeAt = 0, rounds, ...who }) => ({
        ...who, ...toMap({ lat, lon }), freeAt, rounds: rounds.map((r) => Number(r.slice(0, 2)) * 3600 + Number(r.slice(3)) * 60),
      })),
    });
    return c.json({ technicians: technicians.length });
  });

  routes.put('/drivers', async (c) => {
    const { drivers: list } = await bodyOf(c, Drivers);
    list.forEach((d, i) => {
      if (!byId.has(d.stationId)) throw new Refusal(404, `drivers.${i}: there is no station ${d.stationId}. Send it to /stations first.`);
    });
    const to = new Map<string, Heading[]>();
    for (const { lat, lon, ...d } of list) {
      const there = to.get(d.stationId);
      const driver = { ...d, ...toMap({ lat, lon }) };
      if (there) there.push(driver);
      else to.set(d.stationId, [driver]);
    }
    drivers = { listedAt: now(), to };
    return c.json({ drivers: list.length });
  });

  routes.post('/samples', async (c) => c.json(takeSamples((await bodyOf(c, Samples)).samples)));
  routes.post('/replies', async (c) => c.json(await takeReply(await bodyOf(c, Replies))));

  routes.get('/effects', (c) => {
    const { after = acknowledged, limit } = check(Page, c.req.query());
    const page = effects.slice(after, after + limit);
    return c.json({ effects: outside(page), next: page.at(-1)?.id ?? after });
  });
  routes.post('/effects/ack', async (c) => {
    const { upTo } = await bodyOf(c, Ack);
    if (upTo > effects.length) throw new Refusal(400, `upTo: the last effect is ${effects.length}.`);
    if (upTo > acknowledged) {
      write({ t: now(), ack: upTo });
      acknowledged = upTo;
    }
    return c.json({ acknowledged });
  });

  routes.get('/record', (c) => {
    const { after = 0, limit } = check(Page, c.req.query());
    const entries = agent.record.slice(after, after + limit);
    return c.json({ entries: outside(entries), next: after + entries.length });
  });

  routes.get('/stations/:id', (c) => {
    const { panel, partnerAs, docks, ...station } = snapshot(agent, directory, knownStation(c.req.param('id')).id).station;
    return c.json(outside({ ...station, docks: docks.map(({ lamp, ...d }) => d) }) as object);
  });

  routes.get('/', (c) =>
    c.json({
      at: iso(now()),
      stations: byId.size,
      technicians: network.technicians.length,
      openCases: agent.cases.filter((x) => x.phase !== 'closed').map((x) => ({ id: x.id, stationId: x.stationId, phase: x.phase })),
      effects: { last: effects.length, acknowledged },
      record: agent.record.length,
      /** Entries that were there when this server started. */
      restored: restored.length,
      broken: byId.size ? snapshot(agent, directory, network.stations[0]!.id).audit.broken : [],
      claude: claude?.status() ?? null,
    }),
  );

  return {
    routes,
    stop() {
      clearInterval(timer);
      isStuck = true;
      log.close();
    },
  };
}
