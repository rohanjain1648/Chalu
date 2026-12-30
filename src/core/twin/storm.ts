import type { DockId, Row, Scope, Seconds } from '../types.ts';
import { ROWS } from '../types.ts';
import { between, pick, rng } from './rng.ts';
import type { Fault } from './station.ts';
import type { World } from './world.ts';

/**
 * A bad day, written down in advance so that every policy faces the same one. Far more faults
 * than a real day: the aim is to compare policies, not to predict how often things break.
 *
 * The mix is deliberately not the one the agent assumes. Testing an agent on its own guesses
 * would flatter it, so chargers fail more often here, area cuts less often, and a few faults
 * are of a kind it has no name for.
 */
const MIX: readonly [Fault['kind'], number][] = [
  ['charger_dead', 18], ['charger_hung', 12], ['charger_hot', 9], ['loose_plug', 12], ['battery_locked', 9],
  ['main_trip', 11], ['row_trip', 9], ['wiring_fault', 8], ['supply_cut', 6], ['phase_loss', 2], ['unlisted', 4],
];
const WHOLE_DAY = { from: 7.2 * 3600, to: 20 * 3600, perStation: 1.4 };

export type StormKind = Fault['kind'] | 'grid_outage' | 'low_voltage';

/** Faults that end when the power company says so. No policy can make them shorter. */
export const OUTSIDE: readonly StormKind[] = ['grid_outage', 'low_voltage', 'phase_loss'];

export interface StormEvent {
  at: Seconds;
  /** One station, or every station on a supply line. */
  stations: readonly string[];
  kind: StormKind;
  scope: Scope;
  strike: (w: World) => Struck;
}

/** A fault that has happened. */
export interface Struck {
  row?: Row;
  dock?: DockId;
  /** Read from the equipment itself, not from what anyone says. */
  isOver: () => boolean;
}

export function storm(world: World, seed: number, { from, to, perStation } = WHOLE_DAY): StormEvent[] {
  const r = rng(seed * 6151 + 11);
  const events: StormEvent[] = [];
  for (const s of world.stations) {
    const n = Math.floor(perStation) + (r() < perStation % 1 ? 1 : 0);
    for (let i = 0; i < n; i++) events.push(fault(s.id, between(r, from, to), draw(r()), r));
  }
  for (const feeder of world.feeders.keys()) {
    const [at, x, minutes] = [between(r, from, to), r(), between(r, 20, 100)];
    const stations = world.stations.filter((s) => s.feeder === feeder).map((s) => s.id);
    if (x < 0.5) {
      events.push({
        at, stations, kind: 'grid_outage', scope: 'station',
        strike: (w) => (w.areaCut(feeder, minutes), { isOver: () => w.feeders.get(feeder)!.live }),
      });
    } else if (x < 0.65) {
      events.push({
        at, stations, kind: 'low_voltage', scope: 'station',
        strike: (w) => (w.lowVoltage(feeder, minutes), { isOver: () => w.feeders.get(feeder)!.volts > 190 }),
      });
    }
  }
  return events.sort((a, b) => a.at - b.at);
}

function draw(x: number): Fault['kind'] {
  let left = x * MIX.reduce((s, [, w]) => s + w, 0);
  for (const [kind, w] of MIX) if ((left -= w) < 0) return kind;
  return MIX[0]![0];
}

function fault(id: string, at: Seconds, kind: Fault['kind'], r: () => number): StormEvent {
  const row = pick(r, ROWS);
  const start = r();
  const base = { at, stations: [id], kind };
  switch (kind) {
    case 'main_trip':
      return { ...base, scope: 'station', strike: (w) => (w.break(id, { kind }), { isOver: () => w.twin(id).main.up }) };
    case 'supply_cut':
      return { ...base, scope: 'station', strike: (w) => (w.break(id, { kind }), { isOver: () => !w.twin(id).meterCut }) };
    case 'unlisted':
      return { ...base, scope: 'station', strike: (w) => (w.break(id, { kind }), { isOver: () => !w.twin(id).burnt }) };
    case 'row_trip':
      return { ...base, scope: 'row', strike: (w) => (w.break(id, { kind, row }), { row, isOver: () => w.twin(id).rows[row].up }) };
    case 'phase_loss':
      return { ...base, scope: 'row', strike: (w) => (w.break(id, { kind, row }), { row, isOver: () => !w.twin(id).rows[row].phaseBroken }) };
    case 'wiring_fault': {
      const where: 'main' | Row = start < 0.4 ? 'main' : row;
      return {
        ...base, scope: where === 'main' ? 'station' : 'row',
        strike: (w) => {
          w.break(id, { kind, where });
          const part = () => (where === 'main' ? w.twin(id).main : w.twin(id).rows[where]);
          return { ...(where === 'main' ? {} : { row: where }), isOver: () => !part().short && part().up };
        },
      };
    }
    default:
      return { ...base, scope: 'dock', strike: (w) => onOneCharger(w, id, kind as DockFault, start) };
  }
}

type DockFault = 'charger_dead' | 'charger_hung' | 'charger_hot' | 'loose_plug' | 'battery_locked' | 'tracker_silent' | 'battery_hot';

/** Hits a charger that is at work, starting the search at the same place for every policy. */
function onOneCharger(w: World, id: string, kind: DockFault, start: number): Struck {
  const s = w.twin(id);
  const docks = s.dockList();
  const from = Math.floor(start * docks.length);
  const inOrder = docks.map((_, i) => docks[(from + i) % docks.length]!);
  const d = inOrder.find((x) => x.amps > 15 && (x.battery?.soc ?? 1) < 0.7) ?? inOrder.find((x) => (x.battery?.soc ?? 1) < 0.8) ?? inOrder[0]!;
  const { id: dock, battery } = d;
  w.break(id, { kind, dock });
  const gone = () => !docks.some((x) => x.battery === battery);
  const over: Record<DockFault, () => boolean> = {
    charger_dead: () => !d.charger.dead,
    charger_hung: () => !d.charger.hung,
    charger_hot: () => !d.charger.covered,
    loose_plug: () => !d.plugLoose,
    battery_locked: gone,
    tracker_silent: () => !battery?.silent || gone(),
    battery_hot: gone,
  };
  return { dock, isOver: over[kind] };
}
