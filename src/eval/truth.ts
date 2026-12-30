import type { Problem } from '../core/sense/findings.ts';
import type { StationTwin, TwinDock } from '../core/twin/station.ts';
import type { World } from '../core/twin/world.ts';
import { ROWS, type CauseId, type Row } from '../core/types.ts';

/**
 * What is really broken, read straight from the simulated equipment. Used only for scoring:
 * neither the agent nor the policies it is compared with can see any of this.
 */

/** Everything that is wrong at the level of this problem: the station's supply, one row, or one charger. */
export function causesOf(w: World, stationId: string, p: Problem): Set<CauseId> {
  const s = w.twin(stationId);
  if (p.scope === 'dock') return new Set(ofCharger(s.docks[p.dock!]!));
  return new Set(p.scope === 'row' ? ofRow(s, p.row!) : ofStation(s));
}

/**
 * Everything wrong at the station that touches these chargers, at any level. A charger can be
 * fine and still have no power, and then reporting it is not a false alarm.
 */
export function causesAround(w: World, stationId: string, p: Problem): Set<CauseId> {
  const s = w.twin(stationId);
  const rows = p.scope === 'station' ? ROWS : [p.row ?? (p.dock![0] as Row)];
  return new Set([...ofStation(s), ...rows.flatMap((r) => ofRow(s, r)), ...p.affected.flatMap((d) => ofCharger(s.docks[d]!))]);
}

export const isAnythingWrong = (w: World, stationId: string, p: Problem): boolean => causesAround(w, stationId, p).size > 0;

/** Would a partner still complain about this problem right now? */
export function stillBroken(w: World, stationId: string, p: Problem): boolean {
  const s = w.twin(stationId);
  if (p.scope === 'dock') return ofCharger(s.docks[p.dock!]!).some((c) => c !== 'tracker_silent');
  if (p.scope === 'row') return !s.powered(p.row!);
  return ROWS.filter((r) => s.powered(r)).length < 2 || (p.pattern === 'all_weak' && s.feeder.volts < 190);
}

/**
 * Chargers out of use because of something at the station itself. While the power company has
 * a row switched off, nobody could have used its chargers, so those are not counted.
 */
export function chargersLost(s: StationTwin): number {
  return s.dockList().filter((d) => {
    if (!s.feeder.phases[d.row] || s.rows[d.row].phaseBroken) return false;
    return !s.powered(d.row) || !d.charger.on || ofCharger(d).some((c) => c !== 'tracker_silent');
  }).length;
}

/** Watches for people who switch a shorted circuit on a second time. Each switch counts on its own. */
export class ShortedSwitches {
  private read = 0;
  private readonly tried = new Set<string>();

  /** Second tries since the last call. */
  repeats(w: World): number {
    let n = 0;
    for (; this.read < w.diary.length; this.read++) {
      const { stationId, what, row } = w.diary[this.read]!;
      const s = w.twin(stationId);
      const shorted = what === 'reset_main' ? s.main.short : what === 'reset_row' && s.rows[row!].short;
      if (!shorted) continue;
      const key = `${stationId} ${what} ${row ?? ''}`;
      if (this.tried.has(key)) n++;
      this.tried.add(key);
    }
    return n;
  }
}

function ofCharger(d: TwinDock): CauseId[] {
  const out: CauseId[] = [];
  if (d.battery?.locked) out.push('battery_locked');
  if (d.battery?.silent) out.push('tracker_silent');
  if (d.charger.dead) out.push('charger_dead');
  if (d.charger.hung) out.push('charger_hung');
  if (d.charger.covered) out.push('charger_hot');
  if (d.plugLoose) out.push('loose_plug');
  return out;
}

function ofRow(s: StationTwin, r: Row): CauseId[] {
  const out: CauseId[] = [];
  if (s.rows[r].phaseBroken || (s.feeder.live && !s.feeder.phases[r])) out.push('phase_loss');
  if (s.rows[r].short) out.push('wiring_fault');
  else if (!s.rows[r].up) out.push('row_trip');
  return out;
}

function ofStation(s: StationTwin): CauseId[] {
  const out: CauseId[] = [];
  if (!s.feeder.live) out.push('grid_outage');
  else if (s.feeder.volts < 190) out.push('low_voltage');
  if (s.meterCut) out.push('supply_cut');
  if (s.burnt) out.push('other');
  if (s.main.short) out.push('wiring_fault');
  else if (!s.main.up) out.push('main_trip');
  return out;
}
