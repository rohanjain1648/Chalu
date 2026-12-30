import { beforeAll, describe, expect, it } from 'vitest';
import type { CaseEvent } from '../src/core/case/types.ts';
import { CAUSE_IDS } from '../src/core/catalog/causes.ts';
import { LIKELIHOOD } from '../src/core/catalog/likelihoods.ts';
import { CHECK_IDS } from '../src/core/catalog/steps.ts';
import { Runtime } from '../src/core/runtime.ts';
import type { Problem } from '../src/core/sense/findings.ts';
import type { PlanId } from '../src/core/think/planner.ts';
import type { Fault } from '../src/core/twin/station.ts';
import type { Priors } from '../src/core/think/beliefs.ts';
import type { DockId, EvidenceVar } from '../src/core/types.ts';
import { narrate } from '../src/core/view/narrate.ts';
import { snapshot, type Snapshot } from '../src/core/view/snapshot.ts';
import { clueText, moveName, problemName } from '../src/core/view/words.ts';
import { storm } from '../src/core/twin/storm.ts';
import { at, make } from './agent/helpers.ts';

/** Names from the code have no place on a screen. */
const INTERNAL = /[a-z]+_[a-z]+|undefined|null|NaN|\[object/;
const see = (r: Runtime, id = 'LXN'): Snapshot => snapshot(r.agent, r.world, id, r.world);

describe('wording', () => {
  it('has a sentence for every clue there can be', () => {
    for (const v of Object.keys(LIKELIHOOD) as EvidenceVar[]) {
      for (const outcome of LIKELIHOOD[v].outcomes) {
        const text = clueText(v, outcome);
        expect(text, `${v} ${outcome}`).toMatch(/^[A-Z].{8,}/);
        expect(text).not.toMatch(INTERNAL);
      }
    }
  });

  it('does not call a case that was opened for a danger a charging problem', () => {
    const opened = (affected: DockId[]) => narrate({ t: 0, type: 'opened', id: 'CH-0001', stationId: 'LXN', problem: { scope: 'station', pattern: 'mixed', affected }, priors: {} as Priors, emptyIn: null }, 'Imran');
    expect(opened([])).toBeNull();
    expect(opened(['R1', 'Y2'])!.text).toBe('Several chargers have stopped.');
  });

  it('tells a hot battery from one that is heating up by itself', () => {
    const danger = (rising: boolean) => narrate({ t: 0, type: 'danger', what: 'hot_battery', dock: 'B3', tempC: 44.4, rising }, 'Imran')!.text;
    expect(danger(false)).toBe('The battery on B3 is at 44 °C. Everyone out.');
    expect(danger(true)).toBe('The battery on B3 takes no current and still gets hotter, 44 °C by now. Everyone out.');
  });

  it('describes a problem to the operations room, not to the partner', () => {
    const problems: Omit<Problem, 'affected'>[] = [
      { scope: 'station', pattern: 'all_dead' }, { scope: 'station', pattern: 'all_weak' }, { scope: 'station', pattern: 'mixed' },
      { scope: 'row', pattern: 'row_dead', row: 'Y' }, { scope: 'dock', pattern: 'dock_dead', dock: 'B5' },
      { scope: 'dock', pattern: 'dock_flicker', dock: 'B5' }, { scope: 'dock', pattern: 'dock_weak', dock: 'B5' }, { scope: 'dock', pattern: 'dock_silent', dock: 'B5' },
    ];
    const names = problems.map((p) => problemName({ ...p, affected: [] }));
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect(n).toMatch(/^[A-Z].{8,}[^.]$/);
      expect(n).not.toMatch(/\byour?\b/i);
    }
  });

  it('has a different name for every move', () => {
    const plans: PlanId[] = ['tech_now', 'tech_planned', 'wait_power', 'recharge_meter', 'set_aside', 'no_fault', 'human'];
    const names = [...CHECK_IDS.map((step) => moveName({ kind: 'step', step })), ...plans.map((plan) => moveName({ kind: 'plan', plan }))];
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[A-Z][^_]{8,}$/);
  });
});

describe('a bad day, told in words', () => {
  let r: Runtime;
  const incidents = new Set<string>();
  beforeAll(() => {
    r = new Runtime({ seed: 303, start: 10 * 3600 });
    const events = storm(r.world, 303).filter((e) => e.at > r.world.t);
    while (r.world.t < 17 * 3600) {
      while (events[0] && events[0].at <= r.world.t) events.shift()!.strike(r.world);
      r.step();
      if (r.world.t % 300 === 0) for (const i of see(r).incidents) incidents.add(i.cause);
    }
  });

  it('does not call a fault inside one station an incident on its supply line', () => {
    expect(incidents).toContain('Area power cut');
    for (const cause of incidents) expect(['Area power cut', 'Low mains voltage', 'One phase missing']).toContain(cause);
  });

  it('tells every kind of event without names from the code', () => {
    const told = new Map<CaseEvent['type'], string>();
    for (const c of r.agent.cases) {
      const info = r.world.stations.find((s) => s.id === c.stationId)!;
      for (const e of c.events) {
        const line = narrate(e, info.partner);
        if (!line) continue;
        told.set(e.type, line.text);
        expect(line.text, e.type).toMatch(/^[^a-z].*[.?!”]$/);
        expect(line.text, e.type).not.toMatch(INTERNAL);
      }
    }
    // Enough happened for this test to mean something.
    expect(told.size).toBeGreaterThan(14);
  });

  it('makes a snapshot of any station that survives being sent as JSON', () => {
    for (const s of r.world.stations) {
      const view = see(r, s.id);
      expect(JSON.parse(JSON.stringify(view))).toEqual(view);
      expect(view.station.docks).toHaveLength(24);
      for (const c of view.station.cases) {
        expect(c.title).not.toMatch(INTERNAL);
        expect(c.status).not.toMatch(INTERNAL);
        expect(c.beliefs.length).toBeGreaterThan(0);
        for (const b of c.beliefs) expect(b.name).not.toMatch(INTERNAL);
        if (c.decision?.options.length) expect(c.decision.options.filter((o) => o.picked)).toHaveLength(1);
      }
    }
  });

  it('adds the day up', () => {
    const { day } = see(r);
    const fixed = r.agent.cases.filter((c) => c.closed?.how === 'fixed');
    expect(day.closed).toBe(fixed.length);
    expect(day.medianMin).toBeGreaterThan(5);
    expect(day.served).toBeGreaterThan(200);
    expect(day.movedServed).toBeLessThanOrEqual(day.moved);
  });
});

describe('the sign over the shop', () => {
  it('turns when the station stops, and turns back only after the load test', () => {
    const r = make(5);
    expect(see(r).station.sign).toBe('running');
    r.world.break('LXN', { kind: 'main_trip' });
    const seen: string[] = [];
    for (let i = 0; i < 80 && !at(r).some((c) => c.closed?.how === 'fixed'); i++) {
      r.step();
      const { sign, cases } = see(r).station;
      if (seen.at(-1) !== sign) seen.push(sign);
      // Current has returned, but nothing is proven yet.
      if (cases[0]?.phase === 'testing' && cases[0].scope === 'station') expect(sign).toBe('closed');
    }
    expect(seen).toEqual(['running', 'closed', 'running']);
  });

  it('says "partly" for a row and stays "running" for one charger', () => {
    const row = make(5);
    row.world.break('LXN', { kind: 'wiring_fault', where: 'Y' });
    row.run(5);
    expect(see(row).station.sign).toBe('partly');

    const one = make(5);
    one.world.break('LXN', { kind: 'charger_dead', dock: one.world.busyDock('LXN') });
    one.run(5);
    expect(at(one)).toHaveLength(1);
    expect(see(one).station.sign).toBe('running');
  });

  it('shows danger above everything else', () => {
    const r = make(5);
    r.world.break('LXN', { kind: 'battery_hot', dock: 'R3' });
    for (let i = 0; i < 60 && see(r).station.sign === 'running'; i++) r.step();
    expect(see(r).station.sign).toBe('danger');
    expect(see(r).stations.find((s) => s.id === 'LXN')!.sign).toBe('danger');
  });
});

describe('what the agent knows and what is really there', () => {
  it('keeps the two apart', () => {
    const r = make(5);
    r.world.break('LXN', { kind: 'main_trip' });
    const { station } = see(r);
    // Nobody has noticed yet. Only the panel, which stands for the real equipment, shows it.
    expect(station.panel!.wrong).toEqual(['Main switch tripped']);
    expect(station.panel!.main).toBe(false);
    expect(station.cases).toEqual([]);
  });

  it('says which charger or row a case is about', () => {
    const where = (f: Fault) => {
      const r = make(5);
      r.world.break('LXN', f);
      r.run(12);
      const { where: w, dock, row } = see(r).station.cases[0]!;
      return { where: w, dock, row };
    };
    const r = make(5);
    const dock = r.world.busyDock('LXN');
    expect(where({ kind: 'charger_dead', dock })).toEqual({ where: `Charger ${dock}`, dock, row: null });
    expect(where({ kind: 'row_trip', row: 'Y' })).toEqual({ where: 'Row Y', dock: null, row: 'Y' });
    expect(where({ kind: 'main_trip' })).toEqual({ where: 'Whole station', dock: null, row: null });
  });

  it('shows how far the current gets on each phase', () => {
    const reach = (f?: Fault) => {
      const r = make(5);
      if (f) r.world.break('LXN', f);
      return see(r).station.panel!.reach;
    };
    expect(reach()).toEqual({ R: 'chargers', Y: 'chargers', B: 'chargers' });
    expect(reach({ kind: 'row_trip', row: 'Y' })).toEqual({ R: 'chargers', Y: 'row switch', B: 'chargers' });
    expect(reach({ kind: 'main_trip' })).toEqual({ R: 'main switch', Y: 'main switch', B: 'main switch' });
    expect(reach({ kind: 'unlisted' })).toEqual({ R: 'main switch', Y: 'main switch', B: 'main switch' });
    expect(reach({ kind: 'supply_cut' })).toEqual({ R: 'meter', Y: 'meter', B: 'meter' });
    expect(reach({ kind: 'phase_loss', row: 'B' })).toEqual({ R: 'chargers', Y: 'chargers', B: 'nowhere' });
  });

  it('shows the whole city: supply lines, drivers on the road, and what is being done where', () => {
    const r = make(5);
    r.world.areaCut('North 1');
    r.run(12);
    const v = see(r);
    expect(v.supply.find((f) => f.name === 'North 1')).toEqual({ name: 'North 1', line: 'off', phases: { R: false, Y: false, B: false }, stations: ['LXN', 'SKP', 'NRV'] });
    expect(v.supply.find((f) => f.name === 'East 2')).toMatchObject({ line: 'on', phases: { R: true, Y: true, B: true } });
    expect(v.stations.find((s) => s.id === 'LXN')).toMatchObject({ sign: 'closed', doing: 'Waiting for the power company' });
    expect(v.stations.find((s) => s.id === 'PDN')).toMatchObject({ sign: 'running', trouble: null, doing: null });
    expect(v.traffic).toHaveLength(r.world.drivers.length);
    expect(v.traffic.filter((d) => d.promised).length).toBeGreaterThan(0);

    const one = make(5);
    one.world.phaseCut('North 1', 'Y');
    expect(see(one).supply[0]).toMatchObject({ line: 'on', phases: { R: true, Y: false, B: true } });
  });

  it('keeps an area cut one incident until every station on it has passed its load test', () => {
    const r = make(5);
    r.world.areaCut('North 1');
    r.run(12);
    expect(see(r).incidents).toMatchObject([{ feeder: 'North 1', cause: 'Area power cut', stations: ['Laxmi Nagar', 'Shakarpur', 'Nirman Vihar'], testing: 0 }]);
    r.world.powerBack('North 1');
    r.run(3);
    expect(see(r).incidents).toMatchObject([{ feeder: 'North 1', testing: 3 }]);
    r.run(20);
    expect(see(r).incidents).toEqual([]);
  });

  it('works without a simulator, as it would for a real station', () => {
    const r = make(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    const view = snapshot(r.agent, r.world, 'LXN');
    expect(view.simulated).toBe(false);
    expect(view.station.panel).toBeNull();
    expect(view.station.docks.every((d) => d.lamp === null)).toBe(true);
    expect(view.station.cases[0]!.beliefs[0]!.cause).toMatch(/main_trip|supply_cut|grid_outage/);
    expect(CAUSE_IDS).toContain(view.station.cases[0]!.beliefs[0]!.cause);
  });

  it('shows a silent battery as silent, not as dead', () => {
    const r = make(5);
    r.world.break('LXN', { kind: 'tracker_silent', dock: 'B2' });
    r.run(6);
    const dock = see(r).station.docks.find((d) => d.id === 'B2')!;
    expect(dock.state).toBe('silent');
  });
});

describe('during the load test', () => {
  it('shows how far each charger has come', () => {
    const r = make(5);
    r.world.break('LXN', { kind: 'main_trip' });
    for (let i = 0; i < 80 && at(r)[0]?.phase !== 'testing'; i++) r.step();
    r.run(3);
    const { docks, cases } = see(r).station;
    const under = docks.filter((d) => d.test);
    expect(under.length).toBeGreaterThan(10);
    expect(under.every((d) => d.test!.of === 10)).toBe(true);
    expect(cases[0]!.test).toMatchObject({ of: 10, needed: 24 });
    expect(cases[0]!.status).toMatch(/^Load test, \d+ of 10 minutes/);
  });
});
