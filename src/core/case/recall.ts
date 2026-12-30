import { CONFIG } from '../config.ts';
import { BatteryLog, type Failure } from '../sense/battery-log.ts';
import type { DockId, Seconds, Text } from '../types.ts';
import { buttonsFor, textOf } from './question.ts';
import type { CaseEvent, ChatLine } from './types.ts';

/** What a host can give to an agent that takes over, besides the record. All of it is optional. */
export interface Memory {
  /** The time now. Without it the clock goes on from the last entry. */
  now?: Seconds;
  /** Each station's conversation, word for word. The record alone has the questions and the answers, but not the rest. */
  threads?: ReadonlyMap<string, readonly ChatLine[]>;
  /** What the log knew about each station: which battery failed on which charger. */
  failures?: ReadonlyMap<string, readonly Failure[]>;
}

/** Adds to a conversation what an event says about it. */
export function retell(thread: ChatLine[], e: CaseEvent): void {
  const heard = (text: Text | string) => {
    // A message can be in the record twice, for example as an answer and as a sign of danger.
    const last = thread.at(-1);
    if (last?.t !== e.t || last.text !== text) thread.push({ t: e.t, from: 'partner', text, tone: 'plain' });
  };
  switch (e.type) {
    case 'asked':
      thread.push({ t: e.t, from: 'agent', text: textOf(e.question), tone: 'plain', buttons: buttonsFor(e.question) });
      return;
    case 'answered':
      return heard(e.heard ?? buttonsFor(e.question).find((b) => b.outcome === e.outcome)?.label ?? e.outcome);
    case 'unclear':
      return heard(e.heard);
    case 'danger':
      return e.heard === undefined ? undefined : heard(e.heard);
    default:
  }
}

/** A battery log that also knows the failures an earlier agent saw. */
export class LongLog extends BatteryLog {
  private readonly past = new Map<string, readonly Failure[]>();

  recall(stationId: string, failures: readonly Failure[]): void {
    this.past.set(stationId, failures);
  }

  override failures(stationId: string, now: Seconds): readonly Failure[] {
    const seen = super.failures(stationId, now);
    const past = this.past.get(stationId);
    if (!past) return seen;
    const oldest = now - CONFIG.sensing.rememberDays * 86_400;
    const isNews = (f: Failure) => !seen.some((s) => s.dock === f.dock && s.batteryId === f.batteryId);
    return [...past.filter((f) => f.t >= oldest && isNews(f)), ...seen];
  }

  override forgetDock(stationId: string, dock: DockId, upTo: Seconds = Infinity): void {
    super.forgetDock(stationId, dock);
    const past = this.past.get(stationId);
    if (past) this.past.set(stationId, past.filter((f) => f.dock !== dock || f.t > upTo));
  }
}
