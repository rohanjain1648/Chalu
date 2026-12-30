import type { Lang } from '../../core/types.ts';

/** Reading aloud and listening, with what the browser already has. Many partners would rather talk than type. */

const LOCALE: Record<Lang, string> = { hi: 'hi-IN', en: 'en-IN' };

interface Recognition {
  lang: string;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void;
  start(): void;
}
const Recogniser = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition
  ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

export const canListen = Recogniser !== undefined;

export function listen(lang: Lang, on: { heard: (text: string) => void; ended: () => void }): void {
  const r = new Recogniser!();
  r.lang = LOCALE[lang];
  r.onresult = (e) => on.heard(e.results[0]?.[0]?.transcript ?? '');
  r.onend = on.ended;
  r.start();
}

export function speak(text: string, lang: Lang): void {
  const words = new SpeechSynthesisUtterance(text);
  words.lang = LOCALE[lang];
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === LOCALE[lang]);
  if (voice) words.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(words);
}
