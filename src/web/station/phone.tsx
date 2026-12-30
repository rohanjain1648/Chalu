import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatLine } from '../../core/case/types.ts';
import type { Command } from '../../core/session.ts';
import type { PartnerAs } from '../../core/twin/people.ts';
import type { Lang, Text } from '../../core/types.ts';
import type { AskView, StationView } from '../../core/view/snapshot.ts';
import type { Around } from '../host.ts';
import { clock } from '../shared/format.ts';
import { Mic, Speaker } from '../shared/icons.tsx';
import { canListen, listen, speak } from '../shared/speech.ts';

type Send = (c: Command) => void;

/** Who is at the other end. Anyone can take the partner's place. */
const BEHAVIOUR: Record<PartnerAs, string> = {
  helpful: 'is helpful',
  mistaken: 'often gets it wrong',
  bluffing: 'says “done” without doing it',
  silent: 'does not answer',
  me: 'is played by you',
};

export function PartnerSwitch({ station: s, send, onPhone }: { station: StationView; send: Send; onPhone: boolean }) {
  return (
    <label className="partner-switch">
      <span>{s.partner}</span>
      <select value={s.partnerAs ?? 'helpful'} onChange={(e) => send({ do: 'partner', station: s.id, as: e.target.value as PartnerAs })}>
        {Object.entries(BEHAVIOUR).map(([as, words]) => <option key={as} value={as}>{as === 'me' && onPhone ? 'is played on a phone' : words}</option>)}
      </select>
    </label>
  );
}

/** The partner's phone, exactly as they would read it. */
export function Phone({ station: s, send, reading, empty }: { station: StationView; send: Send; reading: Around['reading']; empty?: ReactNode }) {
  const mine = s.partnerAs === 'me';
  /** Whoever presses a button takes the partner's place from then on. */
  const act = (c: Command) => {
    if (!mine) send({ do: 'partner', station: s.id, as: 'me' });
    send(c);
  };
  return (
    <section className="phone" aria-label={`${s.partner}’s phone`}>
      <header>
        <div>
          <strong>Chalu</strong>
          <span>{s.name}</span>
        </div>
        <div className="languages" role="group" aria-label="Language">
          {(['hi', 'en'] as const).map((lang) => (
            <button key={lang} type="button" lang={lang} aria-pressed={s.lang === lang} onClick={() => send({ do: 'language', station: s.id, lang })}>
              {lang === 'hi' ? 'हिंदी' : 'English'}
            </button>
          ))}
        </div>
      </header>
      <Thread chat={s.chat} lang={s.lang} reading={reading.filter((m) => m.station === s.id).map((m) => m.text)} empty={empty ?? 'No messages. Chalu writes only when it needs something.'} />
      {s.ask && <Answers ask={s.ask} lang={s.lang} mine={mine} partner={s.partner} pick={(outcome, really) => act({ do: 'answer', station: s.id, outcome, really })} />}
      <Typing lang={s.lang} say={(text) => act({ do: 'say', station: s.id, text })} />
    </section>
  );
}

function Thread({ chat, lang, reading, empty }: { chat: readonly ChatLine[]; lang: Lang; reading: readonly string[]; empty: ReactNode }) {
  const end = useRef<HTMLOListElement>(null);
  const last = chat.at(-1);
  useLayoutEffect(() => {
    end.current!.scrollTop = end.current!.scrollHeight;
  }, [last?.t, chat.length, lang, reading.length]);
  return (
    <ol className="thread" ref={end} aria-live="polite">
      {chat.length === 0 && reading.length === 0 && <li className="thread-empty">{empty}</li>}
      {chat.map((l, i) => <Bubble key={`${l.t} ${i}`} line={l} lang={lang} />)}
      {reading.map((text) => <li key={text} className="bubble" data-from="partner" data-reading><p>{text}</p><span className="bubble-foot">Claude is reading</span></li>)}
    </ol>
  );
}

function Bubble({ line: l, lang }: { line: ChatLine; lang: Lang }) {
  return (
    <li className="bubble" data-from={l.from} data-tone={l.tone}>
      <Both text={l.text} lang={lang} />
      <span className="bubble-foot">
        {l.from === 'agent' && typeof l.text !== 'string' && (
          <button type="button" aria-label="Read it aloud" onClick={() => speak((l.text as Text)[lang], lang)}><Speaker /></button>
        )}
        <time>{clock(l.t)}</time>
      </span>
    </li>
  );
}

/** The partner's language first. English underneath, for whoever is watching. */
const Both = ({ text, lang }: { text: Text | string; lang: Lang }) =>
  typeof text === 'string' ? <p>{text}</p> : (
    <>
      <p lang={lang}>{text[lang]}</p>
      {lang === 'hi' && <p className="in-english">{text.en}</p>}
    </>
  );

function Answers({ ask, lang, mine, partner, pick }: { ask: AskView; lang: Lang; mine: boolean; partner: string; pick: (outcome: string, really: boolean) => void }) {
  return (
    <div className="answers">
      {!mine && <p>{partner} is about to answer. Press a button to answer instead.</p>}
      <div>
        {ask.buttons.map((b) => (
          <button key={b.outcome} type="button" onClick={() => pick(b.outcome, true)}>
            <span lang={lang}>{b.label[lang]}</span>
            {lang === 'hi' && <span className="in-english">{b.label.en}</span>}
          </button>
        ))}
      </div>
      {ask.doing && <button type="button" className="quiet" onClick={() => pick('done', false)}>Say it is done without doing it</button>}
    </div>
  );
}

function Typing({ lang, say }: { lang: Lang; say: (text: string) => void }) {
  const [text, setText] = useState('');
  const [hearing, setHearing] = useState(false);
  const submit = (words: string) => {
    const said = words.trim();
    if (said) say(said);
    setText('');
  };
  const record = () => {
    setHearing(true);
    listen(lang, { heard: submit, ended: () => setHearing(false) });
  };
  return (
    <form className="typing" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
      <input
        value={text} onChange={(e) => setText(e.target.value)} maxLength={300} aria-label="Write to Chalu"
        placeholder={hearing ? 'Listening' : lang === 'hi' ? 'switch gir gaya hai' : 'the switch is down'}
      />
      {canListen && <button type="button" aria-label="Speak" aria-pressed={hearing} title="Your browser sends the recording to its maker to turn it into text" onClick={record}><Mic /></button>}
      <button type="submit" disabled={!text.trim()}>Send</button>
    </form>
  );
}
