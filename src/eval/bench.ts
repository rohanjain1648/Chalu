import { pathToFileURL } from 'node:url';
import { Agent } from '../core/case/agent.ts';
import { STATIONS, TECHNICIANS, type TechnicianSpec } from '../core/twin/places.ts';
import { World } from '../core/twin/world.ts';
import type { StationInfo } from '../core/types.ts';
import { quantile } from './stats.ts';
import { storm } from '../core/twin/storm.ts';

/**
 * Can one process look after the whole network? 1,310 stations is the average for the June 2026
 * quarter in the company's filing. We copy our 15 made-up stations until there are that many,
 * break about one station in nine every hour, and time the agent alone, not the simulation.
 */
export interface Bench {
  stations: number;
  chargers: number;
  /** Simulated time covered. */
  minutes: number;
  /** Cases opened in that time. */
  cases: number;
  decisions: number;
  /** Milliseconds of work for each round of readings. A new round comes every `everySec` seconds. */
  round: { median: number; p99: number; worst: number };
  everySec: number;
  /** Milliseconds for one decision. */
  decision: { median: number; p99: number; worst: number };
}

const STATION_COUNT = 1310;
const FROM = 10 * 3600;

/** Copies of our 15 stations and 4 technicians, laid out next to each other like tiles. */
export function network(n: number, tileKm = 12): { stations: StationInfo[]; technicians: TechnicianSpec[] } {
  const tiles = Math.ceil(n / STATIONS.length);
  const across = Math.ceil(Math.sqrt(tiles));
  const place = (k: number) => ({ dx: (k % across) * tileKm, dy: Math.floor(k / across) * tileKm });
  const copies = Array.from({ length: tiles }, (_, k) => k);
  return {
    stations: copies
      .flatMap((k) => STATIONS.map((s) => ({ ...s, id: `${s.id}-${k}`, feeder: `${s.feeder}-${k}`, x: s.x + place(k).dx, y: s.y + place(k).dy })))
      .slice(0, n),
    technicians: copies.flatMap((k) => TECHNICIANS.map((t) => ({ ...t, id: `${t.id}-${k}`, x: t.x + place(k).dx, y: t.y + place(k).dy }))),
  };
}

export function bench(minutes = 30): Bench {
  const w = new World({ seed: 1, start: FROM, ...network(STATION_COUNT) });
  const events = storm(w, 1).filter((e) => e.at >= FROM);
  const agent = new Agent({ directory: w });
  const rounds: number[] = [];

  for (let i = 0; i < minutes * 2; i++) {
    while (events[0] && events[0].at <= w.t) events.shift()!.strike(w);
    w.tick(30);
    const samples = w.samples();
    const replies = w.replies();
    const start = performance.now();
    agent.ingest(samples);
    for (const r of replies) agent.receive(r, w.t);
    agent.tick(w.t);
    rounds.push(performance.now() - start);
    for (const e of agent.drain()) w.handle(e);
  }

  const decisions = agent.record.flatMap(({ event: e }) => (e.type === 'decided' && e.by === 'planner' ? [e.ms] : []));
  const spread = (xs: number[]) => ({ median: quantile(xs, 0.5), p99: quantile(xs, 0.99), worst: Math.max(...xs) });
  return {
    stations: w.stations.length,
    chargers: w.stations.reduce((n, s) => n + s.docks.length, 0),
    minutes, cases: agent.cases.length, decisions: decisions.length,
    round: spread(rounds), everySec: 30, decision: spread(decisions),
  };
}

/** `npm run bench` prints the timing. With `-- --write` it also replaces it in the published results. */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const measured = bench();
  console.log(measured);
  if (process.argv.includes('--write')) {
    const { publish, published } = await import('./report-files.ts');
    publish({ ...published(), bench: measured });
  }
}
