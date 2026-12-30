import { Runtime } from '../../src/core/runtime.ts';
import type { CaseEvent, CaseState } from '../../src/core/case/types.ts';
import { STATIONS } from '../../src/core/twin/places.ts';
import type { Partner } from '../../src/core/twin/people.ts';
import type { DockId, StepId } from '../../src/core/types.ts';

/** Three stations on one supply line, and three on others. */
export const NEAR = STATIONS.filter((s) => ['LXN', 'SKP', 'NRV', 'PRV', 'GTC', 'PDN'].includes(s.id));

export const make = (seed: number, partner: Partial<Partner> = {}, start = 11 * 3600) =>
  new Runtime({ seed, stations: NEAR, start, partner: { mistakes: 0, ...partner }, surge: 0 });

export const of = <T extends CaseEvent['type']>(c: CaseState, type: T) =>
  c.events.filter((e) => e.type === type) as Extract<CaseEvent, { type: T }>[];

export const asked = (c: CaseState): StepId[] =>
  of(c, 'asked').flatMap((e) => (e.question.kind === 'step' ? [e.question.step] : []));

export const at = (r: Runtime, id = 'LXN') => r.agent.cases.filter((c) => c.stationId === id);

/** Every battery at the station is full, except on these chargers. Nobody arrives for a while. */
export function onlyHungry(r: Runtime, id: string, ...docks: DockId[]): void {
  for (const d of r.world.twin(id).dockList()) d.battery!.soc = docks.includes(d.id) ? 0.35 : 1;
  r.world.drivers = r.world.drivers.filter((d) => d.to !== id);
  r.run(13); // long enough for the agent to forget how they were before
}

/** Runs until every case at the station is closed, or gives up. */
export function settle(r: Runtime, minutes: number, id = 'LXN'): void {
  for (let i = 0; i < minutes * 2; i++) {
    r.step();
    if (at(r, id).length && at(r, id).every((c) => c.closed)) return;
  }
}
