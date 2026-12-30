import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Entry } from '../../src/core/case/types.ts';
import type { Command, SessionView } from '../../src/core/session.ts';
import { createApp, type AppOptions } from '../../src/server/app.ts';
import type { Claude } from '../../src/server/claude.ts';
import { lanAddresses } from '../../src/server/lan.ts';
import { Rooms, type Facts } from '../../src/server/rooms.ts';

const at = 'LXN';
let dist: string;
beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'chalu-dist-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><title>Chalu</title></head><body><div id="root"></div></body></html>');
  writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'console.log(1);');
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));

const cleanUp: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanUp.splice(0)) f();
  vi.useRealTimers();
});

function start(o: Partial<AppOptions> & { most?: number } = {}) {
  const rooms = o.rooms ?? new Rooms({ claude: o.claude ?? null, ...(o.most ? { most: o.most } : {}) });
  cleanUp.push(() => rooms.stop());
  const app = createApp({ dist, ...o, rooms });
  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const enter = async () => ((await (await post('/api/rooms')).json()) as { id: string }).id;
  const tell = (id: string, c: unknown, headers?: Record<string, string>) => post(`/api/rooms/${id}/command`, c, headers);
  return { app, rooms, post, enter, tell };
}

interface Sent {
  event: string;
  data: string;
}
/** Reads the events of a stream one at a time. */
function reader(res: Response) {
  const from = res.body!.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  const next = async (): Promise<Sent> => {
    for (;;) {
      const end = rest.indexOf('\n\n');
      if (end >= 0) {
        const lines = rest.slice(0, end).split('\n');
        rest = rest.slice(end + 2);
        const of = (name: string) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
        return { event: of('event') ?? 'message', data: of('data') ?? '' };
      }
      const { done, value } = await from.read();
      if (done) throw new Error('The stream has ended.');
      rest += decoder.decode(value, { stream: true });
    }
  };
  /** Reads on until something fits. */
  const until = async <T>(event: string, fits: (x: T) => boolean): Promise<T> => {
    for (;;) {
      const e = await next();
      if (e.event === event && fits(JSON.parse(e.data) as T)) return JSON.parse(e.data) as T;
    }
  };
  return { next, until, close: () => from.cancel() };
}

describe('health', () => {
  it('says what is on', async () => {
    const { app, enter } = start();
    const health = async () => (await app.request('/api/health')).json();
    expect(await health()).toEqual({ ok: true, rooms: 0, claude: null, feed: false, lan: null });
    await enter();
    expect(await health()).toMatchObject({ rooms: 1 });
  });

  it('includes how Claude is doing, the door for real stations and the address for phones', async () => {
    const status = { model: 'pretend', decides: true, calls: 3, failed: 1, lastProblem: 'Took too long.' };
    const claude: Claude = { read: () => Promise.resolve(null), brain: () => undefined, status: () => status };
    const { app } = start({ claude, feed: { routes: new Hono() }, lan: 'http://192.168.1.7:8787' });
    expect(await (await app.request('/api/health')).json()).toEqual({ ok: true, rooms: 0, claude: status, feed: true, lan: 'http://192.168.1.7:8787' });
  });
});

describe('a room', () => {
  it('is created, and found again while it exists', async () => {
    const { post } = start();
    const made = await post('/api/rooms');
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const again = await post('/api/rooms', { room: id });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ id });
    const other = await post('/api/rooms', { room: 'long2gone' });
    expect(other.status).toBe(201);
    expect(((await other.json()) as { id: string }).id).not.toBe('long2gone');
  });

  it('can be asked whether it still exists', async () => {
    const { app, enter } = start();
    const id = await enter();
    expect((await app.request(`/api/rooms/${id}`)).status).toBe(200);
    expect((await app.request('/api/rooms/nothere')).status).toBe(404);
  });

  it('is refused when there is no space left', async () => {
    const { rooms, post, enter } = start({ most: 1 });
    rooms.get(await enter())!.join('screen');
    const res = await post('/api/rooms');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: expect.stringContaining('Try again') });
  });
});

describe('watching a room', () => {
  it('begins with the whole picture and goes on with every change', async () => {
    const { app, enter, tell } = start();
    const id = await enter();
    const res = await app.request(`/api/rooms/${id}/live`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    const live = reader(res);
    const first = await live.until<SessionView>('message', () => true);
    expect(first.station).toMatchObject({ id: at, name: 'Laxmi Nagar' });

    expect((await tell(id, { do: 'break', station: at, fault: { kind: 'main_trip' } })).status).toBe(200);
    const broken = await live.until<SessionView>('message', (v) => !v.station.panel!.main);
    // Time goes on by itself.
    await live.until<SessionView>('message', (v) => v.t > broken.t);
    await live.close();
  });

  it('shows the same to everybody, and who has the phone', async () => {
    const { app, enter, tell } = start();
    const id = await enter();
    const screen = reader(await app.request(`/api/rooms/${id}/live`));
    await screen.until<Facts>('facts', (f) => f.phones === 0);
    const phone = reader(await app.request(`/api/rooms/${id}/live?as=phone`));
    await screen.until<Facts>('facts', (f) => f.phones === 1);
    await screen.until<SessionView>('message', (v) => v.station.partnerAs === 'me');
    await tell(id, { do: 'language', station: at, lang: 'en' });
    await Promise.all([screen, phone].map((l) => l.until<SessionView>('message', (v) => v.station.lang === 'en')));
    await phone.close();
    await screen.until<Facts>('facts', (f) => f.phones === 0);
    await screen.close();
  });

  it('ends when the visitor leaves', async () => {
    const { app, rooms, enter } = start();
    const id = await enter();
    const live = reader(await app.request(`/api/rooms/${id}/live`));
    await live.next();
    expect(rooms.get(id)!.isWatched).toBe(true);
    await live.close();
    expect(rooms.get(id)!.isWatched).toBe(false);
  });

  it('skips what a slow visitor has missed', async () => {
    vi.useFakeTimers();
    const { app, rooms, enter, tell } = start();
    const id = await enter();
    const live = reader(await app.request(`/api/rooms/${id}/live`));
    await tell(id, { do: 'clock', speed: 'fast' });
    const from = rooms.get(id)!.session.runtime.world.t;
    await vi.advanceTimersByTimeAsync(20_000);
    await tell(id, { do: 'clock', speed: 'pause' });
    const now = rooms.get(id)!.session.runtime.world.t;
    expect((now - from) / 30).toBeGreaterThan(50);
    let read = 0;
    await live.until<SessionView>('message', (v) => { read++; return v.t === now && v.clock.speed === 'pause'; });
    expect(read).toBeLessThan(5);
    await live.close();
  });

  it('gives a sign of life when nothing happens', async () => {
    vi.useFakeTimers();
    const { app, enter, tell } = start();
    const id = await enter();
    await tell(id, { do: 'clock', speed: 'pause' });
    const live = reader(await app.request(`/api/rooms/${id}/live`));
    await live.until<SessionView>('message', () => true);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await live.next()).toEqual({ event: 'beat', data: '1' });
    await live.close();
  });

  it('is not possible without a room', async () => {
    const { app, tell } = start();
    expect((await app.request('/api/rooms/nothere/live')).status).toBe(404);
    expect((await app.request('/api/rooms/nothere/record')).status).toBe(404);
    expect((await tell('nothere', { do: 'restart' })).status).toBe(404);
  });

  it('works over a real connection, and notices when it breaks', async () => {
    const { app, rooms } = start();
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    cleanUp.push(() => void server.close());
    await new Promise((up) => server.once('listening', up));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { id } = (await (await fetch(`${address}/api/rooms`, { method: 'POST' })).json()) as { id: string };
    const plug = new AbortController();
    const live = reader(await fetch(`${address}/api/rooms/${id}/live`, { signal: plug.signal }));
    await live.until<SessionView>('message', () => true);
    expect(rooms.get(id)!.isWatched).toBe(true);
    plug.abort();
    await vi.waitFor(() => expect(rooms.get(id)!.isWatched).toBe(false), 3000);

    // Stopping the rooms ends the streams, so that the server can close.
    const other = reader(await fetch(`${address}/api/rooms/${id}/live`));
    await other.next();
    rooms.stop();
    await expect((async () => { for (;;) await other.next(); })()).rejects.toThrow('ended');
  });
});

describe('commands', () => {
  const good: Command[] = [
    { do: 'break', station: at, fault: { kind: 'main_trip' } },
    { do: 'break', station: at, fault: { kind: 'wiring_fault', where: 'Y' } },
    { do: 'break', station: at, fault: { kind: 'row_trip', row: 'B' } },
    { do: 'break', station: at, fault: { kind: 'charger_dead', dock: 'R3' } },
    { do: 'smoke', station: at },
    { do: 'hands', station: at, step: 'reset_main', target: {} },
    { do: 'hands', station: at, step: 'swap_test', target: { dock: 'R1', donor: 'R2' } },
    { do: 'area', feeder: 'North 1', what: 'cut' },
    { do: 'answer', station: at, outcome: 'clear' },
    { do: 'answer', station: at, outcome: 'done', really: false },
    { do: 'say', station: at, text: 'लाइट नहीं है' },
    { do: 'partner', station: at, as: 'silent' },
    { do: 'language', station: at, lang: 'en' },
    { do: 'no_show', technician: 'T1' },
    { do: 'look', station: 'SKP' },
    { do: 'clock', speed: 'fast' },
    { do: 'story', play: true },
    { do: 'bad_evening' },
    { do: 'restart' },
  ];
  it.each(good.map((c) => [JSON.stringify(c), c] as const))('takes %s', async (_, c) => {
    const { enter, tell } = start();
    expect((await tell(await enter(), c)).status).toBe(200);
  });

  const bad: [string, unknown][] = [
    ['nothing at all', undefined],
    ['something that is not JSON', '{do:'],
    ['a list', []],
    ['no command', { station: at }],
    ['an unknown command', { do: 'explode', station: at }],
    ['an unknown station', { do: 'look', station: 'XXX' }],
    ['a station that is the name of something every object has', { do: 'look', station: 'constructor' }],
    ['an unknown dock', { do: 'break', station: at, fault: { kind: 'charger_dead', dock: 'R9' } }],
    ['a fault without its dock', { do: 'break', station: at, fault: { kind: 'charger_dead' } }],
    ['an unknown fault', { do: 'break', station: at, fault: { kind: 'flood' } }],
    ['an unknown row', { do: 'break', station: at, fault: { kind: 'row_trip', row: 'G' } }],
    ['an unknown feeder', { do: 'area', feeder: 'North 9', what: 'cut' }],
    ['an unknown technician', { do: 'no_show', technician: 'T9' }],
    ['an unknown step', { do: 'hands', station: at, step: 'toString', target: {} }],
    ['an unknown target', { do: 'hands', station: at, step: 'swap_test', target: { dock: 'R1', donor: 'Z1' } }],
    ['an unknown kind of partner', { do: 'partner', station: at, as: 'angry' }],
    ['something extra', { do: 'restart', seed: 5 }],
    ['an empty message', { do: 'say', station: at, text: '   ' }],
    ['a message that is too long', { do: 'say', station: at, text: 'a'.repeat(301) }],
    ['an answer that is not a word', { do: 'answer', station: at, outcome: '<script>' }],
    ['a yes that is not a yes', { do: 'story', play: 'yes' }],
  ];
  it.each(bad)('refuses %s', async (_, c) => {
    const { rooms, enter, tell } = start();
    const id = await enter();
    const spy = vi.spyOn(rooms.get(id)!, 'do');
    const res = await tell(id, c);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error.length).toBeGreaterThan(5);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses anything big, whatever it says about its size', async () => {
    const { app, enter, tell } = start();
    const id = await enter();
    const big = { do: 'say', station: at, text: 'a'.repeat(20_000) };
    expect((await tell(id, big)).status).toBe(413);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(JSON.stringify(big)));
        c.close();
      },
    });
    const res = await app.request(`/api/rooms/${id}/command`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(413);
  });

  it('answers at once, also while Claude is still reading', async () => {
    let answer!: (x: null) => void;
    const claude: Claude = {
      read: () => new Promise((resolve) => (answer = resolve)),
      brain: () => undefined,
      status: () => ({ model: 'pretend', decides: false, calls: 0, failed: 0, lastProblem: null }),
    };
    const { app, enter, tell } = start({ claude });
    const id = await enter();
    const live = reader(await app.request(`/api/rooms/${id}/live`));
    expect((await tell(id, { do: 'say', station: at, text: 'light nahi hai' })).status).toBe(200);
    await live.until<Facts>('facts', (f) => f.reading[0]?.text === 'light nahi hai');
    answer(null);
    await live.until<SessionView>('message', (v) => v.station.chat.some((l) => l.text === 'light nahi hai'));
    await live.close();
  });

  it('does not let messages pile up for Claude', async () => {
    const read = vi.fn<Claude['read']>(() => new Promise(() => {}));
    const claude: Claude = { read, brain: () => undefined, status: () => ({ model: 'pretend', decides: false, calls: 0, failed: 0, lastProblem: null }) };
    const { enter, tell } = start({ claude });
    const id = await enter();
    const answers = [];
    for (let i = 0; i < 8; i++) answers.push((await tell(id, { do: 'say', station: at, text: `message ${i}` })).status);
    expect(answers.filter((s) => s === 200).length).toBeGreaterThan(1);
    expect(answers.at(-1)).toBe(429);
    expect((await tell(id, { do: 'restart' })).status).toBe(200);
  });
});

describe('the record', () => {
  it('is one line of JSON for each event', async () => {
    const { app, rooms, enter, tell } = start();
    const id = await enter();
    await tell(id, { do: 'break', station: at, fault: { kind: 'main_trip' } });
    rooms.get(id)!.session.runtime.run(20);
    const res = await app.request(`/api/rooms/${id}/record`);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    expect(res.headers.get('content-disposition')).toContain('chalu-record.jsonl');
    const lines = (await res.text()).trimEnd().split('\n').map((l) => JSON.parse(l) as Entry);
    expect(lines).toEqual(JSON.parse(JSON.stringify(rooms.get(id)!.session.runtime.agent.record)));
    expect(lines[0]).toMatchObject({ stationId: at, event: { type: 'opened' } });
  });
});

describe('visitors from elsewhere', () => {
  it('cannot use a room through somebody’s browser', async () => {
    const { app, post, enter, tell } = start();
    const id = await enter();
    const elsewhere: Record<string, string>[] = [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://elsewhere.example' }, { Origin: 'null' }];
    for (const headers of elsewhere) {
      expect((await post('/api/rooms', undefined, headers)).status).toBe(403);
      expect((await tell(id, { do: 'restart' }, headers)).status).toBe(403);
      expect((await app.request(`/api/rooms/${id}/live`, { headers })).status).toBe(403);
    }
    // Phones in the same network come over plain http, where browsers do not say where a request is from.
    expect((await post('/api/rooms', undefined, { Origin: 'http://localhost' })).status).toBe(201);
    expect((await post('/api/rooms', undefined, { 'Sec-Fetch-Site': 'same-origin' })).status).toBe(201);
  });

  it('get no permission to read anything', async () => {
    const { app } = start();
    const res = await app.request('/api/health', { headers: { Origin: 'https://elsewhere.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('have to say that they send JSON', async () => {
    const { app, enter } = start();
    const id = await enter();
    const res = await app.request(`/api/rooms/${id}/command`, { method: 'POST', body: '{"do":"restart"}', headers: { 'Content-Type': 'text/plain' } });
    expect(res.status).toBe(415);
  });
});

describe('the page', () => {
  it('is served with a note that a server is there, and always asked for again', async () => {
    const { app } = start();
    for (const path of ['/', '/index.html']) {
      const res = await app.request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(await res.text()).toContain('<meta name="chalu-server"');
    }
  });

  it('keeps the files whose names change with their content', async () => {
    const { app } = start();
    const res = await app.request('/assets/index-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('gives away nothing else', async () => {
    const { app } = start();
    for (const path of ['/nothing', '/../package.json', '/..%2fpackage.json', '/assets/..%5c..%5cpackage.json', '/assets/', '/api/nothing']) {
      expect((await app.request(path)).status, path).toBe(404);
    }
  });

  it('says how to build it when it is missing', async () => {
    const { app } = start({ dist: join(dist, 'not-there') });
    const res = await app.request('/');
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).toContain('npm run build');
    expect(text.trim().split('\n')).toHaveLength(1);
    expect((await app.request('/api/health')).status).toBe(200);
  });
});

describe('the door for real stations', () => {
  it('is closed unless somebody opens it', async () => {
    const { app } = start();
    const res = await app.request('/api/feed/samples', { method: 'POST' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });

  it('is at /api/feed, with rules of its own', async () => {
    const routes = new Hono().post('/samples', async (c) => c.json({ got: (await c.req.text()).length }));
    const { app } = start({ feed: { routes } });
    const res = await app.request('/api/feed/samples', { method: 'POST', body: 'a'.repeat(100_000) });
    expect(await res.json()).toEqual({ got: 100_000 });
  });
});

describe('the address for phones', () => {
  const card = (address: string, o: Partial<NetworkInterfaceInfo> = {}) =>
    [{ address, family: 'IPv4', internal: false, mac: 'a4:c3:f0:11:22:33', netmask: '255.255.255.0', cidr: null, ...o }] as NetworkInterfaceInfo[];

  it('is the one on the home network, not that of a virtual machine or a VPN', () => {
    expect(lanAddresses({
      'vEthernet (WSL)': card('172.28.112.1', { mac: '00:15:5d:01:02:03' }),
      'Ethernet 3': card('192.168.56.1', { mac: '0a:00:27:00:00:0d' }),
      'Loopback Pseudo-Interface 1': card('127.0.0.1', { internal: true }),
      Tailscale: card('100.101.102.103'),
      'Wi-Fi': [...card('fe80::1', { family: 'IPv6' } as Partial<NetworkInterfaceInfo>), ...card('192.168.1.7')],
    })[0]).toBe('192.168.1.7');
  });

  it('can also be an office network', () => {
    expect(lanAddresses({ docker0: card('172.17.0.1', { mac: '02:42:ac:11:00:02' }), eth0: card('10.4.5.6') })[0]).toBe('10.4.5.6');
  });

  it('is unknown without a network', () => {
    expect(lanAddresses({ lo: card('127.0.0.1', { internal: true }), 'Wi-Fi': card('169.254.10.20') })).toEqual([]);
  });
});
