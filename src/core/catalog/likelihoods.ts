import type { CauseId, EvidenceVar, Scope } from '../types.ts';
import { CAUSE_IDS } from './causes.ts';

/**
 * How likely each observation is, if a given cause is the real one. Whole percentages, so a
 * field engineer can read and correct them. Every row must add up to 100 (tested).
 *
 * `usual` applies to every cause without its own row. A key such as `wiring_fault@row`
 * applies only when that scope is affected.
 */
type RowKey = CauseId | `${CauseId}@${Scope}`;
interface Table {
  outcomes: readonly string[];
  usual?: readonly number[];
  rows: Partial<Record<RowKey, readonly number[]>>;
}

const FINDINGS = [...CAUSE_IDS, 'nothing'] as const;

export const LIKELIHOOD: Record<EvidenceVar, Table> = {
  // ── What the batteries show, without asking anyone ────────────────────────────────────
  pattern: {
    outcomes: ['all_dead', 'all_weak', 'row_dead', 'dock_dead', 'dock_flicker', 'dock_weak', 'dock_silent', 'mixed'],
    rows: {
      grid_outage: [95, 1, 1, 1, 0, 0, 1, 1],
      supply_cut: [96, 0, 1, 1, 0, 0, 1, 1],
      low_voltage: [6, 84, 1, 1, 2, 3, 0, 3],
      phase_loss: [1, 1, 92, 2, 0, 0, 0, 4],
      main_trip: [96, 0, 1, 1, 0, 0, 1, 1],
      row_trip: [1, 0, 94, 2, 0, 0, 0, 3],
      wiring_fault: [35, 0, 58, 2, 1, 0, 0, 4],
      charger_dead: [0, 0, 1, 92, 2, 1, 1, 3],
      charger_hung: [1, 0, 1, 90, 3, 1, 1, 3],
      charger_hot: [0, 1, 0, 14, 20, 61, 0, 4],
      loose_plug: [0, 0, 0, 24, 68, 5, 0, 3],
      battery_locked: [0, 0, 0, 94, 2, 1, 1, 2],
      tracker_silent: [0, 0, 0, 1, 0, 0, 96, 3],
      // A fault we have no name for can look like anything, within the size it has.
      'other@station': [55, 20, 0, 0, 0, 0, 0, 25],
      'other@row': [0, 0, 85, 0, 0, 0, 0, 15],
      other: [0, 0, 0, 45, 20, 25, 8, 2],
    },
  },
  neighbours: {
    outcomes: ['dead', 'phase_dead', 'weak', 'fine'],
    usual: [2, 1, 2, 95],
    rows: {
      grid_outage: [92, 1, 2, 5],
      low_voltage: [2, 1, 78, 19],
      phase_loss: [2, 74, 3, 21],
      other: [4, 2, 4, 90],
    },
  },
  history: {
    outcomes: ['battery_failed_before', 'dock_failed_before', 'clean'],
    usual: [2, 3, 95],
    rows: {
      charger_dead: [2, 22, 76],
      charger_hung: [2, 12, 86],
      charger_hot: [2, 30, 68],
      loose_plug: [2, 25, 73],
      battery_locked: [26, 2, 72],
      other: [8, 8, 84],
    },
  },
  pack_temp: {
    outcomes: ['hot', 'normal'],
    usual: [2, 98],
    rows: { battery_locked: [28, 72], charger_hot: [6, 94], loose_plug: [5, 95], other: [10, 90] },
  },

  // ── What the partner can see. About one answer in fifteen is wrong ─────────────────────
  how_many: {
    outcomes: ['all', 'row', 'one', 'none'],
    usual: [2, 2, 48, 48],
    rows: {
      grid_outage: [94, 3, 1, 2],
      supply_cut: [94, 3, 1, 2],
      main_trip: [94, 3, 1, 2],
      'wiring_fault@station': [94, 3, 1, 2],
      low_voltage: [8, 4, 4, 84],
      phase_loss: [3, 92, 3, 2],
      row_trip: [3, 92, 3, 2],
      'wiring_fault@row': [3, 92, 3, 2],
      'other@station': [80, 8, 4, 8],
      'other@row': [5, 85, 5, 5],
    },
  },
  lights: {
    outcomes: ['on', 'dim', 'off'],
    usual: [93, 3, 4],
    rows: {
      grid_outage: [5, 2, 93],
      supply_cut: [6, 2, 92],
      low_voltage: [26, 69, 5],
      phase_loss: [70, 8, 22],
      wiring_fault: [84, 6, 10],
      other: [80, 8, 12],
    },
  },
  meter: {
    outcomes: ['normal', 'cut', 'blank'],
    usual: [93, 3, 4],
    rows: {
      grid_outage: [8, 4, 88],
      supply_cut: [5, 90, 5],
      low_voltage: [90, 4, 6],
      phase_loss: [72, 12, 16],
      other: [80, 8, 12],
    },
  },
  main_switch: {
    outcomes: ['up', 'down'],
    usual: [95, 5],
    rows: { main_trip: [7, 93], 'wiring_fault@station': [6, 94], other: [85, 15] },
  },
  row_switch: {
    outcomes: ['up', 'down'],
    usual: [95, 5],
    rows: { row_trip: [6, 94], 'wiring_fault@row': [6, 94], other: [85, 15] },
  },
  charger_light: {
    outcomes: ['on', 'red', 'off'],
    usual: [20, 10, 70],
    rows: {
      charger_dead: [5, 25, 70],
      charger_hung: [6, 76, 18],
      charger_hot: [35, 58, 7],
      loose_plug: [78, 14, 8],
      battery_locked: [58, 34, 8],
      tracker_silent: [95, 3, 2],
      other: [34, 33, 33],
    },
  },
  vents: {
    outcomes: ['clear', 'blocked'],
    usual: [88, 12],
    rows: { charger_hot: [16, 84], other: [75, 25] },
  },

  // ── What the partner can do. The result is read from battery current, not from words ───
  swap_test: {
    outcomes: ['battery_bad', 'charger_bad', 'both_fine', 'unclear'],
    usual: [5, 60, 15, 20],
    rows: {
      charger_dead: [2, 91, 3, 4],
      charger_hung: [2, 49, 45, 4],
      charger_hot: [2, 50, 44, 4],
      loose_plug: [3, 22, 71, 4],
      battery_locked: [91, 2, 3, 4],
      tracker_silent: [12, 2, 6, 80],
      other: [24, 26, 25, 25],
    },
  },
  replug: {
    outcomes: ['recovers', 'no_change'],
    usual: [2, 98],
    rows: {
      loose_plug: [88, 12],
      // Off and on again, but not for long. Some chargers need the full half minute.
      charger_hung: [50, 50],
      charger_hot: [10, 90],
      battery_locked: [4, 96],
      tracker_silent: [5, 95],
      other: [15, 85],
    },
  },
  restart_charger: {
    outcomes: ['recovers', 'no_change'],
    usual: [2, 98],
    rows: {
      charger_hung: [90, 10],
      charger_hot: [30, 70],
      loose_plug: [9, 91],
      charger_dead: [3, 97],
      battery_locked: [7, 93],
      other: [15, 85],
    },
  },
  clear_vents: {
    outcomes: ['recovers', 'no_change'],
    usual: [2, 98],
    rows: {
      charger_hot: [78, 22],
      charger_hung: [35, 65],
      loose_plug: [8, 92],
      battery_locked: [5, 95],
      other: [15, 85],
    },
  },
  reset_main: {
    outcomes: ['recovers', 'trips_again', 'no_change'],
    usual: [2, 2, 96],
    rows: { main_trip: [91, 5, 4], 'wiring_fault@station': [5, 88, 7], other: [20, 20, 60] },
  },
  reset_row: {
    outcomes: ['recovers', 'trips_again', 'no_change'],
    usual: [2, 2, 96],
    rows: { row_trip: [91, 5, 4], 'wiring_fault@row': [5, 88, 7], other: [20, 20, 60] },
  },

  // ── What a technician on site reports. Nearly always right, never treated as certain ───
  technician: {
    outcomes: FINDINGS,
    rows: Object.fromEntries(CAUSE_IDS.map((c) => [c, FINDINGS.map((x) => (x === c ? 86 : 1))])),
  },
};

/** Added to every cell so that no single answer can rule a cause out for good. */
const FLOOR = 0.004;

export function outcomesOf(v: EvidenceVar): readonly string[] {
  return LIKELIHOOD[v].outcomes;
}

export function percentages(v: EvidenceVar, cause: CauseId, scope?: Scope): readonly number[] {
  const { rows, usual } = LIKELIHOOD[v];
  const row = (scope && rows[`${cause}@${scope}`]) ?? rows[cause] ?? usual;
  if (!row) throw new Error(`No likelihood row for ${v} given ${cause}`);
  return row;
}

/** P(outcome | cause). An outcome the table does not know carries no information. */
export function likelihood(v: EvidenceVar, outcome: string, cause: CauseId, scope?: Scope): number {
  const { outcomes } = LIKELIHOOD[v];
  const i = outcomes.indexOf(outcome);
  if (i < 0) return 1;
  const p = percentages(v, cause, scope)[i]! / 100;
  return (p + FLOOR) / (1 + FLOOR * outcomes.length);
}
