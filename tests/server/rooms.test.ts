import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain } from '../../src/core/case/agent.ts';
import type { Understood } from '../../src/core/case/types.ts';
import type { Command, SessionView } from '../../src/core/session.ts';
import type { Move } from '../../src/core/think/planner.ts';
import { behaviourOf } from '../../src/core/twin/people.ts';
import type { Claude } from '../../src/server/claude.ts';
import { Rooms, type Facts, type Room } from '../../src/server/rooms.ts';

const at = 'LXN';
const MIN = 60_000;

/** A Claude that says whatever the test wants it to say. */
const pretend = (o: Partial<Claude> = {}): Claude => ({
  read: () => Promise.resolve(null),
  brain: () => undefined,
  status: () => ({ model: 'pretend', decides: false, calls: 0, failed: 0, lastProblem: null }),
  ...o,
});
const understood = (o: Partial<Understood> = {}): Understood => ({ lang: 'en', danger: null, facts: [], done: null, saysFixed: false, docks: [], ...o });
/** A promise that somebody else keeps. */
function later<T>() {
  let keep!: (x: T) => void;
  const promise = new Promise<T>((resolve) => (keep = resolve));
  return { promise, keep };
}

const open: Rooms[] = [];
function rooms(o: ConstructorParameters<typeof Rooms>[0] = {}): Rooms {
  const all = new Rooms(o);
  open.push(all);
  return all;
}
const enter = (all: Rooms, id?: string): Room => all.enter(id)!;
const minutes = (r: Room) => r.session.runtime.world.t / 60;
const seen = (r: Room) => JSON.parse(r.view) as SessionView;
const facts = (r: Room) => JSON.parse(r.facts) as Facts;
const partnerAt = (r: Room, station = at) => behaviourOf(r.session.runtime.world.partners.get(station)!);
/** Lets time pass until something is true, at most `seconds`. */
async function until(true_: () => boolean, seconds = 60): Promise<void> {
  for (let ms = 0; ms < seconds * 1000 && !true_(); ms += 100) await vi.advanceTimersByTimeAsync(100);
  expect(true_()).toBe(true);
}
/** A room with somebody watching, where the partner is waiting for our answer. */
async function asked(all: Rooms, fault: Extract<Command, { do: 'break' }>['fault'] = { kind: 'main_trip' }): Promise<Room> {
  const r = enter(all);
  r.join('screen');
  void r.do({ do: 'partner', station: at, as: 'me' });
  void r.do({ do: 'break', station: at, fault });
  await until(() => r.session.runtime.agent.question(at) !== null);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const all of open.splice(0)) all.stop();
  vi.useRealTimers();
});

describe('rooms', () => {
  it('gives each its own city, under an address nobody can guess', () => {
    const all = rooms();
    const [a, b] = [enter(all), enter(all)];
    void a.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    expect(a.session.runtime.world.twin(at).main.up).toBe(false);
    expect(b.session.runtime.world.twin(at).main.up).toBe(true);
    const ids = new Set(Array.from({ length: 50 }, () => enter(all).id));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[2-9a-z]{16}$/);
  });

  it('stand still while nobody is watching, and do not catch up afterwards', async () => {
    const r = enter(rooms());
    const start = minutes(r);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(minutes(r)).toBe(start);

    const guest = r.join('screen');
    await vi.advanceTimersByTimeAsync(3000);
    const watched = minutes(r) - start;
    expect(watched).toBeGreaterThan(1);
    expect(watched).toBeLessThan(5);

    guest.leave();
    const left = minutes(r);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(minutes(r)).toBe(left);
  });

  it('let people come back, and open a new one if theirs is gone', () => {
    const all = rooms();
    const r = enter(all);
    expect(enter(all, r.id)).toBe(r);
    expect(all.size).toBe(1);
    expect(enter(all, 'nosuchroom').id).not.toBe('nosuchroom');
    expect(all.size).toBe(2);
  });

  it('are forgotten when nobody has been there for a while', async () => {
    const all = rooms({ idleMs: 2 * MIN });
    const [left, watched] = [enter(all), enter(all)];
    left.join('screen').leave();
    watched.join('screen');
    await vi.advanceTimersByTimeAsync(1.9 * MIN);
    expect(all.get(left.id)).toBe(left);
    await vi.advanceTimersByTimeAsync(0.2 * MIN);
    expect(all.get(left.id)).toBeUndefined();
    expect(all.get(watched.id)).toBe(watched);
  });

  it('have a limit, and the one left longest ago makes space', async () => {
    const all = rooms({ most: 3 });
    const [first, second, third] = [enter(all), enter(all), enter(all)];
    first.join('screen');
    await vi.advanceTimersByTimeAsync(1000);
    second.join('screen').leave();
    // Nobody is in the second and the third. The third has been empty for longer.
    const fourth = enter(all);
    expect(all.size).toBe(3);
    expect(all.get(third.id)).toBeUndefined();
    expect([first, second, fourth].every((r) => all.get(r.id) === r)).toBe(true);

    second.join('screen');
    fourth.join('screen');
    expect(all.enter()).toBeNull();
    expect(all.size).toBe(3);
  });

  it('share the time fairly when there is more to do than time', async () => {
    const all = rooms();
    const busy = Array.from({ length: 4 }, () => enter(all));
    for (const r of busy) {
      r.join('screen');
      // Each takes longer than a whole round may last.
      vi.spyOn(r.session, 'advance').mockImplementation(() => {
        vi.setSystemTime(Date.now() + 80);
        const from = performance.now();
        vi.spyOn(performance, 'now').mockReturnValue(from + 80);
        return false;
      });
    }
    for (let i = 0; i < 12; i++) await vi.advanceTimersByTimeAsync(100);
    const turns = busy.map((r) => vi.mocked(r.session.advance).mock.calls.length);
    expect(Math.min(...turns)).toBeGreaterThan(0);
    expect(Math.max(...turns) - Math.min(...turns)).toBeLessThanOrEqual(1);
    vi.restoreAllMocks();
  });
});

describe('guests', () => {
  it('hear about a change once, and nothing while the clock stands still', async () => {
    const r = enter(rooms());
    const guest = r.join('screen');
    void r.do({ do: 'clock', speed: 'pause' });
    const quiet = guest.news(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await quiet).toBe(false);

    const change = guest.news(10_000);
    void r.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    expect(await change).toBe(true);
    expect(seen(r).station.panel!.main).toBe(false);
  });

  it('find the current state when they arrive', () => {
    const r = enter(rooms());
    void r.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    r.join('screen');
    expect(seen(r).station.panel!.main).toBe(false);
  });

  it('are sent home when the server stops', async () => {
    const all = rooms();
    const guest = enter(all).join('screen');
    const waiting = guest.news(60_000);
    all.stop();
    expect(guest.here).toBe(false);
    await waiting;
    expect(all.size).toBe(0);
  });
});

describe('the partner’s phone', () => {
  it('lets whoever holds it play the partner', () => {
    const r = enter(rooms());
    r.join('screen');
    expect(partnerAt(r)).toBe('helpful');
    expect(facts(r).phones).toBe(0);
    const phone = r.join('phone');
    expect(partnerAt(r)).toBe('me');
    expect(facts(r).phones).toBe(1);
    expect(seen(r).station.partnerAs).toBe('me');
    phone.leave();
    expect(facts(r).phones).toBe(0);
    // They may only have locked the screen for a moment.
    expect(partnerAt(r)).toBe('me');
  });

  it('follows the station everybody looks at, and hands the last one back', () => {
    const r = enter(rooms());
    void r.do({ do: 'partner', station: at, as: 'bluffing' });
    r.join('phone');
    void r.do({ do: 'look', station: 'SKP' });
    expect(partnerAt(r, 'SKP')).toBe('me');
    expect(partnerAt(r, at)).toBe('bluffing');
    void r.do({ do: 'look', station: at });
    expect(partnerAt(r, at)).toBe('me');
    expect(partnerAt(r, 'SKP')).toBe('helpful');
  });

  it('does not take the partner back from whoever changed it on the screen', async () => {
    const r = enter(rooms());
    r.join('phone');
    void r.do({ do: 'partner', station: at, as: 'silent' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(partnerAt(r)).toBe('silent');
    void r.do({ do: 'look', station: 'SKP' });
    expect(partnerAt(r)).toBe('silent');
  });

  it('is in the game again after a restart', () => {
    const r = enter(rooms());
    r.join('phone');
    void r.do({ do: 'restart' });
    expect(partnerAt(r)).toBe('me');
  });

  it('does not disturb the story, and takes over when it ends', () => {
    const r = enter(rooms());
    r.join('screen');
    void r.do({ do: 'story', play: true });
    r.join('phone');
    expect(seen(r).story).not.toBeNull();
    expect(partnerAt(r)).toBe('helpful');
    void r.do({ do: 'story', play: false });
    expect(seen(r).story).toBeNull();
    expect(partnerAt(r)).toBe('me');
  });
});

describe('Claude reads what the partner writes', () => {
  it('with the question that was asked, and passes on what it understood', async () => {
    const read = vi.fn<Claude['read']>(() => Promise.resolve(understood({ danger: false })));
    const r = await asked(rooms({ claude: pretend({ read }) }));
    expect(r.session.runtime.agent.question(at)).toEqual({ kind: 'safety' });
    await r.do({ do: 'say', station: at, text: 'bilkul thanda, tension mat lo' });
    expect(read).toHaveBeenCalledWith('bilkul thanda, tension mat lo', { question: { kind: 'safety' }, station: expect.objectContaining({ id: at, name: 'Laxmi Nagar' }) });
    // The word list alone would not have made anything of that sentence.
    expect(r.session.runtime.agent.question(at)).not.toEqual({ kind: 'safety' });
    expect(r.session.runtime.agent.record.some((e) => e.event.type === 'answered' && e.event.outcome === 'clear')).toBe(true);
  });

  it('or leaves it to the word list', async () => {
    const r = await asked(rooms({ claude: pretend() }));
    await r.do({ do: 'say', station: at, text: 'no smoke, nothing is hot' });
    expect(r.session.runtime.agent.question(at)).not.toEqual({ kind: 'safety' });
  });

  it('while everybody can see that it does, and in real time', async () => {
    const answer = later<Understood | null>();
    const r = await asked(rooms({ claude: pretend({ read: () => answer.promise }) }));
    const done = r.do({ do: 'say', station: at, text: 'ek minute' });
    await vi.advanceTimersByTimeAsync(0);
    expect(facts(r).reading).toEqual([{ station: at, text: 'ek minute' }]);
    expect(r.session.pace()).toBe(1);
    answer.keep(null);
    await done;
    expect(facts(r).reading).toEqual([]);
    expect(seen(r).station.chat.some((l) => l.text === 'ek minute')).toBe(true);
  });

  it('one message after the other', async () => {
    const first = later<Understood | null>();
    const read = vi.fn<Claude['read']>().mockReturnValueOnce(first.promise).mockResolvedValue(null);
    const r = await asked(rooms({ claude: pretend({ read }) }));
    void r.do({ do: 'say', station: at, text: 'one' });
    const both = r.do({ do: 'say', station: at, text: 'two' });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(r.waiting).toBe(2);
    first.keep(null);
    await both;
    expect(r.waiting).toBe(0);
    expect(seen(r).station.chat.filter((l) => l.from === 'partner').map((l) => l.text)).toEqual(['one', 'two']);
  });

  it('and forgets it if the city was started again meanwhile', async () => {
    const answer = later<Understood | null>();
    const r = await asked(rooms({ claude: pretend({ read: () => answer.promise }) }));
    const done = r.do({ do: 'say', station: at, text: 'smoke!' });
    await vi.advanceTimersByTimeAsync(0);
    void r.do({ do: 'restart' });
    answer.keep(understood({ danger: true }));
    await done;
    expect(seen(r).station.chat).toEqual([]);
    expect(seen(r).station.cases).toEqual([]);
    expect(facts(r).reading).toEqual([]);
  });

  it('and does not take “done” as the answer to a question that came later', async () => {
    const answer = later<Understood | null>();
    const r = await asked(rooms({ claude: pretend({ read: () => answer.promise }) }));
    const { agent } = r.session.runtime;
    const done = r.do({ do: 'say', station: at, text: 'haan ho gaya' });
    await vi.advanceTimersByTimeAsync(0);
    void r.do({ do: 'answer', station: at, outcome: 'clear' });
    await until(() => agent.question(at) !== null && agent.question(at)!.kind !== 'safety');
    const next = agent.question(at);
    answer.keep(understood({ done: 'done', saysFixed: true }));
    await done;
    expect(agent.question(at)).toEqual(next);
  });
});

describe('Claude chooses between the moves', () => {
  type Choose = Parameters<Claude['brain']>[0];
  /** Says "later" to every case and remembers what it was asked. */
  function thinker() {
    const helpers: { choose: Choose; asked: { caseId: string; menu: Move[] }[]; busy: boolean }[] = [];
    const claude = pretend({
      brain: (choose) => {
        const helper = { choose, asked: [] as { caseId: string; menu: Move[] }[], busy: false };
        helpers.push(helper);
        const brain: Brain = {
          pick: (c, decision) => {
            helper.asked.push({ caseId: c.id, menu: decision.options.map((o) => o.move) });
            helper.busy = true;
            return 'later';
          },
        };
        return { brain, busy: () => helper.busy };
      },
    });
    return { claude, helpers };
  }
  const decidedByClaude = (r: Room) => r.session.runtime.agent.record.filter((e) => e.event.type === 'decided' && e.event.by === 'claude');
  const breakIt = (r: Room) => r.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });

  it('and the clock waits for it', async () => {
    const { claude, helpers } = thinker();
    const r = enter(rooms({ claude }));
    r.join('screen');
    void breakIt(r);
    const [helper] = helpers;
    await until(() => helper!.asked.length > 0);
    expect(r.session.pace()).toBe(1);

    const { caseId, menu } = helper!.asked[0]!;
    helper!.busy = false;
    helper!.choose(caseId, menu.at(-1)!, 'claude', 'Because I say so.');
    expect(decidedByClaude(r)).toHaveLength(1);
    // Everybody sees it at once.
    expect(seen(r).station.cases[0]!.decision).toMatchObject({ by: 'claude', note: 'Because I say so.' });
  });

  it('also after a restart, when an answer for the old city has nowhere to go', async () => {
    const { claude, helpers } = thinker();
    const r = enter(rooms({ claude }));
    r.join('screen');
    void breakIt(r);
    await until(() => helpers[0]!.asked.length > 0);
    void r.do({ do: 'restart' });
    expect(helpers).toHaveLength(2);
    expect(r.session.pace()).not.toBe(1);

    void breakIt(r);
    await until(() => helpers[1]!.asked.length > 0);
    // Both cities call their first case the same.
    const [before, now] = [helpers[0]!.asked[0]!, helpers[1]!.asked[0]!];
    expect(now.caseId).toBe(before.caseId);
    helpers[0]!.choose(before.caseId, before.menu.at(-1)!, 'claude');
    expect(decidedByClaude(r)).toHaveLength(0);
    helpers[1]!.choose(now.caseId, now.menu.at(-1)!, 'claude');
    expect(decidedByClaude(r)).toHaveLength(1);
  });
});
