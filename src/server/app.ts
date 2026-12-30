import { existsSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { STEPS } from '../core/catalog/steps.ts';
import type { Command } from '../core/session.ts';
import { PARTNERS, type PartnerAs } from '../core/twin/people.ts';
import { STATIONS, TECHNICIANS } from '../core/twin/places.ts';
import { ROWS, type StepId } from '../core/types.ts';
import type { Claude } from './claude.ts';
import type { Room, Rooms } from './rooms.ts';

export interface AppOptions {
  rooms: Rooms;
  /** Folder with the built page. */
  dist: string;
  claude?: Claude | null;
  /** The door for real stations. Without it there is none. */
  feed?: { routes: Hono } | null;
  /** How other devices in the same network reach this server, if it lets them. */
  lan?: string | null;
}

const LARGEST_BODY = 4 * 1024;
/** Longer than anybody types in the time it takes to read one message. */
const MOST_WAITING = 4;
/** Often enough for whatever is in between to keep the connection open. */
const HEARTBEAT_MS = 15_000;

export function createApp({ rooms, dist, claude = null, feed = null, lan = null }: AppOptions): Hono {
  const app = new Hono();
  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'self'"],
    },
    // Browsers complain about these two on a phone in the same network, which has no https.
    crossOriginOpenerPolicy: false, originAgentCluster: false,
    strictTransportSecurity: false,
  }));
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/health', (c) => c.json({ ok: true, rooms: rooms.size, claude: claude?.status() ?? null, feed: feed !== null, lan }));
  if (feed) app.route('/api/feed', feed.routes);
  app.route('/api/rooms', roomRoutes(rooms));
  app.route('/', page(dist));

  app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'There is nothing here.' }, 404) : c.text('There is nothing here.', 404)));
  app.onError((e, c) => {
    console.error(e);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });
  return app;
}

// ── Rooms ─────────────────────────────────────────────────────────────────────────────────

function roomRoutes(rooms: Rooms): Hono {
  const app = new Hono();
  app.use(sameOrigin, bodyLimit({ maxSize: LARGEST_BODY, onError: (c) => c.json({ error: 'That is too much at once.' }, 413) }));

  const withRoom = (then: (c: Context, room: Room) => Response | Promise<Response>) => (c: Context) => {
    const room = rooms.get(c.req.param('id') ?? '');
    return room ? then(c, room) : c.json({ error: 'This city does not exist any more.' }, 404);
  };

  /** Back to a room that is still open, or into a new one. */
  app.post('/', async (c) => {
    const wish = z.object({ room: z.string().max(64).optional() }).safeParse(await c.req.json().catch(() => ({})));
    const id = wish.data?.room;
    const room = rooms.enter(id);
    if (!room) return c.json({ error: 'Too many cities are open right now. Try again in a few minutes.' }, 503);
    return c.json({ id: room.id }, room.id === id ? 200 : 201);
  });

  app.get('/:id', withRoom((c, room) => c.json({ id: room.id })));

  app.get('/:id/live', withRoom((c, room) => {
    const as = c.req.query('as') === 'phone' ? 'phone' : 'screen';
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      const guest = room.join(as);
      stream.onAbort(() => guest.leave());
      // Whoever is slow to read gets the latest picture, not every one in between.
      let view = '';
      let facts = '';
      while (guest.here) {
        if (facts !== room.facts) await stream.writeSSE({ event: 'facts', data: (facts = room.facts) });
        else if (view !== room.view) await stream.writeSSE({ data: (view = room.view) });
        else if (!(await guest.news(HEARTBEAT_MS))) await stream.writeSSE({ event: 'beat', data: '1' });
      }
    });
  }));

  app.post('/:id/command', withRoom(async (c, room) => {
    if (!c.req.header('content-type')?.includes('application/json')) return c.json({ error: 'Send the command as application/json.' }, 415);
    const parsed = command.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
    if (parsed.data.do === 'say' && room.waiting >= MOST_WAITING) return c.json({ error: 'Claude is still reading your other messages.' }, 429);
    // It has begun, and everybody will see what comes of it.
    void room.do(parsed.data);
    return c.json({ ok: true });
  }));

  app.get('/:id/record', withRoom((c, room) => {
    const lines = room.session.runtime.agent.record.map((e) => `${JSON.stringify(e)}\n`);
    return c.body(lines.join(''), 200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': 'attachment; filename="chalu-record.jsonl"' });
  }));
  return app;
}

/** Other websites must not play with a room through the browser of somebody who has one open. */
const sameOrigin: MiddlewareHandler = async (c, next) => {
  const site = c.req.header('sec-fetch-site');
  const origin = c.req.header('origin');
  // Without https a browser sends no Sec-Fetch-Site, and that is how phones in the same network come.
  const isOurs = site ? site === 'same-origin' || site === 'none' : !origin || hostOf(origin) === new URL(c.req.url).host;
  if (!isOurs) return c.json({ error: 'Only the page of this server may do that.' }, 403);
  await next();
};
const hostOf = (origin: string) => (URL.canParse(origin) ? new URL(origin).host : null);

// ── Commands ──────────────────────────────────────────────────────────────────────────────

const station = z.enum(STATIONS.map((s) => s.id));
const dock = z.enum([...new Set(STATIONS.flatMap((s) => s.docks))]);
const row = z.enum(ROWS);
const fault = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['main_trip', 'supply_cut', 'unlisted']) }),
  z.strictObject({ kind: z.literal('wiring_fault'), where: z.enum(['main', ...ROWS]) }),
  z.strictObject({ kind: z.enum(['row_trip', 'phase_loss']), row }),
  z.strictObject({ kind: z.enum(['charger_dead', 'charger_hung', 'charger_hot', 'loose_plug', 'battery_locked', 'tracker_silent', 'battery_hot']), dock }),
]);

/** What may come in from outside. The session itself checks whether it is possible at this moment. */
const command: z.ZodType<Command> = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('break'), station, fault }),
  z.strictObject({ do: z.literal('smoke'), station }),
  z.strictObject({ do: z.literal('hands'), station, step: z.enum(Object.keys(STEPS) as StepId[]), target: z.strictObject({ dock: dock.optional(), row: row.optional(), donor: dock.optional() }) }),
  z.strictObject({ do: z.literal('area'), feeder: z.enum([...new Set(STATIONS.map((s) => s.feeder))]), what: z.enum(['cut', 'weak', 'back']) }),
  z.strictObject({ do: z.literal('answer'), station, outcome: z.string().regex(/^[a-z_0-9]{1,40}$/), really: z.boolean().optional() }),
  z.strictObject({ do: z.literal('say'), station, text: z.string().trim().min(1).max(300) }),
  z.strictObject({ do: z.literal('partner'), station, as: z.enum(Object.keys(PARTNERS) as PartnerAs[]) }),
  z.strictObject({ do: z.literal('language'), station, lang: z.enum(['hi', 'en']) }),
  z.strictObject({ do: z.literal('no_show'), technician: z.enum(TECHNICIANS.map((t) => t.id)) }),
  z.strictObject({ do: z.literal('look'), station }),
  z.strictObject({ do: z.literal('clock'), speed: z.enum(['pause', 'play', 'fast']) }),
  z.strictObject({ do: z.literal('story'), play: z.boolean() }),
  z.strictObject({ do: z.literal('bad_evening') }),
  z.strictObject({ do: z.literal('restart') }),
]);

// ── The page ──────────────────────────────────────────────────────────────────────────────

export const HOW_TO_BUILD = 'The page has not been built yet. Run "npm run build", then load it again.';
export const isBuilt = (dist: string) => existsSync(join(dist, 'index.html'));

function page(dist: string): Hono {
  const app = new Hono();
  app.use(compress());
  /** The same page also runs without a server, so it has to be told that there is one. */
  const index = (c: Context) => {
    if (!isBuilt(dist)) return c.text(HOW_TO_BUILD, 503);
    const html = readFileSync(join(dist, 'index.html'), 'utf8').replace('</head>', '  <meta name="chalu-server" content="here" />\n  </head>');
    return c.html(html, 200, { 'Cache-Control': 'no-cache' });
  };
  app.get('/', index);
  app.get('/index.html', index);
  let files: MiddlewareHandler | undefined;
  app.get('*', async (c, next) => {
    if (c.req.path.startsWith('/api/') || c.req.path.endsWith('/') || !isBuilt(dist)) return next();
    files ??= serveStatic({
      root: dist,
      // The names of these files change whenever their content does.
      onFound: (path, found) => found.header('Cache-Control', path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    return files(c, next);
  });
  return app;
}
