import type { Question } from '../case/types.ts';
import { STEPS } from '../catalog/steps.ts';
import type { StepTarget } from '../catalog/steps.ts';
import { ROWS, type CheckId, type StepId } from '../types.ts';
import { pick, type Rng } from './rng.ts';
import type { StationTwin } from './station.ts';

/** Ways to behave at the other end of the phone. `me`: a person is playing the partner. */
export type PartnerAs = 'helpful' | 'mistaken' | 'bluffing' | 'silent' | 'me';

export interface Partner {
  /** `human`: someone is playing the partner, so the simulated one stays quiet. */
  mode: 'auto' | 'human';
  /** Never answers. */
  absent: boolean;
  /** Says "done" without doing anything. */
  bluffs: boolean;
  /** Chance of reporting something other than what is there. */
  mistakes: number;
}

const HELPFUL: Partner = { mode: 'auto', absent: false, bluffs: false, mistakes: 0 };
export const PARTNERS: Record<PartnerAs, Partner> = {
  helpful: HELPFUL,
  mistaken: { ...HELPFUL, mistakes: 0.35 },
  bluffing: { ...HELPFUL, bluffs: true },
  silent: { ...HELPFUL, absent: true },
  me: { ...HELPFUL, mode: 'human' },
};
export function behaviourOf(p: Partner): PartnerAs {
  if (p.mode === 'human') return 'me';
  if (p.absent) return 'silent';
  if (p.bluffs) return 'bluffing';
  return p.mistakes > 0.1 ? 'mistaken' : 'helpful';
}

/** What someone standing at the station would honestly see. */
export function look(s: StationTwin, step: CheckId, target: StepTarget, r: Rng): string {
  switch (step) {
    case 'how_many': {
      const dark = ROWS.filter((row) => !s.powered(row)).length;
      if (dark) return dark === ROWS.length ? 'all' : 'row';
      return s.dockList().some((d) => d.charger.dead || !d.charger.on) ? 'one' : 'none';
    }
    case 'lights':
      // The shop is on the red phase and does not pass through the charging panel.
      if (!s.feeder.phases.R || s.rows.R.phaseBroken || s.meterCut) return 'off';
      return s.feeder.volts < 190 ? 'dim' : 'on';
    case 'meter':
      if (s.meterCut) return 'cut';
      return s.feeder.live ? 'normal' : 'blank';
    case 'main_switch':
      return s.main.up ? 'up' : 'down';
    case 'row_switch':
      return s.rows[target.row!].up ? 'up' : 'down';
    case 'charger_light': {
      const d = s.docks[target.dock!]!;
      if (!s.powered(d.row)) return 'off';
      if (d.charger.dead) return r() < 0.75 ? 'off' : 'red';
      if (d.charger.hung) return 'red';
      if (d.charger.tempC > 68) return r() < 0.6 ? 'red' : 'on';
      return d.battery?.locked && r() < 0.35 ? 'red' : 'on';
    }
    case 'vents':
      return s.docks[target.dock!]!.charger.covered ? 'blocked' : 'clear';
    default:
      throw new Error(`${step} is something to do, not to look at`);
  }
}

/** Is there anything here that people should run from? */
export const seesDanger = (s: StationTwin): boolean => s.smoke || s.dockList().some((d) => (d.battery?.tempC ?? 0) >= 60);

/** Carries out a step on the real equipment. */
export function act(s: StationTwin, step: StepId, t: StepTarget): void {
  switch (step) {
    case 'swap_test':
      return s.exchange(t.dock!, t.donor!);
    case 'replug':
      return s.replug(t.dock!);
    case 'restart_charger':
      return s.restartCharger(t.dock!);
    case 'clear_vents':
      return s.clearVents(t.dock!);
    case 'reset_main':
      return s.resetMain();
    case 'reset_row':
      return s.resetRow(t.row!);
    case 'set_aside':
      return s.setAside(t.dock!);
    case 'low_battery':
      return s.putLow(t.dock!);
    default: // looking changes nothing, and a recharged meter comes back later (see World)
  }
}

/** The way partners actually write. The agent has to cope with all of it. */
const WORDS: Partial<Record<string, readonly string[]>> = {
  'safety:clear': ['nahi sab theek hai', 'नहीं, सब ठीक है', 'no everything is normal', 'koi dhuan nahi hai, sab normal'],
  'safety:danger': ['haan dhuan aa raha hai', 'बैटरी फूल गई है और गरम है', 'yes there is smoke'],
  'how_many:all': ['sab band hai', 'सब बंद हैं', 'all of them are off'],
  'how_many:row': ['poori ek line band hai', 'एक लाइन बंद है', 'one whole row'],
  'how_many:one': ['sirf ek band hai', 'सिर्फ़ एक', 'only one'],
  'how_many:none': ['koi nahi, sab jal rahi hai', 'सब जल रही हैं', 'none, all are on'],
  'lights:on': ['haan light aa rahi hai', 'लाइट पंखा सब चल रहा है', 'yes light and fan are working'],
  'lights:dim': ['light bahut dheemi hai', 'लाइट धीमी जल रही है', 'lights are dim'],
  'lights:off': ['light nahi hai', 'बत्ती गुल है', 'nahi, sab band hai', 'no power in the shop'],
  'meter:normal': ['meter me number aa rahe hai', 'मीटर ठीक चल रहा है', 'meter is normal'],
  'meter:cut': ['balance khatam likha hai', 'मीटर में कनेक्शन कटा दिखा रहा है', 'it says low balance'],
  'meter:blank': ['meter band hai kuch nahi dikh raha', 'स्क्रीन बंद है', 'meter screen is blank'],
  'main_switch:up': ['upar hai', 'ऊपर है', 'it is up'],
  'main_switch:down': ['neeche gira hua hai', 'नीचे है', 'switch is down', 'gir gaya hai'],
  'row_switch:up': ['upar hai', 'ऊपर है', 'it is up'],
  'row_switch:down': ['neeche hai', 'नीचे गिरा है', 'its down'],
  'charger_light:on': ['hari light hai', 'हरी है', 'green'],
  'charger_light:red': ['laal batti jal rahi hai', 'लाल है', 'red light'],
  'charger_light:off': ['charger ki light band hai', 'कोई लाइट नहीं है', 'no light on it'],
  'vents:clear': ['nahi khula hai, pankha chal raha hai', 'नहीं, खुला है', 'no it is clear and running'],
  'vents:blocked': ['haan kapda rakha hai uske upar', 'हाँ ढका हुआ है', 'yes something is covering it', 'pankha ruka hua hai'],
  'switch:up': ['upar hi hai', 'ऊपर है', 'it is still up'],
  'switch:down': ['phir gir gaya', 'फिर गिर गया', 'it dropped again'],
  done: ['ho gaya', 'हो गया', 'done', 'kar diya'],
  cannot: ['nahi kar sakta', 'यह नहीं हो पाएगा', "I can't do this"],
};

export function inWords(q: Question, outcome: string, r: Rng): string | null {
  const key =
    outcome === 'done' || outcome === 'cannot' ? outcome
    : q.kind === 'safety' ? `safety:${outcome}`
    : q.kind === 'switch_after_reset' ? `switch:${outcome}`
    : `${q.step}:${outcome}`;
  const lines = WORDS[key];
  return lines ? pick(r, lines) : null;
}

/** Everything a partner can reply to this question. */
export function possibleAnswers(q: Question): string[] {
  if (q.kind === 'safety') return ['clear', 'danger'];
  if (q.kind === 'switch_after_reset') return ['up', 'down'];
  return STEPS[q.step].answers.map((a) => a.outcome);
}
