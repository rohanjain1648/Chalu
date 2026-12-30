import { availableParallelism } from 'node:os';
import { STATIONS } from '../core/twin/places.ts';
import type { Partner } from '../core/twin/people.ts';
import { bench } from './bench.ts';
import { POLICIES, type PolicyId, type RunScore } from './play.ts';
import { playAll } from './pool.ts';
import type { Results, Scenario } from './report.ts';
import { publish } from './report-files.ts';
import { difference, rupeesOf, summarise } from './summary.ts';

/** npm run eval [-- --days 24 --from 701 --processes 8] */
const option = (name: string, otherwise: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : otherwise;
};
const days = option('days', 24);
const firstDay = option('from', 701);
const processes = option('processes', Math.max(1, Math.min(10, availableParallelism() - 2)));
const seeds = Array.from({ length: days }, (_, i) => firstDay + i);

/** Slowest first, so that no core is left working alone at the end. */
const ORDER: PolicyId[] = ['chalu', 'list', 'send', 'stay', 'trust', 'desk', 'calm'];
const WHAT_IF: { id: string; name: string; what: string; partner: Partial<Partner> }[] = [
  { id: 'careless', name: 'One answer in five is wrong', what: 'Partners mix things up more than three times as often.', partner: { mistakes: 0.2 } },
  { id: 'bluffs', name: 'Says "done", does nothing', what: 'Every partner confirms every step without touching anything.', partner: { bluffs: true } },
  { id: 'absent', name: 'Never answers', what: 'No partner ever replies.', partner: { absent: true } },
];

const tasks = [
  ...WHAT_IF.flatMap(({ partner }) => seeds.map((seed) => ({ policy: 'chalu' as const, seed, partner }))),
  ...ORDER.flatMap((policy) => seeds.map((seed) => ({ policy, seed }))),
];
console.log(`Playing ${tasks.length} days of ${STATIONS.length} stations...`);
const scores = await playAll(tasks, {
  processes,
  onDone: (n) => { if (process.stdout.isTTY) process.stdout.write(`\r${n} of ${tasks.length} `); },
});
if (process.stdout.isTTY) process.stdout.write('\n');

const block = (i: number): RunScore[] => scores.slice(i * days, (i + 1) * days);
const played = Object.fromEntries(ORDER.map((id, i) => [id, block(WHAT_IF.length + i)])) as Record<PolicyId, RunScore[]>;
const about = ({ id, name, what }: { id: string; name: string; what: string }, runs: RunScore[]): Scenario => ({ id, name, what, ...summarise(runs, played.calm) });
const rupees = (d: RunScore) => rupeesOf(d, d.turnedAway - played.calm.find((c) => c.seed === d.seed)!.turnedAway);

console.log('Timing the whole network on one core...');
const results: Results = {
  days, firstDay, stations: STATIONS.length,
  policies: Object.values(POLICIES).filter((p) => p.make).map((p) => about(p, played[p.id as PolicyId])),
  whatIf: WHAT_IF.map((w, i) => about(w, block(i))),
  versus: Object.fromEntries((['desk', 'send', 'list', 'stay', 'trust'] as const).map((id) => {
    const minus = (f: (d: RunScore) => number) => difference(played.chalu, played[id], f);
    return [id, { chargerHours: minus((d) => d.chargerHours), turnedAway: minus((d) => d.turnedAway), visits: minus((d) => d.trips + d.stops), rupees: minus(rupees) }];
  })),
  bench: bench(),
};

publish(results);

for (const p of [...results.policies, ...results.whatIf]) {
  console.log(`${p.name.padEnd(28)} station ${p.back.station.value.toFixed(0).padStart(4)} min   charger ${p.back.dock.value.toFixed(0).padStart(4)} min   turned away ${p.turnedAway.value.toFixed(1).padStart(5)}   visits ${(p.trips.value + p.stops.value).toFixed(1).padStart(5)}   false closures ${p.falseClosures}/${p.closures}   unsafe ${p.unsafe}`);
}
for (const m of played.chalu.flatMap((d) => d.mistakes.map((m) => ({ day: d.seed, ...m })))) {
  console.log(`  day ${m.day} ${m.caseId} ${m.stationId}: ${m.what}. Said ${m.said ?? 'something is wrong'}, really ${m.really.join(' and ') || 'nothing'}.`);
}
console.log('Wrote docs/RESULTS.md and src/web/results.json');
