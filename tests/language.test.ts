import { describe, expect, it } from 'vitest';
import type { Question } from '../src/core/case/types.ts';
import type { StepId } from '../src/core/types.ts';
import { understand } from '../src/core/language/lexicon.ts';
import { inWords, possibleAnswers } from '../src/core/twin/people.ts';
import { STEP_IDS } from '../src/core/catalog/steps.ts';

const safety: Question = { kind: 'safety' };
const step = (s: StepId): Question => ({ kind: 'step', step: s, target: { dock: 'Y4', row: 'Y', donor: 'R1' } });
const read = (text: string, asked: Question | null = null, scope: 'station' | 'row' | 'dock' = 'station') => understand(text, { asked, scope });
const fact = (text: string, asked: Question | null = null, scope: 'station' | 'row' | 'dock' = 'station') =>
  read(text, asked, scope).facts.map((f) => `${f.var}:${f.outcome}`);

describe('danger comes first', () => {
  it.each([
    'dhuan aa raha hai', 'धुआँ निकल रहा है', 'there is smoke', 'battery phool gayi hai', 'बैटरी फूल गई है', 'jalne ki badbu aa rahi hai',
    'जलने की बदबू आ रही है', 'aag lag gayi', 'the battery is very hot', 'battery bahut garam hai', 'charger jal gaya hai', 'chingari nikli',
    'spark nikal raha hai panel se', 'paani bhar gaya hai andar', 'nahi bhai dhuan aa raha hai', 'smoke!!! help', 'battery phat gayi',
    // Smoke that has stopped is still a reason to stay away.
    'thoda dhuan tha ab nahi hai', 'there was smoke but not any more', 'dhuan nahi hai lekin badbu aa rahi hai',
  ])('hears it in "%s", whatever was asked', (text) => {
    for (const asked of [null, safety, step('lights'), step('reset_main')]) expect(read(text, asked).danger, String(asked?.kind)).toBe(true);
  });

  it.each(['koi dhuan nahi hai', 'no smoke here', 'dhuan nahi hai sab theek hai', 'धुआँ नहीं है', 'nahi', 'नहीं', 'no', 'sab theek hai', 'सब ठीक है', 'all normal'])(
    'accepts "%s" as no danger when asked',
    (text) => expect(read(text, safety).danger).toBe(false),
  );

  it('takes a plain yes to the danger question as danger', () => {
    for (const yes of ['haan', 'हाँ', 'yes', 'ha ji']) expect(read(yes, safety).danger).toBe(true);
  });

  it('does not panic about a warm charger or a lit lamp', () => {
    expect(read('bhaiya light aa rahi hai par teen number charger garam ho raha hai', step('lights')).danger).not.toBe(true);
    expect(read('laal batti jal rahi hai', step('charger_light')).danger).not.toBe(true);
    expect(read('लाइट जल रही है', step('lights')).danger).not.toBe(true);
  });
});

describe('answers', () => {
  it('understands every way the simulated partners put their answers', () => {
    const questions: Question[] = [
      safety, ...STEP_IDS.map(step), { kind: 'switch_after_reset', step: 'reset_main', target: {} },
    ];
    for (const q of questions) {
      for (const outcome of possibleAnswers(q)) {
        for (let i = 0; i < 6; i++) {
          const text = inWords(q, outcome, () => i / 6);
          if (!text) continue;
          const u = read(text, q, q.kind === 'step' && q.step === 'row_switch' ? 'row' : 'station');
          const heard = q.kind === 'safety' ? (u.danger === null ? 'nothing' : u.danger ? 'danger' : 'clear')
            : q.kind === 'switch_after_reset' ? u.facts.find((f) => f.var === 'main_switch')?.outcome
            : u.done ?? u.facts.find((f) => f.var === q.step)?.outcome;
          expect(heard, `"${text}" to ${q.kind === 'step' ? q.step : q.kind}`).toBe(outcome);
        }
      }
    }
  });

  it('reads short answers in the light of the question', () => {
    expect(fact('nahi', step('lights'))).toEqual(['lights:off']);
    expect(fact('yes', step('lights'))).toEqual(['lights:on']);
    expect(fact('haan', step('vents'))).toEqual(['vents:blocked']);
    expect(fact('no', step('vents'))).toEqual(['vents:clear']);
    expect(fact('band hai', step('charger_light'))).toEqual(['charger_light:off']);
    expect(read('ok', step('replug')).done).toBe('done');
    expect(read('nahi ho raha mujhse', step('replug')).done).toBe('cannot');
  });

  it('picks up news nobody asked for', () => {
    expect(fact('light to aa rahi hai lekin meter me balance khatam hai', step('lights'))).toEqual(['lights:on', 'meter:cut']);
    expect(fact('main switch neeche gira hua hai', step('lights'))).toEqual(['main_switch:down']);
    expect(fact('switch gir gaya hai', step('charger_light'), 'row')).toEqual(['row_switch:down']);
  });

  it('keeps two halves of a sentence apart', () => {
    expect(fact('bhai light to hai lekin charger band hai', step('lights'))).toContain('lights:on');
    expect(fact('meter chal raha hai par balance minus me hai', step('meter'))).toEqual(['meter:cut']);
    expect(read('kar diya par kuch nahi hua', step('restart_charger')).done).toBe('done');
    // Here "par" means "on", not "but".
    expect(fact('charger par koi light nahi', null, 'dock')).toEqual(['charger_light:off']);
  });

  it('copes with everyday ways of saying it', () => {
    expect(fact('light hai', step('lights'))).toEqual(['lights:on']);
    expect(fact('light aa jaa rahi hai', step('lights'))).toEqual(['lights:dim']);
    expect(read('badal di battery', step('swap_test')).done).toBe('done');
    expect(read('kab aayega technician').lang).toBe('hi');
  });

  it('counts how many chargers are off', () => {
    const q = step('how_many');
    const how = (text: string) => fact(text, q, 'dock').find((f) => f.startsWith('how_many'));
    for (const t of ['sab band hai', 'सब बंद हैं', 'saare band hai', 'all of them', 'everything is off', 'sab ki light gayi hai', 'poora band hai']) expect(how(t), t).toBe('how_many:all');
    for (const t of ['ek line band hai', 'पूरी लाइन बंद है', 'one whole row', 'poori ek line', 'the row is off', 'sirf yeh line band hai']) expect(how(t), t).toBe('how_many:row');
    for (const t of ['sirf ek', 'सिर्फ़ एक', 'only one', 'ek hi band hai', 'bas yahi wala', 'just this one', 'केवल एक बंद है', 'only Y4']) expect(how(t), t).toBe('how_many:one');
    for (const t of ['koi nahi', 'कोई नहीं, सब जल रही हैं', 'none', 'sab chal rahe hai', 'all are on', 'koi band nahi hai', 'sab jal rahi hai']) expect(how(t), t).toBe('how_many:none');
    expect(how('pata nahi')).toBeUndefined();
    // The same few words, with the opposite meaning.
    for (const t of ['sab theek hai', 'all are fine', 'ek bhi band nahi hai']) expect(how(t), t).toBe('how_many:none');
    for (const t of ['koi nahi chal raha', 'ek bhi nahi chal raha', 'koi light nahi jal rahi', 'no lights are on', 'एक भी नहीं चल रहा']) expect(how(t), t).toBe('how_many:all');
    for (const t of ['sirf ek band hai baaki sab chal rahe hai', 'only one is off, all the others are on', 'ek band hai']) expect(how(t), t).toBe('how_many:one');
  });

  it('knows which charger is meant', () => {
    expect(read('Y4 ki light laal hai')).toMatchObject({ docks: ['Y4'], facts: [{ var: 'charger_light', outcome: 'red' }] });
    expect(read('r-2 aur b 3 band hai').docks).toEqual(['R2', 'B3']);
  });

  it('notices a claim that everything works, without believing it', () => {
    for (const text of ['theek ho gaya sab chalu hai', 'चालू हो गया', 'its working now', 'chal gaya bhai']) {
      expect(read(text).saysFixed, text).toBe(true);
    }
    expect(read('abhi bhi nahi chal raha').saysFixed).toBe(false);
    expect(read('not working now').saysFixed).toBe(false);
  });

  it('says so when it understands nothing', () => {
    for (const text of ['asdf', 'pata nahi', '???', '', 'kal kitne baje aaoge']) {
      const u = read(text, step('main_switch'));
      expect([u.facts, u.done, u.danger, u.saysFixed], text).toEqual([[], null, null, false]);
    }
  });

  it('answers in the language it was spoken to in', () => {
    expect(read('light nahi hai').lang).toBe('hi');
    expect(read('बिजली नहीं है').lang).toBe('hi');
    expect(read('the lights are off').lang).toBe('en');
  });

  it('is not thrown by long or strange input', () => {
    expect(() => read('😀'.repeat(5000) + ' dhuan '.repeat(2000), step('lights'))).not.toThrow();
    expect(read('<script>alert(1)</script>', step('lights')).facts).toEqual([]);
  });
});
