import type { ReactNode } from 'react';
import type { Results, Scenario } from '../../eval/report.ts';
import type { Estimate } from '../../eval/summary.ts';
import { decimal, duration, rupees, share, whole } from '../shared/format.ts';
import { ALARMS, COST, DOCK, DRIVERS, EARLY, HANDED, HOURS, NAMED, NOTICED, QUESTIONS, ROW, SERVED, STATION, STOPS, TRIPS, UNSAFE, WASTED } from './measures.ts';

const MEASURES = [STATION, ROW, DOCK, NOTICED, HOURS, DRIVERS, TRIPS, STOPS, WASTED, QUESTIONS, HANDED, COST, EARLY, ALARMS, NAMED, SERVED, UNSAFE];

/** Every number on this page and the rest of them, for whoever wants to check. */
export function Tables({ run }: { run: Results }) {
  const columns = [...run.policies.filter((s) => s.id !== 'chalu'), ...run.whatIf];
  const chalu = run.policies.find((s) => s.id === 'chalu')!;
  const all = [chalu, ...columns];
  const name = (id: string) => all.find((s) => s.id === id)!.name;
  return (
    <details className="tables">
      <summary>All numbers</summary>
      <Scroll label="Every measure for every way of working">
        <table>
          <caption>Every way of working, with 95% intervals</caption>
          <thead><tr><td />{all.map((s) => <th key={s.id} scope="col">{s.name}</th>)}</tr></thead>
          <tbody>
            {MEASURES.map((m) => (
              <tr key={m.title}>
                <th scope="row">{m.title}</th>
                {all.map((s) => <Cell key={s.id} text={m.text?.(s) ?? m.print(m.of(s).value)} range={m.of(s)} print={m.print} />)}
              </tr>
            ))}
          </tbody>
          <tbody>
            <tr><th scope="rowgroup" colSpan={all.length + 1}>Share of the faults that were over after</th></tr>
            {chalu.over.map(({ minutes }, k) => (
              <tr key={minutes}><th scope="row">{duration(minutes)}</th>{all.map((s: Scenario) => <td key={s.id}>{share(s.over[k]!.share)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <Scroll label="Chalu compared on the same days">
        <table>
          <caption>Chalu minus another way, per day, on the same days</caption>
          <thead><tr><th scope="col">Chalu minus</th><th scope="col">Charger-hours lost</th><th scope="col">Drivers turned away</th><th scope="col">Technician visits</th><th scope="col">Cost</th></tr></thead>
          <tbody>
            {Object.entries(run.versus).map(([id, d]) => (
              <tr key={id}>
                <th scope="row">{name(id)}</th>
                {([[d.chargerHours, decimal], [d.turnedAway, decimal], [d.visits, decimal], [d.rupees, rupees]] as [Estimate, (x: number) => string][])
                  .map(([e, print], k) => <Cell key={k} text={print(e.value)} range={e} print={print} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <Scroll label="Speed of one process">
        <table>
          <caption>{whole(run.bench.stations)} stations in one process, in milliseconds</caption>
          <thead><tr><td /><th scope="col">Median</th><th scope="col">99th percentile</th><th scope="col">Worst</th></tr></thead>
          <tbody>
            {([['One round of readings, all stations', run.bench.round], ['One decision', run.bench.decision]] as const).map(([what, ms]) => (
              <tr key={what}><th scope="row">{what}</th><td>{decimal(ms.median)}</td><td>{decimal(ms.p99)}</td><td>{decimal(ms.worst)}</td></tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p>All of this is written by one command, &ldquo;npm run eval&rdquo;, so anybody can run it again.</p>
    </details>
  );
}

function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return <div className="scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

function Cell({ text, range: { low, high }, print }: { text: string; range: { low?: number; high?: number }; print: (x: number) => string }) {
  return <td>{text}{low !== undefined && high !== undefined && <small> {print(low)} to {print(high)}</small>}</td>;
}
