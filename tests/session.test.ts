import { describe, expect, it } from 'vitest';
import { STEPS } from '../src/core/catalog/steps.ts';
import { Session, type Command } from '../src/core/session.ts';
import { STORY } from '../src/core/story.ts';
import type { DockId } from '../src/core/types.ts';

const at = 'LXN';
/** Real time passes in small slices, as it does in a browser. */
const wait = (s: Session, seconds: number, stop: () => boolean = () => false) => {
  for (let ms = 0; ms < seconds * 1000 && !stop(); ms += 250) s.advance(250);
};
const top = (s: Session) => s.runtime.agent.casesAt(at)[0];
const minutes = (s: Session, since: number) => (s.runtime.world.t - since) / 60;

describe('the clock', () => {
  it('stands still when paused', () => {
    const s = new Session();
    const t = s.runtime.world.t;
    s.do({ do: 'clock', speed: 'pause' });
    wait(s, 10);
    expect(s.runtime.world.t).toBe(t);
    s.do({ do: 'clock', speed: 'play' });
    wait(s, 10);
    expect(minutes(s, t)).toBeGreaterThan(4);
  });

  it('slows down for a conversation and hurries through waiting', () => {
    const s = new Session();
    const quiet = s.pace();
    s.do({ do: 'break', station: at, fault: { kind: 'wiring_fault', where: 'main' } });
    wait(s, 60, () => top(s)?.pending?.kind === 'ask');
    expect(s.pace()).toBeLessThan(quiet);
    wait(s, 120, () => top(s)?.phase === 'waiting');
    expect(top(s)!.phase).toBe('waiting');
    expect(s.pace()).toBeGreaterThan(quiet);
  });

  it('gives a person time to read and answer', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'me' });
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    wait(s, 60, () => s.view().station.ask !== null);
    expect(s.view().clock.yourTurn).toBe(true);
    // Twenty real seconds must not be enough for the agent to grow impatient.
    wait(s, 20);
    expect(s.runtime.agent.thread(at).some((m) => typeof m.text !== 'string' && m.text.en.startsWith('Are you there?'))).toBe(false);
    s.do({ do: 'clock', speed: 'fast' });
    expect(s.pace()).toBeLessThan(10);
  });

  it('does not try to catch up after the page was asleep', () => {
    const s = new Session();
    const t = s.runtime.world.t;
    s.advance(3_600_000);
    expect(minutes(s, t)).toBeLessThan(3);
  });
});

describe('playing the partner', () => {
  const asked = (s: Session) => {
    wait(s, 90, () => s.view().station.ask !== null);
    return s.view().station.ask!;
  };

  it('takes a repair from first word to load test', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'me' });
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    // Answer truthfully, whatever is asked.
    for (let i = 0; i < 12 && !s.runtime.agent.casesAt(at).some((c) => c.phase === 'testing'); i++) {
      const { buttons } = asked(s);
      const truth = ['clear', 'on', 'normal', 'down', 'done'].find((o) => buttons.some((b) => b.outcome === o))!;
      s.do({ do: 'answer', station: at, outcome: truth });
      wait(s, 20, () => s.view().station.ask !== null || top(s)?.phase === 'testing');
    }
    expect(s.runtime.world.twin(at).main.up).toBe(true);
    wait(s, 60, () => top(s)?.phase === 'closed');
    expect(top(s)!.closed?.how).toBe('fixed');
  });

  it('does the step when "ho gaya" is typed, just as when the button is pressed', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'me' });
    const dock = s.runtime.world.busyDock(at);
    s.do({ do: 'break', station: at, fault: { kind: 'charger_hung', dock } });
    asked(s);
    s.do({ do: 'say', station: at, text: 'nahi sab theek hai' });
    asked(s);
    for (let i = 0; i < 6 && s.runtime.world.twin(at).docks[dock]!.charger.hung; i++) {
      const q = s.runtime.agent.question(at);
      s.do({ do: 'say', station: at, text: q?.kind === 'step' && STEPS[q.step].kind === 'do' ? 'ho gaya' : 'laal hai' });
      wait(s, 90, () => s.view().station.ask !== null || top(s)?.phase === 'testing');
    }
    expect(s.runtime.world.twin(at).docks[dock]!.charger.hung).toBe(false);
  });

  it('is not fooled by "done" when nothing was done', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'me' });
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    for (let i = 0; i < 6; i++) {
      const { buttons, doing } = asked(s);
      if (doing) break;
      s.do({ do: 'answer', station: at, outcome: ['clear', 'on', 'normal', 'down'].find((o) => buttons.some((b) => b.outcome === o))! });
      wait(s, 5);
    }
    s.do({ do: 'answer', station: at, outcome: 'done', really: false });
    wait(s, 60, () => s.view().station.ask !== null);
    expect(s.runtime.world.twin(at).main.up).toBe(false);
    expect(s.view().station.sign).toBe('closed');
  });

  it('can be somebody who never answers', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'silent' });
    expect(s.view().station.partnerAs).toBe('silent');
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    wait(s, 120, () => top(s)?.partnerSilent === true);
    expect(top(s)!.partnerSilent).toBe(true);
    s.do({ do: 'partner', station: at, as: 'helpful' });
    expect(s.view().station.partnerAs).toBe('helpful');
  });
});

describe('hands on the equipment', () => {
  it('notices a repair nobody told it about, and still tests it', () => {
    const s = new Session();
    s.do({ do: 'partner', station: at, as: 'silent' });
    s.do({ do: 'break', station: at, fault: { kind: 'row_trip', row: 'Y' } });
    wait(s, 60, () => top(s) !== undefined);
    s.do({ do: 'hands', station: at, step: 'reset_row', target: { row: 'Y' } });
    wait(s, 60, () => top(s)?.phase === 'testing');
    expect(top(s)!.phase).toBe('testing');
    wait(s, 120, () => top(s)?.phase === 'closed');
    expect(top(s)!.closed?.how).toBe('fixed');
  });

  it('ignores commands that make no sense', () => {
    const s = new Session();
    const nonsense: Command[] = [
      { do: 'break', station: 'XXX', fault: { kind: 'main_trip' } },
      { do: 'break', station: at, fault: { kind: 'charger_dead', dock: 'R99' as DockId } },
      { do: 'hands', station: at, step: 'swap_test', target: { dock: 'R1' } },
      { do: 'hands', station: at, step: 'reset_row', target: {} },
      { do: 'answer', station: at, outcome: 'done' },
      { do: 'area', feeder: 'Nowhere', what: 'cut' },
      { do: 'look', station: 'XXX' },
      { do: 'no_show', technician: 'T9' },
    ];
    for (const c of nonsense) expect(() => s.do(c), JSON.stringify(c)).not.toThrow();
    expect(s.view().station.id).toBe(at);
    expect(s.view().station.panel!.wrong).toEqual([]);
  });
});

describe('across the city', () => {
  it('treats an area cut as one incident and asks nobody anything', () => {
    const s = new Session();
    s.do({ do: 'area', feeder: 'North 1', what: 'cut' });
    wait(s, 60, () => s.view().incidents[0]?.stations.length === 3);
    expect(s.view().incidents).toMatchObject([{ feeder: 'North 1', cause: 'Area power cut', questions: 0 }]);
    s.do({ do: 'area', feeder: 'North 1', what: 'back' });
    wait(s, 90, () => s.view().incidents.length === 0);
    expect(s.view().incidents).toEqual([]);
  });

  it('can have a bad evening', () => {
    const s = new Session();
    s.do({ do: 'bad_evening' });
    s.do({ do: 'clock', speed: 'fast' });
    wait(s, 40);
    expect(new Set(s.runtime.agent.cases.map((c) => c.stationId)).size).toBeGreaterThan(3);
    expect(s.view().audit.broken).toEqual([]);
  });

  it('starts afresh', () => {
    const s = new Session();
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    wait(s, 20);
    s.do({ do: 'restart' });
    expect(s.runtime.agent.cases).toEqual([]);
    expect(s.view().station.sign).toBe('running');
  });
});

describe('the story', () => {
  it('plays to the end by itself, each scene ending because of what happened in it', () => {
    const s = new Session();
    s.do({ do: 'story', play: true });
    const began: number[] = [];
    let real = 0;
    for (; real < 300; real += 0.25) {
      const { story, t } = s.view();
      if (!story) break;
      began[story.scene - 1] ??= t;
      expect(story.say).not.toMatch(/undefined|NaN|[a-z]_[a-z]/);
      s.advance(250);
    }
    expect(s.view().story).toBeNull();
    expect(began).toHaveLength(STORY.length);
    // A scene that runs into its time limit has lost touch with what the agent does.
    STORY.slice(0, -1).forEach((scene, i) => expect((began[i + 1]! - began[i]!) / 60, `scene ${i + 1}`).toBeLessThan(scene.atMost));
    // Long enough to read, short enough to watch.
    expect(real).toBeGreaterThan(50);
    expect(real).toBeLessThan(150);
    expect(s.view().audit.broken).toEqual([]);
    expect(s.view().station.sign).toBe('running');
  });

  it('gives way as soon as somebody wants to try something', () => {
    const s = new Session();
    s.do({ do: 'story', play: true });
    wait(s, 5);
    s.do({ do: 'break', station: at, fault: { kind: 'row_trip', row: 'B' } });
    expect(s.view().story).toBeNull();
  });
});

it('ends up in the same place when the same things happen', () => {
  const play = () => {
    const s = new Session();
    s.do({ do: 'break', station: at, fault: { kind: 'main_trip' } });
    wait(s, 30);
    s.do({ do: 'area', feeder: 'South 4', what: 'cut' });
    wait(s, 30);
    return JSON.stringify(s.runtime.agent.record.map((e) => ({ ...e, event: { ...e.event, ms: 0 } })));
  };
  expect(play()).toBe(play());
});
