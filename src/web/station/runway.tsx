import type { DriverView, StationView } from '../../core/view/snapshot.ts';
import { clock, many } from '../shared/format.ts';
import { Rickshaw } from '../shared/icons.tsx';

const SPAN = 45;
const TICKS = [0, 15, 30, 45];
const place = (minutes: number) => `${(Math.min(minutes, SPAN) / SPAN) * 100}%`;

/** Who is on the way, and whether there will be a battery for them. */
export function Runway({ station: s }: { station: StationView }) {
  const coming = s.drivers.filter((d) => d.etaMin <= SPAN);
  const worst = s.cases.find((c) => c.ifNothing)?.ifNothing;
  const emptyIn = worst?.emptyIn ?? null;
  const showEmpty = emptyIn !== null && emptyIn < SPAN;
  const latest = s.moved.slice(-3).reverse();
  return (
    <div className="runway">
      <div className="track">
        {showEmpty && (
          <div className="track-empty" style={{ left: place(emptyIn) }}>
            <span>{emptyIn < 1 ? 'No charged batteries left' : 'No charged batteries from here on'}</span>
          </div>
        )}
        {TICKS.map((t) => (
          <span key={t} className="track-tick" data-last={t === SPAN} style={{ left: place(t) }}>{t === 0 ? 'here' : `${t} min`}</span>
        ))}
        {coming.map((d, i) => <Coming key={d.id} driver={d} lane={i % 2} />)}
      </div>
      <p className="runway-words">
        {coming.length ? many(coming.length, 'driver') : 'Nobody is'} on the way.{' '}
        {latest.length > 0 && (
          <>Sent elsewhere: {latest.map((m, i) => (
            <span key={`${m.driver} ${m.t}`} title={`Told at ${clock(m.t)}: ${m.text.en}`}>{i > 0 && ', '}{m.driver} to {m.to}</span>
          ))}{s.moved.length > latest.length && ` and ${s.moved.length - latest.length} more`}.</>
        )}
      </p>
    </div>
  );
}

const Coming = ({ driver: d, lane }: { driver: DriverView; lane: number }) => (
  <span className="coming" data-lane={lane} data-promised={d.promised} style={{ left: place(d.etaMin) }} title={`${d.name}, ${Math.round(d.etaMin)} minutes away${d.promised ? ', two batteries kept' : ''}`}>
    <Rickshaw />
  </span>
);
