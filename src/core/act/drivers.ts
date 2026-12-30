import { CONFIG } from '../config.ts';
import type { DockId, InboundDriver, Point, StockView } from '../types.ts';

export interface NearbyStation extends Point {
  id: string;
  name: string;
  /** Batteries it can give away without letting its own drivers down. */
  spare: number;
}

export interface DriverMove {
  driverId: string;
  driverName: string;
  to: string;
  toName: string;
  km: number;
}

export interface MovesInput {
  inbound: readonly InboundDriver[];
  stock: StockView;
  /** Chargers that are out of action. */
  affected: readonly DockId[];
  /** Expected minutes until they work again. */
  backIn: number;
  /** Asked only when somebody has to be moved, because it means looking at every station around. */
  nearby: () => readonly NearbyStation[];
}

const ROADS_ARE_LONGER = 1.3;
export const roadKm = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y) * ROADS_ARE_LONGER;

/** Minutes until a battery at this charge level is ready to hand out. */
export function minutesToReady(soc: number): number {
  const { readySoc, minutesToReady: full } = CONFIG.charging;
  return (Math.max(0, readySoc - soc) / (readySoc - 0.2)) * full;
}

/**
 * Walks through the drivers in the order they will arrive. Whoever will find two batteries
 * here is left alone. Whoever will not is sent to the nearest station that has some to spare
 * and that their own battery can reach.
 */
export function planMoves(input: MovesInput): { moves: DriverMove[]; stranded: InboundDriver[] } {
  const { batteriesPerSwap, rangeSafety } = CONFIG.drivers;
  const out = new Set(input.affected);
  const readyAt = input.stock.charging.map((c) => minutesToReady(c.soc) + (out.has(c.dock) ? input.backIn : 0));
  let nearby: NearbyStation[] | null = null;

  const moves: DriverMove[] = [];
  const stranded: InboundDriver[] = [];
  let used = 0;
  for (const d of [...input.inbound].sort((a, b) => a.etaMin - b.etaMin)) {
    const onHand = input.stock.ready - input.stock.held + readyAt.filter((m) => m <= d.etaMin).length - used;
    if (onHand >= batteriesPerSwap) {
      used += batteriesPerSwap;
      continue;
    }
    nearby ??= input.nearby().map((s) => ({ ...s }));
    const best = nearby
      .map((s) => ({ s, km: roadKm(d, s) }))
      .filter(({ s, km }) => s.spare >= batteriesPerSwap && km <= d.rangeKm * rangeSafety)
      .sort((a, b) => a.km - b.km)[0];
    if (!best) {
      stranded.push(d);
      continue;
    }
    best.s.spare -= batteriesPerSwap;
    moves.push({ driverId: d.id, driverName: d.name, to: best.s.id, toName: best.s.name, km: best.km });
  }
  return { moves, stranded };
}
