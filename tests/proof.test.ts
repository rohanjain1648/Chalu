import { describe, expect, it } from 'vitest';
import type { Results, Scenario } from '../src/eval/report.ts';
import type { Estimate } from '../src/eval/summary.ts';
import { decimal, duration, rupees, share } from '../src/web/shared/format.ts';
import * as say from '../src/web/proof/words.ts';
import published from '../src/web/results.json';

/** The page builds every sentence from the results, so each has to stay true whichever way they fall. */
const about = (value: number, spread = 1): Estimate => ({ value, low: value - spread, high: value + spread });
const real = published as unknown as Results;
const by = (id: string): Scenario => structuredClone(real.policies.find((p) => p.id === id)!);
const over = (s: Scenario, shares: Record<number, number>): Scenario => ({ ...s, over: s.over.map((o) => ({ ...o, share: shares[o.minutes] ?? o.share })) });

describe('numbers', () => {
  it('writes times, shares and differences the way people read them', () => {
    expect([0.4, 11.08, 60, 74, 89.6, 113, 261.7, 1080].map(duration)).toEqual(['0 min', '11 min', '1 h', '74 min', '1.5 h', '1.9 h', '4.4 h', '18 h']);
    expect([0, 0.002, 0.214, 0.996, 1].map(share)).toEqual(['0%', 'under 1%', '21%', 'over 99%', '100%']);
    expect([-0.02, 0.21, -1.75, 9.96, 30.2, -31.9].map(decimal)).toEqual(['0.0', '0.2', '−1.8', '10', '30', '−32']);
    expect([1719.75, -5601.2].map(rupees)).toEqual(['₹1,720', '−₹5,601']);
  });
});

describe('the curve in words', () => {
  it('leads with both numbers, whichever is higher', () => {
    const chalu = over(by('chalu'), { 60: 0.7 });
    expect(say.headline(chalu, over(by('desk'), { 60: 0.21 }))).toBe('With Chalu, 70% of the faults were over within an hour. With a ticket desk, 21%.');
  });

  it('says where another way is ahead, and by how much', () => {
    const flat = (s: Scenario, p: number) => over(s, Object.fromEntries(s.over.map((o) => [o.minutes, p])));
    const chalu = flat(by('chalu'), 0.8);
    expect(say.overtaken(chalu, [over(flat(by('list'), 0.7), { 120: 0.83, 240: 0.82 }), flat(by('desk'), 0.5)])).toBe('After 2 h the fixed checklist is ahead, with 83% against 80%.');
    expect(say.overtaken(chalu, [flat(by('list'), 0.8), flat(by('desk'), 0.804)])).toBeNull();
  });
});

describe('a comparison in words', () => {
  const none = { chargerHours: about(0, 5), turnedAway: about(0, 5), visits: about(0, 5), rupees: about(0, 500) };

  it('names what is clearly less and clearly more', () => {
    const d = { chargerHours: about(-214, 40), turnedAway: about(-32, 7), visits: about(7.5), rupees: about(-5601, 900) };
    expect(say.compared('the ticket desk', d, 24)).toBe(
      'On the same days, Chalu had 214 fewer charger-hours lost, 32 fewer drivers turned away, 7.5 more technician visits and ₹5,601 less cost a day than the ticket desk.',
    );
  });

  it('claims nothing when the interval contains zero', () => {
    const d = { ...none, visits: about(-3.1) };
    expect(say.compared('the fixed checklist', d, 24)).toBe(
      'On the same days, Chalu had 3.1 fewer technician visits a day than the fixed checklist. On charger-hours, drivers turned away and cost, 24 days show no clear difference.',
    );
    expect(say.compared('the fixed checklist', none, 24)).toBe('Compared with the fixed checklist, 24 days show no clear difference on charger-hours, drivers turned away, technician visits and cost.');
  });

  it('lists every point where another way does clearly better', () => {
    const back = { station: about(20, 5), row: about(20, 5), dock: about(20, 5) };
    const chalu = { ...by('chalu'), back, questions: about(88, 6) };
    const others = [{ ...by('desk'), back, questions: about(48, 4) }, { ...by('send'), back, questions: about(11, 2) }, { ...by('list'), back, questions: about(189, 15) }];
    const versus = { desk: none, send: none, list: { ...none, chargerHours: about(20, 5) } };
    const points = say.betterElsewhere(chalu, others, versus, 24);
    expect(points).toHaveLength(2);
    expect(points[0]).toMatch(/^Charger-hours lost a day: \d+ with the fixed checklist, against \d+ with Chalu\.$/);
    expect(points[1]).toBe('Questions to partners a day: 48 with the ticket desk and 11 with a technician for every alarm, against 88 with Chalu.');
    expect(say.betterElsewhere(chalu, others.slice(2), { list: none }, 24)).toEqual([]);
  });

  it('names a large gap even when the days do not settle it', () => {
    const same = { station: about(20, 5), row: about(20, 5), dock: about(20, 5) };
    const chalu = { ...by('chalu'), questions: about(88), back: { ...same, row: { value: 83, low: 9, high: 110 } } };
    const list = { ...by('list'), questions: about(189), back: { ...same, row: { value: 10, low: 8.5, high: 60 } } };
    expect(say.betterElsewhere(chalu, [list], { list: none }, 24)).toEqual([
      'Row of 8 chargers back, median: 10 min with the fixed checklist, against 83 min with Chalu. The 95% intervals overlap, so 24 days do not settle it.',
    ]);
  });
});

describe('what the parts are worth, in words', () => {
  it('counts closures and wasted visits with and without the load test', () => {
    const chalu = { ...by('chalu'), falseClosures: 1, closures: 992, wasted: about(0.2, 0.1) };
    const trust = { ...by('trust'), falseClosures: 40, closures: 1076, wasted: about(3, 0.9) };
    expect(say.withoutLoadTest(chalu, trust)).toBe(
      'Without the load test, 40 of 1,076 cases were closed while something was still broken. With it, 1 of 992. Technicians found nothing to repair 3.0 times a day, against 0.2 with it.',
    );
  });

  it('can say that fewer drivers were turned away than on a day without faults', () => {
    const stay = (v: number) => ({ ...by('stay'), turnedAway: about(v) });
    const chalu = (v: number) => ({ ...by('chalu'), turnedAway: about(v) });
    expect(say.withoutMoves(chalu(-1.75), stay(17.8))).toBe('Without moving drivers, 18 more drivers a day were turned away than on the same days without any fault. With it, 1.8 fewer.');
    expect(say.withoutMoves(chalu(0.01), stay(-2))).toBe('Without moving drivers, 2.0 fewer drivers a day were turned away than on the same days without any fault. With it, as many.');
  });

  it('does not credit a part with speed the days do not show', () => {
    expect(say.speedOfParts(about(4.9, 9), about(0.3, 6))).toBe('Neither part clearly changes how many charger-hours are lost.');
    expect(say.speedOfParts(about(9, 4), about(0.3, 6))).toBe('With the load test, 9.0 more charger-hours are lost a day.');
    expect(say.speedOfParts(about(9, 4), about(-12, 6))).toBe('With the load test, 9.0 more charger-hours are lost a day. With moving drivers, 12 fewer charger-hours are lost a day.');
  });
});

describe('partners who do not play along, in words', () => {
  it('adds the cases up and counts broken rules', () => {
    const s = (falseClosures: number, unsafe: number) => ({ ...by('chalu'), falseClosures, closures: 1000, unsafe });
    expect(say.stillHeld([s(1, 0), s(1, 0), s(1, 0)])).toBe('Together, 3 of 3,000 cases were closed while something was still broken, and no safety rule was broken.');
    expect(say.stillHeld([s(0, 1), s(1, 1)])).toBe('Together, 1 of 2,000 cases was closed while something was still broken, and 2 safety rules were broken.');
  });
});

describe('the promise behind "closed"', () => {
  const closed = (falseClosures: number, unsafe: number) => say.closed({ ...by('chalu'), closures: 1040, falseClosures, unsafe });
  it('admits what went wrong and boasts only when nothing did', () => {
    expect(closed(0, 0)).toBe('Chalu closed none of its 1,040 cases while something was still broken. A check of the whole record and of the simulated equipment found no broken safety rule.');
    expect(closed(1, 1)).toBe('Chalu closed 1 of its 1,040 cases while something was still broken. A check of the whole record and of the simulated equipment found 1 broken safety rule.');
    expect(closed(3, 2)).toMatch(/closed 3 of its 1,040 .* found 2 broken safety rules\.$/);
  });
});

describe('with the published results', () => {
  it('finds every scenario and writes every sentence without a gap', () => {
    const t = say.story(real);
    const texts = JSON.stringify(t);
    expect(texts.length).toBeGreaterThan(1000);
    expect(texts).not.toMatch(/undefined|NaN|null|\[object|Infinity|  /);
  });
});
