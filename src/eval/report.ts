import type { Bench } from './bench.ts';
import type { Policy } from './play.ts';
import type { Estimate, Summary } from './summary.ts';
import { DESK } from './ticket-desk.ts';

export interface Scenario extends Pick<Policy, 'id' | 'name' | 'what'>, Summary {}

/** Everything the Proof page and docs/RESULTS.md show. Written by `npm run eval`. */
export interface Results {
  days: number;
  firstDay: number;
  stations: number;
  policies: Scenario[];
  /** Chalu again, with partners who behave badly. */
  whatIf: Scenario[];
  /** Chalu minus the other policy, on the same days. */
  versus: Record<string, { chargerHours: Estimate; turnedAway: Estimate; visits: Estimate; rupees: Estimate }>;
  bench: Bench;
}

/** With a real minus sign, and never "−0". */
const signed = (text: string) => (/^-[0.]+$/.test(text) ? text.slice(1) : text.replace('-', '−'));
const whole = (x: number) => signed(Math.round(x).toLocaleString('en-IN'));
const short = (x: number) => (Math.abs(x) >= 10 ? whole(x) : signed(x.toFixed(1)));
const range = (e: Estimate, f = short) => `${f(e.value)} (${f(e.low)} to ${f(e.high)})`;
const rupees = (x: number) => `${x < 0 ? '−' : ''}₹${whole(Math.abs(x))}`;
const time = (min: number) => (min < 90 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`);
const share = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
const about = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;
/** Moving drivers also helps with ordinary queues, so a policy can end up below a day without faults. */
const lostDrivers = (e: Estimate) => (e.low <= 0 ? `No more than on the same days without any fault (${range(e)} a day)` : `${range(e)} more a day than without faults`);

function table(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map((_, i) => (i ? '---:' : '---'))), ...rows.map(line)].join('\n');
}

/** Two amounts a day, said the way the interval allows. */
function against(d: Estimate, chalu: number, other: number): string {
  if (d.low <= 0 && d.high >= 0) return `about as many charger-hours as Chalu (${whole(other)} against ${whole(chalu)} a day)`;
  return `${d.value < 0 ? 'more' : 'fewer'} charger-hours than Chalu (${whole(other)} against ${whole(chalu)} a day)`;
}

const rulesBroken = (n: number) => (n === 0 ? 'No safety rule was broken' : n === 1 ? '1 safety rule was broken' : `${n} safety rules were broken`);
const inside = (text: string) => text[0]!.toLowerCase() + text.slice(1);

/** What bad partners change, and what they must not change. */
function behaved(cases: readonly Scenario[]): string {
  const count = (f: (s: Scenario) => number) => cases.reduce((n, s) => n + f(s), 0);
  const early = count((s) => s.falseClosures);
  const unsafe = count((s) => s.unsafe);
  return `It gets slower, because more has to wait for a technician. Together, ${early} of ${whole(count((s) => s.closures))} cases were closed while something was still broken, and ${inside(rulesBroken(unsafe))}.`;
}

export function toMarkdown(r: Results): string {
  const by = (id: string) => r.policies.find((p) => p.id === id)!;
  const [desk, send, list, chalu, stay, trust] = ['desk', 'send', 'list', 'chalu', 'stay', 'trust'].map(by) as [Scenario, Scenario, Scenario, Scenario, Scenario, Scenario];
  const visits = (s: Summary) => s.trips.value + s.stops.value;
  const rows = (cols: Scenario[]): string[][] => {
    const row = (name: string, f: (s: Scenario) => string) => [name, ...cols.map(f)];
    return [
      row('Whole station back, median', (s) => range(s.back.station, time)),
      row('Row of 8 chargers back, median', (s) => range(s.back.row, time)),
      row('Single charger back, median', (s) => range(s.back.dock, time)),
      row('Over within an hour', (s) => share(s.over.find((x) => x.minutes === 60)!.share, 1)),
      row('Fault noticed after, median', (s) => time(s.noticed)),
      row('Charger-hours lost a day', (s) => range(s.chargerHours, whole)),
      row('Drivers turned away a day, compared with no faults', (s) => range(s.turnedAway)),
      row('Special technician trips a day', (s) => range(s.trips)),
      row('Stops on planned rounds a day', (s) => range(s.stops)),
      row('Visits with nothing to repair, a day', (s) => range(s.wasted)),
      row('Questions and steps for partners a day', (s) => range(s.questions)),
      row('Cost a day, by the price list below', (s) => range(s.rupees, rupees)),
      row('Closed while still broken', (s) => `${s.falseClosures} of ${s.closures}`),
      row('Opened when nothing was wrong', (s) => (s.id === 'desk' ? 'not measured' : `${s.falseAlarms} of ${s.closures + s.falseAlarms}`)),
      row('Named the right fault', (s) => (s.named.of ? `${s.named.right} of ${s.named.of}` : 'not measured')),
      row('Broken safety rules', (s) => String(s.unsafe)),
    ];
  };
  const { bench: b } = r;

  return `# Results

All numbers here come from simulation. They compare ways of working on the same bad days. They
do not predict what Battery Smart would see, because we do not have the company's data.

This file is written by \`npm run eval\`, which takes a few minutes. Do not edit it by hand.

## In short

Over ${r.days} simulated days at ${r.stations} stations, with ${chalu.faults} faults that somebody other than the power company could end:

- **Stations come back sooner.** Median ${time(chalu.back.station.value)}, against ${time(desk.back.station.value)} for our model of a ticket desk. A row of chargers: ${time(chalu.back.row.value)} against ${time(desk.back.row.value)}, and ${time(list.back.row.value)} with a fixed checklist. A single charger: ${time(chalu.back.dock.value)} against ${time(desk.back.dock.value)}.
- **Fewer drivers leave empty-handed.** ${lostDrivers(chalu.turnedAway)}. With the ticket desk, faults turn away ${short(desk.turnedAway.value)} a day. ${chalu.movedServed} of the ${chalu.moved} drivers who were moved got their batteries at the other station.
- **Technicians go where they are needed.** ${short(visits(chalu))} visits a day, against ${short(visits(send))} if somebody is sent for every alarm and ${short(visits(list))} after a fixed checklist. ${short(chalu.wasted.value)} a day found nothing to repair, against ${short(send.wasted.value)} and ${short(list.wasted.value)}.
- **Closed means working.** ${chalu.falseClosures} of ${chalu.closures} cases were closed while something was still broken. Without the load test it was ${trust.falseClosures} of ${trust.closures}.
- **${rulesBroken(chalu.unsafe)}**, checked by a separate auditor that reads the record afterwards.

A fixed checklist loses ${against(r.versus.list!.chargerHours, chalu.chargerHours.value, list.chargerHours.value)}. Chalu gets there with ${about(list.questions.value - chalu.questions.value, list.questions.value)} fewer questions and ${about(visits(list) - visits(chalu), visits(list))} fewer visits. It leaves some single chargers, and some rows with a wiring fault, for the next planned round on purpose, when waiting costs less than a special trip.

## The comparison

Every column faces the same faults at the same moments. In brackets: 95% interval.

${table(['', ...[desk, send, list, chalu].map((s) => s.name)], rows([desk, send, list, chalu]))}

- **${desk.name}.** ${desk.what}
- **${send.name}.** ${send.what}
- **${list.name}.** ${list.what}

Chalu's difference to each, per day, on the same days:

${table(['Chalu minus', 'Charger-hours lost', 'Drivers turned away', 'Technician visits', 'Cost'], [desk, send, list].map((s) => {
    const v = r.versus[s.id]!;
    return [s.name, range(v.chargerHours, whole), range(v.turnedAway), range(v.visits), range(v.rupees, rupees)];
  }))}

## What the parts are worth

The same agent with one part switched off.

${table(['', chalu.name, stay.name, trust.name], rows([chalu, stay, trust]))}

## When people do not behave

Chalu again, with every partner behaving in the same bad way.

${table(['', chalu.name, ...r.whatIf.map((s) => s.name)], rows([chalu, ...r.whatIf]))}

${behaved(r.whatIf)}

## One process for the whole network

${b.stations.toLocaleString('en-IN')} stations with ${b.chargers.toLocaleString('en-IN')} chargers, ${b.minutes} simulated minutes, ${b.cases} cases, on one core of a laptop. A new round of battery readings comes every ${b.everySec} seconds.

${table(['Milliseconds', 'Median', '99th percentile', 'Worst'], [
    ['One round of readings, all stations', whole(b.round.median), whole(b.round.p99), whole(b.round.worst)],
    ['One decision', b.decision.median.toFixed(1), b.decision.p99.toFixed(1), b.decision.worst.toFixed(1)],
  ])}

${b.stations.toLocaleString('en-IN')} is the average number of stations in the June 2026 quarter, from press coverage of the company's filing (see [SOURCES.md](SOURCES.md)).

## How it was measured

**The bad day.** Every station gets 1.4 faults between 07:12 and 20:00, and about two in three supply lines have an area power cut or low voltage. That is far more than on a real day. The mix is deliberately not the one the agent assumes: chargers fail more often, area cuts are rarer, and 4% of the faults are of a kind the agent has no name for. Days ${r.firstDay} to ${r.firstDay + r.days - 1} were not looked at while building the agent. Days 201 to 212, 401 to 412, 501 to 524 and 601 to 624 were: they showed us mistakes that we then fixed, so they no longer count.

**The clock.** Times run from the moment something breaks, not from the moment it is noticed, until the simulated equipment works again. Faults that only the power company can end are left out, because no policy can shorten them. A run lasts 30 hours, so that visits planned for the next morning are included.

**The truth.** Scores are read from the simulated equipment. The agent never sees it, and a test fails if any agent module imports the simulator.

**The ticket desk is our own model**, not Battery Smart's process, which we have not seen. We made it kind: partners report as soon as they notice, answer every call, and are never misunderstood. Assumed medians: ${DESK.noticeMin.station} minutes to notice a dark station, ${DESK.noticeMin.row} for a row, ${DESK.noticeMin.dock} for one charger, and ${DESK.firstCallMin} minutes until the first call.

**The price list** is the one the agent itself uses (\`src/core/config.ts\`): ₹71.50 of revenue and ₹60 of a driver's time for every driver turned away, ₹400 for a special trip, ₹150 for a stop on a planned round, ₹4 for interrupting a partner plus ₹2 a minute, ₹600 when a person has to take over. Only the revenue comes from the company's filing. The rest is assumed.

**Intervals** come from drawing whole days again, 1,000 times. Faults on one day share the same technicians and traffic, so they are not independent.

## What this does not show

- How often things really break, or how long repairs really take. Both need the company's records.
- How real partners answer. Ours make a mistake in 6% of answers and write in Hindi, Hinglish and English, but they are made up.
- Whether real chargers and batteries give signals as clean as ours. Readings here have noise and gaps, but no broken sensors.
- A charger that dies with a full battery on it stays unnoticed until a low battery goes on. A full battery draws no current either way.
`;
}
