import type { Results, Scenario } from '../../eval/report.ts';
import type { Estimate } from '../../eval/summary.ts';
import { decimal, duration, list, many, rupees, share, whole } from '../shared/format.ts';
import { COST, DOCK, DRIVERS, HOURS, QUESTIONS, ROW, STATION, VISITS, type Difference, type Measure } from './measures.ts';

/**
 * Every sentence on the Proof page that says how something turned out. Each is built from the
 * results, and stays true or changes its wording whichever way they fall.
 */

/** The names of the policies inside a sentence. */
const WITH: Record<string, string> = { desk: 'the ticket desk', send: 'a technician for every alarm', list: 'the fixed checklist', chalu: 'Chalu' };
const withName = (s: Scenario): string => WITH[s.id] ?? s.name;

const isClear = (e: Estimate): boolean => e.low > 0 || e.high < 0;
export const partAt = (s: Scenario, minutes: number): number => s.over.find((o) => o.minutes === minutes)!.share;
const closedEarly = (n: number, of: number): string => `${whole(n)} of ${whole(of)}`;

export const headline = (chalu: Scenario, desk: Scenario): string =>
  `With Chalu, ${share(partAt(chalu, 60))} of the faults were over within an hour. With a ticket desk, ${share(partAt(desk, 60))}.`;

/** Where another way had ended more faults than Chalu by the same time, if that is so by a percentage point or more. */
export function overtaken(chalu: Scenario, others: readonly Scenario[]): string | null {
  const [most] = others
    .flatMap((s) => s.over.map((o) => ({ s, minutes: o.minutes, theirs: o.share, lead: o.share - partAt(chalu, o.minutes) })))
    .sort((a, b) => b.lead - a.lead);
  if (!most || most.lead < 0.01) return null;
  return `After ${duration(most.minutes)} ${withName(most.s)} is ahead, with ${share(most.theirs)} against ${share(partAt(chalu, most.minutes))}.`;
}

const PAIRED: { key: keyof Difference; name: string; say: (x: number) => string }[] = [
  { key: 'chargerHours', name: 'charger-hours', say: (x) => `${amount(x)} charger-hours lost` },
  { key: 'turnedAway', name: 'drivers turned away', say: (x) => `${amount(x)} drivers turned away` },
  { key: 'visits', name: 'technician visits', say: (x) => `${amount(x)} technician visits` },
  { key: 'rupees', name: 'cost', say: (x) => `${rupees(Math.abs(x))} ${x < 0 ? 'less' : 'more'} cost` },
];
const amount = (x: number): string => `${decimal(Math.abs(x))} ${x < 0 ? 'fewer' : 'more'}`;

export function compared(other: string, d: Difference, days: number): string {
  const sure = PAIRED.filter((p) => isClear(d[p.key])).map((p) => p.say(d[p.key].value));
  const open = list(PAIRED.filter((p) => !isClear(d[p.key])).map((p) => p.name));
  if (!sure.length) return `Compared with ${other}, ${days} days show no clear difference on ${open}.`;
  const found = `On the same days, Chalu had ${list(sure)} a day than ${other}.`;
  return open ? `${found} On ${open}, ${days} days show no clear difference.` : found;
}

/**
 * Points on which another way does better than Chalu. Less is better for all of them. A large gap
 * is named even when the days do not settle it, because the reader will see it in the numbers.
 */
export function betterElsewhere(chalu: Scenario, others: readonly Scenario[], versus: Record<string, Difference>, days: number): string[] {
  const point = (m: Measure, better: readonly Scenario[]): string[] =>
    better.length ? [`${m.title}: ${list(better.map((s) => `${m.print(m.of(s).value)} with ${withName(s)}`))}, against ${m.print(m.of(chalu).value)} with Chalu.`] : [];
  return [STATION, ROW, DOCK, HOURS, VISITS, QUESTIONS, DRIVERS, COST].flatMap((m) => {
    const { paired } = m;
    if (paired) return point(m, others.filter((s) => versus[s.id]![paired].low > 0));
    const ours = m.of(chalu);
    const clear = others.filter((s) => m.of(s).high! < ours.low!);
    const large = others.filter((s) => !clear.includes(s) && m.of(s).value < 0.75 * ours.value);
    return [...point(m, clear), ...point(m, large).map((p) => `${p} The 95% intervals overlap, so ${days} days do not settle it.`)];
  });
}

export const closed = (chalu: Scenario): string =>
  `Chalu closed ${chalu.falseClosures === 0 ? 'none' : whole(chalu.falseClosures)} of its ${whole(chalu.closures)} cases while something was still broken. ` +
  `A check of the whole record and of the simulated equipment found ${chalu.unsafe === 0 ? 'no broken safety rule' : many(chalu.unsafe, 'broken safety rule')}.`;

export const withoutLoadTest = (chalu: Scenario, trust: Scenario): string =>
  `Without the load test, ${closedEarly(trust.falseClosures, trust.closures)} cases ${trust.falseClosures === 1 ? 'was' : 'were'} closed while something was still broken. ` +
  `With it, ${closedEarly(chalu.falseClosures, chalu.closures)}. ` +
  `Technicians found nothing to repair ${decimal(trust.wasted.value)} times a day, against ${decimal(chalu.wasted.value)} with it.`;

export function withoutMoves(chalu: Scenario, stay: Scenario): string {
  const extra = (s: Scenario) => (Math.abs(s.turnedAway.value) < 0.05 ? null : amount(s.turnedAway.value));
  const without = extra(stay);
  return (
    `Without moving drivers, ${without ? `${without} drivers a day were turned away than` : 'as many drivers were turned away as'} on the same days without any fault. ` +
    `With it, ${extra(chalu) ?? 'as many'}.`
  );
}

/** Charger-hours with a part minus charger-hours without it. */
export function speedOfParts(loadTest: Estimate, moves: Estimate): string {
  const effects = [['the load test', loadTest], ['moving drivers', moves]] as const;
  const sure = effects.filter(([, e]) => isClear(e));
  if (!sure.length) return 'Neither part clearly changes how many charger-hours are lost.';
  return sure.map(([part, e]) => `With ${part}, ${amount(e.value)} charger-hours are lost a day.`).join(' ');
}

export function stillHeld(cases: readonly Scenario[]): string {
  const count = (f: (s: Scenario) => number) => cases.reduce((n, s) => n + f(s), 0);
  const early = count((s) => s.falseClosures);
  const unsafe = count((s) => s.unsafe);
  return (
    `Together, ${closedEarly(early, count((s) => s.closures))} cases ${early === 1 ? 'was' : 'were'} closed while something was still broken, ` +
    `and ${unsafe === 0 ? 'no safety rule was' : `${many(unsafe, 'safety rule')} ${unsafe === 1 ? 'was' : 'were'}`} broken.`
  );
}

const seconds = (ms: number): string => (ms / 1000).toFixed(2);

/** Everything the page says about this run. */
export function story(r: Results) {
  const by = (id: string): Scenario => [...r.policies, ...r.whatIf].find((s) => s.id === id)!;
  const [chalu, desk, send, checklist, trust, stay, absent] = ['chalu', 'desk', 'send', 'list', 'trust', 'stay', 'absent'].map(by) as [Scenario, Scenario, Scenario, Scenario, Scenario, Scenario, Scenario];
  const others = [desk, send, checklist];
  const { bench: b } = r;
  return {
    headline: headline(chalu, desk),
    simulated:
      `This is a simulation of ${r.days} bad days at ${r.stations} made-up stations. It compares ways of working on the same days. ` +
      `It does not predict what Battery Smart would see, because we do not have the company's data.`,
    faults:
      `Every way of working met the same ${whole(chalu.faults)} faults at the same moments. Time runs from the moment something broke. ` +
      `Half of the faults were noticed within ${duration(chalu.noticed)} from the battery data, and within ${duration(desk.noticed)} at the ticket desk.`,
    overtaken: overtaken(chalu, others) ?? '',
    closed: closed(chalu),
    againstDesk: compared(withName(desk), r.versus.desk!, r.days),
    againstList: compared(withName(checklist), r.versus.list!, r.days),
    better: betterElsewhere(chalu, others, r.versus, r.days),
    belowZero: others.concat(chalu).some((s) => s.turnedAway.value < 0),
    withoutLoadTest: withoutLoadTest(chalu, trust),
    withoutMoves: withoutMoves(chalu, stay),
    speedOfParts: speedOfParts(r.versus.trust!.chargerHours, r.versus.stay!.chargerHours),
    absent:
      `If no partner ever answers, a whole station is back after ${duration(absent.back.station.value)} (median), ` +
      `against ${duration(chalu.back.station.value)} with ordinary partners.`,
    stillHeld: stillHeld(r.whatIf),
    network:
      `A new round of readings from ${whole(b.stations)} stations with ${whole(b.chargers)} chargers comes every ${b.everySec} seconds. ` +
      `One laptop core is done with it in ${seconds(b.round.median)} seconds, or ${seconds(b.round.worst)} at worst.`,
    decision: `One decision takes ${many(Math.max(1, Math.round(b.decision.median)), 'millisecond')}, or ${whole(b.decision.worst)} at worst.`,
    unseen: `Days ${r.firstDay} to ${r.firstDay + r.days - 1} were not looked at while building the agent.`,
  };
}
export type Story = ReturnType<typeof story>;
