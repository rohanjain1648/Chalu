import { useEffect, useState } from 'react';
import type { Command, SessionView } from '../../core/session.ts';
import type { Around, Host } from '../host.ts';
import { Phone } from '../station/phone.tsx';

/** The partner's phone on a real one. It follows the station that everybody is looking at. */
export function PhonePage({ host, view, around, send }: { host: Host; view: SessionView; around: Around; send: (c: Command) => void }) {
  const height = useVisibleHeight();
  const { station } = view;
  if (host.kind === 'page' || around.link === 'gone') {
    return (
      <main className="phone-page phone-gone">
        <h1>This city is closed</h1>
        <p>Its link has run out. Scan the code on the big screen again.</p>
      </main>
    );
  }
  return (
    <main className="phone-page" style={{ height }}>
      {around.link === 'lost' && <p className="phone-lost" role="status">No connection. Trying again.</p>}
      <Phone
        station={station} send={send} reading={around.reading}
        empty={<>You are {station.partner} at {station.name}. Break something on the big screen, and Chalu will write to you here.</>}
      />
    </main>
  );
}

/** The keyboard covers a page instead of making it smaller, so this follows the part that can be seen. */
function useVisibleHeight(): number | undefined {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return;
    const changed = () => {
      // Zoomed in with two fingers: leave everything where it is.
      if (Math.abs(seen.scale - 1) > 0.01) return;
      setHeight(seen.height);
      scrollTo(0, 0);
    };
    changed();
    seen.addEventListener('resize', changed);
    return () => seen.removeEventListener('resize', changed);
  }, []);
  return height;
}
