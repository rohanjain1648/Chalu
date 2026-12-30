import { describe, expect, it } from 'vitest';
import type { Agent, Brain } from '../../src/core/case/agent.ts';
import { replay } from '../../src/core/case/state.ts';
import { CHECK_IDS } from '../../src/core/catalog/steps.ts';
import { audit } from '../../src/core/guard/audit.ts';
import { Runtime } from '../../src/core/runtime.ts';
import type { Decision, Move, PlanId } from '../../src/core/think/planner.ts';
import { pick, rng } from '../../src/core/twin/rng.ts';
import { storm } from '../../src/core/twin/storm.ts';
import { asked, at, NEAR, of } from './helpers.ts';

const SEND: Move = { kind: 'plan', plan: 'tech_now' };

/** The main switch has dropped, and a brain that takes its time has just been asked what to do first. */
function thinking() {
  const questions: { id: string; decision: Decision }[] = [];
  const brain: Brain = {
    pick(c, decision) {
      questions.push({ id: c.id, decision });
      return 'later';
    },
  };
  const r = new Runtime({ seed: 1, stations: NEAR, start: 11 * 3600, partner: { mode: 'human' }, surge: 0, agent: { brain } });
  r.run(5);
  r.world.break('LXN', { kind: 'main_trip' });
  for (let i = 0; i < 20 && !questions.length; i++) r.step();
  const c = at(r)[0]!;
  const { decision } = questions[0]!;
  expect(questions).toMatchObject([{ id: c.id }]);
  expect(decision.options.map((o) => o.move)).toContainEqual(SEND);
  expect(decision.best.move).not.toEqual(SEND);
  /** Everything that others could notice. */
  const traces = () => ({ record: r.agent.record.length, thread: r.agent.thread('LXN').length, effects: r.agent.drain().length });
  return { r, c, questions, decision, traces };
}

describe('a brain that takes its time', () => {
  it('is waited for. Then its move is made, and the record says who chose it and why', () => {
    const { r, c, decision } = thinking();
    r.step();
    expect(of(c, 'decided')).toEqual([]);
    expect(c.pending).toBeNull();

    r.agent.choose(c.id, SEND, 'claude', 'The partner is alone in the shop.');
    expect(of(c, 'decided')).toMatchObject([{ by: 'claude', move: SEND, note: 'The partner is alone in the shop.', options: decision.options }]);
    expect(c.visit?.when).toBe('now');
  });

  it('is asked once for each decision, and has a full minute every time', () => {
    const { r, c, questions, decision } = thinking();
    r.step();
    expect(questions).toHaveLength(1);
    r.agent.choose(c.id, decision.best.move, 'claude');
    r.run(5);
    r.answer('LXN', 'clear');
    expect(questions).toHaveLength(2);
    r.step();
    expect(of(c, 'decided')).toHaveLength(1);
  });

  it.each<[string, Move]>([
    ['a repair for another kind of problem', { kind: 'step', step: 'swap_test' }],
    ['a reset before anyone has seen the switch', { kind: 'step', step: 'reset_main' }],
    ['a plan that nothing speaks for yet', { kind: 'plan', plan: 'recharge_meter' }],
    ['something it made up', { kind: 'step', step: 'open_the_battery' } as unknown as Move],
  ])('cannot choose %s: the planner decides instead', (_, move) => {
    const { r, c, decision } = thinking();
    expect(decision.options.map((o) => o.move)).not.toContainEqual(move);
    r.agent.choose(c.id, move, 'claude', 'Trust me.');
    expect(of(c, 'decided')).toMatchObject([{ by: 'planner', move: decision.best.move, note: 'The model chose something that was not on the menu.' }]);
    expect(JSON.stringify(c.events)).not.toContain('Trust me.');
  });

  it('is not waited for longer than a minute', () => {
    const { r, c, decision } = thinking();
    const since = r.world.t;
    while (!of(c, 'decided').length && r.world.t - since < 300) r.step();
    expect(r.world.t - since).toBe(60);
    expect(of(c, 'decided')).toMatchObject([{ by: 'planner', move: decision.best.move, note: 'The model took too long.' }]);
    expect(c.pending).toMatchObject({ kind: 'ask' });
  });

  it('changes nothing when its answer comes too late', () => {
    const { r, c, traces } = thinking();
    r.run(1);
    expect(of(c, 'decided')).toHaveLength(1);
    r.agent.drain();
    const before = traces();
    r.agent.choose(c.id, SEND, 'claude', 'Sorry for the wait.');
    expect(traces()).toEqual(before);
    expect(c.visit).toBeNull();
  });

  it('is heard once, even if it answers twice', () => {
    const { r, c } = thinking();
    r.agent.choose(c.id, SEND, 'claude');
    r.agent.choose(c.id, SEND, 'claude');
    r.agent.choose(c.id, { kind: 'plan', plan: 'human' }, 'claude');
    expect(of(c, 'decided')).toHaveLength(1);
    expect(of(c, 'technician_booked')).toHaveLength(1);
    expect(c.phase).toBe('waiting');
  });

  it('cannot decide about a case that nobody asked it about', () => {
    const { r, traces } = thinking();
    r.agent.drain();
    const before = traces();
    r.agent.choose('CH-9999', SEND, 'claude');
    expect(traces()).toEqual(before);
  });

  it('is overtaken by danger', () => {
    const { r, c, questions, traces } = thinking();
    r.say('LXN', 'dhuan aa raha hai');
    expect(c.phase).toBe('danger');
    r.agent.drain();
    const before = traces();
    r.agent.choose(c.id, SEND, 'claude', 'It will be fine.');
    expect(traces()).toEqual(before);
    r.run(3);
    expect(c.phase).toBe('danger');
    expect([...asked(c), ...of(c, 'technician_booked')]).toEqual([]);

    // When a person has dealt with it, the case is thought through again. The old answer is worth nothing.
    r.agent.receive({ kind: 'all_clear', stationId: 'LXN' }, r.world.t);
    r.step();
    expect(questions.length).toBe(2);
    expect(of(c, 'decided')).toEqual([]);
  });

  it('is overtaken by the current coming back', () => {
    const { r, c } = thinking();
    r.world.perform('LXN', 'reset_main', {});
    for (let i = 0; i < 10 && c.phase === 'checking'; i++) r.step();
    expect(of(c, 'decided')).toEqual([]);
    expect(c.phase).toBe('testing');
    r.agent.choose(c.id, SEND, 'claude');
    expect(c.phase).toBe('testing');
    expect(c.visit).toBeNull();
  });
});

describe('a brain that answers at once', () => {
  const lxn = (brain: Brain) => {
    const r = new Runtime({ seed: 1, stations: NEAR, start: 11 * 3600, partner: { mode: 'human' }, surge: 0, agent: { brain } });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(3);
    return at(r)[0]!;
  };

  it('has its move made, and the record says so', () => {
    const c = lxn({ pick: () => SEND });
    expect(of(c, 'decided')).toMatchObject([{ by: 'claude', move: SEND }]);
    expect(c.visit?.when).toBe('now');
  });

  it('can leave it to the planner', () => {
    const c = lxn({ pick: () => 'planner' });
    const [d] = of(c, 'decided');
    expect(d).toMatchObject({ by: 'planner', move: d!.options[0]!.move });
  });

  it('cannot get round the guard', () => {
    // Every time it is asked, it wants the main switch thrown, though nobody has looked at it.
    const c = lxn({ pick: () => ({ kind: 'step', step: 'reset_main' }) });
    expect(asked(c)).not.toContain('reset_main');
  });
});

const PLANS: PlanId[] = ['tech_now', 'tech_planned', 'wait_power', 'recharge_meter', 'set_aside', 'no_fault', 'human'];
const EVERY_MOVE: Move[] = [...CHECK_IDS.map((step): Move => ({ kind: 'step', step })), ...PLANS.map((plan): Move => ({ kind: 'plan', plan }))];

/** Answers at random: at once, after a while, much too late or never, and sometimes with a move that nobody offered. */
function unreliable(seed: number) {
  const r = rng(seed);
  let waiting: { id: string; move: Move; ticks: number }[] = [];
  const brain: Brain = {
    pick(c, { options }) {
      const [x, listed] = [r(), pick(r, options).move];
      if (x < 0.15) return 'planner';
      if (x < 0.3) return listed;
      if (x < 0.9) waiting.push({ id: c.id, move: r() < 0.2 ? pick(r, EVERY_MOVE) : listed, ticks: Math.floor(r() * 6) });
      return 'later';
    },
  };
  const tick = (agent: Agent) => {
    const due = waiting.filter((w) => w.ticks-- <= 0);
    waiting = waiting.filter((w) => !due.includes(w));
    for (const { id, move } of due) agent.choose(id, move, 'claude', 'A guess.');
  };
  return { brain, tick };
}

/** Far more faults than ever would happen, and the worst possible adviser. */
describe.each([311, 312, 313, 314])('a bad day with an unreliable brain, %i', (seed) => {
  const { brain, tick } = unreliable(seed);
  const r = new Runtime({ seed, stations: NEAR, start: 7 * 3600, agent: { brain } });
  const events = storm(r.world, seed, { from: 7.2 * 3600, to: 20 * 3600, perStation: 4 });
  while (r.world.t < 22 * 3600) {
    while (events[0] && events[0].at <= r.world.t) events.shift()!.strike(r.world);
    r.step();
    tick(r.agent);
  }
  const { cases, record } = r.agent;
  const decided = cases.flatMap((c) => of(c, 'decided'));

  it('breaks no safety rule', () => {
    expect(cases.length).toBeGreaterThan(20);
    expect(audit(record)).toEqual([]);
  });

  it('can rebuild every case from its record', () => {
    for (const c of cases) expect(replay(structuredClone(c.events))).toEqual(c);
  });

  it('puts only moves from the menu down to the brain, and says when the planner stepped in', () => {
    for (const d of decided) if (d.by === 'claude') expect(d.options.map((o) => o.move)).toContainEqual(d.move);
    const notes = new Set(decided.filter((d) => d.by === 'planner').map((d) => d.note));
    expect(decided.some((d) => d.by === 'claude' && d.note === 'A guess.')).toBe(true);
    expect(notes).toContain('The model took too long.');
    expect(notes).toContain('The model chose something that was not on the menu.');
  });

  it('leaves no case without a next step', () => {
    const stuck = cases.filter((c) => c.phase === 'checking' && !c.pending && r.world.t - c.events.at(-1)!.t > 10 * 60);
    expect(stuck.map((c) => c.id)).toEqual([]);
  });
});
