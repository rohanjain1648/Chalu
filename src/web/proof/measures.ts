import type { Results, Scenario } from '../../eval/report.ts';
import { decimal, duration, rupees, whole } from '../shared/format.ts';

/** Chalu minus another policy on the same days, for the measures where that can be said exactly. */
export type Difference = Results['versus'][string];

export interface Shown {
  value: number;
  /** The 95% interval. */
  low?: number;
  high?: number;
  /** Two kinds that add up to the value, such as special trips and planned stops. */
  split?: readonly [number, number];
}

export interface Measure {
  title: string;
  /** What the reader needs to know to read this column. */
  note?: string;
  of: (s: Scenario) => Shown;
  print: (x: number) => string;
  /** Instead of the printed value, for counts. */
  text?: (s: Scenario) => string;
  /** Instead of the interval. */
  detail?: (s: Scenario) => string;
  paired?: keyof Difference;
}

export const STATION: Measure = { title: 'Whole station back, median', of: (s) => s.back.station, print: duration };
export const ROW: Measure = { title: 'Row of 8 chargers back, median', of: (s) => s.back.row, print: duration };
export const DOCK: Measure = { title: 'Single charger back, median', of: (s) => s.back.dock, print: duration };
export const HOURS: Measure = { title: 'Charger-hours lost a day', of: (s) => s.chargerHours, print: whole, paired: 'chargerHours' };
export const VISITS: Measure = {
  title: 'Technician visits a day',
  note: 'Dark: special trips',
  of: (s) => ({ value: s.trips.value + s.stops.value, split: [s.trips.value, s.stops.value] }),
  detail: (s) => `${decimal(s.trips.value)} special trips`,
  print: decimal, paired: 'visits',
};
export const QUESTIONS: Measure = { title: 'Questions to partners a day', of: (s) => s.questions, print: whole };
export const DRIVERS: Measure = { title: 'Extra drivers turned away a day', of: (s) => s.turnedAway, print: decimal, paired: 'turnedAway' };
export const COST: Measure = { title: 'Cost a day', of: (s) => s.rupees, print: rupees, paired: 'rupees' };
export const TRIPS: Measure = { title: 'Special technician trips a day', of: (s) => s.trips, print: decimal };
export const STOPS: Measure = { title: 'Stops on planned rounds a day', of: (s) => s.stops, print: decimal };
export const HANDED: Measure = { title: 'Cases a person had to take over, a day', of: (s) => s.handedOver, print: decimal };
export const NOTICED: Measure = { title: 'Fault noticed after, median', of: (s) => ({ value: s.noticed }), print: duration };
export const WASTED: Measure = { title: 'Visits with nothing to repair, a day', of: (s) => s.wasted, print: decimal };
const counted = (title: string, count: (s: Scenario) => readonly [part: number, of: number] | string): Measure => ({
  title,
  of: (s) => {
    const n = count(s);
    return { value: typeof n === 'string' || !n[1] ? 0 : n[0] / n[1] };
  },
  text: (s) => {
    const n = count(s);
    return typeof n === 'string' ? n : `${whole(n[0])} of ${whole(n[1])}`;
  },
  print: String,
});
export const EARLY = counted('Closed while still broken', (s) => [s.falseClosures, s.closures]);
export const ALARMS = counted('Opened when nothing was wrong', (s) => (s.id === 'desk' ? 'not measured' : [s.falseAlarms, s.closures + s.falseAlarms]));
export const NAMED = counted('Named a fault that was really there', (s) => (s.named.of ? [s.named.right, s.named.of] : 'not measured'));
export const SERVED = counted('Moved drivers who got a battery', (s) => (s.moved ? [s.movedServed, s.moved] : 'none moved'));
export const UNSAFE: Measure = { title: 'Safety rules broken', of: (s) => ({ value: s.unsafe }), print: whole };
