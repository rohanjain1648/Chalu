import { Agent, type AgentOptions } from './case/agent.ts';
import type { Understood } from './case/types.ts';
import { learn, nothingLearned, priorsFrom, type Learned } from './learn/experience.ts';
import { World, type WorldOptions } from './twin/world.ts';

/**
 * The simulated city and the agent, wired together the way the real ones would be: battery
 * samples and replies go in, messages and bookings come out. Nothing else passes between them.
 */
export class Runtime {
  readonly world: World;
  readonly agent: Agent;
  readonly learned: Learned;

  constructor(o: WorldOptions & { agent?: Omit<AgentOptions, 'directory'>; learned?: Learned }) {
    this.world = new World(o);
    this.learned = o.learned ?? nothingLearned();
    this.agent = new Agent({
      directory: this.world,
      priors: () => priorsFrom(this.learned),
      onClosed: (c) => learn(this.learned, c),
      ...o.agent,
    });
    this.run(3); // so that the agent has seen every battery once before anything can break
  }

  step(seconds = 30): void {
    this.world.tick(seconds);
    this.agent.ingest(this.world.samples());
    for (const r of this.world.replies()) this.agent.receive(r, this.world.t);
    this.agent.tick(this.world.t);
    this.deliver();
  }

  run(minutes: number): void {
    for (let i = 0; i < minutes * 2; i++) this.step();
  }

  /**
   * Someone playing the partner presses a button. With `really: false` they say it is done
   * without touching anything.
   */
  answer(stationId: string, outcome: string, { really = true } = {}): void {
    const q = this.agent.question(stationId);
    if (q?.kind === 'step' && outcome === 'done' && really) this.world.perform(stationId, q.step, q.target);
    this.agent.receive({ kind: 'answer', stationId, outcome }, this.world.t);
    this.deliver();
  }

  /** Someone playing the partner types or speaks. "Ho gaya" does the step, just as the button would. */
  say(stationId: string, text: string, understood?: Understood): void {
    const q = this.agent.question(stationId);
    this.agent.receive({ kind: 'text', stationId, text, ...(understood ? { understood } : {}) }, this.world.t);
    if (q?.kind === 'step') {
      const doing = this.agent.casesAt(stationId).some(({ pending: p }) => p?.kind === 'observe' && p.step === q.step && p.since === this.agent.now);
      if (doing) this.world.perform(stationId, q.step, q.target);
    }
    this.deliver();
  }

  private deliver(): void {
    for (const e of this.agent.drain()) this.world.handle(e);
  }
}
