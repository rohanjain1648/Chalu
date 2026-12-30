import type { Command, SessionView } from '../../core/session.ts';
import type { Around } from '../host.ts';
import { Invite } from '../phone/invite.tsx';
import { Job } from './job.tsx';
import { Mind } from './mind.tsx';
import { PartnerSwitch, Phone } from './phone.tsx';
import { Wall } from './wall.tsx';

/** Three voices: the wall shows what is there, the text what the agent thinks, the phone what the partner reads. */
export function StationPage({ view, around, phone, send, saveRecord }: {
  view: SessionView;
  around: Around;
  /** Where a real phone can take the partner's place. Null without a server. */
  phone: string | null;
  send: (c: Command) => void;
  saveRecord: () => void;
}) {
  const { station } = view;
  const visited = station.cases.find((c) => !c.closed && c.visit);
  return (
    <main className="station">
      <Wall station={station} stations={view.stations} send={send} />
      <Mind view={view} send={send} saveRecord={saveRecord} />
      <div className="hands">
        <div className="partner-row">
          <PartnerSwitch station={station} send={send} onPhone={around.phones > 0} />
          {phone && <Invite address={phone} partner={station.partner} />}
        </div>
        <Phone station={station} send={send} reading={around.reading} />
        {around.claude && <p className="reader">{around.claude.lastProblem ? 'Claude is not answering, so the word list reads the messages.' : 'Claude reads what is typed here.'}</p>}
        {visited && <Job c={visited} technicians={view.technicians} send={send} />}
      </div>
    </main>
  );
}
