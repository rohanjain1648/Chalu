import { describe, expect, it } from 'vitest';
import type { Text } from '../../src/core/types.ts';
import { asked, at, make, of, settle } from './helpers.ts';

describe('people are people', () => {
  it('goes on protecting drivers after a repair, until the batteries have caught up', () => {
    let movedLater = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = make(seed, {}, 12 * 3600);
      r.run(5);
      for (const { battery } of r.world.twin('LXN').dockList()) if (battery) battery.soc = Math.min(battery.soc, 0.45);
      r.world.break('LXN', { kind: 'main_trip' });
      settle(r, 120);
      const [c] = at(r);
      const { t } = c!.closed!;
      const tally = r.world.tally.get('LXN')!;
      const before = tally.turnedAway;
      r.run(60);
      movedLater += of(c!, 'drivers_moved').filter((e) => e.t > t).reduce((n, e) => n + e.moves.length, 0);
      expect(tally.turnedAway).toBe(before);
    }
    expect(movedLater).toBeGreaterThan(0);
  });

  it('leaves the drivers alone once the batteries have caught up', () => {
    const r = make(1, {}, 12 * 3600);
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 120);
    const [c] = at(r);
    r.run(5 * 60);
    const { t } = c!.closed!;
    for (const { battery } of r.world.twin('LXN').dockList()) if (battery) battery.soc = 0.45;
    r.run(60);
    expect(of(c!, 'drivers_moved').filter((e) => e.t > t + 4 * 3600)).toEqual([]);
  });

  it('does not believe a partner who says "done" without doing it', () => {
    const r = make(5, { bluffs: true });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(12);
    expect(at(r)[0]!.closed).toBeNull();
    settle(r, 6 * 60);
    const [c] = at(r);
    expect(c!.closed).not.toBeNull();
    expect(r.world.twin('LXN').main.up).toBe(true);
    expect(of(c!, 'technician_done')).toHaveLength(1);
  });

  it('reminds a silent partner once, then carries on without them', () => {
    const r = make(6, { absent: true });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    settle(r, 5 * 60);
    const [c] = at(r);
    expect(of(c!, 'reminded')).toHaveLength(1);
    expect(of(c!, 'partner_silent')).toHaveLength(1);
    expect(c!.visit).not.toBeNull();
    expect(c!.closed).not.toBeNull();
  });

  it('is not thrown by nonsense, and asks again with buttons', () => {
    const r = make(7, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    const [c] = at(r);
    r.say('LXN', 'kal cricket dekha?');
    expect(of(c!, 'unclear')).toHaveLength(1);
    expect(c!.pending).toMatchObject({ kind: 'ask', question: { kind: 'safety' } });
    expect(r.agent.thread('LXN').at(-1)!.buttons?.length).toBe(2);
  });

  it('follows a partner who changes language half way', () => {
    const r = make(8, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    r.say('LXN', 'no smoke, all normal');
    expect(r.agent.lang('LXN')).toBe('en');
    for (let i = 0; i < 6 && at(r)[0]!.pending?.kind === 'ask'; i++) {
      const q = at(r)[0]!.pending as { question: { kind: string; step?: string } };
      if (q.question.step === 'reset_main') break;
      r.say('LXN', q.question.step === 'lights' ? 'लाइट आ रही है' : q.question.step === 'meter' ? 'मीटर ठीक है' : 'स्विच नीचे गिरा है');
    }
    expect(r.agent.lang('LXN')).toBe('hi');
    expect(asked(at(r)[0]!)).toContain('reset_main');
  });

  it('does not close a case because someone says it works', () => {
    const r = make(9, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    r.say('LXN', 'nahi sab theek hai');
    for (let i = 0; i < 4; i++) r.say('LXN', 'theek ho gaya, sab chalu hai');
    r.run(10);
    expect(at(r)[0]!.closed).toBeNull();
  });

  it('finds another way when the partner cannot do the one thing that would help', () => {
    const r = make(4, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'supply_cut' });
    r.run(3);
    const truth: Record<string, string> = { main_switch: 'up', lights: 'on', meter: 'cut', how_many: 'all', charger_light: 'off' };
    for (let i = 0; i < 12; i++) {
      const q = r.agent.question('LXN');
      if (q?.kind === 'safety') r.answer('LXN', 'clear');
      else if (q?.kind === 'step') r.answer('LXN', truth[q.step] ?? 'cannot'); // no money for the meter today
      r.step();
    }
    const [c] = at(r);
    expect(asked(c!)).toContain('recharge_meter');
    r.run(10);
    expect(of(c!, 'blocked')).toEqual([]);
    expect(['waiting', 'human']).toContain(c!.phase);
    expect(c!.plan?.id === 'recharge_meter').toBe(false);
  });

  it('works around a step the partner will not do', () => {
    const r = make(10, { mode: 'human' });
    r.run(5);
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(4);
    r.say('LXN', 'nahi sab theek hai');
    for (let i = 0; i < 8; i++) {
      const p = at(r)[0]!.pending;
      if (p?.kind !== 'ask' || p.question.kind !== 'step') break;
      if (p.question.step === 'reset_main') r.answer('LXN', 'cannot');
      else r.answer('LXN', p.question.step === 'main_switch' ? 'down' : p.question.step === 'lights' ? 'on' : 'normal');
    }
    r.run(1);
    expect(asked(at(r)[0]!).filter((s) => s === 'reset_main')).toHaveLength(1);
    expect(at(r)[0]!.visit?.when).toBe('now');
  });
});

describe('drivers who are sent elsewhere', () => {
  it('are told in both languages where to go, how far it is and what is kept for them', () => {
    const r = make(21, {}, 12.5 * 3600);
    // A busy morning: hardly anything is charged.
    for (const d of r.world.twin('LXN').dockList()) d.battery!.soc = Math.min(d.battery!.soc, 0.7);
    const told: { toName: string; text: Text }[] = [];
    const handle = r.world.handle.bind(r.world);
    r.world.handle = (e) => {
      if (e.kind === 'move_drivers') told.push(...e.moves);
      handle(e);
    };
    r.world.break('LXN', { kind: 'main_trip' });
    r.run(10);
    expect(told.length).toBeGreaterThan(1);
    for (const { toName, text } of told) {
      expect(text.en).toMatch(new RegExp(`^No charged batteries at Laxmi Nagar .*Two .*${toName}, \\d+(\\.\\d)? km .*45 minutes`));
      expect(text.hi).toContain(toName);
      expect(text.hi).toMatch(/दो/);
    }
  });
});
