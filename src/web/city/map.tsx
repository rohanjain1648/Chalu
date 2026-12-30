import type { KeyboardEvent, MouseEvent } from 'react';
import type { SessionView } from '../../core/session.ts';
import type { Point, Row } from '../../core/types.ts';
import { ROWS } from '../../core/types.ts';
import type { StationDot, SupplyView, TechnicianDot } from '../../core/view/snapshot.ts';
import type { Anchor } from '../shared/popover.tsx';
import { signWord } from '../station/sign.tsx';

/** Kilometres to drawing units, north up. */
const KM = 84;
const WEST = -1.95;
const NORTH = 4.15;
const WIDTH = 7.85 * KM;
const HEIGHT = 8.15 * KM;
const px = (p: Point): Point => ({ x: (p.x - WEST) * KM, y: (NORTH - p.y) * KM });

/** Where each supply line is fed from, and which side of a sign has room for its name. */
const SOURCE: Record<string, Point> = {
  'North 1': { x: 0.75, y: -0.55 },
  'East 2': { x: 3.55, y: 0.55 },
  'River 3': { x: 0.95, y: 1.85 },
  'South 4': { x: 2.2, y: -2.75 },
  'Ring 5': { x: 3.1, y: 3.2 },
};
const SIDE: Record<string, 'left' | 'above'> = { LXN: 'left', SKP: 'left', PRV: 'left', PDN: 'left', GTC: 'left', KKD: 'left', PTG: 'above', SHD: 'left' };

/** Roof, open sides, floor and two wheels. */
const RICKSHAW = 'M-8 -7h13l3 5v5h-1a2.500 2.500 0 0 1-5 0h-5a2.500 2.500 0 0 1-5 0h-1v-5h2v-3h-1ZM-4 -5v3h3v-3ZM1 -5v3h4l-1.700-3Z';

interface Props {
  view: SessionView;
  onStation: (id: string) => void;
  onLine: (name: string, anchor: Anchor) => void;
}

export function CityMap({ view, onStation, onLine }: Props) {
  const place = new Map(view.stations.map((s) => [s.id, px(s)]));
  return (
    <svg className="map" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-label="Map of the stations and their supply lines">
      <River />
      {view.supply.map((f) => <Cables key={f.name} supply={f} place={place} />)}
      {view.traffic.map((d) => {
        const { x, y } = px(d);
        // A rickshaw cut in half at the edge looks like a mistake.
        if (x < 12 || x > WIDTH - 12 || y < 12 || y > HEIGHT - 12) return null;
        return <path key={d.id} className="on-the-road" data-promised={d.promised} style={{ transform: `translate(${x}px, ${y}px)` }} d={RICKSHAW} />;
      })}
      {view.supply.map((f) => <Source key={f.name} supply={f} onClick={onLine} />)}
      {view.stations.map((s) => <Station key={s.id} station={s} at={place.get(s.id)!} onClick={onStation} />)}
      {view.technicians.map((t) => <Technician key={t.id} technician={t} />)}
    </svg>
  );
}

function River() {
  const bank = [[-1.75, 4.6], [-1.35, 2.8], [-1.5, 1.2], [-1.15, -0.4], [-0.75, -1.9], [0.25, -3.2], [0.75, -4.6]].map(([x, y]) => px({ x: x!, y: y! }));
  const d = bank.map((p, i) => {
    if (i === 0) return `M${p.x} ${p.y}`;
    const next = bank[i + 1];
    return next ? `Q${p.x} ${p.y} ${(p.x + next.x) / 2} ${(p.y + next.y) / 2}` : `L${p.x} ${p.y}`;
  }).join('');
  const label = px({ x: -1.34, y: 0.95 });
  return (
    <g className="river" aria-hidden="true">
      <path d={d} />
      <text x={label.x} y={label.y} transform={`rotate(82 ${label.x} ${label.y})`}>Yamuna</text>
    </g>
  );
}

/** Three phases side by side to every station. Colour means there is current in it. */
function Cables({ supply: f, place }: { supply: SupplyView; place: ReadonlyMap<string, Point> }) {
  const from = px(SOURCE[f.name] ?? { x: 0, y: 0 });
  return (
    <g className="cables" data-weak={f.line === 'weak'}>
      {f.stations.map((id) => {
        const to = place.get(id)!;
        const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
        const side = { x: (-(to.y - from.y) / far) * 3.6, y: ((to.x - from.x) / far) * 3.6 };
        return ROWS.map((row: Row, i) => {
          const o = { x: side.x * (i - 1), y: side.y * (i - 1) };
          return <path key={id + row} data-row={row} data-live={f.phases[row]} d={`M${from.x + o.x} ${from.y + o.y}L${to.x + o.x} ${to.y + o.y}`} />;
        });
      })}
    </g>
  );
}

const pressable = (press: (e: MouseEvent | KeyboardEvent) => void) => ({
  role: 'button',
  tabIndex: 0,
  onClick: press,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    press(e);
  },
});

const LINE_WORDS: Record<SupplyView['line'], string> = { on: '', weak: 'low voltage', off: 'no power' };

function Source({ supply: f, onClick }: { supply: SupplyView; onClick: Props['onLine'] }) {
  const { x, y } = px(SOURCE[f.name] ?? { x: 0, y: 0 });
  const lost = ROWS.filter((r) => !f.phases[r]);
  const words = f.line === 'on' && lost.length ? `phase ${lost.join(' and ')} missing` : LINE_WORDS[f.line];
  return (
    <g
      className="source" data-off={f.line === 'off'} transform={`translate(${x} ${y})`}
      {...pressable((e) => onClick(f.name, e.currentTarget as Anchor))} aria-label={`Supply line ${f.name}${words && `, ${words}`}`}
    >
      <rect x="-31" y="-12" width="62" height="24" rx="3" />
      <text y="5">{f.name}</text>
      {words && <text className="source-words" y="26">{words}</text>}
    </g>
  );
}

function Station({ station: s, at, onClick }: { station: StationDot; at: Point; onClick: (id: string) => void }) {
  const { hi, en } = signWord(s.sign);
  const side = SIDE[s.id];
  const [dx, dy, anchor] = side === 'left' ? [-33, -1, 'end'] as const : side === 'above' ? [0, -36, 'middle'] as const : [33, -1, 'start'] as const;
  return (
    <g className="place" transform={`translate(${at.x} ${at.y})`} {...pressable(() => onClick(s.id))} aria-label={`${s.name}: ${en}. ${s.trouble ?? 'No open case'}`}>
      <rect className="place-sign" data-state={s.sign} x="-27" y="-14" width="54" height="28" rx="3" />
      {s.sign === 'partly' && <path className="place-half" d="M27 -11v22a3 3 0 0 1-3 3H-3l6-28h21a3 3 0 0 1 3 3Z" />}
      <text className="place-word" data-state={s.sign} y="6.500" lang="hi">{s.sign === 'unknown' ? '?' : s.sign === 'partly' ? 'आधा' : hi}</text>
      <text className="place-name" x={dx} y={dy} textAnchor={anchor}>{s.name}</text>
      <text className="place-more" x={dx} y={dy + 16} textAnchor={anchor}>{s.ready} charged</text>
    </g>
  );
}

function Technician({ technician: t }: { technician: TechnicianDot }) {
  const { x, y } = px(t);
  return (
    <g className="technician" data-busy={t.to !== null} style={{ transform: `translate(${x}px, ${y + 30}px)` }}>
      <circle r="10" />
      <path d="M4.600 -2.700 2.600 -0.700 0.700 -2.600 2.700 -4.600a3.200 3.200 0 0 0-4.200 4.100l-3.700 3.700a1.300 1.300 0 0 0 1.900 1.900l3.700-3.700a3.200 3.200 0 0 0 4.200-4.100Z" />
      <text x="14" y="4.500">{t.name}</text>
    </g>
  );
}
