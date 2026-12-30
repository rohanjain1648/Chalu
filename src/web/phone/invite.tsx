import { useCallback, useEffect, useRef, useState } from 'react';
import { isLocal } from '../host.ts';
import { Popover } from '../shared/popover.tsx';

/** A small button with the address of the partner's phone, to be scanned with a real one. */
export function Invite({ address, partner }: { address: string; partner: string }) {
  const [isOpen, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);
  return (
    <>
      <button ref={button} type="button" className="plain square" aria-expanded={isOpen} aria-label="Use a real phone" title="Use a real phone" onClick={() => setOpen(!isOpen)}>
        <Code />
      </button>
      {isOpen && button.current && (
        <Popover anchor={button.current} onClose={close} label="Use a real phone">
          <div className="invite">
            <h3>Be {partner} on your own phone</h3>
            <Square text={address} />
            <a href={address} target="_blank" rel="noopener">{address.replace(/^https?:\/\//, '')}</a>
            <p>{isLocal(address) ? 'Only this computer can open this address. To use a real phone, start the server with “npm start -- --lan”.' : 'Whoever opens it answers instead of the simulated partner.'}</p>
          </div>
        </Popover>
      )}
    </>
  );
}

/** The library is only loaded when somebody wants to see a code. */
function Square({ text }: { text: string }) {
  const [code, setCode] = useState<{ size: number; path: string } | null>(null);
  useEffect(() => {
    let isWanted = true;
    void import('qrcode').then(({ create }) => {
      const { size, data } = create(text, { errorCorrectionLevel: 'M' }).modules;
      const path = Array.from(data, (dark, i) => (dark ? `M${i % size} ${Math.floor(i / size)}h1v1h-1z` : '')).join('');
      if (isWanted) setCode({ size, path });
    });
    return () => void (isWanted = false);
  }, [text]);
  // Scanners need four empty modules around it.
  return (
    <svg className="invite-code" viewBox={code ? `-4 -4 ${code.size + 8} ${code.size + 8}` : '0 0 1 1'} role="img" aria-label="Code to scan with a phone" shapeRendering="crispEdges">
      {code && <path d={code.path} />}
    </svg>
  );
}

const Code = () => (
  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2z" fill="none" stroke="currentColor" strokeWidth="1.500" />
    <path d="M4 4h1v1H4zM11 4h1v1h-1zM4 11h1v1H4zM9 9h2v2H9zM12 9h2v2h-2zM9 12h2v2H9zM12 12h2v2h-2z" fill="currentColor" />
  </svg>
);
