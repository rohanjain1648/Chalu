import { checkLoad, type DockProof } from '../act/verify.ts';
import { buttonsFor, textOf, type Agent } from '../case/agent.ts';
import { isBad } from '../case/observe.ts';
import type { CaseState, ChatLine, Directory, Phase } from '../case/types.ts';
import { CAUSES } from '../catalog/causes.ts';
import { STEPS, type Answer } from '../catalog/steps.ts';
import { CONFIG } from '../config.ts';
import { audit } from '../guard/audit.ts';
import { partName, say } from '../language/phrases.ts';
import { repeatFaults, type Learned } from '../learn/experience.ts';
import type { DockState } from '../sense/findings.ts';
import { ranked, whatMattered } from '../think/beliefs.ts';
import { behaviourOf, type PartnerAs } from '../twin/people.ts';
import type { World } from '../twin/world.ts';
import type { CauseId, DockId, Lang, Row, Scope, Seconds, StationInfo, Text } from '../types.ts';
import { ROWS } from '../types.ts';
import { narrate, type Line } from './narrate.ts';
import { answerText, clueText, howLong, lower, moveName, problemName } from './words.ts';

/**
 * Everything a screen needs, as plain JSON. The browser demo builds it in the page and the
 * server sends it over the wire, so both show the same thing. Nothing here changes anything.
 */

/** What the sign over the shop says. `partly`: a row is out. `unknown`: most trackers are silent. */
export type Sign = 'running' | 'partly' | 'closed' | 'danger' | 'unknown';
export type Lamp = 'green' | 'yellow' | 'red' | 'off';

export interface StationDot {
  id: string;
  name: string;
  partner: string;
  feeder: string;
  x: number;
  y: number;
  sign: Sign;
  /** Chargers that can be used, and charged batteries on hand. */
  working: number;
  ready: number;
  /** The most serious open case, in a few words, and what is being done about it. */
  trouble: string | null;
  doing: string | null;
}

/** One supply line of the power company and the stations on it. Real, so the agent has to infer it. */
export interface SupplyView {
  name: string;
  line: 'on' | 'weak' | 'off';
  phases: Record<Row, boolean>;
  stations: string[];
}

export interface DockView {
  id: DockId;
  row: Row;
  /** How the agent reads it. */
  state: DockState;
  battery: string | null;
  soc: number;
  amps: number;
  /** What this battery should draw. */
  wants: number;
  tempC: number;
  ready: boolean;
  /** The light on the real charger, which the agent cannot see. */
  lamp: Lamp | null;
  test: { state: DockProof; minutes: number; of: number } | null;
}

export type Reach = 'nowhere' | 'meter' | 'main switch' | 'row switch' | 'chargers';

/** The real equipment. The agent never sees any of this. */
export interface PanelView {
  line: 'on' | 'weak' | 'off';
  meterCut: boolean;
  main: boolean;
  rows: Record<Row, boolean>;
  /** How far the current gets on each phase. It stops where the fault is. */
  reach: Record<Row, Reach>;
  smoke: boolean;
  /** What is really broken. */
  wrong: string[];
}

export interface OptionView {
  name: string;
  cost: number;
  picked: boolean;
}

export interface VisitView {
  technician: string;
  when: 'now' | 'planned';
  /** Minutes until they arrive. Null once they are here. */
  dueIn: number | null;
  problem: string;
  likely: { name: string; p: number }[];
  carry: string[];
  missing: string[];
  tried: string[];
  warnings: string[];
}

export interface CaseView {
  id: string;
  scope: Scope;
  /** "Whole station", "Row Y" or "Charger B5". */
  where: string;
  dock: DockId | null;
  row: Row | null;
  phase: Phase;
  title: string;
  /** What is happening right now, in one line. */
  status: string;
  openedAt: Seconds;
  minutes: number;
  beliefs: { cause: CauseId; name: string; meaning: string; p: number }[];
  /** Strongest first. `effect` is in doublings of the odds of the leading cause. */
  clues: { text: string; effect: number }[];
  decision: { t: Seconds; by: 'planner' | 'claude' | 'rule'; ms: number; note: string | null; options: OptionView[] } | null;
  /** If nobody did anything from here. */
  ifNothing: { emptyIn: number | null; turnedAway: number } | null;
  test: { minutes: number; of: number; passed: number; needed: number } | null;
  visit: VisitView | null;
  log: ({ t: Seconds } & Line)[];
  closed: { cause: string; how: 'fixed' | 'merged'; minutes: number } | null;
}

export interface AskView {
  text: Text;
  buttons: readonly Answer[];
  /** They have to do something, not just look. */
  doing: boolean;
}

export interface DriverView {
  id: string;
  name: string;
  x: number;
  y: number;
  etaMin: number;
  promised: boolean;
}

export interface MoveView {
  t: Seconds;
  driver: string;
  to: string;
  km: number;
  /** What the driver was told. */
  text: Text;
}

export interface StationView extends StationDot {
  panel: PanelView | null;
  docks: DockView[];
  charging: number;
  held: number;
  drivers: DriverView[];
  moved: MoveView[];
  chat: ChatLine[];
  lang: Lang;
  ask: AskView | null;
  /** How the simulated partner behaves. Null for a real one. */
  partnerAs: PartnerAs | null;
  /** Open cases first, most serious on top, then the latest closed ones. */
  cases: CaseView[];
}

export interface TechnicianDot {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Station they are heading for or working at. */
  to: string | null;
  busyFor: number;
}

/** One cause, several stations, one incident. */
export interface Incident {
  feeder: string;
  cause: string;
  since: Seconds;
  stations: string[];
  /** How many of them have power again and are being tested. */
  testing: number;
  questions: number;
  moved: number;
}

export interface DayView {
  closed: number;
  medianMin: number | null;
  questions: number;
  served: number;
  turnedAway: number;
  moved: number;
  movedServed: number;
  visits: number;
  wasted: number;
}

export interface Snapshot {
  t: Seconds;
  simulated: boolean;
  station: StationView;
  stations: StationDot[];
  /** Empty for a real network, where nobody can look inside. */
  supply: SupplyView[];
  /** Every driver on the road to a station. */
  traffic: { id: string; x: number; y: number; promised: boolean }[];
  technicians: TechnicianDot[];
  incidents: Incident[];
  /** Chargers that were repaired again and again. */
  repeats: { station: string; dock: DockId; times: number }[];
  day: DayView;
  /** The record of this session, read by the independent auditor. */
  audit: { entries: number; broken: string[] };
}

const MIN = 60;
const SIZE: Record<Scope, number> = { station: 3, row: 2, dock: 1 };
const LOG_LINES = 60;
/** This many single chargers out at the same time, and the station no longer counts as fully running. */
const MANY_CHARGERS = 5;
const CLOSED_CASES = 4;
const isOpen = (c: CaseState) => c.phase !== 'closed';
const round = (x: number, digits = 1) => Number(x.toFixed(digits));

export function snapshot(agent: Agent, directory: Directory, focus: string, world?: World, learned?: Learned): Snapshot {
  const info = directory.stations.find((s) => s.id === focus) ?? directory.stations[0]!;
  return {
    t: agent.now,
    simulated: world !== undefined,
    station: stationView(agent, directory, info, world),
    stations: directory.stations.map((s) => dotOf(agent, s)),
    supply: [...(world?.feeders.values() ?? [])].map((f) => ({
      name: f.id, line: lineOf(f),
      phases: { R: f.live && f.phases.R, Y: f.live && f.phases.Y, B: f.live && f.phases.B },
      stations: directory.stations.filter((s) => s.feeder === f.id).map((s) => s.id),
    })),
    traffic: directory.stations.flatMap((s) => directory.inbound(s.id)).map((d) => ({ id: d.id, x: round(d.x, 2), y: round(d.y, 2), promised: d.promised })),
    technicians: directory.technicians().map((t) => ({
      id: t.id, name: t.name, x: round(t.x, 3), y: round(t.y, 3), busyFor: Math.round(t.busyFor),
      to: world?.technicianList.find((x) => x.id === t.id)?.job?.stationId ?? null,
    })),
    incidents: incidents(agent, directory),
    repeats: learned ? repeatFaults(learned, agent.now).map(({ stationId, dock, times }) => ({ station: nameOf(directory, stationId), dock, times })) : [],
    day: dayOf(agent, world),
    audit: { entries: agent.record.length, broken: audited(agent) },
  };
}

// ── One station ───────────────────────────────────────────────────────────────────────────

function casesOf(agent: Agent, id: string): CaseState[] {
  const mine = agent.casesAt(id);
  const open = mine.filter(isOpen).sort((a, b) => SIZE[b.problem.scope] - SIZE[a.problem.scope] || a.openedAt - b.openedAt);
  const closed = mine.filter((c) => c.closed?.how === 'fixed').slice(-CLOSED_CASES).reverse();
  return [...open, ...closed];
}

function dotOf(agent: Agent, s: StationInfo): StationDot {
  const { states, blind } = agent.reading(s.id);
  const open = casesOf(agent, s.id).filter(isOpen);
  const out = new Set(s.docks.filter((d) => isBad(states.get(d))));
  for (const c of open) {
    if (c.phase !== 'testing' && c.problem.scope !== 'dock') for (const d of s.docks) if (c.problem.scope === 'station' || d[0] === c.problem.row) out.add(d);
  }
  const lead = open[0];
  const sign: Sign =
    open.some((c) => c.phase === 'danger') ? 'danger'
    : blind ? 'unknown'
    : lead?.problem.scope === 'station' ? 'closed'
    : lead?.problem.scope === 'row' || open.length >= MANY_CHARGERS ? 'partly'
    : 'running';
  return {
    id: s.id, name: s.name, partner: s.partner, feeder: s.feeder, x: s.x, y: s.y, sign,
    working: s.docks.length - out.size,
    ready: agent.stockAt(s.id).ready,
    trouble: lead ? titleOf(agent, lead) : null,
    doing: lead ? statusOf(agent, s, lead) : null,
  };
}

/** From here on a cause is called by its name. */
const CLEAR = 0.7;

/** The name of the leading cause once it leads clearly, and until then only what can be seen. */
function titleOf(agent: Agent, c: CaseState): string {
  if (c.phase === 'danger') return 'Danger at the station';
  if (c.closed) return CAUSES[c.closed.cause].name;
  const [top] = ranked(agent.belief(c));
  return top!.p >= CLEAR && top!.cause !== 'other' ? CAUSES[top!.cause].name : problemName(c.problem);
}

function stationView(agent: Agent, directory: Directory, s: StationInfo, world?: World): StationView {
  const cases = casesOf(agent, s.id);
  const stock = agent.stockAt(s.id);
  const partner = world?.partners.get(s.id);
  const question = agent.question(s.id);
  return {
    ...dotOf(agent, s),
    panel: world ? panelOf(world, s.id) : null,
    docks: docksOf(agent, s, cases, world),
    charging: stock.charging.length,
    held: stock.held,
    drivers: directory.inbound(s.id)
      .sort((a, b) => a.etaMin - b.etaMin)
      .map((d) => ({ id: d.id, name: d.name, x: round(d.x, 3), y: round(d.y, 3), etaMin: round(d.etaMin), promised: d.promised })),
    moved: agent.casesAt(s.id)
      .flatMap((c) => c.events)
      .flatMap((e) => (e.type === 'drivers_moved' && agent.now - e.t <= 90 * MIN ? e.moves.map((m) => ({ t: e.t, driver: m.driverName, to: m.toName, km: round(m.km), text: say.driverMoved(s.name, m.toName, m.km) })) : [])),
    chat: agent.thread(s.id).slice(-40),
    lang: agent.lang(s.id),
    ask: question && { text: textOf(question), buttons: buttonsFor(question), doing: question.kind === 'step' && STEPS[question.step].kind === 'do' },
    partnerAs: partner ? behaviourOf(partner) : null,
    cases: cases.map((c) => caseView(agent, s, c)),
  };
}

function docksOf(agent: Agent, s: StationInfo, cases: readonly CaseState[], world?: World): DockView[] {
  const { states } = agent.reading(s.id);
  const proofs = new Map<DockId, DockView['test']>();
  for (const { test, phase } of cases) {
    if (phase !== 'testing' || !test) continue;
    for (const d of checkLoad(agent.log, s.id, test.spec, agent.now).docks) {
      proofs.set(d.dock, { state: d.state, minutes: Math.min(round(d.minutes), test.spec.minutes), of: test.spec.minutes });
    }
  }
  return s.docks.map((id) => {
    const track = agent.log.track(s.id, id);
    const last = track?.readings.at(-1);
    return {
      id, row: id[0] as Row, state: states.get(id) ?? 'empty',
      battery: track?.batteryId ?? null,
      soc: last?.soc ?? 0, amps: round(last?.amps ?? 0), wants: round(last?.expected ?? 0), tempC: round(last?.tempC ?? 0),
      ready: (last?.soc ?? 0) >= CONFIG.charging.readySoc,
      lamp: world ? lampOf(world, s.id, id) : null,
      test: proofs.get(id) ?? null,
    };
  });
}

function lampOf(world: World, stationId: string, id: DockId): Lamp {
  const s = world.twin(stationId);
  const { row, charger, battery } = s.docks[id]!;
  if (!s.powered(row) || charger.dead || !charger.on) return 'off';
  if (charger.hung || battery?.locked || charger.tempC > 68) return 'red';
  return (battery?.soc ?? 0) >= CONFIG.charging.readySoc ? 'green' : 'yellow';
}

const lineOf = (f: { live: boolean; volts: number }): PanelView['line'] => (!f.live ? 'off' : f.volts < 190 ? 'weak' : 'on');

function panelOf(world: World, id: string): PanelView {
  const s = world.twin(id);
  const { feeder, main, rows } = s;
  const supply = !feeder.live ? ['Area power cut'] : feeder.volts < 190 ? ['Low mains voltage'] : [];
  const phases = feeder.live ? ROWS.filter((r) => !feeder.phases[r] || rows[r].phaseBroken).map((r) => `Phase ${r} missing`) : [];
  const inside = world.faultsAt(s).map((f) => {
    if (f.cause === 'other') return 'Burnt contactor, which is on no list';
    return CAUSES[f.cause].name + (f.dock ? ` on ${f.dock}` : f.row ? ` in row ${f.row}` : '');
  });
  const reach = (r: Row): Reach =>
    !feeder.phases[r] || rows[r].phaseBroken ? 'nowhere'
    : s.meterCut ? 'meter'
    : !main.up || s.burnt ? 'main switch'
    : rows[r].up ? 'chargers'
    : 'row switch';
  const hot = s.dockList().filter((d) => d.battery?.heating).map((d) => `Battery on ${d.id} is heating up`);
  return {
    line: lineOf(feeder),
    meterCut: s.meterCut, main: main.up, smoke: s.smoke,
    rows: { R: rows.R.up, Y: rows.Y.up, B: rows.B.up },
    reach: { R: reach('R'), Y: reach('Y'), B: reach('B') },
    wrong: [...supply, ...(s.meterCut ? ['Supply cut at the meter'] : []), ...phases, ...inside, ...hot, ...(s.smoke ? ['Smoke'] : [])],
  };
}

// ── One case ──────────────────────────────────────────────────────────────────────────────

function caseView(agent: Agent, s: StationInfo, c: CaseState): CaseView {
  const { scope } = c.problem;
  const closed = c.closed && { cause: CAUSES[c.closed.cause].name, how: c.closed.how, minutes: Math.round((c.closed.t - c.openedAt) / MIN) };
  const d = c.decision;
  const impact = c.closed || c.phase === 'testing' ? null : agent.impact(c);
  return {
    id: c.id, scope, dock: c.problem.dock ?? null, row: c.problem.row ?? null,
    where: c.problem.dock ? `Charger ${c.problem.dock}` : c.problem.row ? `Row ${c.problem.row}` : 'Whole station',
    phase: c.phase, title: titleOf(agent, c), status: statusOf(agent, s, c), openedAt: c.openedAt,
    minutes: closed?.minutes ?? Math.round((agent.now - c.openedAt) / MIN),
    beliefs: ranked(agent.belief(c)).slice(0, 5).filter((b, i) => i === 0 || b.p >= 0.01)
      .map(({ cause, p }) => ({ cause, name: CAUSES[cause].name, meaning: CAUSES[cause].meaning, p: round(p, 3) })),
    clues: whatMattered(scope, c.evidence, c.priors).filter((x) => Math.abs(x.effect) >= 0.15).slice(0, 6)
      .map((x) => ({ text: clueText(x.var, x.outcome), effect: round(x.effect) })),
    decision: d && {
      t: d.t, by: d.by, ms: round(d.ms), note: d.note ?? null,
      options: d.options.map((o) => ({ name: moveName(o.move), cost: Math.round(o.cost), picked: moveName(o.move) === moveName(d.move) })),
    },
    ifNothing: impact && { emptyIn: impact.emptyIn, turnedAway: round(impact.turnedAway(180)) },
    test: testOf(agent, s, c),
    visit: visitOf(agent, c),
    log: c.events.flatMap((e) => {
      const said = narrate(e, s.partner);
      return said ? [{ t: e.t, ...said }] : [];
    }).slice(-LOG_LINES),
    closed,
  };
}

function testOf(agent: Agent, s: StationInfo, c: CaseState): CaseView['test'] {
  if (c.phase !== 'testing' || !c.test) return null;
  const { spec, startedAt } = c.test;
  const { docks } = checkLoad(agent.log, s.id, spec, agent.now);
  return {
    minutes: Math.min(spec.minutes, Math.floor((agent.now - startedAt) / MIN)), of: spec.minutes,
    passed: docks.filter((d) => d.state === 'passed').length, needed: docks.length,
  };
}

function visitOf(agent: Agent, c: CaseState): VisitView | null {
  const booked = c.events.findLast((e) => e.type === 'technician_booked');
  if (!c.visit || !booked) return null;
  const { job } = booked;
  return {
    technician: c.visit.visit.name, when: c.visit.when,
    dueIn: c.visit.arrivedAt === null ? Math.max(0, Math.round((c.visit.dueAt - agent.now) / MIN)) : null,
    problem: job.problem.en,
    likely: job.likely.map((x) => ({ name: CAUSES[x.cause].name, p: round(x.p, 2) })),
    carry: job.carry.map((p) => partName(p).en), missing: job.missing.map((p) => partName(p).en),
    tried: job.tried.map((x) => `${STEPS[x.step].name}: ${lower(STEPS[x.step].kind === 'look' ? answerText(x.step, x.outcome) : TRIED[x.outcome] ?? 'unclear')}`),
    warnings: job.warnings.map((w) => w.en),
  };
}

const TRIED: Record<string, string> = {
  recovers: 'worked', no_change: 'no change', trips_again: 'dropped again', battery_bad: 'it is the battery', charger_bad: 'it is the charger', both_fine: 'both work',
};

function statusOf(agent: Agent, s: StationInfo, c: CaseState): string {
  const { pending: p, visit } = c;
  switch (c.phase) {
    case 'closed':
      return `Closed after ${howLong((c.closed!.t - c.openedAt) / MIN)}`;
    case 'danger':
      return 'Everyone out, our team is on the way';
    case 'human':
      return visit?.arrivedAt ? 'A person is dealing with it on site' : 'A person has taken over';
    case 'testing': {
      const { minutes, of } = testOf(agent, s, c)!;
      const asked = p?.kind === 'ask' ? `, waiting for ${s.partner}` : '';
      return `Load test, ${minutes} of ${of} minutes${asked}`;
    }
    case 'waiting':
      if (visit) {
        if (visit.arrivedAt !== null) return `${visit.visit.name} is working on it`;
        const eta = howLong(Math.max(0, (visit.dueAt - agent.now) / MIN));
        return visit.when === 'now' ? `${visit.visit.name} arrives in ${eta}` : `On ${visit.visit.name}’s round in ${eta}`;
      }
      return c.plan?.id === 'no_fault' ? 'Waiting for the next battery to prove the charger' : 'Waiting for the power company';
    case 'checking':
      if (p?.kind === 'ask') return `Waiting for ${s.partner} to answer`;
      return p ? 'Watching the current' : 'Working it out';
  }
}

// ── The whole city ────────────────────────────────────────────────────────────────────────

const nameOf = (directory: Directory, id: string) => directory.stations.find((s) => s.id === id)?.name ?? id;
const questionsIn = (c: CaseState) => c.events.filter((e) => e.type === 'asked').length;

/** Stations that are down for the same reason outside the station are one incident, until each has passed its load test. */
function incidents(agent: Agent, directory: Directory): Incident[] {
  const out = new Map<string, Incident>();
  for (const s of directory.stations) {
    const c = casesOf(agent, s.id).find((x) => isOpen(x) && x.phase !== 'danger' && isOutside(agent, x));
    if (!c) continue;
    const { cause } = ranked(agent.belief(c))[0]!;
    const key = `${s.feeder} ${cause}`;
    const i = out.get(key) ?? { feeder: s.feeder, cause: CAUSES[cause].name, since: c.openedAt, stations: [], testing: 0, questions: 0, moved: 0 };
    i.stations.push(s.name);
    if (c.phase === 'testing') i.testing++;
    i.since = Math.min(i.since, c.openedAt);
    i.questions += questionsIn(c);
    i.moved += c.moves.length;
    out.set(key, i);
  }
  return [...out.values()];
}

function isOutside(agent: Agent, c: CaseState): boolean {
  const top = ranked(agent.belief(c))[0]!;
  return top.p >= CLEAR && CAUSES[top.cause].endedBy === 'power company';
}

function dayOf(agent: Agent, world?: World): DayView {
  const fixed = agent.cases.filter((c) => c.closed?.how === 'fixed');
  const minutes = fixed.map((c) => (c.closed!.t - c.openedAt) / MIN).sort((a, b) => a - b);
  const tally = [...(world?.tally.values() ?? [])];
  const sum = (k: keyof (typeof tally)[number]) => tally.reduce((a, x) => a + x[k], 0);
  return {
    closed: fixed.length,
    medianMin: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)]!) : null,
    questions: agent.cases.reduce((a, c) => a + questionsIn(c), 0),
    served: sum('served'), turnedAway: sum('turnedAway'), moved: sum('moved'), movedServed: sum('movedServed'),
    visits: sum('trips') + sum('stops'), wasted: sum('wasted'),
  };
}

/** The record only grows, so it is audited again only when it has. */
const audits = new WeakMap<Agent, { entries: number; broken: string[] }>();
function audited(agent: Agent): string[] {
  const known = audits.get(agent);
  if (known?.entries === agent.record.length) return known.broken;
  const broken = audit(agent.record).map((v) => `${v.caseId}: ${v.what}`);
  audits.set(agent, { entries: agent.record.length, broken });
  return broken;
}
