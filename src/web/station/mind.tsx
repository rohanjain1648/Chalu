import { useState } from 'react';
import type { Command, SessionView } from '../../core/session.ts';
import type { CaseView } from '../../core/view/snapshot.ts';
import { clock, many, percent, rupees } from '../shared/format.ts';
import { Play, Tick } from '../shared/icons.tsx';

const SHOW_CLOSED_FOR = 15 * 60;
const MOST = 4;

/** What the agent believes, why, and what it will do next. */
export function Mind({ view, send, saveRecord }: { view: SessionView; send: (c: Command) => void; saveRecord: () => void }) {
  const { cases } = view.station;
  const [chosen, choose] = useState<string | null>(null);
  const open = cases.filter((c) => !c.closed);
  const latest = cases.find((c) => c.closed && view.t - c.openedAt - c.minutes * 60 < SHOW_CLOSED_FOR);
  const shown = cases.find((c) => c.id === chosen) ?? open[0] ?? latest;
  return (
    <section className="mind" aria-label="What Chalu thinks">
      {cases.length > 1 && (
        <div className="case-tabs" role="group" aria-label="Cases at this station">
          {cases.map((c) => (
            <button key={c.id} type="button" aria-pressed={c === shown} data-closed={c.closed !== null} onClick={() => choose(c.id)}>
              {c.closed && <Tick />}{c.where}
            </button>
          ))}
        </div>
      )}
      {shown ? <Case key={shown.id} c={shown} /> : <Calm view={view} send={send} />}
      {view.audit.entries > 0 && <Record audit={view.audit} save={saveRecord} />}
    </section>
  );
}

function Calm({ view, send }: { view: SessionView; send: (c: Command) => void }) {
  const { station } = view;
  return (
    <div className="calm">
      <h2>Chalu sees nothing wrong at {station.name}</h2>
      <p>
        Chalu is watching {many(station.charging, 'battery', 'batteries')} on charge. Every battery reports its own current every 30 seconds.
        There is no other sensor.
      </p>
      <button type="button" className="button" onClick={() => send({ do: 'story', play: true })}><Play />Play the two-minute story</button>
      <section className="starters">
        <h3>Or break something yourself</h3>
        <p>Click any part of the wall, or start with one of these.</p>
        <ul>
          {startersFor(view).map((x) => (
            <li key={x.label}>
              <button type="button" onClick={() => send(x.command)}>{x.label}</button>
              <span>{x.watch}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Five ways in, each showing something different. */
function startersFor({ station: s }: SessionView): { label: string; watch: string; command: Command }[] {
  const dock = s.docks.find((d) => d.amps > 10 && !d.ready)?.id ?? s.docks[0]!.id;
  return [
    { label: 'Trip the main switch', watch: 'One careful reset, then a load test.', command: { do: 'break', station: s.id, fault: { kind: 'main_trip' } } },
    { label: `Kill charger ${dock}`, watch: 'Charger, plug or battery? Two batteries swap places to find out.', command: { do: 'break', station: s.id, fault: { kind: 'charger_dead', dock } } },
    { label: 'Short-circuit row Y', watch: 'The switch drops again. Nobody may push it a second time.', command: { do: 'break', station: s.id, fault: { kind: 'wiring_fault', where: 'Y' } } },
    { label: 'Overheat a battery', watch: 'Diagnosis stops. People first.', command: { do: 'break', station: s.id, fault: { kind: 'battery_hot', dock } } },
    { label: `Cut the power on ${s.feeder}`, watch: 'Several stations go dark and nobody is asked anything.', command: { do: 'area', feeder: s.feeder, what: 'cut' } },
  ];
}

function Case({ c }: { c: CaseView }) {
  const diagnosing = !c.closed && !c.test && c.phase !== 'danger';
  return (
    <article className="case">
      <header>
        <h2>{c.title}</h2>
        <p className="case-status">{c.status}{!c.closed && (c.minutes < 1 ? '. Just noticed' : `. Open for ${many(c.minutes, 'minute')}`)}</p>
      </header>
      {c.phase === 'danger' && <Danger />}
      {c.test && <LoadTest test={c.test} />}
      {diagnosing && <Beliefs c={c} />}
      {diagnosing && c.decision && c.decision.options.length > 0 && <Options decision={c.decision} />}
      {diagnosing && c.ifNothing && <IfNothing {...c.ifNothing} />}
      <Log lines={c.log} />
    </article>
  );
}

const Danger = () => (
  <p className="danger-words">
    The diagnosis has stopped. Nobody is asked to look at anything or to touch anything, and every driver is sent elsewhere.
    Only a person who has been there can open the station again.
  </p>
);

function LoadTest({ test }: { test: NonNullable<CaseView['test']> }) {
  return (
    <div className="load-test">
      <div className="bar" role="progressbar" aria-label="Load test" aria-valuemin={0} aria-valuemax={test.of} aria-valuenow={test.minutes}>
        <span style={{ width: `${(test.minutes / test.of) * 100}%` }} />
      </div>
      <p>
        {test.passed} of {many(test.needed, 'charger')} have passed. Each has to give full current for {test.of} minutes without a break.
        Until then the sign does not change.
      </p>
    </div>
  );
}

function Beliefs({ c }: { c: CaseView }) {
  return (
    <section>
      <h3>What it could be</h3>
      <ul className="beliefs">
        {c.beliefs.slice(0, MOST).map((b) => (
          <li key={b.cause} title={b.meaning}>
            <span>{b.name}</span>
            <span className="bar"><span style={{ width: `${b.p * 100}%` }} /></span>
            <span className="figure">{percent(b.p)}</span>
          </li>
        ))}
      </ul>
      {c.clues.length > 0 && (
        <ul className="clues" aria-label={`Clues for and against: ${c.beliefs[0]!.name}`}>
          {c.clues.slice(0, MOST).map((x) => (
            <li key={x.text}>
              <span className="sign-of" aria-label={x.effect > 0 ? 'for' : 'against'}>{x.effect > 0 ? '+' : '−'}</span>
              {x.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Options({ decision: d }: { decision: NonNullable<CaseView['decision']> }) {
  const picked = d.options.filter((o) => o.picked);
  const options = [...picked, ...d.options.filter((o) => !o.picked)].slice(0, MOST + 1);
  const dearest = Math.max(...options.map((o) => o.cost), 1);
  return (
    <section>
      <h3>
        What to do next
        <span className="aside">{d.by === 'claude' ? 'chosen by Claude' : `worked out in ${d.ms < 1 ? 'under 1' : Math.round(d.ms)} ms`}</span>
      </h3>
      <ul className="options">
        {options.map((o) => (
          <li key={o.name} data-picked={o.picked}>
            <span>{o.picked && <Tick />}{o.name}</span>
            <span className="bar"><span style={{ width: `${(o.cost / dearest) * 100}%` }} /></span>
            <span className="figure">{rupees(o.cost)}</span>
          </li>
        ))}
      </ul>
      {d.note && <p className="note">{d.note}</p>}
    </section>
  );
}

function IfNothing({ emptyIn, turnedAway }: NonNullable<CaseView['ifNothing']>) {
  const lost = Math.round(turnedAway);
  if (emptyIn === null || lost < 1) return <p className="if-nothing">Left alone, this fault turns no driver away in the next three hours.</p>;
  return (
    <p className="if-nothing">
      If nobody does anything, the charged batteries run out {emptyIn < 1 ? 'now' : `in ${many(Math.round(emptyIn), 'minute')}`} and{' '}
      {many(lost, 'driver')} {lost === 1 ? 'is' : 'are'} turned away in the next three hours.
    </p>
  );
}

function Log({ lines }: { lines: CaseView['log'] }) {
  return (
    <section className="log">
      <h3>What happened</h3>
      <ol>
        {lines.map((l, i) => (
          <li key={i} data-kind={l.kind}><time>{clock(l.t)}</time>{l.text}</li>
        )).reverse()}
      </ol>
    </section>
  );
}

/** An independent check of everything the agent has done, not a claim by the agent itself. */
function Record({ audit, save }: { audit: SessionView['audit']; save: () => void }) {
  return (
    <p className="record">
      {audit.broken.length === 0
        ? `${many(audit.entries, 'entry', 'entries')} audited, no safety rule broken.`
        : <strong>The auditor found {many(audit.broken.length, 'broken rule')}: {audit.broken[0]}</strong>}{' '}
      <button type="button" className="quiet" onClick={save}>Save the record</button>
    </p>
  );
}
