import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { Scenario } from '../../eval/report.ts';
import { duration, share } from '../shared/format.ts';

const FIRST = 5;
const LAST = 1080;
const WIDE = { left: 52, right: 196, top: 10, bottom: 50, ticks: [5, 10, 20, 30, 60, 120, 240, 480, 1080] };
const NARROW = { left: 42, right: 16, top: 10, bottom: 50, ticks: [5, 15, 60, 240, 1080] };

/**
 * How many faults were over after so many minutes. Chalu is the point and the others are context.
 * The first minutes matter most, so time is on a logarithmic scale. On a wide screen the names
 * stand at the ends of the lines. On a narrow one the values stay open below the lines, sorted
 * the way the lines are.
 */
export function Curve({ lines }: { lines: readonly Scenario[] }) {
  const plot = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(plot);
  const [chosen, choose] = useState<number | null>(null);
  const times = lines[0]!.over.map((o) => o.minutes);
  const hour = times.indexOf(60);
  const i = chosen ?? hour;

  const narrow = w < 640;
  const { left, right, top, bottom, ticks } = narrow ? NARROW : WIDE;
  const x = (min: number) => left + (Math.log(min / FIRST) / Math.log(LAST / FIRST)) * (w - left - right);
  const y = (part: number) => top + (1 - part) * (h - top - bottom);
  const cross = x(times[i]!);
  const open = narrow || chosen !== null;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    choose(times.reduce((best, m, k) => (Math.abs(x(m) - px) < Math.abs(x(times[best]!) - px) ? k : best), 0));
  };
  const key = (e: KeyboardEvent) => {
    const to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, Home: 0, End: times.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    choose(Math.min(times.length - 1, Math.max(0, to)));
  };

  const sorted = [...lines].sort((a, b) => b.over[i]!.share - a.over[i]!.share);
  // At rest, the two numbers of the headline.
  const [upper, lower] = sorted.filter((l) => l.id === 'chalu' || l.id === 'desk') as [Scenario, Scenario];
  return (
    <figure className="curve">
      <figcaption id="curve-title">Share of the faults that were over</figcaption>
      <div
        ref={plot} className="curve-plot" role="slider" tabIndex={0} aria-labelledby="curve-title"
        aria-valuemin={0} aria-valuemax={times.length - 1} aria-valuenow={i}
        aria-valuetext={`After ${duration(times[i]!)}: ${sorted.map((l) => `${l.name} ${share(l.over[i]!.share)}`).join(', ')}`}
        onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType === 'mouse' && choose(null)}
        onFocus={() => choose((c) => c ?? hour)} onBlur={() => choose(null)} onKeyDown={key}
      >
        {w > 0 && (
          <svg width={w} height={h} aria-hidden="true">
            {[0, 0.25, 0.5, 0.75, 1].map((p) => (
              <g key={p}>
                <line className="grid" x1={left} x2={w - right} y1={y(p)} y2={y(p)} />
                <text className="tick" x={left - 9} y={y(p) + 5} textAnchor="end">{p * 100}%</text>
              </g>
            ))}
            {ticks.map((m) => <text key={m} className="tick" x={x(m)} y={h - bottom + 21} textAnchor={narrow && m === LAST ? 'end' : 'middle'}>{duration(m)}</text>)}
            <text className="tick" x={left} y={h - 7}>{narrow ? 'since something broke, first minutes stretched' : 'since something broke, with the first minutes stretched'}</text>
            <line className="cross" x1={cross} x2={cross} y1={top} y2={h - bottom} />
            {lines.map((l) => (
              <g key={l.id} data-way={l.id}>
                <path className="line" d={l.over.map((o, k) => `${k ? 'L' : 'M'}${x(o.minutes).toFixed(1)} ${y(o.share).toFixed(1)}`).join('')} />
                <circle className="dot" cx={x(LAST)} cy={y(l.over.at(-1)!.share)} r="4.5" />
              </g>
            ))}
            {(open ? lines : [upper, lower]).map((l) => <circle key={l.id} data-way={l.id} className="dot" cx={cross} cy={y(l.over[i]!.share)} r="5" />)}
            {!open && (
              <>
                <text className="value" x={cross - 10} y={y(upper.over[i]!.share) - 10} textAnchor="end">{share(upper.over[i]!.share)}</text>
                <text className="value" x={cross + 10} y={y(lower.over[i]!.share) + 24}>{share(lower.over[i]!.share)}</text>
              </>
            )}
            {!narrow && endLabels(lines, y).map(({ line, at }) => (
              <g key={line.id} data-way={line.id}>
                <path className="leader" d={`M${x(LAST) + 8} ${y(line.over.at(-1)!.share)}L${x(LAST) + 24} ${at}`} />
                <text className="name" x={x(LAST) + 30} y={at + 5}>{line.name}</text>
              </g>
            ))}
          </svg>
        )}
      </div>
      {open && w > 0 && (
        <div
          className="reading" aria-hidden="true" data-place={narrow ? 'below' : cross > w - 340 ? 'left' : 'right'}
          style={narrow ? undefined : { insetInlineStart: cross }}
        >
          <p>Over after {duration(times[i]!)}</p>
          <ul>{sorted.map((l) => <li key={l.id} data-way={l.id}><i /><b>{share(l.over[i]!.share)}</b>{l.name}</li>)}</ul>
        </div>
      )}
    </figure>
  );
}

/** Names next to the ends of the lines, moved apart where the lines end together. */
function endLabels(lines: readonly Scenario[], y: (part: number) => number): { line: Scenario; at: number }[] {
  const end = (l: Scenario) => l.over.at(-1)!.share;
  let lowest = -Infinity;
  return [...lines].sort((a, b) => end(b) - end(a)).map((line) => {
    lowest = Math.max(y(end(line)), lowest + 23);
    return { line, at: lowest };
  });
}

function useSize(of: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = of.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [of]);
  return size;
}
