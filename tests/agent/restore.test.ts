import { describe, expect, it } from 'vitest';
import { Agent, type Memory } from '../../src/core/case/agent.ts';
import { replay } from '../../src/core/case/state.ts';
import type { CaseState, Effect, Entry, Reply } from '../../src/core/case/types.ts';
import { audit } from '../../src/core/guard/audit.ts';
import { learn, nothingLearned, priorsFrom } from '../../src/core/learn/experience.ts';
import { Runtime } from '../../src/core/runtime.ts';
import type { Partner } from '../../src/core/twin/people.ts';
import { storm } from '../../src/core/twin/storm.ts';
import type { DockId, StepId } from '../../src/core/types.ts';
import { stillBroken } from '../../src/eval/truth.ts';
import { asked, at, make, NEAR, of, settle } from './helpers.ts';

const MIN = 60;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

interface Stop {
  /** Minutes until the server runs again. */
  down?: number;
  memory?: Memory;
  /** One more line in the record, written just before the server stopped. */
  last?: Entry;
  /** Called every 30 seconds while the server is down. */
  during?: () => void;
}

/**
 * The server stops. The city goes on without it, and what people sent meanwhile is sent again
 * later. Then a fresh agent takes over with nothing but the record, which has been written down
 * as text and read again.
 */
function restart(r: Runtime, { down = 0, memory = {}, last, during }: Stop = {}): void {
  const record = copy([...r.agent.record, ...(last ? [last] : [])]);
  const unheard: Reply[] = [];
  for (let i = 0; i < down * 2; i++) {
    during?.();
    r.world.tick(30);
    unheard.push(...r.world.replies());
  }
  const learned = nothingLearned();
  const agent = new Agent({ directory: r.world, priors: () => priorsFrom(learned), onClosed: (c) => learn(learned, c) });
  agent.restore(record, { now: r.world.t, ...memory });
  Object.assign(r, { agent, learned });
  for (const x of unheard) agent.receive(x, r.world.t);
  for (const e of agent.drain()) r.world.handle(e);
}

/** Everything that is sent from here on. What is held back never reaches the city. */
function listen(r: Runtime, heldBack: Effect['kind'][] = []): Effect[] {
  const sent: Effect[] = [];
  const handle = r.world.handle.bind(r.world);
  r.world.handle = (e) => {
    sent.push(e);
    if (!heldBack.includes(e.kind)) handle(e);
  };
  return sent;
}

const until = (r: Runtime, done: () => boolean, minutes = 60) => {
  for (let i = 0; i < minutes * 2 && !done(); i++) r.step();
  expect(done(), 'never got there').toBe(true);
};
const messages = (sent: readonly Effect[], id = 'LXN') => sent.filter((e) => e.kind === 'message' && e.stationId === id);
const bookings = (sent: readonly Effect[], id = 'LXN') => sent.filter((e) => e.kind === 'book_technician' && e.stationId === id);

/** Someone plays the partner of a station whose main switch has tripped, and has just been asked `step`. */
function tripped(seed: number, step: StepId | 'safety'): Runtime {
  const r = make(seed, { mode: 'human' });
  r.run(5);
  r.world.break('LXN', { kind: 'main_trip' });
  const isAsked = () => {
    const q = r.agent.question('LXN');
    return q?.kind === step || (q?.kind === 'step' && q.step === step);
  };
  for (let i = 0; i < 60 && !isAsked(); i++) {
    r.step();
    if (!isAsked()) reply(r);
  }
  expect(isAsked(), `was never asked for ${step}`).toBe(true);
  return r;
}

/** Answers whatever was asked the way someone at a station with a tripped main switch would. */
function reply(r: Runtime): void {
  const q = r.agent.question('LXN');
  if (!q) return;
  const seen: Partial<Record<StepId, string>> = { lights: 'on', meter: 'normal', main_switch: 'down', how_many: 'all' };
  r.answer('LXN', q.kind === 'safety' ? 'clear' : q.kind === 'step' ? (seen[q.step] ?? 'done') : 'up');
}

describe('an agent that takes over from one that stopped', () => {
  it('has every case, its number and the whole record', () => {
    const r = make(15);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'R' });
    r.world.break('GTC', { kind: 'loose_plug', dock: r.world.busyDock('GTC') });
    r.world.areaCut('South 4', 200);
    r.run(25);
    const before = r.agent;
    expect(before.cases.length).toBeGreaterThanOrEqual(3);
    restart(r);

    expect(r.agent.cases.map((c) => c.id)).toEqual(before.cases.map((c) => c.id));
    for (const c of before.cases.filter((x) => x.phase !== 'testing')) {
      expect(r.agent.cases.find((x) => x.id === c.id)).toEqual(c);
    }
    expect(r.agent.record.slice(0, before.record.length)).toEqual(before.record);
    for (const s of NEAR) expect(r.agent.casesAt(s.id).map((c) => c.id)).toEqual(before.casesAt(s.id).map((c) => c.id));

    const next = `CH-${String(before.cases.length + 1).padStart(4, '0')}`;
    r.world.break('SKP', { kind: 'main_trip' });
    until(r, () => r.agent.cases.length > before.cases.length, 12);
    expect(r.agent.cases.at(-1)!.id).toBe(next);
  });

  it('waits for the answer to its last question instead of asking again', () => {
    const r = tripped(2, 'main_switch');
    const before = r.agent;
    const sent = listen(r);
    restart(r);
    expect(r.agent.question('LXN')).toEqual(before.question('LXN'));
    r.run(4);
    expect(messages(sent)).toEqual([]);

    for (let i = 0; i < 60 && !at(r)[0]!.closed; i++) {
      reply(r);
      r.run(1);
    }
    const [c] = at(r);
    expect(c!.closed).toMatchObject({ cause: 'main_trip', how: 'fixed' });
    expect(of(c!, 'asked').filter((e) => e.question.kind === 'safety')).toHaveLength(1);
    expect(asked(c!).filter((s) => s === 'main_switch')).toHaveLength(1);
    expect(audit(r.agent.record)).toEqual([]);
  });

  it.each([0, 25])('sees how a step went that was done just before a stop of %i minutes', (down) => {
    const r = tripped(2, 'reset_main');
    r.answer('LXN', 'done');
    expect(at(r)[0]!.pending).toMatchObject({ kind: 'observe', step: 'reset_main' });
    restart(r, { down });
    settle(r, 60);
    const [c] = at(r);
    expect(c!.closed).toMatchObject({ cause: 'main_trip', how: 'fixed' });
    expect(asked(c!).filter((s) => s === 'reset_main')).toHaveLength(1);
    expect(audit(r.agent.record)).toEqual([]);
  });

  it.each([0, 15, 300])('books nobody twice when it stops for %i minutes with a technician on the way', (down) => {
    const r = make(20);
    r.run(5);
    const sent = listen(r);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    until(r, () => !!at(r)[0]?.visit);
    restart(r, { down });
    settle(r, 5 * 60);
    expect(bookings(sent)).toHaveLength(1);
    expect(at(r)[0]!.closed).toMatchObject({ cause: 'wiring_fault', how: 'fixed' });
    expect(audit(r.agent.record)).toEqual([]);
  });

  it('starts a running load test again, because nobody was watching', () => {
    const r = make(5);
    r.run(5);
    r.world.areaCut('North 1', 10);
    until(r, () => at(r)[0]?.phase === 'testing');
    r.run(4);
    expect(at(r)[0]!.phase).toBe('testing');
    restart(r);
    const from = r.world.t;
    settle(r, 60);
    const [c] = at(r);
    expect(of(c!, 'test_started')).toHaveLength(2);
    expect(c!.closed!.t - from).toBeGreaterThanOrEqual(c!.test!.spec.minutes * MIN);
  });

  it('does not close a case on proof from before the stop', () => {
    const r = make(5);
    r.run(5);
    r.world.areaCut('North 1', 10);
    until(r, () => at(r)[0]?.phase === 'testing');
    // Four chargers had passed. Since then every battery has filled up, so none can show anything.
    const proven: DockId[] = ['R1', 'R2', 'Y1', 'Y2'];
    const last: Entry = { stationId: 'LXN', caseId: at(r)[0]!.id, event: { t: r.world.t, type: 'proven', docks: proven } };
    const docks = r.world.twin('LXN').dockList();
    for (const d of docks) d.battery!.soc = 1;
    r.world.drivers = r.world.drivers.filter((d) => d.to !== 'LXN');
    restart(r, { last });
    r.run(12);
    expect(at(r)[0]!.closed).toBeNull();

    for (const d of docks) d.battery!.soc = 0.3;
    const from = r.world.t;
    settle(r, 30);
    expect(at(r)[0]!.closed!.t - from).toBeGreaterThanOrEqual(5 * MIN);
  });

  it('does not believe a repair before it has heard from the batteries', () => {
    const r = make(20);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    until(r, () => !!at(r)[0] && of(at(r)[0]!, 'technician_arrived').length > 0, 120);
    restart(r);
    // They say it is done. It is not.
    r.agent.receive({ kind: 'technician_done', stationId: 'LXN', work: [{ cause: 'wiring_fault' }] }, r.world.t);
    settle(r, 5 * 60);
    const [c] = at(r);
    expect(c!.closed).toMatchObject({ cause: 'wiring_fault', how: 'fixed' });
    for (const e of of(c!, 'test_passed')) expect(e.docks.length).toBeGreaterThanOrEqual(3);
    expect(of(c!, 'closed'), 'closed once, for good').toHaveLength(1);
    expect(audit(r.agent.record)).toEqual([]);
  });

  it('keeps everyone away until a person says it is safe, even when the hot battery has gone silent', () => {
    const r = make(3);
    r.run(5);
    const [a, b] = r.world.twin('LXN').dockList().filter((d) => d.row !== 'Y' && d.amps > 15 && d.battery!.soc < 0.6);
    r.world.break('LXN', { kind: 'charger_dead', dock: a!.id });
    r.world.break('LXN', { kind: 'charger_dead', dock: b!.id });
    until(r, () => at(r).length === 2);
    r.world.break('LXN', { kind: 'battery_hot', dock: 'Y4' });
    until(r, () => at(r).some((c) => c.phase === 'danger'), 20);
    const since = r.world.t;
    r.world.twin('LXN').docks.Y4!.battery!.silent = true;
    const sent = listen(r);
    restart(r);
    r.run(20);
    expect(at(r).filter((c) => c.phase === 'danger')).toHaveLength(1);
    // Drivers are kept away, and a partner who writes gets a reply. Nobody is sent to a charger or called twice.
    const isExpected = (e: Effect) => e.kind === 'move_drivers' || (e.kind === 'message' && e.caseId === null);
    expect(sent.filter((e) => e.stationId === 'LXN' && !isExpected(e))).toEqual([]);
    expect(at(r).flatMap((c) => of(c, 'asked')).filter((e) => e.t > since)).toEqual([]);

    r.run(180);
    expect(at(r).flatMap((c) => of(c, 'all_clear')).length).toBeGreaterThan(0);
    expect(audit(r.agent.record)).toEqual([]);
  });

  it('acts on danger at once, without looking around first', () => {
    const r = make(4, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    restart(r);
    r.say('LXN', 'bhai charger se dhuan aa raha hai');
    expect(at(r)[0]!.phase).toBe('danger');
    const [on] = r.world.twin('GTC').dockList();
    on!.battery!.tempC = 70;
    r.run(1);
    expect(at(r, 'GTC').some((c) => c.phase === 'danger')).toBe(true);
  });

  it('asks about danger again if the answer has become old during the stop', () => {
    const r = tripped(2, 'main_switch');
    restart(r, { down: 60 });
    r.run(5);
    expect(r.agent.question('LXN')).toEqual({ kind: 'safety' });
    for (let i = 0; i < 60 && !at(r)[0]!.closed; i++) {
      reply(r);
      r.run(1);
    }
    expect(at(r)[0]!.closed).toMatchObject({ cause: 'main_trip', how: 'fixed' });
    expect(audit(r.agent.record)).toEqual([]);
  });

  it('gives the partner time to answer after a stop', () => {
    const r = tripped(4, 'safety');
    restart(r, { down: 40 });
    const [c] = at(r);
    r.run(4.5);
    expect(of(c!, 'reminded')).toEqual([]);
    expect(r.agent.question('LXN')).toEqual({ kind: 'safety' });
    r.run(2);
    expect(of(c!, 'reminded')).toHaveLength(1);
    expect(of(c!, 'partner_silent')).toEqual([]);
    r.run(9);
    expect(of(c!, 'partner_silent')).toHaveLength(1);
  });

  it('gives a technician time to report after a stop before it sends someone else', () => {
    const r = make(20);
    r.run(5);
    const sent = listen(r);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    until(r, () => !!at(r)[0]?.visit);
    r.run(1);
    const job = r.world.technicianList.map((t) => t.job).find((j) => j?.stationId === 'LXN')!;
    const { dueAt } = at(r)[0]!.visit!;
    job.arriveAt = dueAt + 50 * MIN;
    restart(r, { down: Math.ceil((dueAt - r.world.t) / MIN) + 40 });
    settle(r, 5 * 60);
    expect(of(at(r)[0]!, 'technician_late')).toEqual([]);
    expect(bookings(sent)).toHaveLength(1);
    expect(at(r)[0]!.closed).toMatchObject({ how: 'fixed' });
  });

  it('remembers who did not turn up', () => {
    const r = make(20);
    r.run(5);
    r.world.break('LXN', { kind: 'wiring_fault', where: 'main' });
    until(r, () => !!at(r)[0]?.visit);
    const first = at(r)[0]!.visit!.visit.technicianId;
    r.world.technicianList.find((t) => t.id === first)!.lost = true;
    until(r, () => of(at(r)[0]!, 'technician_late').length > 0, 240);
    restart(r);
    r.world.break('GTC', { kind: 'wiring_fault', where: 'main' });
    until(r, () => !!at(r, 'GTC')[0]?.visit);
    for (const c of r.agent.cases) expect(c.visit?.visit.technicianId).not.toBe(first);
  });

  it('moves no driver a second time while the company still lists them here', () => {
    const r = make(4, { absent: true });
    r.run(5);
    for (const d of r.world.twin('LXN').dockList()) d.battery!.soc = 0.4;
    const sent = listen(r, ['move_drivers']);
    r.world.break('LXN', { kind: 'main_trip' });
    until(r, () => sent.some((e) => e.kind === 'move_drivers'));
    restart(r);
    r.run(10);
    const moved = sent.flatMap((e) => (e.kind === 'move_drivers' ? e.moves.map((m) => m.driverId) : []));
    expect(moved.length).toBeGreaterThan(0);
    expect(new Set(moved).size).toBe(moved.length);
  });

  it('sends no driver away before it knows how many batteries there are', () => {
    const r = make(4, { absent: true });
    r.run(5);
    const docks = r.world.twin('LXN').dockList();
    docks.forEach((d, i) => (d.battery!.soc = i % 6 === 0 ? 0.4 : 0.97));
    const sent = listen(r);
    r.world.break('LXN', { kind: 'main_trip' });
    until(r, () => at(r).length > 0);
    r.run(3);
    const from = sent.length;
    expect(r.agent.stockAt('LXN').ready).toBeGreaterThan(12);
    const moves = () => of(at(r)[0]!, 'drivers_moved');
    expect(moves()).toEqual([]);
    restart(r);
    // This station is the last one to be heard. All the others have batteries to spare.
    for (let i = 0; i < 8; i++) {
      r.world.tick(30);
      r.agent.ingest(r.world.samples().filter((s) => s.stationId !== 'LXN'));
      r.agent.tick(r.world.t);
      for (const e of r.agent.drain()) r.world.handle(e);
    }
    r.run(5);
    expect(moves()).toEqual([]);
    expect(sent.slice(from).filter((e) => e.kind === 'move_drivers' && e.stationId === 'LXN')).toEqual([]);
  });

  it('has learned what the first one had learned', () => {
    const r = make(8);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.world.break('GTC', { kind: 'charger_hung', dock: r.world.busyDock('GTC') });
    settle(r, 120, 'LXN');
    settle(r, 240, 'GTC');
    const before = r.learned;
    expect(Object.keys(before.counts).length).toBeGreaterThan(0);
    restart(r);
    expect(r.learned).not.toBe(before);
    expect(r.learned).toEqual(before);
  });

  it('knows the questions, the answers and the language again', () => {
    const r = tripped(2, 'safety');
    expect(r.agent.lang('LXN')).toBe('hi');
    r.say('LXN', 'hello?');
    r.say('LXN', 'No smoke here, everything looks normal');
    r.run(1);
    const before = r.agent;
    expect(before.lang('LXN')).toBe('en');
    restart(r);
    const said = (a: Agent) => a.thread('LXN').filter((l) => l.from === 'partner');
    const questions = (a: Agent) => a.thread('LXN').filter((l) => l.buttons && !JSON.stringify(l.text).includes('Sorry'));
    expect(r.agent.lang('LXN')).toBe('en');
    expect(said(r.agent)).toEqual(said(before));
    expect(questions(r.agent)).toEqual(questions(before));
  });

  it('has the whole conversation, word for word, if the host kept it', () => {
    const r = tripped(2, 'main_switch');
    r.say('LXN', 'the switch is down');
    const before = r.agent;
    const threads = new Map(NEAR.map((s) => [s.id, copy(before.thread(s.id))]));
    restart(r, { memory: { threads } });
    expect(r.agent.thread('LXN')).toEqual(before.thread('LXN'));
    expect(r.agent.lang('LXN')).toBe('en');
  });

  it('answers a partner who writes during the first minutes as soon as it can see something', () => {
    const r = make(9, { mode: 'human' });
    r.run(5);
    const sent = listen(r);
    restart(r);
    r.say('LXN', 'sab theek hai?');
    expect(messages(sent)).toEqual([]);
    r.run(5);
    expect(messages(sent)).toHaveLength(1);
    const [m] = messages(sent);
    expect(m!.kind === 'message' && m!.text.en).toMatch(/current on [1-9]\d* of [1-9]\d* chargers/);
  });

  it('still knows which battery had failed on another charger', () => {
    const r = make(6, { mode: 'human' });
    r.run(5);
    const dock = r.world.busyDock('LXN');
    r.world.break('LXN', { kind: 'battery_locked', dock });
    until(r, () => at(r).length > 0);
    const known = copy(r.agent.log.failures('LXN', r.world.t));
    expect(known).toMatchObject([{ dock }]);
    restart(r, { memory: { failures: new Map([['LXN', known]]) } });
    // The partner tries it somewhere else without telling anyone.
    const other = r.world.twin('LXN').dockList().find((d) => d.id !== dock && d.amps > 15 && d.battery!.soc < 0.6)!.id;
    r.world.twin('LXN').exchange(dock, other);
    until(r, () => at(r).some((c) => c.problem.dock === other), 15);
    const c = at(r).find((x) => x.problem.dock === other)!;
    expect(c.evidence.find((e) => e.var === 'history')?.outcome).toBe('battery_failed_before');
  });

  it('forgets the failures of a charger that has been repaired since', () => {
    const r = make(6);
    r.run(5);
    const dock = r.world.busyDock('LXN');
    r.world.break('LXN', { kind: 'charger_dead', dock });
    until(r, () => at(r).length > 0);
    const known = copy(r.agent.log.failures('LXN', r.world.t));
    expect(known).toMatchObject([{ dock }]);
    settle(r, 12 * 60);
    expect(at(r)[0]!.closed?.cause).toBe('charger_dead');
    restart(r, { memory: { failures: new Map([['LXN', known]]) } });
    expect(r.agent.log.failures('LXN', r.world.t)).toEqual([]);
  });

  it('says so when the record is not complete', () => {
    const r = tripped(2, 'safety');
    const half = copy(r.agent.record).filter((e) => e.event.type !== 'opened');
    expect(() => new Agent({ directory: r.world }).restore(half)).toThrow(/CH-0001/);
  });

  it('carries on from the last entry if nobody says what time it is', () => {
    const r = tripped(2, 'safety');
    const agent = new Agent({ directory: r.world });
    agent.restore(copy(r.agent.record));
    expect(agent.now).toBe(r.agent.record.at(-1)!.event.t);
  });
});

describe('stations that are added while it runs', () => {
  it('works the same as if they had been there from the start', () => {
    const r = make(12);
    const late = new Agent({ directory: { stations: [], technicians: () => r.world.technicians(), inbound: (id) => r.world.inbound(id) } });
    for (const s of NEAR) late.register(s);
    const whole = new Agent({ directory: r.world });
    r.run(2);
    r.world.areaCut('North 1', 15);
    for (let i = 0; i < 60; i++) {
      r.world.tick(30);
      const samples = r.world.samples();
      for (const a of [late, whole]) {
        a.ingest(samples);
        a.tick(r.world.t);
      }
    }
    const plain = (a: Agent) => a.record.map((e) => ({ ...e, event: { ...e.event, ms: 0 } }));
    expect(whole.record.length).toBeGreaterThan(10);
    expect(plain(late)).toEqual(plain(whole));
  });

  it('takes note when a station moves to another feeder or gets another charger', () => {
    const r = make(12);
    const lxn = NEAR.find((s) => s.id === 'LXN')!;
    r.agent.register({ ...lxn, feeder: 'Alone', docks: [...lxn.docks, 'B9'] });
    expect(r.agent.reading('LXN').states.size).toBe(lxn.docks.length + 1);
    r.world.break('LXN', { kind: 'main_trip' });
    until(r, () => at(r).length > 0);
    r.run(1);
    expect(at(r)[0]!.evidence.some((e) => e.var === 'neighbours')).toBe(false);
  });
});

/** A day on which far too much breaks, with a server that stops in the middle of it. */
describe.each<{ seed: number; stops: [hour: number, minutes: number][]; partner?: Partial<Partner> }>([
  { seed: 701, stops: [[8.31, 0], [11.02, 3], [16.47, 0]] },
  { seed: 702, stops: [[9.77, 45], [14.2, 1]], partner: { bluffs: true } },
  { seed: 703, stops: [[10.05, 130]], partner: { mistakes: 0.35 } },
  { seed: 704, stops: [[12.5, 2], [12.6, 0], [18.9, 20]], partner: { absent: true } },
])('a bad day with stops, seed $seed', ({ seed, stops, partner }) => {
  const r = new Runtime({ seed, stations: NEAR, start: 7 * 3600, ...(partner ? { partner } : {}) });
  const events = storm(r.world, seed);
  const strike = () => {
    while (events[0] && events[0].at <= r.world.t) events.shift()!.strike(r.world);
  };
  const tooSoon: string[] = [];
  const stillDown: string[] = [];
  let resumed = -Infinity;
  let read = 0;
  const todo = stops.map(([hour, down]) => ({ at: hour * 3600, down }));
  while (r.world.t < 37 * 3600) {
    if (todo[0] && todo[0].at <= r.world.t) {
      restart(r, { down: todo.shift()!.down, during: strike });
      resumed = r.world.t;
      read = r.agent.record.length;
    }
    strike();
    r.step();
    for (; read < r.agent.record.length; read++) {
      const { caseId, stationId, event: e } = r.agent.record[read]!;
      if (e.type !== 'closed' || e.how !== 'fixed') continue;
      const c = r.agent.cases.find((x) => x.id === caseId)!;
      if (e.t - resumed < c.test!.spec.minutes * MIN) tooSoon.push(caseId);
      if (stillBroken(r.world, stationId, c.problem)) stillDown.push(caseId);
    }
  }
  const { cases, record } = r.agent;

  it('breaks no safety rule', () => {
    expect(cases.length).toBeGreaterThan(5);
    expect(audit(record)).toEqual([]);
  });

  it('closes a case only on proof from after the stop, and only when it really works', () => {
    expect(tooSoon).toEqual([]);
    expect(stillDown).toEqual([]);
  });

  it('can rebuild every case from its record', () => {
    for (const c of cases) expect(replay(structuredClone(c.events))).toEqual(c);
  });

  it('moves no driver twice', () => {
    const moved = record.flatMap((e) => (e.event.type === 'drivers_moved' ? e.event.moves.map((m) => m.driverId) : []));
    expect(new Set(moved).size).toBe(moved.length);
  });

  it('leaves nothing hanging', () => {
    // A full battery proves nothing, and nobody took it away or put a low one in its place.
    const isFull = (c: CaseState) => c.problem.dock && r.world.twin(c.stationId).docks[c.problem.dock]!.battery!.soc > 0.99;
    expect(cases.filter((c) => !c.closed && !isFull(c)).map((c) => [c.id, c.phase, c.plan?.id])).toEqual([]);
  });
});
