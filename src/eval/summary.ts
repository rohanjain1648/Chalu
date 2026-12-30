import { CONFIG } from '../core/config.ts';
import type { Scope } from '../core/types.ts';
import type { FaultScore, RunScore } from './play.ts';
import { interval, median, sum } from './stats.ts';
import { OUTSIDE } from '../core/twin/storm.ts';

/** A measured value with its 95% interval. */
export interface Estimate {
  value: number;
  low: number;
  high: number;
}

export interface Summary {
  /** Faults that someone other than the power company can end. All times are about these. */
  faults: number;
  /** Middle value, in minutes, from the moment something broke until it worked again. */
  back: Record<Scope, Estimate>;
  /** Share of faults that were over after so many minutes. */
  over: { minutes: number; share: number }[];
  /** Middle value, in minutes, until somebody or something knew about the fault. */
  noticed: number;

  // Per day, for all 15 stations together.
  chargerHours: Estimate;
  /** Drivers who left without a battery, on top of those who would have on a day without faults. */
  turnedAway: Estimate;
  trips: Estimate;
  stops: Estimate;
  /** Visits where the technician found nothing to repair. */
  wasted: Estimate;
  questions: Estimate;
  handedOver: Estimate;
  /** The day's cost by the agent's own price list. */
  rupees: Estimate;

  // Over all days.
  moved: number;
  movedServed: number;
  closures: number;
  falseClosures: number;
  falseAlarms: number;
  unsafe: number;
  named: { right: number; of: number };
}

const AFTER = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1080];

/** What a day cost, by the agent's own price list. `extra`: drivers turned away because of faults. */
export function rupeesOf(d: RunScore, extra: number): number {
  const { money } = CONFIG;
  return (
    d.trips * money.technicianNow + d.stops * money.technicianPlanned + d.handedOver * money.humanTakesOver +
    d.questions * money.partnerInterrupted + d.partnerMinutes * money.partnerMinute + extra * (money.revenuePerSwap + money.driverWastedVisit)
  );
}

/** `calm`: the same days with nothing broken, to know who would have left without a battery anyway. */
export function summarise(days: readonly RunScore[], calm: readonly RunScore[]): Summary {
  const leftAnyway = new Map(calm.map((d) => [d.seed, d.turnedAway]));
  const ours = (d: RunScore): FaultScore[] => d.faults.filter((f) => !OUTSIDE.includes(f.kind));
  const all = days.flatMap(ours);

  const perDay = (measure: (d: RunScore) => number) => interval(days, (some) => sum(some.map(measure)) / some.length);
  const total = (measure: (d: RunScore) => number) => sum(days.map(measure));
  const back = (scope: Scope) => interval(days, (some) => median(some.flatMap((d) => ours(d).filter((f) => f.scope === scope).map((f) => f.minutes))));
  const turnedAway = (d: RunScore) => d.turnedAway - leftAnyway.get(d.seed)!;

  return {
    faults: all.length,
    back: { station: back('station'), row: back('row'), dock: back('dock') },
    over: AFTER.map((minutes) => ({ minutes, share: all.filter((f) => f.fixed && f.minutes <= minutes).length / all.length })),
    noticed: median(all.flatMap((f) => f.noticed ?? [])),
    chargerHours: perDay((d) => d.chargerHours),
    turnedAway: perDay(turnedAway),
    trips: perDay((d) => d.trips),
    stops: perDay((d) => d.stops),
    wasted: perDay((d) => d.wasted),
    questions: perDay((d) => d.questions),
    handedOver: perDay((d) => d.handedOver),
    rupees: perDay((d) => rupeesOf(d, turnedAway(d))),
    moved: total((d) => d.moved),
    movedServed: total((d) => d.movedServed),
    closures: total((d) => d.closures),
    falseClosures: total((d) => d.falseClosures),
    falseAlarms: total((d) => d.falseAlarms),
    unsafe: total((d) => d.unsafe),
    named: { right: total((d) => d.named.right), of: total((d) => d.named.of) },
  };
}

/** Difference per day between two policies on the same days, which is more exact than comparing two averages. */
export function difference(a: readonly RunScore[], b: readonly RunScore[], measure: (d: RunScore) => number): Estimate {
  const other = new Map(b.map((d) => [d.seed, d]));
  const gaps = a.map((d) => measure(d) - measure(other.get(d.seed)!));
  return interval(gaps, (some) => sum(some) / some.length);
}
