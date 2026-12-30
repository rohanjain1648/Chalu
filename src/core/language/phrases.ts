import { CAUSES } from '../catalog/causes.ts';
import { CONFIG } from '../config.ts';
import type { Problem } from '../sense/findings.ts';
import type { CauseId, DockId, Part, Text } from '../types.ts';

/**
 * Everything the agent can say, apart from the steps in catalog/steps.ts. Nothing else is ever
 * sent to a partner or a driver. A language model may read messages here, but it never writes them.
 */
const list = (docks: readonly DockId[], and: string): string =>
  docks.length <= 1 ? (docks[0] ?? '') : `${docks.slice(0, -1).join(', ')} ${and} ${docks.at(-1)}`;
const minutesOrHours = (min: number): Text =>
  min < 90
    ? { en: `about ${Math.max(5, Math.round(min / 5) * 5)} minutes`, hi: `लगभग ${Math.max(5, Math.round(min / 5) * 5)} मिनट` }
    : { en: `about ${Math.round(min / 60)} hours`, hi: `लगभग ${Math.round(min / 60)} घंटे` };

export function whatIsWrong(p: Problem): Text {
  switch (p.pattern) {
    case 'all_dead':
      return { en: 'No charger at your station is getting power.', hi: 'आपके स्टेशन के किसी चार्जर में करंट नहीं आ रहा।' };
    case 'all_weak':
      return { en: 'All your chargers are running slowly.', hi: 'आपके सारे चार्जर धीमे चल रहे हैं।' };
    case 'row_dead':
      return { en: `All the chargers in row ${p.row} have stopped.`, hi: `${p.row} लाइन के सारे चार्जर बंद हो गए हैं।` };
    case 'mixed':
      return { en: 'Several of your chargers have stopped.', hi: 'आपके कई चार्जर बंद हो गए हैं।' };
    case 'dock_dead':
      return { en: `Charger ${p.dock} is giving no current.`, hi: `चार्जर ${p.dock} से करंट नहीं आ रहा।` };
    case 'dock_flicker':
      return { en: `The current on charger ${p.dock} keeps dropping out.`, hi: `चार्जर ${p.dock} का करंट बार-बार कट रहा है।` };
    case 'dock_weak':
      return { en: `Charger ${p.dock} is charging slowly.`, hi: `चार्जर ${p.dock} धीमा चार्ज कर रहा है।` };
    case 'dock_silent':
      return { en: `The battery on charger ${p.dock} has stopped reporting.`, hi: `चार्जर ${p.dock} की बैटरी से जानकारी आना बंद हो गई है।` };
  }
}

export const say = {
  hello: (partner: string, p: Problem): Text => {
    const w = whatIsWrong(p);
    return { en: `Hello ${partner}. ${w.en}`, hi: `नमस्ते ${partner} जी। ${w.hi}` };
  },

  areaCut: (moved: number): Text => ({
    en: `The power is out in your whole area. Nothing is wrong with your station and there is nothing for you to do.${moved ? ` I have sent ${moved} ${moved === 1 ? 'driver' : 'drivers'} to other stations.` : ''} When the power is back I will check every charger from here.`,
    hi: `आपके पूरे इलाके की बिजली गई है। आपके स्टेशन में कोई खराबी नहीं है, आपको कुछ नहीं करना है।${moved ? ` ${moved} ड्राइवर दूसरे स्टेशन भेज दिए हैं।` : ''} बिजली आते ही मैं यहाँ से हर चार्जर जाँच लूँगा।`,
  }),
  lowVoltage: (): Text => ({
    en: 'The voltage in your area is low, so the chargers are slow. Nothing at your station is broken. I am watching it from here.',
    hi: 'आपके इलाके में वोल्टेज कम है, इसलिए चार्जर धीमे हैं। आपके स्टेशन में कोई खराबी नहीं है। मैं यहाँ से देख रहा हूँ।',
  }),
  phaseMissing: (row: string): Text => ({
    en: `One of the three supply lines is off, so row ${row} has no power. The other rows are fine. Please report it to the power company. I will see it when it is back.`,
    hi: `बिजली की तीन में से एक लाइन बंद है, इसलिए ${row} लाइन में करंट नहीं है। बाकी लाइनें ठीक हैं। बिजली कंपनी में शिकायत कर दीजिए। लाइन आते ही मुझे दिख जाएगा।`,
  }),
  waitForPower: (): Text => ({
    en: 'This looks like a supply problem outside your station. Please leave everything as it is. I am watching for the power to come back.',
    hi: 'यह दिक्कत आपके स्टेशन के बाहर की सप्लाई की लगती है। सब कुछ वैसे ही रहने दीजिए। बिजली आने पर मुझे दिख जाएगा।',
  }),

  technicianNow: (name: string, min: number, leaveSwitch: boolean): Text => {
    const m = minutesOrHours(min);
    return {
      en: `${name} is on the way and will reach you in ${m.en}.${leaveSwitch ? ' Leave the switch down until then. Do not try it again.' : ' Please leave everything as it is until then.'}`,
      hi: `${name} निकल चुके हैं, ${m.hi} में पहुँचेंगे।${leaveSwitch ? ' तब तक स्विच नीचे ही रहने दीजिए, दोबारा मत उठाइए।' : ' तब तक सब कुछ वैसे ही रहने दीजिए।'}`,
    };
  },
  technicianIsHere: (name: string): Text => ({
    en: `${name} is with you already and will look at this as well.`,
    hi: `${name} वहीं हैं, यह भी देख लेंगे।`,
  }),
  technicianPlanned: (dock: string, min: number): Text => {
    const m = minutesOrHours(min);
    return {
      en: `Charger ${dock} needs a technician. It is on the list for the next visit, in ${m.en}. Leave ${dock} switched off. The other chargers are fine, so carry on as usual.`,
      hi: `चार्जर ${dock} के लिए टेक्नीशियन चाहिए। अगले चक्कर में, ${m.hi} में ठीक हो जाएगा। ${dock} बंद रखिए। बाकी चार्जर ठीक हैं, काम चालू रखिए।`,
    };
  },
  technicianComing: (min: number): Text => {
    const m = minutesOrHours(min);
    return {
      en: `A technician will come in ${m.en}. Please leave everything as it is until then.`,
      hi: `टेक्नीशियन ${m.hi} में आएँगे। तब तक सब कुछ वैसे ही रहने दीजिए।`,
    };
  },

  technicianLate: (): Text => ({
    en: 'The technician should have been with you by now. I am arranging it again.',
    hi: 'टेक्नीशियन को अब तक पहुँच जाना चाहिए था। मैं दोबारा इंतज़ाम कर रहा हूँ।',
  }),

  quietBattery: (dock: string): Text => ({
    en: `The battery on charger ${dock} has stopped sending its data. The charger itself looks fine. You do not need to do anything. I will check the charger when the next battery goes on it.`,
    hi: `चार्जर ${dock} की बैटरी से जानकारी आना बंद हो गई है। चार्जर ठीक लग रहा है। आपको कुछ नहीं करना है। अगली बैटरी लगने पर मैं चार्जर जाँच लूँगा।`,
  }),

  testing: (minutes: number, docks: readonly DockId[], whole: boolean): Text => ({
    en: `I can see current ${whole ? 'again' : `on ${list(docks, 'and')}`}. I will watch it for ${minutes} minutes to be sure. Nothing for you to do.`,
    hi: `${whole ? 'करंट फिर से दिख रहा है' : `${list(docks, 'और')} में करंट दिख रहा है`}। पक्का करने के लिए मैं ${minutes} मिनट देखूँगा। आपको कुछ नहीं करना है।`,
  }),
  running: (proven: number, stillBad: readonly DockId[]): Text => ({
    en: `Your station is running again. ${proven} chargers have passed a load test.${stillBad.length ? ` ${list(stillBad, 'and')} still ${stillBad.length === 1 ? 'needs' : 'need'} attention, one thing at a time.` : ' Thank you for your help.'}`,
    hi: `आपका स्टेशन फिर चालू है। ${proven} चार्जर लोड टेस्ट में पास हुए।${stillBad.length ? ` ${list(stillBad, 'और')} अभी बाकी ${stillBad.length === 1 ? 'है' : 'हैं'}, एक-एक करके देखते हैं।` : ' आपकी मदद के लिए धन्यवाद।'}`,
  }),
  rowRunning: (row: string, proven: number): Text => ({
    en: `Row ${row} is running again. ${proven} chargers have passed a load test. Thank you.`,
    hi: `${row} लाइन फिर चालू है। ${proven} चार्जर लोड टेस्ट में पास हुए। धन्यवाद।`,
  }),
  dockRunning: (dock: string): Text => ({
    en: `Charger ${dock} is working. It has passed the load test. Thank you.`,
    hi: `चार्जर ${dock} चल रहा है। लोड टेस्ट में पास हो गया। धन्यवाद।`,
  }),

  notYet: (docks: readonly DockId[], whole: boolean): Text => ({
    en: whole ? 'I still see no current from here. Let us look further.' : `I still do not see proper current on ${list(docks, 'and')}. Let us look further.`,
    hi: whole ? 'यहाँ से अभी भी करंट नहीं दिख रहा। आगे देखते हैं।' : `${list(docks, 'और')} में अभी भी ठीक करंट नहीं दिख रहा। आगे देखते हैं।`,
  }),
  stoppedAgain: (): Text => ({
    en: 'The current came back and then stopped again. Let us look further.',
    hi: 'करंट आया और फिर बंद हो गया। आगे देखते हैं।',
  }),
  switchAfterReset: (): Text => ({
    en: 'I still see no current. Only look: is the switch up now, or has it dropped again?',
    hi: 'अभी भी करंट नहीं दिख रहा। सिर्फ़ देखिए: स्विच ऊपर है या फिर गिर गया?',
  }),
  sameBattery: (dock: string): Text => ({
    en: `I still see the same battery on charger ${dock}. Please check that the batteries were changed.`,
    hi: `चार्जर ${dock} पर अभी भी वही बैटरी दिख रही है। देखिए बैटरी बदली है या नहीं।`,
  }),

  lookAgain: (question: Text): Text => ({
    en: `The batteries tell me something else, so please look once more. ${question.en}`,
    hi: `बैटरियाँ कुछ और बता रही हैं, इसलिए एक बार फिर ध्यान से देखिए। ${question.hi}`,
  }),
  reminder: (question: Text): Text => ({ en: `Are you there? ${question.en}`, hi: `आप वहाँ हैं? ${question.hi}` }),
  unclear: (question: Text): Text => ({
    en: `Sorry, I did not understand. ${question.en}`,
    hi: `माफ़ कीजिए, समझ नहीं आया। ${question.hi}`,
  }),
  neverMind: (): Text => ({
    en: 'You can leave that. I have the answer from the batteries.',
    hi: 'वह रहने दीजिए। बैटरियों से जवाब मिल गया।',
  }),
  status: (working: number, total: number): Text => ({
    en: `From here I can see current on ${working} of ${total} chargers with a battery that needs charge.`,
    hi: `यहाँ से मुझे ${total} में से ${working} चार्जर में करंट दिख रहा है।`,
  }),

  /** For a driver who would have found no battery here. */
  driverMoved: (from: string, to: string, km: number): Text => {
    const [far, hold] = [km < 1 ? '1' : km.toFixed(1), CONFIG.drivers.holdMin];
    return {
      en: `No charged batteries at ${from} right now. Two are kept for you at ${to}, ${far} km away, for the next ${hold} minutes.`,
      hi: `${from} पर अभी चार्ज बैटरी नहीं है। आपके लिए दो बैटरी ${to} पर रखी हैं, ${far} किमी दूर, अगले ${hold} मिनट तक।`,
    };
  },

  danger: (): Text => ({
    en: 'Stop. Move everyone away and stay outside. Do not touch the batteries, the chargers or the switches, and do not try to put anything out. Call 101 or 112 now. I have called our team and I am sending your drivers to other stations.',
    hi: 'रुकिए। सबको दूर कीजिए और बाहर रहिए। बैटरी, चार्जर या स्विच मत छूइए और आग बुझाने की कोशिश मत कीजिए। अभी 101 या 112 पर कॉल कीजिए। मैंने हमारी टीम को बुला लिया है और ड्राइवरों को दूसरे स्टेशन भेज रहा हूँ।',
  }),
  handedOver: (): Text => ({
    en: 'I cannot settle this from here. A person from our team will call you.',
    hi: 'यह यहाँ से हल नहीं हो रहा। हमारी टीम से कोई आपको कॉल करेगा।',
  }),
};

const PART_NAMES: Record<Part, Text> = {
  charger: { en: 'spare charger', hi: 'नया चार्जर' },
  switch: { en: 'spare switch', hi: 'नया स्विच' },
  plug: { en: 'battery plug', hi: 'बैटरी प्लग' },
  cable: { en: 'cable and leakage tester', hi: 'केबल और लीकेज टेस्टर' },
  tracker: { en: 'spare tracker', hi: 'नया ट्रैकर' },
};
export const partName = (p: Part): Text => PART_NAMES[p];

export function jobWarnings(likely: CauseId, wasReset: boolean): Text[] {
  const out: Text[] = [];
  if (likely === 'wiring_fault' || wasReset) {
    out.push({
      en: 'The switch has already been reset once. Test the wiring before switching it on again.',
      hi: 'स्विच एक बार रीसेट हो चुका है। दोबारा चालू करने से पहले वायरिंग जाँचिए।',
    });
  }
  out.push({
    en: 'Stay until the load test passes. You will get a message.',
    hi: 'लोड टेस्ट पास होने तक रुकिए। मैसेज आ जाएगा।',
  });
  return out;
}

export const causeName = (c: CauseId): string => CAUSES[c].name;
