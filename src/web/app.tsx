import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import type { Command, SessionView } from '../core/session.ts';
import { phoneRoom, type Host } from './host.ts';
import { PhonePage } from './phone/page.tsx';
import { clock } from './shared/format.ts';
import { Pause, Play } from './shared/icons.tsx';
import { StationPage } from './station/page.tsx';

const PAGES = [
  { path: '', name: 'Station' },
  { path: 'city', name: 'City' },
  { path: 'proof', name: 'Proof' },
] as const;
type Page = (typeof PAGES)[number]['path'];

const Proof = lazy(() => import('./proof/page.tsx'));
const City = lazy(() => import('./city/page.tsx'));

function pageOf(hash: string): Page {
  const path = hash.replace(/^#\/?/, '').split('/')[0];
  return PAGES.find((p) => p.path === path)?.path ?? '';
}

function usePage(): Page {
  const [page, setPage] = useState(() => pageOf(location.hash));
  useEffect(() => {
    const changed = () => setPage(pageOf(location.hash));
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
  }, []);
  return page;
}

export function App({ host }: { host: Host }) {
  const view = useSyncExternalStore(host.subscribe, () => host.view());
  const around = useSyncExternalStore(host.subscribe, () => host.around());
  const page = usePage();
  const send = (c: Command) => host.send(c);
  // Going there from another page loads everything anew, see connect().
  if (phoneRoom(location.hash)) return <PhonePage host={host} view={view} around={around} send={send} />;
  return (
    <div className="app" data-page={page || 'station'}>
      <header className="top">
        <a className="wordmark" href="#/">Chalu</a>
        <nav aria-label="Pages">
          {PAGES.map((p) => <a key={p.path} href={`#/${p.path}`} aria-current={p.path === page ? 'page' : undefined}>{p.name}</a>)}
        </nav>
        {around.link !== 'up' && <p className="lost" role="status">No connection to the server. Trying again.</p>}
        {page !== 'proof' && <Clock view={view} send={send} />}
      </header>
      {view.story && page !== 'proof' && <Caption story={view.story} stop={() => send({ do: 'story', play: false })} />}
      <Suspense fallback={null}>
        {page === '' && <StationPage view={view} around={around} phone={host.phone} send={send} saveRecord={() => void save(host)} />}
        {page === 'city' && <City view={view} send={send} />}
        {page === 'proof' && <Proof />}
      </Suspense>
    </div>
  );
}

function Clock({ view, send }: { view: SessionView; send: (c: Command) => void }) {
  const { speed, pace, yourTurn } = view.clock;
  const paused = speed === 'pause';
  return (
    <div className="clock">
      {!view.story && view.station.cases.length > 0 && <button type="button" className="plain" onClick={() => send({ do: 'story', play: true })}><Play />Play the story</button>}
      <p>
        <time>{clock(view.t)}</time>
        <span>{paused ? 'paused' : yourTurn ? 'waiting for you' : `${pace} times real speed`}</span>
      </p>
      <button type="button" className="plain square" aria-label={paused ? 'Go on' : 'Pause'} onClick={() => send({ do: 'clock', speed: paused ? 'play' : 'pause' })}>
        {paused ? <Play /> : <Pause />}
      </button>
      <button type="button" className="plain" aria-pressed={speed === 'fast'} onClick={() => send({ do: 'clock', speed: speed === 'fast' ? 'play' : 'fast' })}>Faster</button>
      <button type="button" className="plain" onClick={() => send({ do: 'restart' })}>Start again</button>
    </div>
  );
}

function Caption({ story, stop }: { story: NonNullable<SessionView['story']>; stop: () => void }) {
  return (
    <div className="caption">
      <p key={story.scene} aria-live="polite">{story.say}</p>
      <button type="button" onClick={stop}>Stop the story</button>
      <div className="caption-steps" role="img" aria-label={`Part ${story.scene} of ${story.of}`}>
        {Array.from({ length: story.of }, (_, i) => <span key={i} data-done={i < story.scene} />)}
      </div>
    </div>
  );
}

async function save(host: Host): Promise<void> {
  const lines = (await host.record()).map((e) => JSON.stringify(e)).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines], { type: 'application/x-ndjson' }));
  a.download = 'chalu-record.jsonl';
  a.click();
  URL.revokeObjectURL(a.href);
}
