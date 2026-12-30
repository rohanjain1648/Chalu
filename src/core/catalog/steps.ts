import type { CauseId, CheckId, DockId, Row, Scope, StepId, Text } from '../types.ts';

/** Which switch or charger a step is about. */
export interface StepTarget {
  dock?: DockId;
  row?: Row;
  /** A healthy charger, for the exchange test. */
  donor?: DockId;
}

export interface Answer {
  outcome: string;
  label: Text;
}

export interface Step {
  id: StepId;
  /** Short name for the operations screen. */
  name: string;
  /** `look`: eyes only. `do`: the partner touches a switch or a plug. */
  kind: 'look' | 'do';
  /** Where the step helps to find the cause. Empty for steps that only carry out a plan. */
  scopes: readonly Scope[];
  /** Minutes until the agent knows the result. */
  minutes: number;
  /** Who tells us how it went. Repairs are always read from battery current. */
  readFrom: 'partner' | 'batteries';
  /** For `do` steps: the causes that a recovery can mean. Pulling a plug also switches the charger off and on. */
  fixes: readonly CauseId[];
  /** Look before you touch: this answer must be on record first. */
  needs?: { step: CheckId; outcome: string };
  ask: (t: StepTarget) => Text;
  answers: readonly Answer[];
}

const DONE: readonly Answer[] = [
  { outcome: 'done', label: { en: 'Done', hi: 'हो गया' } },
  { outcome: 'cannot', label: { en: "I can't do this", hi: 'यह नहीं कर सकते' } },
];
const UP_DOWN: readonly Answer[] = [
  { outcome: 'up', label: { en: 'Up', hi: 'ऊपर' } },
  { outcome: 'down', label: { en: 'Down', hi: 'नीचे' } },
];

/**
 * The complete list of things the agent may ever ask a partner to do. There is no other way
 * to send an instruction: the safety guard rejects anything that is not in this table.
 */
export const STEPS: Record<StepId, Step> = {
  /** Not about the cause but about the size of the problem. Asked when the batteries cannot tell. */
  how_many: {
    id: 'how_many', name: 'How many are off', kind: 'look', scopes: ['row', 'dock'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: () => ({
      en: 'Look at the lights on all the chargers. How many are off?',
      hi: 'सारे चार्जर की लाइट देखिए। कितने बंद हैं?',
    }),
    answers: [
      { outcome: 'all', label: { en: 'All of them', hi: 'सब बंद हैं' } },
      { outcome: 'row', label: { en: 'One whole row', hi: 'पूरी एक लाइन' } },
      { outcome: 'one', label: { en: 'Only one', hi: 'सिर्फ़ एक' } },
      { outcome: 'none', label: { en: 'None, all are on', hi: 'कोई नहीं, सब जल रही हैं' } },
    ],
  },
  lights: {
    id: 'lights', name: 'Shop lights', kind: 'look', scopes: ['station'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: () => ({
      en: 'Are the lights and fan in your shop working normally?',
      hi: 'दुकान की लाइट और पंखा ठीक चल रहे हैं?',
    }),
    answers: [
      { outcome: 'on', label: { en: 'Yes, normal', hi: 'हाँ, ठीक' } },
      { outcome: 'dim', label: { en: 'On, but dim', hi: 'धीमे चल रहे हैं' } },
      { outcome: 'off', label: { en: 'No, they are off', hi: 'नहीं, बंद हैं' } },
    ],
  },
  meter: {
    id: 'meter', name: 'Meter screen', kind: 'look', scopes: ['station'], minutes: 1.5, readFrom: 'partner', fixes: [],
    ask: () => ({
      en: 'Look at the electricity meter. What is on its screen?',
      hi: 'बिजली का मीटर देखिए। स्क्रीन पर क्या है?',
    }),
    answers: [
      { outcome: 'normal', label: { en: 'Normal numbers', hi: 'नंबर दिख रहे हैं' } },
      { outcome: 'cut', label: { en: 'Low balance or disconnected', hi: 'बैलेंस कम या कनेक्शन कटा' } },
      { outcome: 'blank', label: { en: 'The screen is blank', hi: 'स्क्रीन बंद है' } },
    ],
  },
  main_switch: {
    id: 'main_switch', name: 'Main switch position', kind: 'look', scopes: ['station'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: () => ({
      en: 'Look at the main switch in the charging panel. Only look, do not touch it yet. Is it up or down?',
      hi: 'चार्जिंग पैनल का मेन स्विच देखिए। सिर्फ़ देखिए, अभी छूना नहीं है। ऊपर है या नीचे?',
    }),
    answers: UP_DOWN,
  },
  row_switch: {
    id: 'row_switch', name: 'Row switch position', kind: 'look', scopes: ['row'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: (t) => ({
      en: `In the charging panel, find the switch marked ${t.row}. Only look, do not touch it yet. Is it up or down?`,
      hi: `चार्जिंग पैनल में ${t.row} लिखा स्विच देखिए। सिर्फ़ देखिए, अभी छूना नहीं है। ऊपर है या नीचे?`,
    }),
    answers: UP_DOWN,
  },
  charger_light: {
    id: 'charger_light', name: 'Charger light', kind: 'look', scopes: ['dock'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: (t) => ({
      en: `Look at the light on charger ${t.dock}. What colour is it?`,
      hi: `चार्जर ${t.dock} की लाइट देखिए। कौन सा रंग है?`,
    }),
    answers: [
      { outcome: 'on', label: { en: 'Green or yellow', hi: 'हरी या पीली' } },
      { outcome: 'red', label: { en: 'Red', hi: 'लाल' } },
      { outcome: 'off', label: { en: 'No light', hi: 'लाइट बंद है' } },
    ],
  },
  vents: {
    id: 'vents', name: 'Charger fan and vents', kind: 'look', scopes: ['dock'], minutes: 1, readFrom: 'partner', fixes: [],
    ask: (t) => ({
      en: `Is charger ${t.dock} covered by anything, or has its fan stopped?`,
      hi: `चार्जर ${t.dock} किसी चीज़ से ढका है, या उसका पंखा रुका है?`,
    }),
    answers: [
      { outcome: 'clear', label: { en: 'No, clear and running', hi: 'नहीं, खुला है और पंखा चल रहा है' } },
      { outcome: 'blocked', label: { en: 'Yes, covered or stopped', hi: 'हाँ, ढका है या पंखा रुका है' } },
    ],
  },
  swap_test: {
    id: 'swap_test', name: 'Exchange two batteries', kind: 'do', scopes: ['dock'], minutes: 5, readFrom: 'batteries', fixes: ['loose_plug', 'charger_hung'],
    ask: (t) => ({
      en: `Switch off chargers ${t.dock} and ${t.donor}. Exchange their two batteries. Switch both chargers on. I can see the current from here.`,
      hi: `चार्जर ${t.dock} और ${t.donor} बंद कीजिए। दोनों की बैटरी आपस में बदल दीजिए। फिर दोनों चार्जर चालू कीजिए। करंट यहाँ से दिख जाएगा।`,
    }),
    answers: DONE,
  },
  replug: {
    id: 'replug', name: 'Push the plug in again', kind: 'do', scopes: ['dock'], minutes: 3, readFrom: 'batteries', fixes: ['loose_plug', 'charger_hung'],
    ask: (t) => ({
      en: `Switch off charger ${t.dock}. Pull the battery plug out, see that it is clean and dry, push it in firmly, then switch on.`,
      hi: `चार्जर ${t.dock} बंद कीजिए। बैटरी का प्लग निकालिए, देखिए साफ़ और सूखा है, कसकर लगाइए, फिर चालू कीजिए।`,
    }),
    answers: DONE,
  },
  restart_charger: {
    id: 'restart_charger', name: 'Restart the charger', kind: 'do', scopes: ['dock'], minutes: 3, readFrom: 'batteries', fixes: ['charger_hung'],
    ask: (t) => ({
      en: `Switch off charger ${t.dock}. Count to 30. Switch it on.`,
      hi: `चार्जर ${t.dock} बंद कीजिए। 30 तक गिनिए। फिर चालू कीजिए।`,
    }),
    answers: DONE,
  },
  clear_vents: {
    id: 'clear_vents', name: 'Clear the vents and let it cool', kind: 'do', scopes: ['dock'], minutes: 13, readFrom: 'batteries', fixes: ['charger_hot'],
    ask: (t) => ({
      en: `Switch off charger ${t.dock}. Move away anything covering it. Leave it off for 10 minutes, then switch it on.`,
      hi: `चार्जर ${t.dock} बंद कीजिए। उसके ऊपर और आसपास की चीज़ें हटाइए। 10 मिनट बंद रखिए, फिर चालू कीजिए।`,
    }),
    answers: DONE,
  },
  reset_main: {
    id: 'reset_main', name: 'Reset the main switch, once', kind: 'do', scopes: ['station'], minutes: 4, readFrom: 'batteries', fixes: ['main_trip'],
    needs: { step: 'main_switch', outcome: 'down' },
    ask: () => ({
      en: 'Switch off all the chargers. Push the main switch fully down, then up, one time only. Then switch the chargers on, one row at a time. If the switch drops again, leave it down.',
      hi: 'सारे चार्जर बंद कीजिए। मेन स्विच पूरा नीचे करके एक बार ऊपर कीजिए, सिर्फ़ एक बार। फिर चार्जर एक-एक लाइन करके चालू कीजिए। स्विच फिर गिरे तो उसे नीचे ही रहने दीजिए।',
    }),
    answers: DONE,
  },
  reset_row: {
    id: 'reset_row', name: 'Reset the row switch, once', kind: 'do', scopes: ['row'], minutes: 4, readFrom: 'batteries', fixes: ['row_trip'],
    needs: { step: 'row_switch', outcome: 'down' },
    ask: (t) => ({
      en: `Switch off the chargers in row ${t.row}. Push switch ${t.row} fully down, then up, one time only. Then switch the chargers on. If the switch drops again, leave it down.`,
      hi: `${t.row} लाइन के चार्जर बंद कीजिए। ${t.row} स्विच पूरा नीचे करके एक बार ऊपर कीजिए, सिर्फ़ एक बार। फिर चार्जर चालू कीजिए। स्विच फिर गिरे तो उसे नीचे ही रहने दीजिए।`,
    }),
    answers: DONE,
  },

  // ── Steps that carry out a plan once the cause is known ───────────────────────────────
  recharge_meter: {
    id: 'recharge_meter', name: 'Restore the electricity connection', kind: 'do', scopes: [], minutes: 10, readFrom: 'batteries', fixes: ['supply_cut'],
    needs: { step: 'meter', outcome: 'cut' },
    ask: () => ({
      en: 'The power company has switched this connection off. Please recharge it or pay the bill the way you usually do. Do not open the meter. I will see the current as soon as it is back.',
      hi: 'बिजली कंपनी ने यह कनेक्शन बंद किया है। जैसे हमेशा करते हैं, वैसे रिचार्ज या बिल भर दीजिए। मीटर मत खोलिए। बिजली आते ही मुझे दिख जाएगा।',
    }),
    answers: DONE,
  },
  set_aside: {
    id: 'set_aside', name: 'Set the battery aside', kind: 'do', scopes: [], minutes: 5, readFrom: 'batteries', fixes: ['battery_locked'],
    ask: (t) => ({
      en: `The battery on charger ${t.dock} has locked itself. The charger is fine. Switch off ${t.dock}, take that battery out, keep it apart from the others and do not give it to a driver. Put a low battery on ${t.dock} and switch on.`,
      hi: `चार्जर ${t.dock} की बैटरी लॉक हो गई है। चार्जर ठीक है। ${t.dock} बंद कीजिए, वह बैटरी निकालकर बाकी से अलग रखिए, किसी ड्राइवर को मत दीजिए। ${t.dock} पर कम चार्ज वाली बैटरी लगाकर चालू कीजिए।`,
    }),
    answers: DONE,
  },
  low_battery: {
    id: 'low_battery', name: 'Put a low battery on the charger', kind: 'do', scopes: [], minutes: 3, readFrom: 'batteries', fixes: [],
    ask: (t) => ({
      en: `Please put a low battery on charger ${t.dock}. A full battery takes no current, so it cannot show me that the charger works.`,
      hi: `चार्जर ${t.dock} पर कम चार्ज वाली बैटरी लगाइए। भरी बैटरी करंट नहीं लेती, इसलिए उससे चार्जर की जाँच नहीं हो सकती।`,
    }),
    answers: DONE,
  },
};

export const STEP_IDS = Object.keys(STEPS) as StepId[];
export const CHECK_IDS = STEP_IDS.filter((id) => STEPS[id].scopes.length > 0) as CheckId[];

/** Asked before any other contact about a fault. Not evidence: a gate. */
export const DANGER_QUESTION = {
  ask: {
    en: 'First, look around from where you are. Do you see smoke, water, or a hot or swollen battery? Is there a burning smell?',
    hi: 'पहले जहाँ हैं वहीं से देखिए। धुआँ, पानी, गरम या फूली हुई बैटरी दिख रही है? जलने की बदबू आ रही है?',
  } satisfies Text,
  answers: [
    { outcome: 'clear', label: { en: 'No, everything looks normal', hi: 'नहीं, सब ठीक है' } },
    { outcome: 'danger', label: { en: 'Yes', hi: 'हाँ' } },
  ] satisfies Answer[],
};
