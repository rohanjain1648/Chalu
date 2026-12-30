import { describe, expect, it } from 'vitest';
import { Agent } from '../src/core/case/agent.ts';
import type { Directory } from '../src/core/case/types.ts';
import { World } from '../src/core/twin/world.ts';
import { network } from '../src/eval/bench.ts';

/** How often the agent looks up drivers in ten minutes, with one dark station at noon. */
function lookups(stations: number): { lookups: number; moved: number } {
  const w = new World({ seed: 3, start: 12 * 3600, ...network(stations, 40), partner: { absent: true } });
  let n = 0;
  const directory: Directory = { stations: w.stations, technicians: () => w.technicians(), inbound: (id) => (n++, w.inbound(id)) };
  const agent = new Agent({ directory });
  const run = (minutes: number) => {
    for (let i = 0; i < minutes * 2; i++) {
      w.tick(30);
      agent.ingest(w.samples());
      for (const r of w.replies()) agent.receive(r, w.t);
      agent.tick(w.t);
      for (const e of agent.drain()) w.handle(e);
    }
  };
  run(3);
  w.break('LXN-0', { kind: 'main_trip' });
  w.break('LXN-0', { kind: 'wiring_fault', where: 'main' });
  n = 0;
  run(40);
  return { lookups: n, moved: agent.cases.reduce((sum, c) => sum + c.moves.length, 0) };
}

describe('a network of any size', () => {
  it('costs one station\'s fault the same work with 15 stations as with 150', () => {
    const [small, large] = [lookups(15), lookups(150)];
    expect(small.moved).toBeGreaterThan(0);
    expect(large.moved).toBeGreaterThan(0);
    expect(large.lookups).toBeLessThan(1.5 * small.lookups);
  });

  it('never sends a driver to the other end of town', () => {
    const [here, , , , far] = network(150, 40).stations;
    const w = new World({ seed: 3, start: 12 * 3600, stations: [here!, { ...far!, x: here!.x + 9, y: here!.y }], partner: { absent: true } });
    const agent = new Agent({ directory: w });
    for (const d of w.drivers) d.rangeKm = 60;
    for (const d of w.twin(here!.id).dockList()) d.battery!.soc = 0.3;
    w.break(here!.id, { kind: 'wiring_fault', where: 'main' });
    for (let i = 0; i < 60; i++) {
      w.tick(30);
      agent.ingest(w.samples());
      agent.tick(w.t);
    }
    expect(agent.cases.length).toBeGreaterThan(0);
    expect(agent.cases.flatMap((c) => c.moves)).toEqual([]);
  });
});
