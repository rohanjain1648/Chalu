/** Shared vocabulary. The agent, the simulator, the server and the UI all speak these types. */

/** Seconds since midnight of the day the clock started. Real or simulated, the agent cannot tell. */
export type Seconds = number;

/** India's three-phase colour code. Each row of chargers sits on one phase and one row switch. */
export type Row = 'R' | 'Y' | 'B';
export const ROWS: readonly Row[] = ['R', 'Y', 'B'];
export type DockId = `${Row}${number}`;

export type Lang = 'hi' | 'en';
export interface Text {
  hi: string;
  en: string;
}

/** The only automatic input: what a battery on charge reports about itself. */
export interface BatterySample {
  t: Seconds;
  stationId: string;
  batteryId: string;
  dock: DockId;
  amps: number;
  volts: number;
  /** State of charge, 0 to 1. */
  soc: number;
  tempC: number;
}

export interface StationInfo {
  id: string;
  name: string;
  partner: string;
  /** Stations on one feeder lose power together. */
  feeder: string;
  /** Position in km on a local grid. */
  x: number;
  y: number;
  docks: readonly DockId[];
  demandPerDay: number;
}

export type CauseId =
  | 'grid_outage'
  | 'supply_cut'
  | 'low_voltage'
  | 'phase_loss'
  | 'main_trip'
  | 'row_trip'
  | 'wiring_fault'
  | 'charger_dead'
  | 'charger_hung'
  | 'charger_hot'
  | 'loose_plug'
  | 'battery_locked'
  | 'tracker_silent'
  | 'other';

/** Things the agent can learn without asking anyone. */
export type SignalVar = 'pattern' | 'neighbours' | 'history' | 'pack_temp';

/** Things the partner can look at or do that help find the cause. */
export type CheckId =
  | 'how_many'
  | 'lights'
  | 'meter'
  | 'main_switch'
  | 'row_switch'
  | 'charger_light'
  | 'vents'
  | 'swap_test'
  | 'replug'
  | 'restart_charger'
  | 'clear_vents'
  | 'reset_main'
  | 'reset_row';

/** Everything the partner may ever be asked to do. */
export type StepId = CheckId | 'recharge_meter' | 'set_aside' | 'low_battery';

/** `technician`: what someone who went there found. */
export type EvidenceVar = SignalVar | CheckId | 'technician';

export interface Evidence {
  var: EvidenceVar;
  outcome: string;
  source: 'batteries' | 'neighbours' | 'partner' | 'technician';
  t: Seconds;
}

export type Belief = Record<CauseId, number>;

/** Which chargers a case is about. */
export type Scope = 'station' | 'row' | 'dock';

export interface Point {
  x: number;
  y: number;
}

export type Skill = 'electrical' | 'charger' | 'battery';
export type Part = 'charger' | 'switch' | 'plug' | 'cable' | 'tracker';

export interface TechnicianView extends Point {
  id: string;
  name: string;
  skills: readonly Skill[];
  parts: Partial<Record<Part, number>>;
  /** Minutes until free. 0 when free now. */
  busyFor: number;
  /** Minutes until the next planned pass through this area. */
  plannedIn: number;
}

/** A driver whose battery says they will need a swap soon. */
export interface InboundDriver extends Point {
  id: string;
  name: string;
  stationId: string;
  /** Minutes until they reach the station they are heading for. */
  etaMin: number;
  /** Kilometres left in the battery. */
  rangeKm: number;
  /** Two batteries are being held for them where they are heading. */
  promised: boolean;
}

/** What the agent knows about a station's stock, all of it from battery samples. */
export interface StockView {
  /** Batteries ready to hand out. */
  ready: number;
  /** Charge level of every other battery on a charger. */
  charging: { dock: DockId; soc: number }[];
  /** Batteries already promised to moved drivers. */
  held: number;
}
