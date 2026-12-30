import { useState } from 'react';
import type { Command, SessionView } from '../../core/session.ts';
import type { DayView, Incident, SupplyView } from '../../core/view/snapshot.ts';
import { clock, list, many, whole } from '../shared/format.ts';
import { Popover, type Anchor } from '../shared/popover.tsx';
import { CityMap } from './map.tsx';
import '../styles/city.css';

type Send = (c: Command) => void;

/** Fifteen stations at once. One cause outside is one incident, however many stations go dark. */
export default function City({ view, send }: { view: SessionView; send: Send }) {
  const [open, setOpen] = useState<{ line: string; anchor: Anchor } | null>(null);
  const look = (station: string) => {
    send({ do: 'look', station });
    location.hash = '#/';
  };
  const close = () => {
    open?.anchor.focus();
    setOpen(null);
  };
  const running = view.stations.filter((s) => s.sign === 'running').length;
  const inIncident = new Set(view.incidents.flatMap((i) => i.stations));
  const others = view.stations.filter((s) => s.trouble && !inIncident.has(s.name));
  const line = open && view.supply.find((f) => f.name === open.line);
  return (
    <main className="city">
      <CityMap view={view} onStation={look} onLine={(name, anchor) => setOpen({ line: name, anchor })} />
      <div className="city-words">
        <h1>{running === view.stations.length ? `All ${running} stations are running` : `${running} of ${view.stations.length} stations are running`}</h1>
        {view.incidents.map((i) => <Outage key={`${i.feeder} ${i.cause}`} incident={i} />)}
        {others.length > 0 && (
          <table className="open-cases">
            <caption>Being looked after</caption>
            <thead><tr><th>Station</th><th>What</th><th>Now</th></tr></thead>
            <tbody>
              {others.map((s) => (
                <tr key={s.id}>
                  <td><button type="button" className="quiet" onClick={() => look(s.id)}>{s.name}</button></td>
                  <td>{s.trouble}</td>
                  <td>{s.doing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {others.length + view.incidents.length === 0 && (
          <p>Click a supply line on the map to cut the power there, or a station to go and see it. Or let everything happen at once.</p>
        )}
        <button type="button" className="plain" onClick={() => send({ do: 'bad_evening' })}>Start a bad evening in the whole city</button>
        <Day day={view.day} />
        {view.repeats.length > 0 && (
          <section>
            <h2>Chargers that keep failing</h2>
            <p>{list(view.repeats.map((r) => `${r.dock} at ${r.station} (${r.times} times)`))}. Next time a technician goes straight away.</p>
          </section>
        )}
        <p className="fine-print">
          The neighbourhoods are real. The stations, people and numbers are invented, and everything runs in a simulation.
          The small rickshaws are drivers on their way. Green ones have two batteries kept for them.
        </p>
      </div>
      {open && line && (
        <Popover anchor={open.anchor} onClose={close} label={`What to do to ${line.name}`}>
          <Line line={line} pick={(what) => { send({ do: 'area', feeder: line.name, what }); close(); }} />
        </Popover>
      )}
    </main>
  );
}

function Outage({ incident: i }: { incident: Incident }) {
  return (
    <section className="incident">
      <h2>{i.cause} on supply line {i.feeder}</h2>
      <p>
        {i.stations.length > 1 ? `One incident, not ${i.stations.length}: ` : ''}{list(i.stations)}, since {clock(i.since)}.{' '}
        {i.questions === 0 ? 'No partner was asked anything' : `Partners were asked ${many(i.questions, 'question')}`}, and {i.moved === 0 ? 'no driver had to be sent elsewhere' : `${many(i.moved, 'driver')} ${i.moved === 1 ? 'was' : 'were'} sent elsewhere`}.{' '}
        {i.testing > 0 ? `The power is back, and ${i.testing === i.stations.length ? 'every charger there is' : `${many(i.testing, 'station')} ${i.testing === 1 ? 'is' : 'are'}`} being tested.` : 'Every charger is tested when the power is back.'}
      </p>
    </section>
  );
}

function Line({ line, pick }: { line: SupplyView; pick: (what: 'cut' | 'weak' | 'back') => void }) {
  const well = line.line === 'on' && line.phases.R && line.phases.Y && line.phases.B;
  return (
    <div className="deeds">
      <h3>Supply line {line.name}</h3>
      <p className="deeds-reading">Feeds {many(line.stations.length, 'station')}.</p>
      <ul>
        {well ? (
          <>
            <li><button type="button" onClick={() => pick('cut')}>Cut the power</button></li>
            <li><button type="button" onClick={() => pick('weak')}>Make the voltage drop</button></li>
          </>
        ) : <li><button type="button" data-repair="true" onClick={() => pick('back')}>Bring the power back</button></li>}
      </ul>
    </div>
  );
}

function Day({ day: d }: { day: DayView }) {
  return (
    <section>
      <h2>Since the start</h2>
      <dl className="day">
        <div><dt>{d.closed === 1 ? 'case closed' : 'cases closed'}</dt><dd>{d.closed}</dd></div>
        <div><dt>minutes for a typical case</dt><dd>{d.medianMin ?? '–'}</dd></div>
        <div><dt>{d.questions === 1 ? 'question to partners' : 'questions to partners'}</dt><dd>{whole(d.questions)}</dd></div>
        <div><dt>{d.visits === 1 ? 'technician visit' : 'technician visits'}</dt><dd>{d.visits}</dd></div>
        <div><dt>{d.served === 1 ? 'driver served' : 'drivers served'}</dt><dd>{whole(d.served)}</dd></div>
        <div><dt>of them at another station</dt><dd>{d.movedServed}</dd></div>
        <div><dt>turned away</dt><dd>{d.turnedAway}</dd></div>
        <div><dt>visits with nothing to repair</dt><dd>{d.wasted}</dd></div>
      </dl>
    </section>
  );
}
