import { CAUSES } from '../catalog/causes.ts';
import { STEPS } from '../catalog/steps.ts';
import type { Problem } from '../sense/findings.ts';
import type { Move, PlanId } from '../think/planner.ts';
import type { CauseId, CheckId, EvidenceVar } from '../types.ts';

/** Plain English for the operations screen. What partners and drivers read is in language/phrases.ts. */

const REPAIR = {
  recovers: (done: string) => `${done} brought the current back.`,
  no_change: (done: string) => `${done} changed nothing.`,
  trips_again: (done: string) => `${done} did not last: the switch dropped again.`,
};
const repair = (done: string, ...outcomes: (keyof typeof REPAIR)[]) => Object.fromEntries(outcomes.map((o) => [o, REPAIR[o](done)]));

const CLUES: Record<Exclude<EvidenceVar, 'technician'>, Record<string, string>> = {
  pattern: {
    all_dead: 'Every charger stopped.',
    all_weak: 'Every charger is slow.',
    row_dead: 'One whole row stopped, the others did not.',
    dock_dead: 'One charger gives no current.',
    dock_flicker: 'The current on one charger comes and goes.',
    dock_weak: 'One charger gives too little current.',
    dock_silent: 'One battery has stopped reporting.',
    mixed: 'Several chargers stopped, in no clear pattern.',
  },
  neighbours: {
    dead: 'Other stations on this supply line are dark too.',
    phase_dead: 'Other stations on this supply line have lost a row too.',
    weak: 'Other stations on this supply line are slow too.',
    fine: 'Other stations on this supply line have power.',
  },
  history: {
    battery_failed_before: 'This battery also failed on another charger.',
    dock_failed_before: 'Another battery also failed on this charger.',
    clean: 'Neither the battery nor the charger has failed before.',
  },
  pack_temp: { hot: 'The battery is warmer than it should be.', normal: 'The battery is not too warm.' },
  how_many: {
    all: 'The partner sees every charger off.',
    row: 'The partner sees one whole row off.',
    one: 'The partner sees only one charger off.',
    none: 'The partner sees every charger lit.',
  },
  lights: { on: 'The shop lights work.', dim: 'The shop lights are dim.', off: 'The shop lights are off.' },
  meter: {
    normal: 'The meter shows normal numbers.',
    cut: 'The meter says low balance or disconnected.',
    blank: 'The meter screen is blank.',
  },
  main_switch: { up: 'The main switch is up.', down: 'The main switch is down.' },
  row_switch: { up: 'The row switch is up.', down: 'The row switch is down.' },
  charger_light: {
    on: 'The light on the charger is green or yellow.',
    red: 'The light on the charger is red.',
    off: 'The charger has no light.',
  },
  vents: { clear: 'The charger is uncovered and its fan runs.', blocked: 'The charger is covered or its fan has stopped.' },
  swap_test: {
    battery_bad: 'The fault moved with the battery.',
    charger_bad: 'The fault stayed with the charger.',
    both_fine: 'Both chargers work since the exchange.',
    unclear: 'The exchange of batteries did not settle it.',
  },
  replug: repair('Seating the plug', 'recovers', 'no_change'),
  restart_charger: repair('Restarting the charger', 'recovers', 'no_change'),
  clear_vents: repair('Letting the charger cool', 'recovers', 'no_change'),
  reset_main: repair('Resetting the main switch', 'recovers', 'trips_again', 'no_change'),
  reset_row: repair('Resetting the row switch', 'recovers', 'trips_again', 'no_change'),
};

export function clueText(v: EvidenceVar, outcome: string): string {
  if (v !== 'technician') return CLUES[v][outcome] ?? 'Something we have no words for.';
  return outcome === 'nothing' ? 'The technician found nothing wrong.' : `The technician found it: ${lower(CAUSES[outcome as CauseId].name)}.`;
}

const STEP_MOVES: Record<CheckId, string> = {
  how_many: 'Ask how many chargers are off',
  lights: 'Ask about the shop lights',
  meter: 'Ask what the meter shows',
  main_switch: 'Ask if the main switch is up',
  row_switch: 'Ask if the row switch is up',
  charger_light: 'Ask the colour of its light',
  vents: 'Ask if the charger is covered',
  swap_test: 'Exchange two batteries',
  replug: 'Push the plug in again',
  restart_charger: 'Restart the charger',
  clear_vents: 'Uncover it and let it cool',
  reset_main: 'Reset the main switch, once',
  reset_row: 'Reset the row switch, once',
};
const PLAN_MOVES: Record<PlanId, string> = {
  tech_now: 'Send a technician now',
  tech_planned: 'Put it on the next round',
  wait_power: 'Wait for the power company',
  recharge_meter: 'Have the meter paid',
  set_aside: 'Set the battery aside',
  no_fault: 'Treat it as a quiet battery',
  human: 'Hand over to a person',
};
export const moveName = (m: Move): string => {
  if (m.kind === 'plan') return PLAN_MOVES[m.plan];
  return m.again ? `${STEP_MOVES[m.step]}, a second time` : STEP_MOVES[m.step];
};

/** The same facts the partner gets, for somebody who is not at the station. */
export function problemName(p: Problem): string {
  switch (p.pattern) {
    case 'all_dead':
      return 'No charger is getting power';
    case 'all_weak':
      return 'All chargers are running slowly';
    case 'mixed':
      return 'Several chargers have stopped';
    case 'row_dead':
      return `Every charger in row ${p.row} has stopped`;
    case 'dock_dead':
      return `Charger ${p.dock} gives no current`;
    case 'dock_flicker':
      return `The current on ${p.dock} keeps dropping out`;
    case 'dock_weak':
      return `Charger ${p.dock} is charging slowly`;
    case 'dock_silent':
      return `The battery on ${p.dock} has stopped reporting`;
  }
}

export const lower = (s: string): string => s[0]!.toLowerCase() + s.slice(1);
export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
/** "R1, R4 and B2" */
export const listed = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export function howLong(minutes: number): string {
  if (minutes < 1) return 'less than a minute';
  if (minutes < 90) return many(Math.round(minutes), 'minute');
  return many(Math.round(minutes / 60), 'hour');
}

/** What the partner answered, in the words of the button. */
export function answerText(step: keyof typeof STEPS, outcome: string): string {
  return STEPS[step].answers.find((a) => a.outcome === outcome)?.label.en ?? outcome;
}
