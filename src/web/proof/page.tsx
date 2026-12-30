import type { ReactNode } from 'react';
import { CONFIG } from '../../core/config.ts';
import type { Results, Scenario } from '../../eval/report.ts';
import results from '../results.json';
import { whole } from '../shared/format.ts';
import { Bars } from './bars.tsx';
import { Curve } from './curve.tsx';
import { ALARMS, COST, DOCK, DRIVERS, EARLY, HOURS, NAMED, QUESTIONS, ROW, SERVED, STATION, UNSAFE, VISITS, WASTED } from './measures.ts';
import { Tables } from './tables.tsx';
import { story } from './words.ts';
import '../styles/proof.css';

const RUN: Results = results;
const SAYS = story(RUN);
const by = (id: string): Scenario => RUN.policies.find((s) => s.id === id)!;
const WAYS = ['desk', 'send', 'list', 'chalu'].map(by);
const { money, loadTest } = CONFIG;

/** What the results do not say themselves is about how things were made, and does not depend on them. */
const CHALU_IS = 'Reads the battery data, asks only what helps, sends somebody when that is worth it, and lets a load test decide when a case is closed.';

export default function Proof() {
  const { bench } = RUN;
  return (
    <main className="report">
      <section className="report-lead">
        <div className="report-text">
          <h1>{SAYS.headline}</h1>
          <p>{SAYS.simulated}</p>
          <dl className="ways">
            {WAYS.map((s) => <div key={s.id} data-way={s.id}><dt>{s.name}</dt><dd>{s.id === 'chalu' ? CHALU_IS : s.what}</dd></div>)}
          </dl>
          <p>The two alarm ways are Chalu with another way of deciding. They have the same battery data, the same load test, and they move drivers too.</p>
        </div>
        <div>
          <Curve lines={['send', 'list', 'desk', 'chalu'].map(by)} />
          <div className="columns">
            <p>{SAYS.faults}</p>
            {SAYS.overtaken && <p>{SAYS.overtaken}</p>}
          </div>
        </div>
      </section>

      <Chapter title="Does closed mean working?" evidence={<Bars ways={WAYS} measures={[EARLY, UNSAFE, NAMED, ALARMS, SERVED]} />}>
        <p>{SAYS.closed}</p>
        <p>
          Nobody&rsquo;s word closes a case. The batteries on a charger have to draw at least {loadTest.share * 100}% of the current they should for {loadTest.minutes} minutes
          without a break, {loadTest.minutesAfterTrip} after a switch has dropped, and {loadTest.minutesUnexplained} when a charger comes back and nobody knows why.
        </p>
      </Chapter>

      <Chapter title="What does it cost?" evidence={<Bars ways={WAYS} measures={[STATION, ROW, DOCK, HOURS, VISITS, QUESTIONS, DRIVERS, COST]} />}>
        <div>
          <h3>Against the ticket desk</h3>
          <p>{SAYS.againstDesk}</p>
          <h3>Against the fixed checklist</h3>
          <p>{SAYS.againstList}</p>
        </div>
        <div>
          <h3>Where another way does better</h3>
          {SAYS.better.length ? <ul>{SAYS.better.map((s) => <li key={s}>{s}</li>)}</ul> : <p>On none of the measures below does another way do clearly better.</p>}
        </div>
      </Chapter>
      <p className="how-to-read">
        The thin line across a bar is the 95% interval. Point at a column, or move to it with the Tab key, to read it in numbers.
        {SAYS.belowZero && ' Extra drivers turned away can be below zero: moving drivers also evens out ordinary queues, so fewer leave than on the same day without any fault.'}
        {' '}Cost follows the agent&rsquo;s own price list, which is mostly assumed.
      </p>

      <Chapter title="What are two of its parts worth?" evidence={<Bars ways={[by('chalu'), by('trust'), by('stay')]} measures={[EARLY, WASTED, VISITS, DRIVERS, ROW, HOURS, COST]} />}>
        <p>{SAYS.withoutLoadTest}</p>
        <p>{SAYS.withoutMoves} {SAYS.speedOfParts}</p>
      </Chapter>

      <Chapter
        title="What if partners do not play along?"
        evidence={<Bars ways={[{ ...by('chalu'), name: 'Ordinary partners' }, ...RUN.whatIf]} measures={[STATION, DOCK, HOURS, VISITS, DRIVERS, EARLY, UNSAFE]} />}
      >
        <p>{SAYS.absent} {SAYS.stillHeld}</p>
        <ul>{RUN.whatIf.map((s) => <li key={s.id}><b>{s.name}.</b> {s.what}</li>)}</ul>
      </Chapter>

      <Chapter title="Can one process look after the whole network?" evidence={<Meter bench={bench} />}>
        <p>{SAYS.network} {SAYS.decision}</p>
        <p>
          {whole(bench.stations)} is the average number of stations in the June 2026 quarter, from press coverage of the company&rsquo;s filing.
          Only the agent&rsquo;s own work is timed, not sending messages or saving the record.
        </p>
      </Chapter>

      <Chapter title="What this does not show">
        <ul className="limits">
          <li>How often things really break, or how long repairs really take. Both need the company&rsquo;s records.</li>
          <li>How real partners answer. Ours make a mistake in 6% of their answers and write in Hindi, Hinglish and English, but they are made up.</li>
          <li>Whether real chargers and batteries give signals as clean as ours. Readings here have noise and gaps, but no broken sensors.</li>
        </ul>
        <ul className="limits">
          <li>How Battery Smart works today. The ticket desk is our own model, made kind: partners report as soon as they notice, answer every call and are never misunderstood.</li>
          <li>One fault the agent cannot see: a charger that dies with a full battery on it stays unnoticed until a low battery goes on.</li>
        </ul>
      </Chapter>

      <Chapter title="How it was measured">
        <div>
          <h3>The bad day</h3>
          <p>
            Every station gets 1.4 faults between 07:12 and 20:00, and about two in three supply lines have a power cut or low voltage. That is far more than on a real day.
            The mix is not the one the agent assumes, and 4% of the faults are of a kind it has no name for. {SAYS.unseen}
          </p>
          <h3>The clock</h3>
          <p>
            Time runs from the moment something breaks until the simulated equipment works again. Faults that only the power company can end are left out, because no way of working can shorten them.
            A run lasts 30 hours, so that visits planned for the next morning count.
          </p>
        </div>
        <div>
          <h3>The truth</h3>
          <p>Scores are read from the simulated equipment. The agent never sees it, and a test fails if any part of the agent imports the simulator.</p>
          <h3>The price list</h3>
          <p>
            A driver turned away costs ₹{money.revenuePerSwap.toFixed(2)} of revenue and ₹{money.driverWastedVisit} of the driver&rsquo;s time. A special trip costs ₹{money.technicianNow}, a stop on a planned round ₹{money.technicianPlanned},
            a question ₹{money.partnerInterrupted} plus ₹{money.partnerMinute} a minute, and a person taking over ₹{money.humanTakesOver}. Only the revenue comes from the company&rsquo;s filing. The rest is assumed.
          </p>
          <h3>The intervals</h3>
          <p>They come from drawing whole days again, 1,000 times. Faults on one day share the same technicians and traffic, so they are not independent.</p>
        </div>
      </Chapter>

      <Tables run={RUN} />
    </main>
  );
}

function Chapter({ title, children, evidence }: { title: string; children: ReactNode; evidence?: ReactNode }) {
  return (
    <section className="chapter">
      <h2>{title}</h2>
      <div className="columns">{children}</div>
      {evidence && <div className="evidence">{evidence}</div>}
    </section>
  );
}

/** The whole bar is the time between two rounds of readings, the filled part is the slowest round. */
function Meter({ bench: { round, everySec } }: { bench: Results['bench'] }) {
  return (
    <div className="round">
      <div aria-hidden="true"><span style={{ width: `${Math.min(100, round.worst / everySec / 10)}%` }} /></div>
      <p><span>{(round.worst / 1000).toFixed(2)} s, the slowest round</span><span>{everySec} s, when the next one comes</span></p>
    </div>
  );
}
