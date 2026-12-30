import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const GAP = 8;

/** Something on the page or in a drawing that can be clicked and get the focus back. */
export type Anchor = Element & HTMLOrSVGElement;

/** A small menu next to the thing that was clicked. Escape or a click elsewhere closes it. */
export function Popover({ anchor, onClose, label, children }: { anchor: Anchor; onClose: () => void; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const b = box.current!.getBoundingClientRect();
    const right = a.right + GAP;
    const left = right + b.width < innerWidth - GAP ? right : Math.max(GAP, a.left - b.width - GAP);
    const top = Math.min(Math.max(GAP, a.top - 12), innerHeight - b.height - GAP);
    setAt({ left, top });
    box.current!.querySelector('button')?.focus();
  }, [anchor]);

  useEffect(() => {
    const press = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);

  return (
    <div ref={box} className="popover" role="dialog" aria-label={label} style={at ? { left: at.left, top: at.top } : { visibility: 'hidden', left: 0, top: 0 }}>
      {children}
    </div>
  );
}
