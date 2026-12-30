import type { Sign as SignState } from '../../core/view/snapshot.ts';

const WORDS: Record<SignState, { hi: string; en: string }> = {
  running: { hi: 'चालू', en: 'Running' },
  partly: { hi: 'आधा चालू', en: 'Partly running' },
  closed: { hi: 'बंद', en: 'Closed' },
  danger: { hi: 'खतरा', en: 'Danger, stay away' },
  unknown: { hi: 'पता नहीं', en: 'No data' },
};

/** The board over the shop. It swings round only when the agent has proof. */
export function Sign({ state }: { state: SignState }) {
  const { hi, en } = WORDS[state];
  return (
    <div className="sign" role="status" aria-live="polite">
      {/* A new key makes the board swing in again. */}
      <div key={state} className="sign-board" data-state={state}>
        <span className="sign-word" lang="hi">{hi}</span>
        <span className="sign-small">{en}</span>
      </div>
    </div>
  );
}

export const signWord = (s: SignState) => WORDS[s];
