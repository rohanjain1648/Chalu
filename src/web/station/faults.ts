import type { Command } from '../../core/session.ts';
import type { DockId, Row } from '../../core/types.ts';
import type { StationView } from '../../core/view/snapshot.ts';

/** A part of the station that can be clicked. */
export type Part =
  | { kind: 'line' }
  | { kind: 'meter' }
  | { kind: 'main' }
  | { kind: 'row'; row: Row }
  | { kind: 'dock'; dock: DockId };

export interface Deed {
  label: string;
  command: Command;
  /** Puts something right instead of breaking it. */
  repair?: boolean;
}

/** Everything that can be done to one part, in the words of somebody standing in front of it. */
export function deedsFor(part: Part, s: StationView): { title: string; deeds: Deed[] } {
  const station = s.id;
  const panel = s.panel!;
  const fault = (label: string, f: Extract<Command, { do: 'break' }>['fault']): Deed => ({ label, command: { do: 'break', station, fault: f } });

  switch (part.kind) {
    case 'line':
      return {
        title: `Supply line ${s.feeder}`,
        deeds: panel.line === 'on'
          ? [
              { label: 'Cut the power in the whole area', command: { do: 'area', feeder: s.feeder, what: 'cut' } },
              { label: 'Make the voltage drop', command: { do: 'area', feeder: s.feeder, what: 'weak' } },
            ]
          : [{ label: 'Bring the power back', command: { do: 'area', feeder: s.feeder, what: 'back' }, repair: true }],
      };
    case 'meter':
      return {
        title: 'Electricity meter',
        deeds: panel.meterCut
          ? [{ label: 'Pay the bill', command: { do: 'hands', station, step: 'recharge_meter', target: {} }, repair: true }]
          : [fault('Let the balance run out', { kind: 'supply_cut' })],
      };
    case 'main':
      return {
        title: 'Main switch',
        deeds: [
          ...(panel.main
            ? [fault('Trip it', { kind: 'main_trip' })]
            : [{ label: 'Push it up', command: { do: 'hands', station, step: 'reset_main', target: {} }, repair: true } satisfies Deed]),
          fault('Put a short circuit behind it', { kind: 'wiring_fault', where: 'main' }),
          fault('Burn the contactor, a fault on no list', { kind: 'unlisted' }),
        ],
      };
    case 'row': {
      const { row } = part;
      return {
        title: `Switch for row ${row}`,
        deeds: [
          ...(panel.rows[row]
            ? [fault('Trip it', { kind: 'row_trip', row })]
            : [{ label: 'Push it up', command: { do: 'hands', station, step: 'reset_row', target: { row } }, repair: true } satisfies Deed]),
          fault(`Put a short circuit in row ${row}`, { kind: 'wiring_fault', where: row }),
          fault(`Lose phase ${row} from the street`, { kind: 'phase_loss', row }),
        ],
      };
    }
    case 'dock': {
      const { dock } = part;
      const wrong = panel.wrong.filter((w) => w.endsWith(` on ${dock}`));
      const repair = REPAIRS.filter(([name]) => wrong.some((w) => w.startsWith(name)))
        .map(([, label, step]): Deed => ({ label, command: { do: 'hands', station, step, target: { dock } }, repair: true }));
      return {
        title: `Charger ${dock}`,
        deeds: [
          ...repair,
          fault('Kill the charger', { kind: 'charger_dead', dock }),
          fault('Make the charger hang', { kind: 'charger_hung', dock }),
          fault('Cover it with a cloth', { kind: 'charger_hot', dock }),
          fault('Loosen the plug', { kind: 'loose_plug', dock }),
          fault('Lock the battery', { kind: 'battery_locked', dock }),
          fault('Silence the battery’s tracker', { kind: 'tracker_silent', dock }),
          fault('Overheat the battery', { kind: 'battery_hot', dock }),
        ],
      };
    }
  }
}

/** What anybody at the station could put right by hand. A dead charger is not on this list. */
const REPAIRS = [
  ['Charger stuck', 'Switch it off and on', 'restart_charger'],
  ['Charger overheating', 'Take the cloth away', 'clear_vents'],
  ['Loose battery plug', 'Push the plug in', 'replug'],
  ['Battery has locked', 'Take the battery away', 'set_aside'],
] as const;
