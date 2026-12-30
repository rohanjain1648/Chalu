import type { Entry } from '../core/case/types.ts';
import { Session, type Command, type SessionView } from '../core/session.ts';
import type { Facts } from '../server/rooms.ts';

/** Where the city lives: in this page, or on a server that several screens share. */
export interface Host {
  readonly kind: 'page' | 'server';
  view(): SessionView;
  around(): Around;
  subscribe(changed: () => void): () => void;
  send(c: Command): void;
  /** Everything that has happened, for anyone who wants to check. */
  record(): Promise<Entry[]>;
  /** Address of the partner's phone for this city. Only a server can offer one. */
  readonly phone: string | null;
}

/** What goes on around the city. */
export interface Around extends Facts {
  /** `lost`: trying to reach the server again. `gone`: this city does not exist any more. */
  link: 'up' | 'lost' | 'gone';
}

/** What this needs from a browser. Replaced in tests. */
export interface Browser {
  /** The page also works without a server. If one delivers it, the page says so. See server/app. */
  hasServer: boolean;
  origin: string;
  hash: string;
  fetch: typeof fetch;
  EventSource: new (url: string) => EventSource;
  /** Lasts as long as the tab. */
  memory: Pick<Storage, 'getItem' | 'setItem'>;
}

const BEAT_MS = 100;
const HEALTH_MS = 1500;
const ANSWER_MS = 5000;
const AGAIN_MS = 1500;
/** The server gives a sign of life every 15 seconds. */
const SILENT_MS = 35_000;
const MEMORY = 'chalu-room';
const ALONE: Around = { link: 'up', phones: 0, reading: [], claude: null };

/** The room in the address of a phone page. */
export const phoneRoom = (hash: string): string | null => /^#\/?phone\/(\w+)/.exec(hash)?.[1] ?? null;
/** Is this address one that only this computer understands? */
export const isLocal = (origin: string): boolean => /^(localhost|127\.|\[::1\])/.test(new URL(origin).hostname);

class PageHost implements Host {
  readonly kind = 'page';
  readonly phone = null;
  private readonly session = new Session();
  private readonly listeners = new Set<() => void>();
  private current = this.session.view();
  private last = performance.now();

  constructor() {
    setInterval(() => {
      const now = performance.now();
      const moved = this.session.advance(now - this.last);
      this.last = now;
      if (moved) this.changed();
    }, BEAT_MS);
  }

  view(): SessionView {
    return this.current;
  }
  around(): Around {
    return ALONE;
  }
  subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };
  send(c: Command): void {
    this.session.do(c);
    this.changed();
  }
  record(): Promise<Entry[]> {
    return Promise.resolve([...this.session.runtime.agent.record]);
  }
  private changed(): void {
    this.current = this.session.view();
    for (const l of this.listeners) l();
  }
}

class ServerHost implements Host {
  readonly kind = 'server';
  private readonly b: Browser;
  private readonly lan: string | null;
  private readonly isPhone: boolean;
  private room: string;
  private stream: EventSource | null = null;
  private heardAt = performance.now();
  private current: SessionView | null = null;
  private nearby = ALONE;
  private readonly listeners = new Set<() => void>();
  private sending: Promise<void> = Promise.resolve();
  private onFirst: (worked: boolean) => void = () => {};

  private constructor(b: Browser, room: string, isPhone: boolean, lan: string | null) {
    this.b = b;
    this.room = room;
    this.isPhone = isPhone;
    this.lan = lan;
  }

  /** Resolves with the first picture, so that nothing has to be shown before it. Null: it never came. */
  static async enter(b: Browser, lan: string | null): Promise<ServerHost | null> {
    const invited = phoneRoom(b.hash);
    const room = invited ?? (await enterRoom(b));
    if (!room) return null;
    const host = new ServerHost(b, room, invited !== null, lan);
    const worked = await new Promise<boolean>((resolve) => {
      host.onFirst = resolve;
      setTimeout(() => resolve(false), ANSWER_MS);
      host.listen();
    });
    if (!worked) {
      host.stream?.close();
      return null;
    }
    // A phone that was asleep, or a network that changed: the line looks open but nothing comes.
    setInterval(() => {
      if (host.nearby.link !== 'gone' && host.stream?.readyState === OPEN && performance.now() - host.heardAt > SILENT_MS) host.listen();
    }, AGAIN_MS);
    return host;
  }

  view(): SessionView {
    return this.current!;
  }
  around(): Around {
    return this.nearby;
  }
  subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };

  get phone(): string {
    return `${this.lan && isLocal(this.b.origin) ? this.lan : this.b.origin}/#/phone/${this.room}`;
  }

  /** One after the other, because the order matters. What comes of it arrives through the stream. */
  send(c: Command): void {
    this.sending = this.sending.then(async () => {
      await ask(this.b, `/api/rooms/${this.room}/command`, c);
    });
  }

  async record(): Promise<Entry[]> {
    const res = await this.b.fetch(`/api/rooms/${this.room}/record`);
    return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry);
  }

  private listen(): void {
    this.stream?.close();
    const stream = new this.b.EventSource(`/api/rooms/${this.room}/live${this.isPhone ? '?as=phone' : ''}`);
    this.stream = stream;
    this.heardAt = performance.now();
    const heard = (what: Partial<Around> = {}) => {
      this.heardAt = performance.now();
      this.know({ link: 'up', ...what });
    };
    stream.onmessage = (e: MessageEvent<string>) => {
      this.current = JSON.parse(e.data) as SessionView;
      this.nearby = { ...this.nearby, link: 'up' };
      this.heardAt = performance.now();
      this.tell();
      this.onFirst(true);
    };
    stream.addEventListener('facts', (e: MessageEvent<string>) => heard(JSON.parse(e.data) as Facts));
    stream.addEventListener('beat', () => heard());
    stream.onerror = () => {
      if (stream !== this.stream) return;
      if (this.current) this.know({ link: 'lost' });
      // Otherwise the browser tries again by itself.
      if (stream.readyState === CLOSED) void this.turnedAway();
    };
  }

  /** The server is starting again, or this city does not exist any more. */
  private async turnedAway(): Promise<void> {
    if (!this.current) return this.onFirst(false);
    let room: string | null | undefined;
    while (room === undefined) {
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
      room = this.isPhone ? await findRoom(this.b, this.room) : ((await enterRoom(this.b)) ?? undefined);
    }
    if (room === null) return this.know({ link: 'gone' });
    this.room = room;
    this.listen();
  }

  private know(what: Partial<Around>): void {
    const next = { ...this.nearby, ...what };
    if (JSON.stringify(next) === JSON.stringify(this.nearby)) return;
    this.nearby = next;
    this.tell();
  }
  private tell(): void {
    for (const l of this.listeners) l();
  }
}

// As in EventSource, which does not exist outside a browser.
const OPEN = 1;
const CLOSED = 2;

/** Back to the room of this tab, or into a new one. Null: the server did not let us in. */
async function enterRoom(b: Browser): Promise<string | null> {
  const known = b.memory.getItem(MEMORY);
  const { body } = await ask(b, '/api/rooms', known ? { room: known } : {});
  const id = (body as { id?: string } | null)?.id;
  if (!id) return null;
  b.memory.setItem(MEMORY, id);
  return id;
}

/** Null: it is gone. Undefined: nobody could say. */
async function findRoom(b: Browser, room: string): Promise<string | null | undefined> {
  const { status } = await ask(b, `/api/rooms/${room}`);
  if (status === 200) return room;
  return status === 404 ? null : undefined;
}

/** Asks the server something. No answer and no JSON are answers too. */
async function ask(b: Browser, path: string, body?: unknown, atMostMs = ANSWER_MS): Promise<{ status: number; body: unknown }> {
  try {
    const res = await b.fetch(path, {
      signal: AbortSignal.timeout(atMostMs),
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { status: res.status, body: res.ok ? await res.json() : null };
  } catch {
    return { status: 0, body: null };
  }
}

function thisBrowser(): Browser {
  return {
    hasServer: document.querySelector('meta[name="chalu-server"]') !== null,
    origin: location.origin,
    hash: location.hash,
    fetch: (...a) => fetch(...a),
    EventSource,
    memory: {
      // Some browsers forbid it. Then a reload opens a new city.
      getItem: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
      setItem: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* fine */ } },
    },
  };
}

/** Joins the city on the server that delivered this page, or opens one in the page itself. */
export async function connect(b?: Browser): Promise<Host> {
  const browser = b ?? thisBrowser();
  if (!b) {
    // A phone page belongs to another city than the one in this tab, so it has to start afresh.
    addEventListener('hashchange', () => {
      if (phoneRoom(location.hash) !== phoneRoom(browser.hash)) location.reload();
    });
  }
  if (!browser.hasServer) return new PageHost();
  const health = (await ask(browser, '/api/health', undefined, HEALTH_MS)).body as { ok?: boolean; lan?: string | null } | null;
  if (!health?.ok) return new PageHost();
  return (await ServerHost.enter(browser, health.lan ?? null)) ?? new PageHost();
}
