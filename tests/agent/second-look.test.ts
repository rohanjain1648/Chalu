import { describe, expect, it } from 'vitest';
import type { CaseState } from '../../src/core/case/types.ts';
import { audit } from '../../src/core/guard/audit.ts';
import type { Runtime } from '../../src/core/runtime.ts';
import type { Fault } from '../../src/core/twin/station.ts';
import { narrate } from '../../src/core/view/narrate.ts';
import { asked, at, make, of, settle } from './helpers.ts';

/** We play the partner: this many times the switch is misread, everything else is done right. */
function careless(r: Runtime, misread: number): (c: CaseState) => void {
  let left = misread;
  return (c) => {
    if (c.pending?.kind !== 'ask') return;
    const q = c.pending.question;
    const s = r.world.twin(c.stationId);
    const press = (outcome: string) => r.answer(c.stationId, outcome);
    if (q.kind === 'safety') return press('clear');
    if (q.kind !== 'step') return press('down');
    const { step, target } = q;
    if (step === 'row_switch' || step === 'main_switch') {
      const up = step === 'main_switch' ? s.main.up : s.rows[target.row!].up;
      const wrong = left-- > 0;
      return press(up !== wrong ? 'up' : 'down');
    }
    if (step === 'reset_row' || step === 'reset_main') return press('done');
    press(step === 'lights' ? 'on' : step === 'meter' ? 'normal' : 'cannot');
  };
}

function broken(seed: number, fault: Fault, misread: number): { r: Runtime; c: CaseState } {
  const r = make(seed, { mode: 'human' });
  r.run(5);
  r.world.break('LXN', fault);
  const reply = careless(r, misread);
  for (let i = 0; i < 90 && !at(r)[0]?.closed; i++) {
    r.step();
    const c = at(r)[0];
    if (c) reply(c);
  }
  return { r, c: at(r)[0]! };
}

describe('a second look', () => {
  it('gets a tripped switch back without a visit when the partner misread it the first time', () => {
    for (const fault of [{ kind: 'row_trip', row: 'Y' }, { kind: 'main_trip' }] as Fault[]) {
      for (const seed of [1, 2, 3]) {
        const { r, c } = broken(seed, fault, 1);
        const name = `${fault.kind}, seed ${seed}`;
        expect(c.closed?.cause, name).toBe(fault.kind);
        expect(of(c, 'technician_booked'), name).toEqual([]);
        expect(audit(r.agent.record), name).toEqual([]);
      }
    }
  });

  it('says why it asks again, and shows it in the record', () => {
    const { r, c } = broken(1, { kind: 'row_trip', row: 'Y' }, 1);
    const [first, second] = of(c, 'asked').filter((e) => e.question.kind === 'step' && e.question.step === 'row_switch');
    expect(first!.question).not.toHaveProperty('again');
    expect(second!.question).toMatchObject({ again: true });
    const texts = r.agent.thread('LXN').flatMap((l) => (l.from === 'agent' && typeof l.text !== 'string' ? [l.text] : []));
    expect(texts.some((t) => /once more/.test(t.en) && /switch marked Y/.test(t.en) && /फिर/.test(t.hi))).toBe(true);
    expect(narrate(second!, 'Asha')!.text).toMatch(/again/);
  });

  it('asks a second time once, never a third time', () => {
    const { c } = broken(2, { kind: 'row_trip', row: 'Y' }, 99);
    expect(asked(c).filter((s) => s === 'row_switch').length).toBe(2);
    expect(c.plan).not.toBeNull();
  });

  it('does not question an answer that fits', () => {
    for (const seed of [1, 2, 3]) {
      const r = make(seed);
      r.run(5);
      r.world.areaCut(r.world.twin('LXN').feeder.id, 40);
      settle(r, 120);
      const [c] = at(r);
      const looks = asked(c!);
      expect(new Set(looks).size, `seed ${seed}`).toBe(looks.length);
    }
  });
});
