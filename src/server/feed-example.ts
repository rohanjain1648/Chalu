import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import type { Effect } from '../core/case/types.ts';
import { STATIONS, TECHNICIANS } from '../core/twin/places.ts';
import { World, type WorldOptions } from '../core/twin/world.ts';
import type { Point, Seconds } from '../core/types.ts';
import { feed } from './feed.ts';

/**
 * Simulated stations that know the server only by its address. What they do here is what the
 * company's own systems would do: send readings, carry out what comes back, send the replies.
 */

/** Sends one request and returns the answer. Throws if the server refuses. */
export type Send = (method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => Promise<any>;
/** An effect as it comes over the wire. */
export type Received = Effect & { id: number; at: string };

export const overHttp = (url: string, token: string): Send => async (method, path, body) => {
  const ask = () => fetch(`${url}/api/feed${path === '/' ? '' : path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  let res: Response;
  for (let tries = 1; ; tries++) {
    try {
      res = await ask();
      break;
    } catch (e) {
      // Nobody there, perhaps because the server is starting again. Sending the same thing twice does no harm.
      if (tries === 30) throw new Error(`Nobody answers at ${url}.`, { cause: e });
      await sleep(2000);
    }
  }
  const answer: any = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${answer.error}`);
  return answer;
};

const ROUND = 30;
/** The simulated map has its origin in Laxmi Nagar. */
const onMap = ({ x, y }: Point) => ({ lat: 28.6304 + y / 111.2, lon: 77.2773 + x / (111.2 * Math.cos((28.63 * Math.PI) / 180)) });
const clock = (hours: number) => `${String(Math.floor(hours)).padStart(2, '0')}:${String(Math.round((hours % 1) * 60)).padStart(2, '0')}`;

export class Stations {
  readonly world: World;
  /** The message each partner was last asked something in. */
  readonly asked = new Map<string, number>();
  private readonly send: Send;
  /** Unix time at which the simulated day began. */
  private readonly midnight: Seconds;
  private rounds = 0;

  constructor(send: Send, midnight: Seconds, o: WorldOptions) {
    this.send = send;
    this.midnight = midnight;
    this.world = new World({ stations: STATIONS.slice(0, 3).map((s) => ({ ...s, id: `SIM-${s.id}` })), ...o });
  }

  get now(): Seconds {
    return this.midnight + this.world.t;
  }

  async register(): Promise<void> {
    await this.send('PUT', '/stations', {
      stations: this.world.stations.map(({ x, y, ...s }) => ({ ...s, ...onMap({ x, y }) })),
    });
    await this.sendPeople();
  }

  /** Where everybody is. Battery Smart would take this from its dispatch system and its driver app. */
  async sendPeople(): Promise<void> {
    const views = this.world.technicians();
    await this.send('PUT', '/technicians', {
      technicians: TECHNICIANS.map(({ id, name, skills, rounds }, i) => {
        const { x, y, parts, busyFor } = views[i]!;
        return { id, name, skills, parts, ...onMap({ x, y }), rounds: rounds.map(clock), freeAt: this.now + busyFor * 60 };
      }),
    });
    await this.send('PUT', '/drivers', {
      drivers: this.world.stations.flatMap((s) => this.world.inbound(s.id)).map(({ x, y, etaMin, ...d }) => ({ ...d, ...onMap({ x, y }), arrivesAt: this.now + etaMin * 60 })),
    });
  }

  /** Half a minute goes by at the stations, before anything of it is sent. */
  pass(): void {
    this.world.tick(ROUND);
  }

  /** Sends the readings and replies of the last half minute, then does what the server wants done. */
  async report(on: { reply?: (r: { stationId: string; said: string }) => void; effect?: (e: Received) => void } = {}): Promise<void> {
    if (this.rounds++ % 2 === 0) await this.sendPeople();
    await this.send('POST', '/samples', {
      samples: this.world.samples().map(({ t, ...s }) => ({ ...s, at: this.midnight + t })),
    });
    for (const r of this.world.replies()) {
      const id = randomUUID();
      if (r.kind === 'answer') await this.send('POST', '/replies', { id, ...r, answerTo: this.asked.get(r.stationId) });
      else await this.send('POST', '/replies', { id, ...r });
      on.reply?.({ stationId: r.stationId, said: r.kind === 'answer' ? `presses "${r.outcome}"` : r.kind === 'text' ? `writes "${r.text}"` : r.kind.replaceAll('_', ' ') });
    }
    await this.carryOut(on.effect);
  }

  async carryOut(seen?: (e: Received) => void): Promise<void> {
    const { effects } = (await this.send('GET', '/effects')) as { effects: Received[] };
    for (const e of effects) {
      if (e.kind === 'message' && e.question) this.asked.set(e.stationId, e.id);
      this.world.handle(e);
      seen?.(e);
    }
    if (effects.length) await this.send('POST', '/effects/ack', { upTo: effects.at(-1)!.id });
  }
}

// ── As a program ──────────────────────────────────────────────────────────────────────────

const HELP = `Plays three simulated stations against the real station API, from a fault to its repair.

  npm run feed:example
      Starts a server of its own on a free port, with a clock that runs as fast as the example does.
  npm run feed:example -- --url http://localhost:8787
      Uses a server that is running already, in real time. FEED_TOKEN has to be the same for both.`;

async function main(args: string[]): Promise<void> {
  if (args.includes('--help')) return console.log(HELP);
  const at = args.indexOf('--url');
  const given = at < 0 ? null : args[at + 1];
  if (at >= 0 && (!given || !process.env.FEED_TOKEN)) throw new Error('--url needs an address, and FEED_TOKEN in the environment.');

  const day = (unix: Seconds) => Math.floor((unix + 19_800) / 86_400) * 86_400 - 19_800;
  const real = Date.now() / 1000;
  const start = given ? real - day(real) : 12.25 * 3600;
  const token = process.env.FEED_TOKEN && given ? process.env.FEED_TOKEN : randomUUID();
  let now = (): Seconds => Date.now() / 1000;
  let url = given?.replace(/\/$/, '') ?? '';
  let stop = () => {};

  if (!given) {
    now = () => stations.now;
    const root = process.env.DATA_DIR || 'data';
    mkdirSync(root, { recursive: true });
    const dir = mkdtempSync(join(root, 'feed-example-'));
    const door = feed({ token, dir, now: () => now() });
    const server = serve({ fetch: new Hono().route('/api/feed', door.routes).fetch, port: 0, hostname: '127.0.0.1' });
    await new Promise((ready) => server.once('listening', ready));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    stop = () => {
      door.stop();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    };
  }

  const send = overHttp(url, token);
  const stations = new Stations(send, day(real), { seed: 15, start, partner: { mistakes: 0 } });
  const id = stations.world.stations[0]!.id;
  const nameOf = (s: string) => stations.world.stations.find((x) => x.id === s)!;
  const say = (line: string) => console.log(`${new Date((stations.now + 19_800) * 1000).toISOString().slice(11, 19)}  ${line}`);
  console.log(`Three simulated stations, one server at ${url}, and only HTTP in between.`);
  console.log(given ? 'In real time. From the fault to its repair takes 10 to 20 minutes.\n' : 'The clock of this server is simulated as well: every round of readings moves it on by 30 seconds.\n');

  try {
    await stations.register();
    const round = async () => {
      if (given) await sleep(Math.max(0, (stations.now + ROUND - now()) * 1000));
      stations.pass();
      await stations.report({
        reply: ({ stationId, said }) => say(`${nameOf(stationId).partner}, ${nameOf(stationId).name}, ${said}`),
        effect: (e) => say(describe(e, nameOf(e.stationId))),
      });
    };
    for (let i = 0; i < 6; i++) await round();
    stations.world.break(id, { kind: 'main_trip' });
    say(`The main switch at ${nameOf(id).name} has tripped. Only the simulation knows that.`);

    let seen = 0;
    for (let i = 0; i < 240; i++) {
      await round();
      const { entries, next } = await send('GET', `/record?after=${seen}`);
      seen = next;
      for (const { stationId, event: e } of entries) {
        if (e.type === 'opened') say(`Case ${e.id} opened at ${nameOf(stationId).name}.`);
        if (e.type === 'test_passed') say(`Load test passed on ${e.docks.length} chargers.`);
        if (e.type !== 'closed' || stationId !== id || e.how !== 'fixed') continue;
        const { broken } = await send('GET', '/');
        say(`Case closed. Cause: ${e.cause.replaceAll('_', ' ')}. The record has ${seen} entries and ${broken.length} broken safety rules.`);
        return;
      }
    }
    throw new Error('The case was still open after two hours.');
  } finally {
    stop();
  }
}

function describe(e: Received, station: { name: string; partner: string }): string {
  switch (e.kind) {
    case 'message':
      return `To ${station.partner}, ${station.name}: ${e.text.en}${e.buttons ? `  [${e.buttons.map((b) => b.label.en).join(' | ')}]` : ''}`;
    case 'book_technician':
      return `Books ${e.visit.name} for ${station.name}, there in ${Math.round(e.visit.etaMin)} minutes.`;
    case 'move_drivers':
      return `Sends ${e.moves.map((m) => `${m.driverName} to ${m.toName}`).join(', ')}.`;
    default:
      return `${e.kind.replaceAll('_', ' ')}, ${station.name}`;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2)).catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
