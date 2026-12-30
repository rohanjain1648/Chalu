import { useRef, useState } from 'react';
import type { Command } from '../../core/session.ts';
import type { Row } from '../../core/types.ts';
import { ROWS } from '../../core/types.ts';
import type { DockView, Reach, StationDot, StationView } from '../../core/view/snapshot.ts';
import { Popover } from '../shared/popover.tsx';
import { Tick } from '../shared/icons.tsx';
import { deedsFor, type Part } from './faults.ts';
import { Runway } from './runway.tsx';
import { Sign } from './sign.tsx';

/**
 * The charging wall as it really is: supply line, meter, switches, 24 chargers. Colour means
 * current. Where the colour stops is where the fault is, and only the visitor can see that.
 */
export function Wall({ station: s, stations, send }: { station: StationView; stations: readonly StationDot[]; send: (c: Command) => void }) {
  const [open, setOpen] = useState<{ part: Part; anchor: HTMLElement } | null>(null);
  const lastPressed = useRef<HTMLElement | null>(null);
  const press = (part: Part) => (e: React.MouseEvent<HTMLElement>) => {
    lastPressed.current = e.currentTarget;
    setOpen({ part, anchor: e.currentTarget });
  };
  const close = () => {
    setOpen(null);
    lastPressed.current?.focus();
  };
  const suspects = new Set(s.cases.filter((c) => !c.closed).map((c) => c.dock));
  const { panel } = s;

  return (
    <section className="wall" aria-label={`Charging wall at ${s.name}`}>
      <header className="wall-top">
        <h1>
          <select aria-label="Station" value={s.id} onChange={(e) => { setOpen(null); send({ do: 'look', station: e.target.value }); }}>
            {stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </h1>
        <p>run by {s.partner}</p>
        <Stock station={s} />
      </header>
      <div className="cabinet">
        <Sign state={s.sign} />
        <div className="wiring">
          {panel && <Wires reach={panel.reach} />}
          {panel && (
            <div className="mains">
              <button type="button" className="part pole" data-off={panel.line === 'off'} onClick={press({ kind: 'line' })}>
                <Pole />
                <span className="part-name">{s.feeder}</span>
              </button>
              <button type="button" className="part meter" onClick={press({ kind: 'meter' })}>
                <span className="meter-screen" data-state={panel.line === 'off' ? 'blank' : panel.meterCut ? 'cut' : 'on'}>
                  {panel.line === 'off' ? '' : panel.meterCut ? 'LOW BAL' : panel.line === 'weak' ? '165 V' : '230 V'}
                </span>
                <span className="part-name">Meter</span>
              </button>
              <button type="button" className="part breaker main" aria-label={`Main switch, ${panel.main ? 'up' : 'down'}`} onClick={press({ kind: 'main' })}>
                <Lever up={panel.main} />
                <span className="part-name">Main</span>
              </button>
            </div>
          )}
          {ROWS.map((row) => <Shelf key={row} row={row} station={s} press={press} suspects={suspects} />)}
        </div>
      </div>
      <Runway station={s} />
      {panel && <Truth wrong={panel.wrong} sendSmoke={() => send({ do: 'smoke', station: s.id })} smoke={panel.smoke} />}
      {open && panel && (
        <Popover anchor={open.anchor} onClose={close} label="What to do to this part">
          <Deeds part={open.part} station={s} onPick={(c) => { send(c); close(); }} />
        </Popover>
      )}
    </section>
  );
}

function Deeds({ part, station, onPick }: { part: Part; station: StationView; onPick: (c: Command) => void }) {
  const { title, deeds } = deedsFor(part, station);
  const dock = part.kind === 'dock' ? station.docks.find((d) => d.id === part.dock) : undefined;
  return (
    <div className="deeds">
      <h3>{title}</h3>
      {dock && <p className="deeds-reading">{readingOf(dock)}</p>}
      <ul>
        {deeds.map((d) => (
          <li key={d.label}>
            <button type="button" data-repair={d.repair ?? false} onClick={() => onPick(d.command)}>{d.label}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function readingOf(d: DockView): string {
  if (!d.battery) return 'No battery on it.';
  if (d.state === 'silent') return 'Its battery has stopped reporting.';
  return `Its battery reports ${d.amps} of ${Math.round(d.wants)} amps, ${Math.round(d.soc * 100)}% charged, ${Math.round(d.tempC)} °C.`;
}

// ── Wires and switches ────────────────────────────────────────────────────────────────────

const STAGES: readonly Reach[] = ['nowhere', 'meter', 'main switch', 'row switch', 'chargers'];
/** Where the shelves begin and how tall each one is. The same numbers are in wall.css. */
const ROW_TOP = 124;
const ROW_HEIGHT = 104;

/** Three phases side by side from the pole to the shelves, each coloured as far as its current gets. */
function Wires({ reach }: { reach: Record<Row, Reach> }) {
  return (
    <svg className="wires" width="260" height={ROW_TOP + 3 * ROW_HEIGHT} aria-hidden="true">
      {ROWS.map((row, i) => {
        const far = STAGES.indexOf(reach[row]);
        const top = 34 + i * 6;
        const x = 12 + i * 6;
        const y = ROW_TOP + i * ROW_HEIGHT + 19;
        const wire = (stage: number, d: string) => <path key={stage} d={d} data-row={row} data-live={far >= stage} />;
        return (
          <g key={row}>
            {wire(1, `M36 ${top}H96`)}
            {wire(2, `M150 ${top}H196`)}
            {wire(3, `M${208 + i * 6} 68V${100 + (2 - i) * 6}H${x}V${y}H42`)}
            {wire(4, `M72 ${y}H110`)}
          </g>
        );
      })}
    </svg>
  );
}

const Lever = ({ up }: { up: boolean }) => (
  <span className="lever" data-up={up}>
    <span className="lever-knob" />
  </span>
);

const Pole = () => (
  <svg viewBox="0 0 40 66" className="pole-drawing" aria-hidden="true">
    <path d="M20 4v62M5 14h30M9 24h22" stroke="currentColor" strokeWidth="3.500" strokeLinecap="round" fill="none" />
    <path d="M7 8v4M33 8v4M12 19v3M28 19v3" stroke="currentColor" strokeWidth="4.500" strokeLinecap="round" fill="none" />
  </svg>
);

// ── Chargers ──────────────────────────────────────────────────────────────────────────────

function Shelf({ row, station: s, press, suspects }: {
  row: Row;
  station: StationView;
  press: (p: Part) => (e: React.MouseEvent<HTMLElement>) => void;
  suspects: ReadonlySet<string | null>;
}) {
  const up = s.panel?.rows[row];
  return (
    <div className="shelf" data-row={row} data-live={s.panel ? s.panel.reach[row] === 'chargers' : true}>
      {up !== undefined && (
        <button type="button" className="part breaker" aria-label={`Switch for row ${row}, ${up ? 'up' : 'down'}`} onClick={press({ kind: 'row', row })}>
          <Lever up={up} />
          <span className="part-name row-name">{row}</span>
        </button>
      )}
      <div className="docks">
        {s.docks.filter((d) => d.row === row).map((d) => (
          <Dock key={d.id} dock={d} suspect={suspects.has(d.id)} onClick={press({ kind: 'dock', dock: d.id })} />
        ))}
      </div>
    </div>
  );
}

function Dock({ dock: d, suspect, onClick }: { dock: DockView; suspect: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void }) {
  const flowing = d.amps > 1 && d.state !== 'silent';
  const look = !d.battery ? 'empty' : d.state === 'silent' ? 'silent' : d.ready ? 'ready' : flowing ? 'charging' : 'dead';
  const words = look === 'empty' ? 'empty' : look === 'silent' ? 'silent' : look === 'ready' ? 'ready' : `${Math.round(d.amps)} A`;
  return (
    <button
      type="button" className="dock" data-look={look} data-suspect={suspect}
      aria-label={`Charger ${d.id}. ${readingOf(d)}`} onClick={onClick}
    >
      <span className="charger">
        {d.lamp && <span className="lamp" data-lamp={d.lamp} />}
        {d.id}
      </span>
      <span className="cable" data-live={flowing} />
      <span className="battery">
        <span className="charge" style={{ height: `${Math.max(4, d.soc * 100)}%` }} />
        {look === 'ready' && <Tick className="ready-tick" />}
      </span>
      <span className="dock-words">{words}</span>
      {d.test && <Proof test={d.test} />}
    </button>
  );
}

/** How far this charger has come in the load test. */
function Proof({ test }: { test: NonNullable<DockView['test']> }) {
  const done = test.state === 'passed' ? 1 : test.state === 'running' ? test.minutes / test.of : 0;
  return (
    <span className="proof" data-state={test.state}>
      <span style={{ width: `${done * 100}%` }} />
    </span>
  );
}

// ── Around the wall ───────────────────────────────────────────────────────────────────────

function Stock({ station: s }: { station: StationView }) {
  return (
    <dl className="stock">
      <div><dt>charged</dt><dd>{s.ready}</dd></div>
      <div><dt>charging</dt><dd>{s.docks.filter((d) => d.amps > 1 && !d.ready).length}</dd></div>
      <div><dt>chargers</dt><dd>{s.working} of {s.docks.length}</dd></div>
    </dl>
  );
}

function Truth({ wrong, smoke, sendSmoke }: { wrong: readonly string[]; smoke: boolean; sendSmoke: () => void }) {
  return (
    <div className="truth" data-wrong={wrong.length > 0}>
      <p>
        {wrong.length === 0
          ? 'Nothing is broken. Click any part to break it.'
          : <>What is really wrong: <strong>{wrong.join(', ')}</strong>. Chalu is not told.</>}
      </p>
      {!smoke && <button type="button" className="quiet" onClick={sendSmoke}>Add smoke</button>}
    </div>
  );
}
