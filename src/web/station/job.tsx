import type { Command } from '../../core/session.ts';
import type { CaseView, TechnicianDot } from '../../core/view/snapshot.ts';
import { list, many, percent } from '../shared/format.ts';
import { Wrench } from '../shared/icons.tsx';

/** What the technician gets before leaving, so that one visit is enough. */
export function Job({ c, technicians, send }: { c: CaseView; technicians: readonly TechnicianDot[]; send: (c: Command) => void }) {
  const v = c.visit!;
  const person = technicians.find((t) => t.name === v.technician);
  return (
    <section className="job" aria-label={`Job card for ${v.technician}`}>
      <h3><Wrench />Job card for {v.technician}</h3>
      <p className="job-when">
        {v.dueIn === null ? 'On site now' : v.dueIn < 1 ? 'Arriving now' : v.when === 'now' ? `Arrives in ${many(v.dueIn, 'minute')}` : `Next planned round, in ${inHours(v.dueIn)}`}
      </p>
      <dl>
        <dt>Where</dt><dd>{c.where}</dd>
        <dt>Likely</dt><dd>{v.likely.slice(0, 2).map((x) => `${x.name} ${percent(x.p)}`).join(', ')}</dd>
        {v.carry.length > 0 && <><dt>Bring</dt><dd>{list(v.carry)}</dd></>}
        {v.missing.length > 0 && <><dt>Collect first</dt><dd>{list(v.missing)}</dd></>}
        {v.tried.length > 0 && <><dt>Done so far</dt><dd>{v.tried.join('. ')}</dd></>}
        {v.warnings.length > 0 && <><dt>Careful</dt><dd>{v.warnings.join(' ')}</dd></>}
      </dl>
      {person && v.dueIn !== null && (
        <button type="button" className="quiet" onClick={() => send({ do: 'no_show', technician: person.id })}>Make {v.technician} not turn up</button>
      )}
    </section>
  );
}

const inHours = (min: number) => (min < 90 ? many(min, 'minute') : many(Math.round(min / 60), 'hour'));
