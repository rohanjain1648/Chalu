import { describe, expect, it } from 'vitest';
import type { Effect } from '../src/core/case/types.ts';
import { World } from '../src/core/twin/world.ts';

const book = (stationId: string, technicianId: string, when: 'now' | 'planned'): Effect => ({
  kind: 'book_technician', stationId, caseId: 'CH-1', when,
  visit: { technicianId, name: '', etaMin: 0, carry: [], missing: [] },
  job: { problem: { hi: '', en: '' }, likely: [], tried: [], carry: [], missing: [], warnings: [] },
});

/** Runs the city and releases every technician as soon as they report. Returns who was visited, in order. */
function visits(w: World, minutes: number): string[] {
  const seen: string[] = [];
  for (let i = 0; i < minutes * 2; i++) {
    w.tick(30);
    for (const r of w.replies()) {
      if (r.kind === 'technician_arrived') seen.push(r.stationId);
      if (r.kind === 'technician_done') w.handle({ kind: 'technician_may_leave', stationId: r.stationId });
    }
  }
  return seen;
}

describe('technicians', () => {
  it('do every job they were given, one after another', () => {
    const w = new World({ seed: 1, start: 9 * 3600 });
    for (const id of ['LXN', 'SKP', 'NRV']) w.handle(book(id, 'T1', 'planned'));
    expect(visits(w, 5 * 60).sort()).toEqual(['LXN', 'NRV', 'SKP']);
  });

  it('go to an urgent job before their planned round', () => {
    const w = new World({ seed: 1, start: 9 * 3600 });
    w.handle(book('LXN', 'T1', 'planned'));
    w.handle(book('SKP', 'T1', 'now'));
    expect(visits(w, 5 * 60)).toEqual(['SKP', 'LXN']);
  });

  it('say honestly how long they will be, counting the jobs they already have', () => {
    const w = new World({ seed: 1, start: 9 * 3600 });
    const view = () => w.technicians().find((t) => t.id === 'T1')!;
    const before = view();
    w.handle(book('SKP', 'T1', 'now'));
    w.handle(book('LXN', 'T1', 'planned'));
    expect(view().busyFor).toBeGreaterThan(before.busyFor + 15);
    expect(view().plannedIn).toBeGreaterThan(before.plannedIn + 15);
  });

  it('say where they found a fault: at the main switch, in a row, or at one charger', () => {
    const w = new World({ seed: 5, start: 9 * 3600 });
    w.break('LXN', { kind: 'wiring_fault', where: 'main' });
    w.break('LXN', { kind: 'row_trip', row: 'Y' });
    w.break('LXN', { kind: 'charger_dead', dock: 'B2' });
    expect(w.faultsAt(w.twin('LXN'))).toEqual([
      { cause: 'wiring_fault' }, { cause: 'row_trip', row: 'Y' }, { cause: 'charger_dead', dock: 'B2' },
    ]);
    w.break('SKP', { kind: 'wiring_fault', where: 'B' });
    w.break('SKP', { kind: 'phase_loss', row: 'R' });
    w.handle(book('SKP', 'T1', 'now'));
    const reports = [];
    for (let i = 0; i < 600; i++) {
      w.tick(30);
      for (const r of w.replies()) if (r.kind === 'technician_done') reports.push(r.work);
    }
    expect(reports[0]).toEqual([{ cause: 'wiring_fault', row: 'B' }, { cause: 'phase_loss', row: 'R' }]);
  });

  it('skip a job that was cancelled', () => {
    const w = new World({ seed: 1, start: 9 * 3600 });
    w.handle(book('LXN', 'T1', 'planned'));
    w.handle(book('SKP', 'T1', 'now'));
    w.handle({ kind: 'cancel_technician', stationId: 'SKP', caseId: 'CH-1' });
    expect(visits(w, 5 * 60)).toEqual(['LXN']);
  });
});

describe('the person who takes over', () => {
  it('looks again later when a technician is still there but the station does not work', () => {
    const w = new World({ seed: 3, start: 10 * 3600 });
    const run = (minutes: number, until = () => false) => {
      for (let i = 0; i < minutes * 2 && !until(); i++) w.tick(30);
    };
    const works = () => w.faultsAt(w.twin('LXN')).length === 0;
    const human: Effect = { kind: 'call_human', stationId: 'LXN', caseId: 'x', why: 'stuck' };
    w.break('LXN', { kind: 'wiring_fault', where: 'main' });
    w.handle(human);
    run(300, works);
    expect(works()).toBe(true);
    // The same again, while the technician is still packing up.
    w.break('LXN', { kind: 'wiring_fault', where: 'main' });
    w.handle(human);
    run(300, works);
    expect(works()).toBe(true);
  });
});
