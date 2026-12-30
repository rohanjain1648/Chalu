import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Understood } from '../../src/core/case/types.ts';
import type { Claude } from '../../src/server/claude.ts';
import { Stations, type Received, type Send } from '../../src/server/feed-example.ts';
import { feed } from '../../src/server/feed.ts';
import { openLog } from '../../src/server/store.ts';

const TOKEN = 'a-long-secret';
const MIDNIGHT = Date.parse('2027-01-15T00:00:00+05:30') / 1000;
const ID = 'SIM-LXN';

let dir: string;
let doors: ReturnType<typeof feed>[] = [];
beforeEach(() => {
  mkdirSync('node_modules/.tmp', { recursive: true });
  dir = mkdtempSync(join('node_modules/.tmp', 'feed-'));
});
afterEach(() => {
  for (const d of doors) d.stop();
  doors = [];
  rmSync(dir, { recursive: true, force: true });
});

const claudeThat = (read: Claude['read']): Claude => ({
  read, brain: () => undefined, status: () => ({ model: 'test', decides: false, calls: 0, failed: 0, lastProblem: null }),
});

/** Three simulated stations and a feed that shares their clock. */
function start(o: { claude?: Claude; mode?: 'auto' | 'human'; bluffs?: boolean } = {}) {
  let door!: Hono;
  const raw = (method: string, path: string, body?: unknown, headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }) =>
    door.request(path, { method, headers, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const send: Send = async (method, path, body) => {
    const res = await raw(method, path, body);
    const answer = await res.json();
    if (res.status !== 200) throw new Error(`${res.status} ${(answer as { error: string }).error}`);
    return answer;
  };
  const stations = new Stations(send, MIDNIGHT, { seed: 11, start: 12.25 * 3600, partner: { mistakes: 0, mode: o.mode ?? 'auto', bluffs: o.bluffs ?? false }, surge: 0 });
  const open = () => {
    const d = feed({ token: TOKEN, dir, claude: o.claude ?? null, now: () => stations.now });
    doors.push(d);
    door = d.routes;
  };
  open();
  const seen: Received[] = [];
  const play = async (minutes: number, until: () => boolean = () => false) => {
    for (let i = 0; i < minutes * 2 && !until(); i++) {
      stations.pass();
      await stations.report({ effect: (e) => seen.push(e) });
    }
  };
  const record = async () => (await send('GET', '/record?limit=1000')).entries as { stationId: string; caseId: string; event: { type: string; at: string } & Record<string, unknown> }[];
  const asked = () => stations.asked.has(ID);
  return { raw, send, stations, play, record, seen, asked, restart: open };
}
type City = ReturnType<typeof start>;

const refusal = async (res: Response | Promise<Response>) => {
  const r = await res;
  return { status: r.status, error: ((await r.json()) as { error: string }).error };
};
const sample = (c: City, more: object = {}) => ({ at: c.stations.now, stationId: ID, dock: 'R1', batteryId: 'B-1', amps: 20, soc: 0.4, tempC: 30, ...more });
const post = (c: City, ...samples: object[]) => c.raw('POST', '/samples', { samples });

/** Up to the first question, which is always about danger. */
async function broken(o?: Parameters<typeof start>[0]): Promise<City> {
  const c = start(o);
  await c.stations.register();
  await c.play(3);
  c.stations.world.break(ID, { kind: 'main_trip' });
  await c.play(10, c.asked);
  expect(c.asked()).toBe(true);
  return c;
}

describe('who may come in', () => {
  it('says the same to everybody without the token, wherever they knock', async () => {
    const c = start();
    const tries = [['/', {}], ['/', { Authorization: 'Bearer wrong' }], ['/nothing', {}], ['/stations/X', { Authorization: `Basic ${TOKEN}` }], ['/', { Authorization: `Bearer ${TOKEN}x` }]] as const;
    for (const [path, headers] of tries) {
      const res = await c.raw('GET', path, undefined, headers);
      expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
      expect(await refusal(res)).toEqual({ status: 401, error: 'A valid token is needed.' });
    }
    expect((await c.raw('GET', '/')).status).toBe(200);
  });
  it('does not start without a token', () => {
    expect(() => feed({ token: ' ', dir })).toThrow(/token/);
  });
});

describe('what is sent', () => {
  it('refuses what cannot be right, and says where', async () => {
    const c = start();
    await c.stations.register();
    const cases: [object, number, RegExp][] = [
      [{ stationId: 'NOPE' }, 404, /samples\.0.*NOPE/],
      [{ dock: 'R99' }, 400, /samples\.0.*R99/],
      [{ soc: 40 }, 400, /samples\.0\.soc.*0 to 1/],
      [{ at: c.stations.now * 1000 }, 400, /samples\.0\.at.*milliseconds/],
      [{ at: '2027-01-15T12:00:00' }, 400, /samples\.0\.at.*time zone/],
      [{ at: undefined }, 400, /samples\.0\.at/],
      [{ amps: '20' }, 400, /samples\.0\.amps/],
      [{ volt: 50 }, 400, /volt/],
    ];
    for (const [wrong, status, text] of cases) {
      const r = await refusal(post(c, sample(c, wrong)));
      expect(r).toEqual({ status, error: expect.stringMatching(text) });
    }
    expect((await refusal(c.raw('POST', '/samples', '{'))).status).toBe(400);
    expect((await refusal(c.raw('POST', '/samples', 'x'.repeat(5_000_000)))).status).toBe(413);
    expect((await refusal(c.raw('GET', '/stations/NOPE'))).status).toBe(404);
  });
  it('takes nothing from a batch that it refuses', async () => {
    const c = start();
    await c.stations.register();
    await post(c, sample(c), sample(c, { stationId: 'NOPE' }));
    expect(await (await post(c, sample(c))).json()).toEqual({ accepted: 1, late: 0, future: 0 });
  });
  it('sorts a batch, and leaves out what is old, repeated or from the future', async () => {
    const c = start();
    await c.stations.register();
    const { now } = c.stations;
    const res = await post(c, sample(c, { at: now, amps: 11 }), sample(c, { at: now - 60 }), sample(c, { at: now - 30 }), sample(c, { at: now + 3600 }));
    expect(await res.json()).toEqual({ accepted: 3, late: 0, future: 1 });
    // An old reading of the battery that was there before must not bring it back.
    const again = await post(c, sample(c, { at: now }), sample(c, { at: now - 20, batteryId: 'B-0' }));
    expect(await again.json()).toEqual({ accepted: 0, late: 2, future: 0 });
    const { docks } = await c.send('GET', `/stations/${ID}`);
    expect(docks.find((d: { id: string }) => d.id === 'R1')).toMatchObject({ amps: 11 });
  });
  it('reads a time with a zone and Unix seconds as the same moment', async () => {
    const c = start();
    await c.stations.register();
    expect(await (await post(c, sample(c, { at: new Date(c.stations.now * 1000).toISOString() }))).json()).toMatchObject({ accepted: 1 });
    expect(await (await post(c, sample(c))).json()).toMatchObject({ accepted: 0, late: 1 });
  });
  it('notices latitude and longitude the wrong way round', async () => {
    const c = start();
    const s = { id: 'A', name: 'A', partner: 'P', feeder: 'F', lat: 77.2, lon: 28.6, docks: ['R1'], demandPerDay: 40 };
    expect(await refusal(c.raw('PUT', '/stations', { stations: [s] }))).toMatchObject({ status: 400 });
    expect((await c.raw('PUT', '/stations', { stations: [{ ...s, lat: 28.6, lon: 77.2 }] })).status).toBe(200);
  });
});

describe('from a fault to its repair', () => {
  it('goes over HTTP alone, at the right time of day', async () => {
    const c = await broken();
    await c.play(60, () => c.seen.some((e) => e.kind === 'message' && e.tone === 'good'));
    const entries = (await c.record()).filter((e) => e.stationId === ID);
    expect(entries[0]!.event).toMatchObject({ type: 'opened', at: expect.stringMatching(/^2027-01-15T12:\d\d:\d\d\+05:30$/) });
    expect(entries.find((e) => e.event.type === 'closed')!.event).toMatchObject({ cause: 'main_trip', how: 'fixed' });
    const state = await c.send('GET', `/stations/${ID}`);
    expect(state).toMatchObject({ id: ID, sign: 'running', lat: expect.closeTo(28.6304, 3), lon: expect.closeTo(77.2773, 3) });
    expect(JSON.stringify(state).match(/.{60}(partnerAs|"panel"|"x"|"t").{40}/)?.[0]).toBeUndefined();
    expect((await c.send('GET', '/')).broken).toEqual([]);
  });
  it('sends drivers elsewhere, and does so once', async () => {
    const c = await broken({ mode: 'human' });
    await c.play(60);
    const moves = c.seen.flatMap((e) => (e.kind === 'move_drivers' ? e.moves : []));
    expect(moves.length).toBeGreaterThan(0);
    expect(new Set(moves.map((m) => m.driverId)).size).toBe(moves.length);
  });
  it('watches the clock even if nobody sends anything', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const c = await broken({ mode: 'human' });
      // Trackers that are a minute ahead, so that the stations are not silent yet when the reminder is due.
      await c.send('POST', '/samples', { samples: c.stations.world.samples().map(({ t, ...x }) => ({ ...x, at: MIDNIGHT + t + 60 })) });
      const before = readFileSync(join(dir, '2027-01-15.jsonl'), 'utf8').length;
      for (let i = 0; i < 10; i++) {
        c.stations.pass();
        vi.advanceTimersByTime(1000);
      }
      expect(readFileSync(join(dir, '2027-01-15.jsonl'), 'utf8').length).toBeGreaterThan(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('effects', () => {
  it('come again until they are acknowledged, also after a restart', async () => {
    const c = await broken({ mode: 'human' });
    await c.send('POST', '/replies', { id: 'r1', kind: 'text', stationId: ID, text: 'hello' });
    const first = await c.send('GET', '/effects');
    expect(first.effects.length).toBeGreaterThan(0);
    expect(await c.send('GET', '/effects')).toEqual(first);
    c.restart();
    expect((await c.send('GET', '/effects')).effects.slice(0, first.effects.length)).toEqual(first.effects);
    await c.send('POST', '/effects/ack', { upTo: first.next });
    c.restart();
    expect((await c.send('GET', '/effects')).effects.every((e: Received) => e.id > first.next)).toBe(true);
    expect((await c.send('GET', '/effects?after=0&limit=1')).effects).toHaveLength(1);
  });
  it('cannot be acknowledged before they exist, and an old acknowledgement changes nothing', async () => {
    const c = await broken({ mode: 'human' });
    const { next } = await c.send('GET', '/effects');
    expect(await refusal(c.raw('POST', '/effects/ack', { upTo: next + 1 }))).toMatchObject({ status: 400 });
    await c.send('POST', '/effects/ack', { upTo: 0 });
    expect((await c.send('GET', '/')).effects).toEqual({ last: next, acknowledged: next });
  });
});

describe('replies', () => {
  const answers = async (c: City) => (await c.record()).filter((e) => e.event.type === 'answered').length;

  it('count once, however often they arrive', async () => {
    const c = await broken({ mode: 'human' });
    const reply = { id: 'r1', kind: 'answer', stationId: ID, answerTo: c.stations.asked.get(ID), outcome: 'clear' };
    expect(await c.send('POST', '/replies', reply)).toEqual({ accepted: true });
    expect(await c.send('POST', '/replies', reply)).toEqual({ accepted: true });
    c.restart();
    expect(await c.send('POST', '/replies', reply)).toEqual({ accepted: true });
    expect(await answers(c)).toBe(1);
    expect(await refusal(c.raw('POST', '/replies', { ...reply, outcome: 'danger' }))).toMatchObject({ status: 409 });
  });
  it('to a question that has gone are not taken for an answer to the next one', async () => {
    const c = await broken({ mode: 'human' });
    const answerTo = c.stations.asked.get(ID);
    await c.send('POST', '/replies', { id: 'r1', kind: 'answer', stationId: ID, answerTo, outcome: 'clear' });
    expect(await c.send('POST', '/replies', { id: 'r2', kind: 'answer', stationId: ID, answerTo, outcome: 'clear' })).toEqual({ accepted: false, why: 'This question is no longer open.' });
    expect(await answers(c)).toBe(1);
  });
  it('that say danger always count, however late', async () => {
    const c = await broken({ mode: 'human' });
    const answerTo = c.stations.asked.get(ID);
    await c.send('POST', '/replies', { id: 'r1', kind: 'answer', stationId: ID, answerTo, outcome: 'clear' });
    expect(await c.send('POST', '/replies', { id: 'r2', kind: 'answer', stationId: ID, answerTo, outcome: 'danger' })).toEqual({ accepted: true });
    expect((await c.send('GET', '/effects')).effects).toContainEqual(expect.objectContaining({ kind: 'call_human', why: 'danger' }));
  });
  it('have to be possible answers from a known station', async () => {
    const c = await broken({ mode: 'human' });
    const reply = { id: 'r1', kind: 'answer', stationId: ID, answerTo: c.stations.asked.get(ID), outcome: 'purple' };
    expect(await refusal(c.raw('POST', '/replies', reply))).toEqual({ status: 400, error: expect.stringMatching(/clear, danger|danger, clear/) });
    expect(await refusal(c.raw('POST', '/replies', { ...reply, stationId: 'NOPE' }))).toMatchObject({ status: 404 });
    expect(await refusal(c.raw('POST', '/replies', { ...reply, answerTo: 99_999 }))).toMatchObject({ status: 400 });
    expect(await refusal(c.raw('POST', '/replies', { id: 'r3', kind: 'technician_done', stationId: ID, work: [{ cause: 'gremlins' }] }))).toMatchObject({ status: 400 });
  });

  const understood = (u: Partial<Understood>): Understood => ({ lang: 'en', danger: null, facts: [], done: null, saysFixed: false, docks: [], ...u });

  it('in words go to Claude once, even if they are sent twice at the same time', async () => {
    const read = vi.fn(async () => understood({ danger: false }));
    const c = await broken({ mode: 'human', claude: claudeThat(read) });
    const reply = { id: 'r1', kind: 'text', stationId: ID, text: 'everything looks normal over here' };
    await Promise.all([c.send('POST', '/replies', reply), c.send('POST', '/replies', reply)]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await answers(c)).toBe(1);
  });
  it('about danger do not wait for Claude', async () => {
    const read = vi.fn(async () => understood({}));
    const c = await broken({ mode: 'human', claude: claudeThat(read) });
    await c.send('POST', '/replies', { id: 'r1', kind: 'text', stationId: ID, text: 'there is smoke' });
    expect(read).not.toHaveBeenCalled();
    expect((await c.send('GET', '/effects')).effects).toContainEqual(expect.objectContaining({ kind: 'call_human', why: 'danger' }));
  });
  it('that Claude reads too slowly do not answer the question after', async () => {
    let finish!: (u: Understood) => void;
    const c = await broken({ mode: 'human', claude: claudeThat(() => new Promise((r) => { finish = r; })) });
    const slow = c.send('POST', '/replies', { id: 'r1', kind: 'text', stationId: ID, text: 'did that' });
    await vi.waitFor(() => expect(finish).toBeDefined());
    await c.send('POST', '/replies', { id: 'r2', kind: 'answer', stationId: ID, answerTo: c.stations.asked.get(ID), outcome: 'clear' });
    finish(understood({ done: 'done' }));
    await slow;
    expect(await answers(c)).toBe(1);
  });
});

describe('a restart', () => {
  it.each([0, 4, 9, 14])('%i minutes after the first question loses and repeats nothing', async (minutes) => {
    const c = await broken();
    await c.play(minutes);
    c.restart();
    expect((await c.send('GET', '/')).restored).toBeGreaterThan(0);
    await c.play(120, () => c.seen.some((e) => e.kind === 'message' && e.tone === 'good' && e.stationId === ID));
    await c.play(5);
    const entries = (await c.record()).filter((e) => e.stationId === ID);
    expect(entries.filter((e) => e.event.type === 'closed' && e.event.how === 'fixed').length).toBeGreaterThan(0);
    expect(c.seen.map((e) => e.id)).toEqual(c.seen.map((_, i) => i + 1));
    expect((await c.send('GET', '/')).broken).toEqual([]);
  });
  it('writes nothing twice', async () => {
    const c = await broken();
    const before = await c.record();
    c.restart();
    c.restart();
    expect((await c.record()).filter((e) => !['withdrawn', 'test_started'].includes(e.event.type) || before.some((b) => JSON.stringify(b) === JSON.stringify(e)))).toEqual(before);
  });
  it('keeps the conversation', async () => {
    const c = await broken({ mode: 'human' });
    await c.send('POST', '/replies', { id: 'r1', kind: 'text', stationId: ID, text: 'hello?' });
    const { chat } = await c.send('GET', `/stations/${ID}`);
    c.restart();
    expect((await c.send('GET', `/stations/${ID}`)).chat).toEqual(chat);
  });
  it('survives a last line that was cut short, but not damage in the middle', async () => {
    const c = await broken({ mode: 'human' });
    const file = join(dir, '2027-01-15.jsonl');
    const good = readFileSync(file, 'utf8');
    appendFileSync(file, '{"t":1,"entr');
    c.restart();
    expect(readFileSync(file, 'utf8').startsWith(good)).toBe(true);
    expect(readFileSync(file, 'utf8')).not.toContain('"entr\n');
    writeFileSync(file, `oops\n${good}`);
    expect(() => c.restart()).toThrow(/Line 1 of .*2027-01-15\.jsonl/);
  });
  it('is needed when the disk fails: nothing leaves that was not written down', async () => {
    const c = start();
    await c.stations.register();
    await c.play(3);
    c.stations.world.break(ID, { kind: 'main_trip' });
    // A folder where today's file should be.
    mkdirSync(join(dir, '2027-01-15.jsonl'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(c.play(10)).rejects.toThrow(/503/);
    expect(await refusal(c.raw('GET', '/effects'))).toMatchObject({ status: 503 });
    quiet.mockRestore();
  });
});

describe('the store', () => {
  it('starts a file every day and reads them back in order', () => {
    const log = openLog<{ n: number }>(dir);
    log.append('2027-01-02', { n: 1 });
    log.append('2027-01-10', { n: 2 });
    log.close();
    expect(readdirSync(dir)).toEqual(['2027-01-02.jsonl', '2027-01-10.jsonl']);
    const again = openLog<{ n: number }>(dir);
    expect(again.lines).toEqual([{ n: 1 }, { n: 2 }]);
  });
});
