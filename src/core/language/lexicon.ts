import type { Question, Understood } from '../case/types.ts';
import type { CheckId, DockId, Scope } from '../types.ts';

/**
 * Reads what a partner writes or says in Hindi, Hinglish or English, with no network and no
 * model. It handles short, on-topic answers. Longer or stranger messages are Claude's job when
 * a key is configured, and a button press works when neither understands.
 */
export interface Context {
  asked: Question | null;
  /** Size of the problem, which decides which switch "the switch" is. */
  scope: Scope;
}

const LONGEST = 600;

/** Lower case, no punctuation, single spaces, and a space at each end so whole words can be matched. */
function tidy(text: string): string {
  const plain = text
    .slice(0, LONGEST)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ');
  return ` ${plain.trim()} `;
}

/** `*` at the end matches any ending. */
function words(...list: string[]): RegExp {
  const body = list.map((w) => (w.endsWith('*') ? `${w.slice(0, -1)}\\S*` : w)).join('|');
  return new RegExp(`(?<= )(?:${body})(?= )`, 'u');
}

const W = {
  yes: words('haan', 'han', 'ha', 'haa', 'yes', 'yeah', 'yep', 'ji', 'jee', 'bilkul', 'हाँ', 'हां', 'हा', 'जी', 'बिल्कुल'),
  no: words('nahi', 'nahin', 'nhi', 'nai', 'nahee', 'no', 'not', 'none', 'nope', 'नहीं', 'नही', 'नहि', 'ना', 'isnt', 'arent', 'doesnt', 'dont', 'without'),
  fine: words('theek', 'thik', 'thick', 'sahi', 'normal', 'normally', 'ok', 'okay', 'fine', 'safe', 'clear', 'ठीक', 'सही', 'नॉर्मल'),
  unsure: words('pata nahi', 'pata nahin', 'malum nahi', 'maloom nahi', 'dont know', 'not sure', 'पता नहीं', 'मालूम नहीं'),

  smoke: words('dhuan', 'dhua', 'dhuaan', 'dhuwan', 'dhooan', 'smoke', 'smoking', 'धुआँ', 'धुआं', 'धुंआ', 'धुँआ'),
  fire: words('aag', 'fire', 'flame', 'flames', 'आग', 'लपट*', 'chingari', 'chingaari', 'spark', 'sparks', 'sparking', 'चिंगारी', 'blast', 'exploded', 'explosion', 'phat', 'fat gayi', 'फट', 'ब्लास्ट'),
  smell: words('badbu', 'badboo', 'smell', 'smelling', 'बदबू', 'burnt', 'burning', 'jalne ki', 'जलने की'),
  swollen: words('phool*', 'phul', 'phuli', 'phula', 'fool gayi', 'ful gayi', 'swollen', 'swelling', 'bulging', 'bulged', 'फूल*', 'फूली', 'sujan', 'सूज*'),
  water: words('paani', 'pani', 'water', 'पानी'),
  waterIn: words('bhar*', 'andar', 'gir*', 'tapak*', 'leak*', 'inside', 'flood*', 'wet', 'भर*', 'अंदर', 'टपक*'),
  hot: words('garam', 'garm', 'hot', 'heating', 'overheat*', 'गरम', 'गर्म', 'tap raha', 'तप रही'),
  burnt: words('jal gaya', 'jal gayi', 'jal gya', 'जल गया', 'जल गई', 'jal rahi', 'jal raha', 'जल रही', 'जल रहा'),

  battery: words('battery', 'batteries', 'batri', 'baitri', 'pack', 'बैटरी', 'बैट्री'),
  charger: words('charger', 'chargers', 'charjar', 'चार्जर'),
  lamp: words('light', 'lights', 'lite', 'batti', 'लाइट', 'बत्ती', 'led'),
  power: words('light', 'lights', 'lite', 'batti', 'bijli', 'bijlee', 'power', 'current', 'pankha', 'fan', 'लाइट', 'बत्ती', 'बिजली', 'पंखा', 'करंट', 'electricity'),
  meter: words('meter', 'metre', 'mitar', 'मीटर', 'balance', 'बैलेंस', 'recharge', 'connection', 'कनेक्शन', 'screen', 'स्क्रीन'),
  switch: words('switch', 'swich', 'mcb', 'breaker', 'स्विच'),
  main: words('main', 'men', 'मेन'),

  off: words('band', 'off', 'gul', 'gayi', 'chali gayi', 'kat gayi', 'बंद', 'गुल', 'चली गई', 'dead', 'gone'),
  dim: words('dheem*', 'dhim*', 'dim', 'aa ja', 'aa jaa', 'aati jaati', 'आ जा', 'kam aa rahi', 'low voltage', 'fluctuat*', 'धीमी', 'धीमा', 'धीमे', 'मंद'),
  on: words('aa rahi', 'aa raha', 'chal rahi', 'chal raha', 'chal rahe', 'chalu', 'on', 'working', 'jal rahi', 'आ रही', 'चल रहा', 'चल रही', 'चल रहे', 'चालू', 'जल रही'),
  notOn: words('nahi aa', 'nahin aa', 'nahi chal', 'nahi jal', 'nahin jal', 'नहीं आ', 'नहीं चल', 'नहीं जल', 'not working', 'not on'),
  is: words('hai', 'hain', 'है', 'हैं', 'is there'),
  up: words('upar', 'uper', 'oopar', 'up', 'ऊपर', 'उपर'),
  down: words('neeche', 'niche', 'nichay', 'down', 'gir', 'gira', 'giri', 'gir gaya', 'trip', 'tripped', 'dropped', 'fell', 'नीचे', 'गिर', 'गिरा'),
  red: words('laal', 'lal', 'red', 'लाल'),
  green: words('hari', 'hara', 'haree', 'green', 'peeli', 'pili', 'peela', 'yellow', 'orange', 'हरी', 'हरा', 'पीली', 'पीला'),
  cut: words('khatam', 'khatm', 'zero', 'minus', 'negative', 'माइनस', 'low', 'kam', 'kat', 'kata', 'kat gaya', 'disconnect*', 'खत्म', 'ख़त्म', 'कम', 'कट', 'कटा'),
  blank: words('blank', 'band', 'off', 'khali', 'बंद', 'खाली', 'kuch nahi dikh', 'nahi dikh'),
  numbers: words('number', 'numbers', 'reading', 'नंबर', 'रीडिंग'),
  covered: words('dhaka', 'dhak', 'kapda', 'kapra', 'covered', 'covering', 'blocked', 'dhool', 'dust', 'ruka', 'ruk gaya', 'stopped', 'ढका', 'कपड़ा', 'धूल', 'रुका', 'pankha band', 'पंखा बंद'),
  open: words('khula', 'khuli', 'clear', 'running', 'खुला', 'खुली'),

  all: words('sab', 'sabhi', 'saare', 'saari', 'sare', 'sari', 'poora', 'pura', 'all', 'every*', 'सब', 'सभी', 'सारे', 'सारी', 'पूरा'),
  row: words('line', 'lines', 'row', 'rows', 'kataar', 'katar', 'लाइन', 'कतार'),
  one: words('ek', 'one', 'एक'),
  only: words('only', 'just', 'sirf', 'keval', 'kewal', 'bas', 'yahi', 'सिर्फ़', 'सिर्फ', 'केवल', 'बस', 'यही'),
  notOne: words('koi', 'कोई', 'none', 'no', 'zero', 'ek bhi', 'एक भी', 'not one', 'not a single'),

  done: words('ho gaya', 'ho gya', 'hogaya', 'kar diya', 'kar dia', 'kardiya', 'kar liya', 'done', 'finished', 'kiya', 'laga diya', 'laga di', 'badal di', 'badal diya', 'changed', 'बदल दी', 'बदल दिया', 'हो गया', 'कर दिया', 'कर लिया', 'लगा दिया'),
  cannot: words('nahi kar*', 'nahi ho*', 'nhi ho*', 'nahin ho*', 'cant', 'cannot', 'unable', 'नहीं कर*', 'नहीं हो*', 'mushkil', 'dar lag*', 'मुश्किल', 'डर'),
  fixed: words('theek ho gaya', 'thik ho gaya', 'chal gaya', 'chal gya', 'chalu ho gaya', 'chalu hai', 'aa gayi', 'aa gaya', 'its working', 'is working', 'working now', 'working again', 'fixed', 'ठीक हो गया', 'चालू हो गया', 'चल गया', 'चालू है', 'आ गई', 'आ गया'),

  hindi: words('hai', 'he', 'nahi', 'nahin', 'nhi', 'haan', 'raha', 'rahi', 'rahe', 'gaya', 'gayi', 'kar', 'ka', 'ki', 'ke', 'ko', 'me', 'mein', 'se', 'bhai', 'bhaiya', 'aur', 'theek', 'thik', 'kya', 'upar', 'neeche', 'niche', 'band', 'chalu', 'laal', 'hari', 'ji', 'sab', 'abhi', 'diya', 'phir', 'gir', 'dhuan', 'garam', 'par', 'kab', 'kaise', 'kitna', 'kitne', 'karo', 'ruko', 'badal', 'di', 'ab', 'tha', 'thi', 'koi', 'kuch', 'aayega'),
};

/**
 * "The light is on BUT the meter shows no balance" is two statements. "Par" also means "on"
 * ("charger par"), so it only splits after a verb.
 */
function clauses(t: string): string[] {
  return t
    .replace(/(?<= (?:hai|hain|raha|rahi|gaya|gayi|diya|है|हैं|रहा|रही|गया|गई|दिया)) (?:par|पर)(?= )/gu, ' |')
    .replace(/ (?:lekin|magar|but|लेकिन|मगर)(?= )/gu, ' |')
    .split('|')
    .map((c) => ` ${c.trim()} `);
}

export function understand(text: string, ctx: Context): Understood {
  const t = tidy(text);
  const out: Understood = {
    lang: /[\u0900-\u097F]/.test(t) || W.hindi.test(t) ? 'hi' : 'en',
    danger: null,
    facts: [],
    done: null,
    saysFixed: false,
    docks: [...t.matchAll(/(?<= )([ryb]) ?(\d{1,2})(?= )/g)].map((m) => `${m[1]!.toUpperCase()}${m[2]}` as DockId),
  };
  for (const c of clauses(t)) readClause(c, ctx, out);
  if (out.danger === true) out.saysFixed = false;
  return out;
}

function readClause(t: string, { asked: q, scope }: Context, out: Understood): void {
  const has: Has = (r) => r.test(t);
  // The later half of a sentence usually carries the news: "the meter runs BUT the balance is gone".
  const add = (v: CheckId, outcome: string | null) => {
    if (!outcome) return;
    const known = out.facts.find((f) => f.var === v);
    if (!known) out.facts.push({ var: v, outcome });
    else if (v === 'meter' && known.outcome === 'normal') known.outcome = outcome;
  };

  const danger = readDanger(t, q?.kind === 'safety');
  if (danger !== null) out.danger = out.danger === true || danger;
  if (has(W.unsure)) return;

  const yes = has(W.yes);
  const no = has(W.no);

  // First the question that was asked, where a single word can be a full answer.
  if (q?.kind === 'step') {
    switch (q.step) {
      case 'how_many':
        add('how_many', readHowMany(has));
        break;
      case 'lights':
        add('lights', readLights(has, true) ?? (no ? 'off' : yes || has(W.fine) ? 'on' : null));
        break;
      case 'meter':
        add('meter', readMeter(has, true) ?? (has(W.fine) ? 'normal' : null));
        break;
      case 'main_switch':
      case 'row_switch':
        add(q.step, readSwitch(has));
        break;
      case 'charger_light':
        add('charger_light', readChargerLight(has, true));
        break;
      case 'vents':
        add('vents', has(W.open) && !has(W.covered) ? 'clear' : has(W.covered) && !(no && !yes) ? 'blocked' : no ? 'clear' : yes ? 'blocked' : null);
        break;
      default:
        if (out.done) break;
        if (has(W.cannot) && !has(W.done)) out.done = 'cannot';
        else if (has(W.done) || has(W.fine) || yes) out.done = 'done';
        else if (no) out.done = 'cannot';
    }
  }
  if (q?.kind === 'switch_after_reset') add(q.step === 'reset_main' ? 'main_switch' : 'row_switch', readSwitch(has));

  // Then anything else they mention, which has to name what it is about.
  if (has(W.switch) || (q?.kind === 'step' && q.step.startsWith('reset') && has(W.down))) {
    add(has(W.main) || scope === 'station' ? 'main_switch' : 'row_switch', readSwitch(has));
  }
  if (has(W.meter)) add('meter', readMeter(has, false));
  const chargerLamp = has(W.lamp) && (has(W.charger) || out.docks.length > 0 || has(W.red) || has(W.green));
  if (chargerLamp) add('charger_light', readChargerLight(has, false));
  else if (has(W.power) && !has(W.charger)) add('lights', readLights(has, false));

  if (has(W.fixed) && !no) out.saysFixed = true;
}

type Has = (r: RegExp) => boolean;

function readHowMany(has: Has): string | null {
  if (has(W.row)) return 'row';
  if (has(W.only)) return 'one';
  const lit = has(W.on) && !has(W.notOn);
  if (has(W.all)) return lit || has(W.fine) ? 'none' : 'all';
  // "None are off" and "none are on" differ by one word.
  if (has(W.notOne)) return has(W.on) || has(W.notOn) ? 'all' : 'none';
  return has(W.one) ? 'one' : null;
}

function readLights(has: Has, asked: boolean): string | null {
  if (has(W.dim)) return 'dim';
  if (!asked && !has(W.power)) return null;
  const on = has(W.on);
  if (has(W.no) && !on) return 'off';
  if (has(W.off) && !on) return 'off';
  if (on) return has(W.no) && has(W.notOn) ? 'off' : 'on';
  // "Light hai": there is light.
  return has(W.power) && has(W.is) ? 'on' : null;
}

function readMeter(has: Has, asked: boolean): string | null {
  if (has(W.cut)) return 'cut';
  if (has(W.blank)) return 'blank';
  if (has(W.numbers) || has(W.on) || (!asked && has(W.fine))) return 'normal';
  return null;
}

function readSwitch(has: Has): string | null {
  if (has(W.down)) return 'down';
  return has(W.up) ? 'up' : null;
}

function readChargerLight(has: Has, asked: boolean): string | null {
  if (has(W.red)) return 'red';
  if (has(W.green)) return 'on';
  if (has(W.off) || (has(W.no) && (asked || has(W.lamp)))) return 'off';
  return null;
}

/**
 * True for any sign of danger, in any context. False only when the partner clearly denies it.
 * When in doubt it leans towards danger: a needless evacuation costs minutes.
 */
function readDanger(t: string, asked: boolean): boolean | null {
  const has: Has = (r) => r.test(t);
  let denied = false;
  for (const sign of [W.smoke, W.fire, W.smell, W.swollen]) {
    const found = sign.exec(t);
    if (!found) continue;
    if (isDenied(t, found.index, found[0].length)) denied = true;
    else return true;
  }
  if (has(W.hot) && !has(W.no) && (has(W.battery) || (asked && !has(W.charger)))) return true;
  if (has(W.water) && !has(W.no) && (asked || has(W.waterIn))) return true;
  if (has(W.burnt) && !has(W.lamp) && !has(W.no) && (has(W.battery) || has(W.charger) || has(W.switch))) return true;
  if (denied) return false;
  if (!asked) return null;
  if (has(W.no) || has(W.fine)) return false;
  return has(W.yes) ? true : null;
}

/** Hindi puts the "no" after the noun ("dhuan nahi hai"), English puts it before ("no smoke"). */
function isDenied(t: string, at: number, length: number): boolean {
  const before = t.slice(0, at).trim().split(' ').slice(-3).join(' ');
  const after = t.slice(at + length).trim().split(' ').slice(0, 3).join(' ');
  // "There was smoke, not any more" is no denial. Something burned.
  if (words('tha', 'thi', 'the', 'था', 'थी', 'थे', 'was', 'aaya', 'आया').test(` ${after.split(' ')[0]} `)) return false;
  const hindiNo = words('nahi', 'nahin', 'nhi', 'नहीं', 'नही', 'na');
  const englishNo = words('no', 'not', 'without', 'isnt', 'dont', 'any');
  return hindiNo.test(` ${after} `) || englishNo.test(` ${before} `);
}
