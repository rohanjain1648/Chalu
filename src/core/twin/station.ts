import type { BatterySample, DockId, Row, Seconds, StationInfo } from '../types.ts';
import { ROWS } from '../types.ts';
import { between, noise, type Rng } from './rng.ts';

/**
 * A physical model of one swap station: supply, meter, main switch, three row switches,
 * chargers and batteries. The agent never sees this object. It only gets `samples()`.
 *
 * Numbers: chargers give 58.4 V at 25 A and accept roughly 150 to 270 V AC (published
 * e-rickshaw charger datasheets). A pack holds 2.56 kWh, about 50 Ah: 768.89 MWh over
 * 300,000 batteries in the company's 2026 filing.
 */
const FULL_AMPS = 25;
const PACK_AH = 50;
const READY = 0.9;
const AMBIENT = 34;

export type Fault =
  /** `unlisted`: a burnt contactor. Every switch is up, the meter is fine, and nothing charges. In no catalogue. */
  | { kind: 'main_trip' | 'supply_cut' | 'unlisted' }
  | { kind: 'wiring_fault'; where: 'main' | Row }
  | { kind: 'row_trip' | 'phase_loss'; row: Row }
  | { kind: 'charger_dead' | 'charger_hung' | 'charger_hot' | 'loose_plug' | 'battery_locked' | 'tracker_silent'; dock: DockId }
  /** Not a fault to diagnose but a danger to run from: a pack that keeps heating up. */
  | { kind: 'battery_hot'; dock: DockId };

/** The supply line shared by a few stations. */
export class Feeder {
  volts = 230;
  readonly phases: Record<Row, boolean> = { R: true, Y: true, B: true };
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }
  cut(): void {
    for (const r of ROWS) this.phases[r] = false;
  }
  restore(): void {
    for (const r of ROWS) this.phases[r] = true;
    this.volts = 230;
  }
  get live(): boolean {
    return ROWS.some((r) => this.phases[r]);
  }
}

export interface TwinBattery {
  id: string;
  soc: number;
  /** Charge level at which this pack starts taking less current. Older packs start sooner. */
  taperFrom: number;
  tempC: number;
  locked: boolean;
  silent: boolean;
  heating: boolean;
}

export interface TwinCharger {
  on: boolean;
  dead: boolean;
  hung: boolean;
  covered: boolean;
  tempC: number;
  /** Units differ a little. */
  strength: number;
}

export interface TwinDock {
  id: DockId;
  row: Row;
  battery: TwinBattery | null;
  charger: TwinCharger;
  plugLoose: boolean;
  plugTouching: boolean;
  amps: number;
}

export class StationTwin {
  readonly info: StationInfo;
  readonly feeder: Feeder;
  readonly docks: Partial<Record<DockId, TwinDock>> = {};
  readonly main = { up: true, short: false };
  readonly rows: Record<Row, { up: boolean; short: boolean; phaseBroken: boolean }> = {
    R: { up: true, short: false, phaseBroken: false },
    Y: { up: true, short: false, phaseBroken: false },
    B: { up: true, short: false, phaseBroken: false },
  };
  meterCut = false;
  burnt = false;
  /** Something is burning. Only people can see it. */
  smoke = false;
  /** Batteries promised to drivers sent here from another station. */
  held = 0;
  /** Batteries set aside as unsafe to hand out. */
  readonly quarantine: TwinBattery[] = [];

  private readonly r: Rng;
  private nextBattery = 1;

  static dockIds(perRow: number): DockId[] {
    return ROWS.flatMap((row) => Array.from({ length: perRow }, (_, i) => `${row}${i + 1}` as DockId));
  }

  constructor(info: StationInfo, feeder: Feeder, r: Rng) {
    this.info = info;
    this.feeder = feeder;
    this.r = r;
    for (const id of info.docks) {
      this.docks[id] = {
        id,
        row: id[0] as Row,
        battery: this.newBattery(r() < 0.3 ? between(r, 0.9, 1) : between(r, 0.15, 0.9)),
        charger: { on: true, dead: false, hung: false, covered: false, tempC: AMBIENT + 15, strength: between(r, 0.96, 1.03) },
        plugLoose: false,
        plugTouching: true,
        amps: 0,
      };
    }
  }

  dockList(): TwinDock[] {
    return this.info.docks.map((id) => this.docks[id]!);
  }

  private dock(id: DockId): TwinDock {
    const d = this.docks[id];
    if (!d) throw new Error(`Station ${this.info.id} has no charger ${id}`);
    return d;
  }

  private newBattery(soc: number): TwinBattery {
    return {
      id: `${this.info.id}-${String(this.nextBattery++).padStart(4, '0')}`,
      soc,
      taperFrom: between(this.r, 0.82, 0.88),
      tempC: AMBIENT + 3,
      locked: false,
      silent: false,
      heating: false,
    };
  }

  // ── Physics ─────────────────────────────────────────────────────────────────────────────

  powered(row: Row): boolean {
    return this.feeder.phases[row] && !this.rows[row].phaseBroken && !this.meterCut && !this.burnt && this.main.up && this.rows[row].up;
  }

  tick(dt: Seconds): void {
    // A short drops its switch the moment there is power behind it.
    if (this.main.short && this.main.up && this.feeder.live && !this.meterCut) this.main.up = false;
    for (const row of ROWS) {
      if (this.rows[row].short && this.powered(row)) this.rows[row].up = false;
    }

    for (const d of this.dockList()) {
      if (d.plugLoose) {
        if (this.r() < 0.35) d.plugTouching = !d.plugTouching;
      } else d.plugTouching = true;

      d.amps = this.current(d);
      const b = d.battery;
      if (b) {
        b.soc = Math.min(1, b.soc + (d.amps * dt) / (PACK_AH * 3600));
        const settle = 1 - Math.exp(-dt / 2400);
        if (b.heating) b.tempC = Math.min(95, b.tempC + (3 * dt) / 60);
        else b.tempC += (AMBIENT + 0.25 * d.amps + (b.locked ? 6 : 0) - b.tempC) * settle;
      }
      const rise = d.charger.covered ? 110 : 26;
      d.charger.tempC += (AMBIENT + (rise * d.amps) / FULL_AMPS - d.charger.tempC) * (1 - Math.exp(-dt / 420));
    }
  }

  private current(d: TwinDock): number {
    const { battery: b, charger: c } = d;
    if (!b || !this.powered(d.row) || !c.on || c.dead || c.hung || b.locked || b.heating || !d.plugTouching) return 0;
    if (b.soc >= 0.997) return 0;
    let a = FULL_AMPS * c.strength;
    if (b.soc > b.taperFrom) a *= Math.exp(-(b.soc - b.taperFrom) / 0.06);
    const v = this.feeder.volts;
    if (v < 150) return 0;
    if (v < 190) a *= 0.15 + (0.85 * (v - 150)) / 40;
    if (c.tempC > 68) a *= Math.min(1, Math.max(0.2, (88 - c.tempC) / 20));
    return a;
  }

  /** What the batteries transmit. They run on their own cells, so a power cut does not silence them. */
  samples(t: Seconds): BatterySample[] {
    const out: BatterySample[] = [];
    for (const d of this.dockList()) {
      const b = d.battery;
      if (!b || b.silent || this.r() < 0.01) continue;
      const amps = Math.max(0, d.amps + noise(this.r, d.amps > 0 ? 0.35 : 0.08));
      out.push({
        t,
        stationId: this.info.id,
        batteryId: b.id,
        dock: d.id,
        amps: Math.round(amps * 10) / 10,
        volts: Math.round((50 + 4 * b.soc + 0.08 * d.amps) * 10) / 10,
        soc: Math.round(b.soc * 1000) / 1000,
        tempC: Math.round((b.tempC + noise(this.r, 0.3)) * 10) / 10,
      });
    }
    return out;
  }

  // ── Swaps ───────────────────────────────────────────────────────────────────────────────

  ready(): TwinDock[] {
    return this.dockList()
      .filter((d) => d.battery && !d.battery.locked && !d.battery.heating && d.battery.soc >= READY)
      .sort((a, b) => b.battery!.soc - a.battery!.soc);
  }

  /**
   * One driver, two batteries. `fromHeld` is how many were kept for this driver.
   * Returns false when the driver leaves with nothing.
   */
  serve(fromHeld: number): boolean {
    const ready = this.ready();
    if (ready.length - (this.held - fromHeld) < 2) return false;
    this.held = Math.max(0, this.held - fromHeld);
    for (const d of ready.slice(0, 2)) d.battery = this.newBattery(between(this.r, 0.1, 0.28));
    return true;
  }

  // ── Things that break ───────────────────────────────────────────────────────────────────

  inject(f: Fault): void {
    switch (f.kind) {
      case 'main_trip':
        this.main.up = false;
        return;
      case 'supply_cut':
        this.meterCut = true;
        return;
      case 'unlisted':
        this.burnt = true;
        return;
      case 'wiring_fault':
        if (f.where === 'main') Object.assign(this.main, { short: true, up: false });
        else Object.assign(this.rows[f.where], { short: true, up: false });
        return;
      case 'row_trip':
        this.rows[f.row].up = false;
        return;
      case 'phase_loss':
        this.rows[f.row].phaseBroken = true;
        return;
    }
    const d = this.dock(f.dock);
    if (f.kind === 'charger_dead') d.charger.dead = true;
    if (f.kind === 'charger_hung') d.charger.hung = true;
    if (f.kind === 'charger_hot') d.charger.covered = true;
    if (f.kind === 'loose_plug') d.plugLoose = true;
    if (f.kind === 'battery_locked') d.battery!.locked = true;
    if (f.kind === 'tracker_silent') d.battery!.silent = true;
    if (f.kind === 'battery_hot') d.battery!.heating = true;
  }

  // ── Things people do ────────────────────────────────────────────────────────────────────

  resetMain(): void {
    this.main.up = true;
  }
  resetRow(row: Row): void {
    this.rows[row].up = true;
  }
  rechargeMeter(): void {
    this.meterCut = false;
  }
  restartCharger(id: DockId): void {
    const c = this.dock(id).charger;
    c.hung = false;
    c.on = true;
    c.tempC = Math.max(AMBIENT, c.tempC - 6);
  }
  /** Seats the plug. The charger is off for a moment, which is enough to free some stuck ones. */
  replug(id: DockId): void {
    const d = this.dock(id);
    d.plugLoose = false;
    if (this.r() < 0.5) d.charger.hung = false;
  }
  clearVents(id: DockId): void {
    const c = this.dock(id).charger;
    c.covered = false;
    c.hung = false;
    c.tempC = AMBIENT + 8;
  }
  exchange(a: DockId, b: DockId): void {
    const da = this.dock(a);
    const db = this.dock(b);
    [da.battery, db.battery] = [db.battery, da.battery];
    // Unplugging and plugging in again seats a loose plug most of the time, and restarts the charger.
    for (const d of [da, db]) {
      if (d.plugLoose && this.r() < 0.75) d.plugLoose = false;
      if (d.charger.hung && this.r() < 0.5) d.charger.hung = false;
    }
  }
  /** Take a battery out of use and put a low one in its place. */
  setAside(id: DockId): void {
    const d = this.dock(id);
    if (d.battery) this.quarantine.push(d.battery);
    d.battery = this.newBattery(between(this.r, 0.1, 0.25));
  }

  /** Swap in the emptiest battery at the station, so that the charger has something to do. */
  putLow(id: DockId): void {
    const lowest = this.dockList()
      .filter((d) => d.id !== id && d.battery && !d.battery.locked && !d.battery.silent)
      .sort((a, b) => a.battery!.soc - b.battery!.soc)[0];
    if (lowest) this.exchange(id, lowest.id);
  }

  // ── Technician work ─────────────────────────────────────────────────────────────────────

  repairWiring(): void {
    this.burnt = false;
    this.main.short = false;
    for (const row of ROWS) this.rows[row].short = false;
    this.main.up = true;
    for (const row of ROWS) this.rows[row].up = true;
  }
  replaceCharger(id: DockId): void {
    const d = this.dock(id);
    d.charger = { on: true, dead: false, hung: false, covered: false, tempC: AMBIENT, strength: between(this.r, 0.97, 1.03) };
  }
  replacePlug(id: DockId): void {
    this.dock(id).plugLoose = false;
  }
  replaceTracker(id: DockId): void {
    const b = this.dock(id).battery;
    if (b) b.silent = false;
  }
  phaseBack(row: Row): void {
    this.rows[row].phaseBroken = false;
  }

  /** Can this charger do its job right now? Used only for scoring, never by the agent. */
  dockWorks(id: DockId): boolean {
    const d = this.dock(id);
    return (
      this.powered(d.row) && this.feeder.volts >= 190 && d.charger.on && !d.charger.dead && !d.charger.hung &&
      !d.charger.covered && !d.plugLoose && !(d.battery?.locked ?? false)
    );
  }
}
