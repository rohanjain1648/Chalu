import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session, type Command } from '../../src/core/session.ts';
import type { Facts } from '../../src/server/rooms.ts';
import { connect, type Browser, type Host } from '../../src/web/host.ts';

const at = 'LXN';
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });

/** The half of a browser's EventSource that the page uses. */
class FakeStream {
  static all: FakeStream[] = [];
  readonly url: string;
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly others = new Map<string, (e: { data: string }) => void>();
  constructor(url: string) {
    this.url = url;
    FakeStream.all.push(this);
  }
  addEventListener(name: string, f: (e: { data: string }) => void) {
    this.others.set(name, f);
  }
  close() {
    this.readyState = 2;
  }
  send(name: 'message' | 'facts' | 'beat', data: unknown) {
    this.readyState = 1;
    const e = { data: JSON.stringify(data) };
    if (name === 'message') this.onmessage?.(e);
    else this.others.get(name)?.(e);
  }
  /** The connection broke. The browser tries again by itself unless the server turned it away. */
  fail(turnedAway: boolean) {
    this.readyState = turnedAway ? 2 : 0;
    this.onerror?.();
  }
}

const NOTHING: Facts = { phones: 0, reading: [], claude: null };
/** A server with rooms in it, seen from the page. */
function world(o: { hash?: string; hasServer?: boolean; origin?: string; lan?: string | null; remembered?: string; answers?: boolean } = {}) {
  const rooms = new Set(['room1']);
  const state = { up: true, made: 1, commands: [] as Command[], asked: [] as string[] };
  const memory = new Map<string, string>(o.remembered ? [['chalu-room', o.remembered]] : []);
  const session = new Session();
  const greet = (s: FakeStream) => {
    const id = /rooms\/(\w+)\/live/.exec(s.url)![1]!;
    if (!rooms.has(id)) return s.fail(true);
    s.send('facts', NOTHING);
    s.send('message', session.view());
  };
  const fetch = vi.fn((url: string, init?: RequestInit): Promise<Response> => {
    state.asked.push(`${init?.method ?? 'GET'} ${url}`);
    if (!state.up) return Promise.reject(new TypeError('Failed to fetch'));
    if (url === '/api/health') return Promise.resolve(json({ ok: true, rooms: rooms.size, claude: null, feed: false, lan: o.lan ?? null }));
    if (url === '/api/rooms') {
      const { room } = JSON.parse(String(init!.body)) as { room?: string };
      if (room && rooms.has(room)) return Promise.resolve(json({ id: room }));
      const id = `new${state.made++}`;
      rooms.add(id);
      return Promise.resolve(json({ id }, 201));
    }
    if (url.endsWith('/command')) {
      state.commands.push(JSON.parse(String(init!.body)) as Command);
      return Promise.resolve(json({ ok: true }));
    }
    if (url.endsWith('/record')) return Promise.resolve(new Response('{"stationId":"LXN","caseId":"CH-0001"}\n{"stationId":"SKP","caseId":"CH-0002"}\n'));
    const id = url.split('/').at(-1)!;
    return Promise.resolve(rooms.has(id) ? json({ id }) : json({ error: 'gone' }, 404));
  });
  const browser: Browser = {
    hasServer: o.hasServer ?? true,
    origin: o.origin ?? 'http://localhost:8787',
    hash: o.hash ?? '#/',
    fetch: fetch as unknown as typeof globalThis.fetch,
    EventSource: class extends FakeStream {
      constructor(url: string) {
        super(url);
        if (o.answers !== false) queueMicrotask(() => greet(this));
      }
    } as unknown as Browser['EventSource'],
    memory: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) },
  };
  return { browser, fetch, rooms, state, memory, session };
}
const stream = () => FakeStream.all.at(-1)!;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  FakeStream.all = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('without a server', () => {
  it('the city lives in the page, and nobody is asked', async () => {
    const { browser, fetch } = world({ hasServer: false });
    const host = await connect(browser);
    expect(host.kind).toBe('page');
    expect(host.phone).toBeNull();
    expect(host.around()).toEqual({ link: 'up', ...NOTHING });
    expect(fetch).not.toHaveBeenCalled();
    expect(FakeStream.all).toEqual([]);
    const { t } = host.view();
    await vi.advanceTimersByTimeAsync(3000);
    expect(host.view().t).toBeGreaterThan(t);
  });

  it.each([
    ['a web page', () => Promise.resolve(new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }))],
    ['nothing we know', () => Promise.resolve(new Response('Not found', { status: 404 }))],
    ['that it is unwell', () => Promise.resolve(json({ ok: false }))],
    ['nothing at all', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('also if the answer is %s', async (_, answer) => {
    const { browser } = world();
    const host = await connect({ ...browser, fetch: answer });
    expect(host.kind).toBe('page');
  });

  it('also if no answer comes in time', async () => {
    const { browser } = world();
    const silent = ((_: string, init: RequestInit) => new Promise((_ok, fail) => init.signal!.addEventListener('abort', () => fail(new Error('timeout'))))) as unknown as typeof globalThis.fetch;
    vi.useRealTimers();
    const from = performance.now();
    expect((await connect({ ...browser, fetch: silent })).kind).toBe('page');
    expect(performance.now() - from).toBeLessThan(2500);
  });

  it('also if the server has no room left or never shows it', async () => {
    const full = world();
    const no = await connect({ ...full.browser, fetch: ((url: string) => Promise.resolve(url === '/api/health' ? json({ ok: true }) : json({ error: 'full' }, 503))) as unknown as typeof globalThis.fetch });
    expect(no.kind).toBe('page');
    const mute = connect(world({ answers: false }).browser);
    await vi.advanceTimersByTimeAsync(6000);
    expect((await mute).kind).toBe('page');
    expect(stream().readyState).toBe(2);
  });
});

describe('with a server', () => {
  it('opens a room, and is ready with the first picture', async () => {
    const { browser, memory, session } = world();
    const host = await connect(browser);
    expect(host.kind).toBe('server');
    expect(host.view()).toEqual(JSON.parse(JSON.stringify(session.view())));
    expect(memory.get('chalu-room')).toBe('new1');
    expect(stream().url).toBe('/api/rooms/new1/live');
  });

  it('comes back to its room after a reload', async () => {
    const { browser } = world({ remembered: 'room1' });
    await connect(browser);
    expect(stream().url).toBe('/api/rooms/room1/live');
  });

  it('tells the page about every change', async () => {
    const { browser, session } = world();
    const host = await connect(browser);
    const changed = vi.fn();
    const stop = host.subscribe(changed);
    session.do({ do: 'look', station: 'SKP' });
    stream().send('message', session.view());
    expect(host.view().station.id).toBe('SKP');
    stream().send('facts', { ...NOTHING, phones: 2, reading: [{ station: at, text: 'hello' }] });
    expect(host.around()).toMatchObject({ link: 'up', phones: 2, reading: [{ station: at, text: 'hello' }] });
    expect(changed).toHaveBeenCalledTimes(2);
    // React asks often and wants the same answer as long as nothing happens.
    expect(host.around()).toBe(host.around());
    expect(host.view()).toBe(host.view());
    stop();
    stream().send('facts', NOTHING);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('sends commands in the order they were given', async () => {
    const { browser, state, fetch } = world();
    const host = await connect(browser);
    let release!: () => void;
    const usual = fetch.getMockImplementation()!;
    fetch.mockImplementationOnce((url, init) => new Promise((resolve) => (release = () => resolve(usual(url, init)))));
    host.send({ do: 'partner', station: at, as: 'me' });
    host.send({ do: 'answer', station: at, outcome: 'clear' });
    await settle();
    expect(state.commands).toEqual([]);
    release();
    await settle();
    expect(state.commands.map((c) => c.do)).toEqual(['partner', 'answer']);
  });

  it('goes on with the next command if one is lost', async () => {
    const { browser, state, fetch } = world();
    const host = await connect(browser);
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    host.send({ do: 'restart' });
    host.send({ do: 'bad_evening' });
    await settle();
    expect(state.commands.map((c) => c.do)).toEqual(['bad_evening']);
  });

  it('reads the record line by line', async () => {
    const { browser } = world();
    const host = await connect(browser);
    expect((await host.record()).map((e) => e.caseId)).toEqual(['CH-0001', 'CH-0002']);
  });
});

describe('when the connection breaks', () => {
  const links = (host: Host) => host.around().link;

  it('says so until the browser is back', async () => {
    const { browser, session } = world();
    const host = await connect(browser);
    stream().fail(false);
    expect(links(host)).toBe('lost');
    expect(FakeStream.all).toHaveLength(1);
    stream().send('message', session.view());
    expect(links(host)).toBe('up');
  });

  it('opens a new room if the server was started again', async () => {
    const { browser, rooms, state, memory } = world();
    const host = await connect(browser);
    rooms.clear();
    state.up = false;
    stream().fail(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(links(host)).toBe('lost');
    state.up = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(links(host)).toBe('up');
    expect(stream().url).toBe('/api/rooms/new2/live');
    expect(memory.get('chalu-room')).toBe('new2');
    expect(host.phone).toContain('new2');
  });

  it('notices a line that has gone silent', async () => {
    const { browser } = world();
    const host = await connect(browser);
    const first = stream();
    await vi.advanceTimersByTimeAsync(20_000);
    first.send('beat', 1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stream()).toBe(first);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stream()).not.toBe(first);
    expect(first.readyState).toBe(2);
    expect(links(host)).toBe('up');
  });
});

describe('the address of the phone', () => {
  it.each([
    ['http://localhost:8787', 'http://192.168.1.7:8787', 'http://192.168.1.7:8787/#/phone/new1'],
    ['http://127.0.0.1:8787', 'http://192.168.1.7:8787', 'http://192.168.1.7:8787/#/phone/new1'],
    ['http://localhost:8787', null, 'http://localhost:8787/#/phone/new1'],
    ['https://chalu.example', null, 'https://chalu.example/#/phone/new1'],
    ['https://chalu.example', 'http://10.0.0.4:8787', 'https://chalu.example/#/phone/new1'],
  ])('for a page at %s with %s in the network is %s', async (origin, lan, address) => {
    expect((await connect(world({ origin, lan }).browser)).phone).toBe(address);
  });
});

describe('on the phone', () => {
  it('joins the room in the address, and leaves the memory of the tab alone', async () => {
    const { browser, memory, state } = world({ hash: '#/phone/room1' });
    const host = await connect(browser);
    expect(host.kind).toBe('server');
    expect(stream().url).toBe('/api/rooms/room1/live?as=phone');
    expect(memory.size).toBe(0);
    expect(state.asked).toEqual(['GET /api/health']);
  });

  it('never opens a room of its own', async () => {
    const { browser, state } = world({ hash: '#/phone/longgone' });
    const host = await connect(browser);
    expect(host.kind).toBe('page');
    expect(state.asked.some((a) => a.startsWith('POST'))).toBe(false);
  });

  it('comes back after a pause, and gives up when the room is gone', async () => {
    const { browser, rooms, state } = world({ hash: '#/phone/room1' });
    const host = await connect(browser);
    stream().fail(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(host.around().link).toBe('up');
    expect(FakeStream.all).toHaveLength(2);

    rooms.clear();
    stream().fail(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(host.around().link).toBe('gone');
    const { length } = state.asked;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.asked).toHaveLength(length);
    expect(FakeStream.all).toHaveLength(2);
  });
});
