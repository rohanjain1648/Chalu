import type { CSSProperties } from 'react';
import type { Scenario } from '../../eval/report.ts';
import type { Measure } from './measures.ts';

/**
 * Several measures of the same few ways of working. Every measure has a column and a scale of its
 * own, every way a row. The thin line across a bar is the 95% interval.
 */
export function Bars({ ways, measures }: { ways: readonly Scenario[]; measures: readonly Measure[] }) {
  return (
    <div className="bars" style={{ '--ways': ways.length, '--measures': measures.length } as CSSProperties}>
      <span className="bars-band" style={{ gridRow: 2 + ways.findIndex((s) => s.id === 'chalu') }} />
      <ul className="bars-names" aria-hidden="true">{ways.map((s) => <li key={s.id} data-way={s.id}>{s.name}</li>)}</ul>
      {measures.map((m, k) => <Column key={m.title} at={k + 2} ways={ways} measure={m} />)}
    </div>
  );
}

function Column({ at, ways, measure: { title, note, of, print, text, detail } }: { at: number; ways: readonly Scenario[]; measure: Measure }) {
  const shown = ways.map((way) => ({ way, ...of(way) }));
  const least = Math.min(0, ...shown.map((v) => v.low ?? v.value));
  const most = Math.max(0, ...shown.map((v) => v.high ?? v.value));
  const place = (from: number, to: number): CSSProperties => ({
    insetInlineStart: `${(100 * (Math.min(from, to) - least)) / (most - least || 1)}%`,
    width: `${(100 * Math.abs(to - from)) / (most - least || 1)}%`,
  });
  return (
    <figure tabIndex={0} style={{ '--at': at } as CSSProperties}>
      <figcaption>{title}{note && <small>{note}</small>}</figcaption>
      <ul>
        {shown.map(({ way, value, low, high, split }) => {
          const more = detail?.(way) ?? (low === undefined || high === undefined ? '' : `${print(low)} to ${print(high)}`);
          return (
            <li key={way.id} data-way={way.id}>
              <span className="bars-name">{way.name} </span>
              <b data-none={text && !/\d/.test(text(way))}>{text?.(way) ?? print(value)}</b>
              <span className="bars-track" aria-hidden="true">
                <span className="zero" style={place(0, 0)} />
                {split
                  ? <><span className="fill" data-part="first" style={place(0, split[0])} /><span className="fill" data-part="second" style={place(split[0], split[0] + split[1])} /></>
                  : <span className="fill" data-below={value < 0} style={place(0, value)} />}
                {low !== undefined && high !== undefined && <span className="interval" style={place(low, high)} />}
              </span>
              {more && <small className="bars-more"> {more}</small>}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
