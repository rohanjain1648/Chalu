import { describe, expect, it } from 'vitest';
import { asked, at, make, of, onlyHungry, settle } from './helpers.ts';

/** Most batteries at a station are full most of the time, so very few can show that the power has gone. */
describe('how big is the problem?', () => {
  it('asks how many are off when a single battery cannot tell a dead charger from a dark station', () => {
    const r = make(31);
    onlyHungry(r, 'LXN', 'Y4');
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(9);
    const [c, ...others] = at(r);
    expect(others).toEqual([]);
    expect(asked(c!)[0]).toBe('how_many');
    expect(c!.problem).toMatchObject({ scope: 'station', pattern: 'all_dead' });
    expect(asked(c!)).toContain('main_switch');
    settle(r, 180);
    expect(at(r)).toHaveLength(1);
    expect(c!.closed?.cause).toBe('main_trip');
    expect(of(c!, 'technician_booked')).toHaveLength(0);
  });

  it('finds a dead row from one battery', () => {
    const r = make(32);
    onlyHungry(r, 'LXN', 'B7', 'R2', 'R5');
    r.world.break('LXN', { kind: 'row_trip', row: 'B' });
    settle(r, 180);
    const [c] = at(r);
    expect(asked(c!).slice(0, 2)).toEqual(['how_many', 'row_switch']);
    expect(c!.problem).toMatchObject({ scope: 'row', row: 'B', pattern: 'row_dead' });
    expect(c!.closed?.cause).toBe('row_trip');
  });

  it('finds a dark station when only one row has batteries that show it', () => {
    const r = make(39);
    onlyHungry(r, 'LXN', 'R2', 'R5', 'R7');
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 180);
    const [c, ...others] = at(r);
    expect(others).toEqual([]);
    expect(asked(c!).slice(0, 2)).toEqual(['how_many', 'main_switch']);
    expect(c!.closed?.cause).toBe('main_trip');
  });

  it('does not ask when a neighbour in the row shows that there is power', () => {
    const r = make(33);
    onlyHungry(r, 'LXN', 'Y4', 'Y6');
    r.world.break('LXN', { kind: 'charger_dead', dock: 'Y4' });
    r.run(20);
    const [c] = at(r);
    expect(c!.problem).toMatchObject({ scope: 'dock', dock: 'Y4' });
    expect(asked(c!)).not.toContain('how_many');
  });

  it('takes "only one" to mean that this charger has no light, and does not ask about the light again', () => {
    const r = make(34, { mode: 'human' });
    onlyHungry(r, 'LXN', 'Y4');
    r.world.break('LXN', { kind: 'charger_dead', dock: 'Y4' });
    r.run(4);
    r.answer('LXN', 'clear');
    expect(r.agent.question('LXN')).toMatchObject({ kind: 'step', step: 'how_many' });
    r.answer('LXN', 'one');
    const [c] = at(r);
    expect(c!.problem.scope).toBe('dock');
    expect(c!.evidence).toContainEqual(expect.objectContaining({ var: 'charger_light', outcome: 'off', source: 'partner' }));
    for (let i = 0; i < 40; i++) {
      r.step();
      if (r.agent.question('LXN')) r.answer('LXN', 'done');
    }
    expect(asked(c!)).not.toContain('charger_light');
  });

  it('recognises an area power cut from one battery, without asking', () => {
    const r = make(35);
    onlyHungry(r, 'LXN', 'Y4');
    r.world.areaCut('North 1', 60);
    r.run(10);
    const [c, ...others] = at(r);
    expect(others).toEqual([]);
    expect(c!.problem.scope).toBe('station');
    expect(c!.plan?.id).toBe('wait_power');
    expect(asked(c!)).toEqual([]);
  });

  it('believes a repair that only two batteries can confirm', () => {
    const r = make(36);
    onlyHungry(r, 'LXN', 'R3', 'B6');
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 90);
    const [c] = at(r);
    expect(c!.problem.scope).toBe('station');
    expect(of(c!, 'step_result').find((e) => e.step === 'reset_main')?.outcome).toBe('recovers');
    expect(c!.closed?.cause).toBe('main_trip');
  });

  it('notices when the power goes again during the test, even with one battery to go by', () => {
    const r = make(37);
    onlyHungry(r, 'LXN', 'Y4');
    r.world.break('LXN', { kind: 'main_trip' });
    for (let i = 0; i < 80 && at(r)[0]?.phase !== 'testing'; i++) r.step();
    expect(at(r)[0]!.phase).toBe('testing');
    r.world.break('LXN', { kind: 'supply_cut' });
    r.run(4);
    expect(of(at(r)[0]!, 'test_failed')).toHaveLength(1);
  });
});

describe('one story per problem', () => {
  it('gives the partner time to switch the chargers on row by row before blaming any of them', () => {
    const r = make(1);
    r.run(5);
    const twin = r.world.twin('LXN');
    const later = twin.dockList().filter((d) => d.row === 'B' && d.amps > 15).slice(0, 2);
    r.world.break('LXN', { kind: 'main_trip' });
    for (const d of later) d.charger.on = false;
    for (let i = 0; i < 80 && at(r)[0]?.phase !== 'testing'; i++) r.step();
    expect(at(r)[0]!.phase).toBe('testing');
    r.step(); r.step(); r.step();
    for (const d of later) d.charger.on = true;
    r.run(10);
    expect(later).toHaveLength(2);
    expect(at(r)).toHaveLength(1);
  });

  it('does not hold an interrupted conversation against the partner', () => {
    const r = make(38, { mode: 'human' });
    r.run(5);
    const dock = r.world.busyDock('LXN');
    r.world.break('LXN', { kind: 'charger_dead', dock });
    r.run(4);
    r.answer('LXN', 'clear');
    r.run(4);
    expect(at(r)[0]!.pending?.kind).toBe('ask');
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(3);
    expect(r.agent.question('LXN')).toMatchObject({ step: 'main_switch' });
    expect(at(r)[0]!.pending).toBeNull();
    r.run(30);
    r.world.twin('LXN').resetMain();
    r.run(4);
    expect(at(r)[0]!.partnerSilent).toBe(false);
    expect(of(at(r)[0]!, 'partner_silent')).toHaveLength(0);
  });

  it('follows a locked battery to the charger it was moved to', () => {
    let seen = 0;
    for (let seed = 1; seed <= 20 && seen < 3; seed++) {
      const r = make(seed);
      r.run(5);
      const dock = r.world.busyDock('LXN');
      const battery = r.world.twin('LXN').docks[dock]!.battery!;
      r.world.break('LXN', { kind: 'battery_locked', dock });
      settle(r, 180);
      const [c, ...others] = at(r);
      const swap = of(c!, 'step_result').find((e) => e.step === 'swap_test');
      if (swap?.outcome !== 'battery_bad') continue;
      seen++;
      const set = of(c!, 'asked').find((e) => e.question.kind === 'step' && e.question.step === 'set_aside')!;
      const { donor } = (of(c!, 'asked').find((e) => e.question.kind === 'step' && e.question.step === 'swap_test')!.question as { target: { donor?: string } }).target;
      expect((set.question as { target: { dock?: string } }).target.dock, `seed ${seed}`).toBe(donor);
      expect(others, `seed ${seed}`).toEqual([]);
      expect(r.world.twin('LXN').quarantine).toContain(battery);
      expect(c!.closed?.cause).toBe('battery_locked');
    }
    expect(seen).toBe(3);
  });

  it('is not alarmed by chargers that it asked the partner to switch off', () => {
    let seen = 0;
    for (let seed = 1; seed <= 20 && !seen; seed++) {
      const r = make(seed, { mode: 'human' });
      r.run(5);
      r.world.break('LXN', { kind: 'charger_dead', dock: r.world.busyDock('LXN') });
      r.run(4);
      r.answer('LXN', 'clear');
      const asking = () => { const q = r.agent.question('LXN'); return q?.kind === 'step' ? q : null; };
      while (asking() && asking()!.step !== 'swap_test') r.answer('LXN', 'cannot');
      if (!asking()) continue;
      seen++;
      const { dock, donor } = asking()!.target;
      const chargers = [dock!, donor!].map((id) => r.world.twin('LXN').docks[id]!.charger);
      for (const c of chargers) c.on = false;
      r.run(4);
      for (const c of chargers) c.on = true;
      r.answer('LXN', 'done');
      r.run(5);
      expect(at(r).map((c) => c.problem.dock), `seed ${seed}`).toEqual([dock]);
    }
    expect(seen).toBe(1);
  });

  it('opens a new case when a battery that failed elsewhere turns up on a repaired charger', () => {
    const r = make(39);
    r.run(5);
    const twin = r.world.twin('LXN');
    const [a, b] = twin.dockList().filter((d) => d.amps > 20 && d.row === 'Y').map((d) => d.id);
    r.world.break('LXN', { kind: 'charger_hung', dock: a! });
    settle(r, 60);
    expect(at(r)[0]!.closed?.cause).toBe('charger_hung');
    // Somebody moves a locked battery around without telling anyone.
    twin.docks[b!]!.battery!.soc = 0.4;
    r.world.break('LXN', { kind: 'battery_locked', dock: b! });
    r.world.partners.get('LXN')!.absent = true;
    r.run(4);
    twin.exchange(a!, b!);
    r.run(4);
    expect(at(r)[0]!.reopened).toBe(0);
    expect(at(r)[0]!.closed?.cause).toBe('charger_hung');
  });
});

describe('what it says afterwards', () => {
  it('names the repair that worked, not the low battery that proved it', () => {
    let seen = 0;
    for (let seed = 1; seed <= 40 && seen < 3; seed++) {
      const r = make(seed);
      r.run(5);
      const dock = r.world.busyDock('LXN');
      r.world.break('LXN', { kind: 'charger_hung', dock });
      r.world.twin('LXN').docks[dock]!.battery!.soc = 0.89;
      settle(r, 120);
      const [c] = at(r);
      if (!c?.closed || !asked(c).includes('low_battery')) continue;
      seen++;
      expect(c.closed.cause, `seed ${seed}`).toBe('charger_hung');
    }
    expect(seen).toBe(3);
  });

  it('watches a charger that came back by itself for longer, because nothing was repaired', () => {
    const r = make(40, { absent: true });
    r.run(5);
    const dock = r.world.busyDock('LXN');
    const twin = r.world.twin('LXN');
    twin.docks[dock]!.battery!.soc = 0.3;
    r.world.break('LXN', { kind: 'charger_hung', dock });
    r.run(6);
    twin.docks[dock]!.charger.hung = false;
    r.run(3);
    const [test] = of(at(r)[0]!, 'test_started');
    expect(test).toMatchObject({ why: 'came_back', test: { minutes: 15 } });
    r.run(20);
    // A charger that was really broken does not mend itself.
    expect(at(r)[0]!.closed?.cause).not.toBe('charger_dead');
  });
});
