import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Problem } from '../src/core/sense/findings.ts';
import type { PlannerInput } from '../src/core/think/planner.ts';
import { World } from '../src/core/twin/world.ts';
import type { DockId, EvidenceVar } from '../src/core/types.ts';
import { alwaysSend, play, POLICIES, type RunScore } from '../src/eval/play.ts';
import { toMarkdown, type Results, type Scenario } from '../src/eval/report.ts';
import { interval, median } from '../src/eval/stats.ts';
import { storm } from '../src/core/twin/storm.ts';
import { summarise } from '../src/eval/summary.ts';
import { TicketDesk } from '../src/eval/ticket-desk.ts';
import { causesOf, chargersLost, isAnythingWrong, ShortedSwitches } from '../src/eval/truth.ts';

const HOUR = 3600;
const station: Problem = { scope: 'station', pattern: 'all_dead', affected: ['R1', 'B2'] };
const row: Problem = { scope: 'row', row: 'B', pattern: 'row_dead', affected: ['B1', 'B2'] };
const dock = (d: DockId): Problem => ({ scope: 'dock', dock: d, pattern: 'dock_dead', affected: [d] });

describe('the storm', () => {
  it('is the same for every policy', () => {
    const list = (seed: number) => storm(new World({ seed }), seed).map((e) => [e.at, e.stations, e.kind]);
    expect(list(4)).toEqual(list(4));
    expect(list(4)).not.toEqual(list(5));
  });

  it('contains faults the agent has no name for, and does not follow the agent\'s own odds', () => {
    const kinds = Array.from({ length: 150 }, (_, seed) => storm(new World({ seed }), seed)).flat().map((e) => e.kind);
    const share = (k: string) => kinds.filter((x) => x === k).length / kinds.length;
    expect(share('unlisted')).toBeGreaterThan(0.02);
    expect(share('charger_dead')).toBeGreaterThan(1.5 * (8 / 109));
  });
});

describe('ground truth', () => {
  it('lists what is really wrong with a station, a row or a charger, each at its own level', () => {
    const w = new World({ seed: 1 });
    const now = (p: Problem) => [...causesOf(w, 'LXN', p)].sort();
    expect(now(station)).toEqual([]);
    w.break('LXN', { kind: 'charger_hot', dock: 'B2' });
    w.break('LXN', { kind: 'row_trip', row: 'B' });
    expect(now(dock('B2'))).toEqual(['charger_hot']);
    expect(now(dock('B3'))).toEqual([]);
    expect(now(row)).toEqual(['row_trip']);
    expect(now(station)).toEqual([]);
    w.break('LXN', { kind: 'wiring_fault', where: 'main' });
    w.areaCut('North 1', 30);
    expect(now(station)).toEqual(['grid_outage', 'wiring_fault']);
    expect(now(row)).toEqual(['row_trip']);
  });

  it('does not call it a false alarm when the charger is fine but its row has no power', () => {
    const w = new World({ seed: 1 });
    expect(isAnythingWrong(w, 'LXN', dock('B3'))).toBe(false);
    w.break('LXN', { kind: 'row_trip', row: 'B' });
    expect(isAnythingWrong(w, 'LXN', dock('B3'))).toBe(true);
    expect(isAnythingWrong(w, 'LXN', dock('Y3'))).toBe(false);
  });

  it('counts the chargers a station has lost, but not those an area power cut has taken', () => {
    const w = new World({ seed: 1 });
    const lost = () => chargersLost(w.twin('LXN'));
    expect(lost()).toBe(0);
    w.break('LXN', { kind: 'charger_dead', dock: 'R1' });
    expect(lost()).toBe(1);
    w.break('LXN', { kind: 'row_trip', row: 'B' });
    expect(lost()).toBe(9);
    w.phaseCut('North 1', 'B', 30);
    expect(lost()).toBe(1);
    w.areaCut('North 1', 30);
    expect(lost()).toBe(0);
  });
});

describe('switching power back onto a short circuit', () => {
  it('counts each switch on its own: a second try is a broken rule, another switch is not', () => {
    const w = new World({ seed: 1, start: 12 * HOUR });
    w.break('LXN', { kind: 'wiring_fault', where: 'R' });
    w.break('LXN', { kind: 'row_trip', row: 'B' });
    w.perform('LXN', 'reset_row', { row: 'B' });
    w.perform('LXN', 'reset_row', { row: 'R' });
    w.break('LXN', { kind: 'wiring_fault', where: 'main' });
    w.perform('LXN', 'reset_main', {});
    const counter = new ShortedSwitches();
    expect(counter.repeats(w)).toBe(0);
    w.perform('LXN', 'reset_row', { row: 'R' });
    expect(counter.repeats(w)).toBe(1);
    expect(counter.repeats(w)).toBe(0);
  });
});

describe('the report', () => {
  const published = JSON.parse(readFileSync(new URL('../src/web/results.json', import.meta.url), 'utf8')) as Results;
  const withChalu = (over: Partial<Scenario>) => toMarkdown({ ...published, policies: published.policies.map((p) => (p.id === 'chalu' ? { ...p, ...over } : p)) });

  it('says that no safety rule was broken only if that is what was measured', () => {
    expect(withChalu({ unsafe: 0 })).toContain('**No safety rule was broken**');
    expect(withChalu({ unsafe: 2 })).not.toContain('No safety rule was broken');
    expect(withChalu({ unsafe: 2 })).toContain('**2 safety rules were broken**');
  });

  it('says how rows did against the checklist, whichever was faster', () => {
    const row = (value: number) => ({ back: { ...published.policies.find((p) => p.id === 'chalu')!.back, row: { value, low: value, high: value } } });
    expect(withChalu(row(83))).toContain('A row of chargers: 83 min');
    expect(withChalu(row(8))).toContain('A row of chargers: 8 min');
  });
});

describe('the simpler policies we compare with', () => {
  const input = (seen: Partial<Record<EvidenceVar, string>>, over: Partial<PlannerInput> = {}) =>
    ({ scope: 'station', seen: new Map(Object.entries(seen)), technician: { nowIn: 20, plannedIn: 200 }, ...over }) as PlannerInput;
  const choice = (i: PlannerInput) => { const { move } = alwaysSend(i).best; return move.kind === 'plan' ? move.plan : move.step; };

  it('are allowed to use what the technician found', () => {
    expect(choice(input({}))).toBe('tech_now');
    expect(choice(input({}, { scope: 'dock' }))).toBe('tech_planned');
    expect(choice(input({ neighbours: 'dead' }))).toBe('wait_power');
    expect(choice(input({ technician: 'supply_cut', meter: 'cut' }))).toBe('recharge_meter');
    expect(choice(input({ technician: 'phase_loss' }, { scope: 'row' }))).toBe('wait_power');
    expect(choice(input({ technician: 'grid_outage' }, { ruledOut: ['wait_power'] }))).toBe('tech_now');
  });
});

describe('the ticket desk we compare with', () => {
  it('does its job: a tripped switch gets reset by phone, a dead charger gets a visit', () => {
    const w = new World({ seed: 2, start: 9 * HOUR, partner: { mistakes: 0 } });
    const desk = new TicketDesk(w, 2);
    const run = (hours: number) => {
      for (let i = 0; i < hours * 120; i++) {
        w.tick(30);
        for (const r of w.replies()) desk.receive(r, w.t);
        desk.tick(w.t);
        for (const e of desk.drain()) w.handle(e);
      }
    };
    w.break('LXN', { kind: 'main_trip' });
    w.break('PDN', { kind: 'charger_dead', dock: 'B2' });
    run(12);
    expect(w.twin('LXN').main.up).toBe(true);
    expect(w.twin('PDN').docks.B2!.charger.dead).toBe(false);
    expect(desk.closures).toBeGreaterThanOrEqual(2);
  });
});

describe('scoring a run', () => {
  const chalu = play(POLICIES.chalu, 1, { hours: 14 });

  it('follows every fault to its real end', () => {
    expect(chalu.faults.length).toBeGreaterThan(10);
    expect(chalu.faults.filter((f) => f.fixed).length / chalu.faults.length).toBeGreaterThan(0.8);
    expect(chalu.faults.every((f) => f.minutes >= 0)).toBe(true);
  });

  it('finds no broken safety rule', () => {
    expect(chalu.unsafe).toBe(0);
  });

  it('notices within minutes, and says so only for faults it could see', () => {
    const noticed = chalu.faults.flatMap((f) => f.noticed ?? []);
    expect(noticed.length / chalu.faults.length).toBeGreaterThan(0.7);
    expect(median(noticed)).toBeLessThan(5);
    expect(Math.min(...noticed)).toBeGreaterThanOrEqual(0);
  });

  it('writes down every mistake it counts', () => {
    const { falseAlarms, falseClosures, named, mistakes } = chalu;
    expect(mistakes).toHaveLength(falseAlarms + falseClosures + named.of - named.right);
    expect(named.of).toBeGreaterThan(10);
  });

  it('loses no charger on a day without faults, and some on a stormy one', () => {
    const calm = play(POLICIES.calm, 1, { hours: 14 });
    expect(calm.chargerHours).toBe(0);
    expect(calm.faults).toEqual([]);
    expect(chalu.chargerHours).toBeGreaterThan(1);
  });

  it('gives the same answer twice', () => {
    const strip = (s: typeof chalu) => ({ ...s, decisionMs: s.decisionMs.length });
    expect(strip(play(POLICIES.chalu, 1, { hours: 14 }))).toEqual(strip(chalu));
  });
});

describe('the summary', () => {
  const day = (seed: number, over: Partial<RunScore>): RunScore => ({
    policy: 'x', seed, faults: [], chargerHours: 0, served: 100, turnedAway: 0, moved: 0, movedServed: 0, trips: 0, stops: 0, wasted: 0,
    closures: 0, falseClosures: 0, unsafe: 0, questions: 0, partnerMinutes: 0, handedOver: 0, named: { right: 0, of: 0 }, falseAlarms: 0,
    mistakes: [], decisionMs: [], ...over,
  });
  const fault = (minutes: number, kind: RunScore['faults'][number]['kind'] = 'main_trip'): RunScore['faults'][number] =>
    ({ kind, scope: 'station', minutes, fixed: true, noticed: 2 });

  it('leaves out faults that only the power company can end', () => {
    const s = summarise([day(1, { faults: [fault(10), fault(500, 'grid_outage')] })], [day(1, {})]);
    expect(s.faults).toBe(1);
    expect(s.back.station.value).toBe(10);
  });

  it('counts only the drivers who left because of a fault, not those who would have left on a normal day', () => {
    const s = summarise([day(1, { turnedAway: 9 }), day(2, { turnedAway: 5 })], [day(2, { turnedAway: 5 }), day(1, { turnedAway: 3 })]);
    expect(s.turnedAway.value).toBe(3);
  });

  it('says how many faults were over after each number of minutes', () => {
    const s = summarise([day(1, { faults: [fault(4), fault(8), fault(100), { ...fault(1000), fixed: false }] })], [day(1, {})]);
    const at = (m: number) => s.over.find((x) => x.minutes === m)!.share;
    expect(at(5)).toBe(0.25);
    expect(at(10)).toBe(0.5);
    expect(at(120)).toBe(0.75);
    expect(s.over.at(-1)!.share).toBe(0.75);
  });

  it('prices a day with the same price list the agent uses', () => {
    const s = summarise([day(1, { trips: 1, stops: 2, questions: 5, partnerMinutes: 10, turnedAway: 2, handedOver: 1 })], [day(1, {})]);
    expect(s.rupees.value).toBeCloseTo(400 + 2 * 150 + 5 * 4 + 10 * 2 + 2 * (71.5 + 60) + 600, 6);
  });
});

describe('statistics', () => {
  it('takes the middle, not the average', () => {
    expect(median([1, 2, 1000])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('gives a wider interval for scattered data than for steady data', () => {
    const width = (xs: number[]) => {
      const { low, high } = interval(xs.map((x) => [x]), (groups) => median(groups.flat()));
      return high - low;
    };
    expect(width([10, 11, 10, 11, 10, 11, 10, 11])).toBeLessThan(width([1, 30, 5, 60, 2, 44, 9, 13]));
  });
});
