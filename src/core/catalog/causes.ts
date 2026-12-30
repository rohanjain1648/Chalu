import type { CauseId, Part, Scope, Skill } from '../types.ts';

export interface Cause {
  id: CauseId;
  name: string;
  /** One sentence for an operations person who has never seen this fault. */
  meaning: string;
  /** Chance of this cause before looking at anything. Sums to 1 across causes. */
  prior: number;
  scopes: readonly Scope[];
  /** Who can actually end it. */
  endedBy: 'partner' | 'technician' | 'power company' | 'nobody';
  /** Chance, in percent, that it ends without anything we asked for. Tells causes apart when power returns by itself. */
  endsAlone: number;
  skill: Skill;
  part?: Part;
  /** Minutes of work once a technician is there with the part. */
  repairMin: number;
}

type Row = Omit<Cause, 'id' | 'prior'> & { weight: number };

/**
 * `weight` is our engineering estimate of how often each fault happens, relative to the
 * others. It is a starting point: confirmed repairs move it (see learn/experience.ts).
 */
const TABLE: Record<CauseId, Row> = {
  grid_outage: {
    name: 'Area power cut',
    meaning: 'The whole feeder is down. Nothing at the station is broken.',
    weight: 30, scopes: ['station'], endedBy: 'power company', endsAlone: 95, skill: 'electrical', repairMin: 10,
  },
  supply_cut: {
    name: 'Supply cut at the meter',
    meaning: 'The power company has switched this connection off, usually for low balance or a bill.',
    weight: 4, scopes: ['station'], endedBy: 'partner', endsAlone: 30, skill: 'electrical', repairMin: 15,
  },
  low_voltage: {
    name: 'Low mains voltage',
    meaning: 'Power is on but weak, so chargers slow down or drop out.',
    weight: 7, scopes: ['station'], endedBy: 'power company', endsAlone: 95, skill: 'electrical', repairMin: 15,
  },
  phase_loss: {
    name: 'One phase missing',
    meaning: 'One of the three supply lines is dead, so one row of chargers has no power.',
    weight: 4, scopes: ['row'], endedBy: 'power company', endsAlone: 90, skill: 'electrical', repairMin: 20,
  },
  main_trip: {
    name: 'Main switch tripped',
    meaning: 'The main switch dropped to protect the panel. One careful reset usually restores it.',
    weight: 8, scopes: ['station'], endedBy: 'partner', endsAlone: 15, skill: 'electrical', repairMin: 15,
  },
  row_trip: {
    name: 'Row switch tripped',
    meaning: 'The switch for one row of chargers dropped.',
    weight: 9, scopes: ['row'], endedBy: 'partner', endsAlone: 15, skill: 'electrical', repairMin: 15,
  },
  wiring_fault: {
    name: 'Short or leakage in the wiring',
    meaning: 'The switch is dropping for a real reason. It must not be reset again.',
    weight: 3, scopes: ['station', 'row'], endedBy: 'technician', endsAlone: 2, skill: 'electrical', part: 'cable', repairMin: 45,
  },
  charger_dead: {
    name: 'Charger failed',
    meaning: 'The charger gives no output with any battery. It needs replacing.',
    weight: 8, scopes: ['dock'], endedBy: 'technician', endsAlone: 1, skill: 'charger', part: 'charger', repairMin: 20,
  },
  charger_hung: {
    name: 'Charger stuck, needs a restart',
    meaning: 'The charger locked itself after a surge or a power cut. Off and on again clears it.',
    weight: 7, scopes: ['dock'], endedBy: 'partner', endsAlone: 10, skill: 'charger', repairMin: 10,
  },
  charger_hot: {
    name: 'Charger overheating',
    meaning: 'The charger is slowing itself down because it cannot cool.',
    weight: 5, scopes: ['dock'], endedBy: 'partner', endsAlone: 40, skill: 'charger', part: 'charger', repairMin: 20,
  },
  loose_plug: {
    name: 'Loose battery plug',
    meaning: 'The plug between charger and battery is loose or dirty, so current comes and goes.',
    weight: 8, scopes: ['dock'], endedBy: 'partner', endsAlone: 45, skill: 'charger', part: 'plug', repairMin: 15,
  },
  battery_locked: {
    name: 'Battery has locked itself',
    meaning: 'The battery refuses to charge on any charger. It goes to repair and must not reach a driver.',
    weight: 9, scopes: ['dock'], endedBy: 'partner', endsAlone: 35, skill: 'battery', repairMin: 10,
  },
  tracker_silent: {
    name: 'Battery tracker offline',
    meaning: 'The battery is probably charging. We just cannot hear from it.',
    weight: 5, scopes: ['dock'], endedBy: 'nobody', endsAlone: 60, skill: 'battery', part: 'tracker', repairMin: 10,
  },
  other: {
    name: 'Something else',
    meaning: 'The signs do not fit any fault we know. A person should look.',
    weight: 2, scopes: ['station', 'row', 'dock'], endedBy: 'technician', endsAlone: 15, skill: 'electrical', repairMin: 45,
  },
};

export const CAUSE_IDS = Object.keys(TABLE) as CauseId[];
/** How many confirmed cases our estimates are worth. The company's own cases are added on top. */
export const EXPERIENCE = CAUSE_IDS.reduce((sum, id) => sum + TABLE[id].weight, 0);

export const CAUSES = Object.fromEntries(
  CAUSE_IDS.map((id) => {
    const { weight, ...rest } = TABLE[id];
    return [id, { id, prior: weight / EXPERIENCE, ...rest }];
  }),
) as Record<CauseId, Cause>;
