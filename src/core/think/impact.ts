import { CONFIG } from '../config.ts';
import type { DockId, Seconds, StockView } from '../types.ts';

/**
 * Share of a day's drivers in each hour. Assumed: drivers change batteries after the morning
 * run and again before the evening one. A rollout would use each station's own history.
 */
const BY_HOUR = [2, 1, 1, 1, 3, 7, 13, 25, 38, 50, 62, 78, 90, 88, 76, 64, 66, 78, 86, 76, 54, 32, 14, 5];
const DAY = BY_HOUR.reduce((a, b) => a + b, 0);

/** Drivers expected per minute at this time of day. */
export function driversPerMinute(demandPerDay: number, t: Seconds): number {
  const h = (((t / 3600) % 24) + 24) % 24;
  const i = Math.floor(h);
  const here = BY_HOUR[i]!;
  const next = BY_HOUR[(i + 1) % 24]!;
  return (demandPerDay * (here + (next - here) * (h - i))) / DAY / 60;
}

export interface ImpactInput {
  now: Seconds;
  stock: StockView;
  /** Chargers that are out of action. */
  affected: readonly DockId[];
  demandPerDay: number;
}

export interface Impact {
  /** Rupees lost if the affected chargers stay out for this many more minutes. */
  loss: (minutes: number) => number;
  /** Drivers who find no battery because of it. */
  turnedAway: (minutes: number) => number;
  /** Minutes until the charged stock is gone if nothing is done. Null if it lasts. */
  readonly emptyIn: number | null;
}

const STEP = 5;
const AFTERMATH = CONFIG.timing.aftermathMin;
/** Up to a day, because a planned visit may only be possible tomorrow. */
const DURATIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1080, 1440];
const RETURNED_SOC = 0.2;

export function impactOf(input: ImpactInput): Impact {
  // Each length of stoppage is worked out only when somebody asks about it, shortest first.
  const away = [0];
  let normal: number[] = [];
  const awayAfter = (i: number): number => {
    while (away.length <= i) {
      const down = DURATIONS[away.length]!;
      const until = (down + AFTERMATH) / STEP;
      if (normal.length < until) normal = simulate(input, 0, (down <= 240 ? 240 : DURATIONS.at(-1)!) + AFTERMATH).away;
      const extra = simulate(input, down, down + AFTERMATH).away[until - 1]! - normal[until - 1]!;
      // The model is coarse. A longer stoppage must never look better than a shorter one.
      away.push(Math.max(extra, away.at(-1)!));
    }
    return away[i]!;
  };

  const turnedAway = (minutes: number): number => {
    if (minutes <= 0) return 0;
    const i = DURATIONS.findIndex((d) => d >= minutes);
    if (i < 0) return awayAfter(DURATIONS.length - 1);
    const [d0, d1] = [DURATIONS[i - 1]!, DURATIONS[i]!];
    return awayAfter(i - 1) + ((awayAfter(i) - awayAfter(i - 1)) * (minutes - d0)) / (d1 - d0);
  };
  const perDriver = CONFIG.money.revenuePerSwap + CONFIG.money.driverWastedVisit;
  return {
    turnedAway,
    loss: (minutes) => turnedAway(minutes) * perDriver,
    get emptyIn() {
      return simulate(input, 720, 720).emptyAt;
    },
  };
}

/** Expected flow of batteries in five-minute steps: charge, then serve. */
function simulate(input: ImpactInput, down: number, minutes: number): { away: number[]; emptyAt: number | null } {
  const { stock, affected, demandPerDay, now } = input;
  const { minutesToReady, readySoc } = CONFIG.charging;
  const { batteriesPerSwap } = CONFIG.drivers;
  const out = new Set(affected);
  const total = stock.ready + stock.charging.length;
  const shareOut = total ? Math.min(1, out.size / total) : 0;
  const minutesLeft = (soc: number) => (Math.max(0, readySoc - soc) / (readySoc - RETURNED_SOC)) * minutesToReady;

  let ready = stock.ready;
  let packets = stock.charging.map((c) => ({ left: minutesLeft(c.soc), amount: 1, out: out.has(c.dock) }));
  let turned = 0;
  let emptyAt: number | null = null;
  const away: number[] = [];

  for (let t = 0; t < minutes; t += STEP) {
    for (const p of packets) if (!p.out || t >= down) p.left -= STEP;
    for (const p of packets) if (p.left <= 0) ready += p.amount;
    packets = packets.filter((p) => p.left > 0);

    const coming = driversPerMinute(demandPerDay, now + t * 60) * STEP;
    const served = Math.min(coming, Math.max(0, ready - stock.held) / batteriesPerSwap);
    if (served < coming && emptyAt === null) emptyAt = t;
    turned += coming - served;
    away.push(turned);

    const back = served * batteriesPerSwap;
    ready -= back;
    if (back > 0) {
      if (shareOut > 0) packets.push({ left: minutesToReady, amount: back * shareOut, out: true });
      if (shareOut < 1) packets.push({ left: minutesToReady, amount: back * (1 - shareOut), out: false });
    }
  }
  return { away, emptyAt };
}
