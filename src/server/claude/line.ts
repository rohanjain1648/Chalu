import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

export const MODEL = 'claude-opus-5-6';

export interface Limits {
  /** Calls at the same time. */
  atOnce: number;
  /** Milliseconds a partner waits for their message to be read. */
  readMs: number;
  /** Milliseconds a case waits for a decision. The agent itself waits no longer than a minute. */
  decideMs: number;
  /** After this many calls in a row that did not get through, everyone goes on without Claude... */
  giveUpAfter: number;
  /** ...for this many milliseconds. Then one call finds out whether it works again. */
  pauseMs: number;
}
export const LIMITS: Limits = { atOnce: 4, readMs: 10_000, decideMs: 20_000, giveUpAfter: 3, pauseMs: 60_000 };

type Message = Anthropic.Beta.Messages.BetaMessage;

/** What an answer has to look like. Made with betaZodOutputFormat. */
export type Form<A> = Anthropic.Beta.Messages.BetaJSONOutputFormat & { parse(text: string): A };

export interface Ask<A, R> {
  /** The same for all calls of a kind, so that the API can keep it in its cache. */
  system: string;
  text: string;
  form: Form<A>;
  /** Claude thinks before it answers, and that counts as well. */
  maxTokens: number;
  timeout: number;
  /** Makes something of the answer. Null if it cannot be right. */
  use(answer: A): R | null;
}

/** Claude was there, but the answer is of no use. */
class Useless extends Error {}

/** The one way to Claude: how many calls at once, for how long, and what happens when no answer comes. */
export class Line {
  calls = 0;
  failed = 0;
  /** In our own words, because it may be shown on a screen. */
  lastProblem: string | null = null;
  /** The error itself, with everything the API said. Not for a screen. */
  lastError: unknown = null;
  /** Tokens so far. `written` and `cached`: input that went into the cache and came out of it. */
  readonly used = { input: 0, written: 0, cached: 0, output: 0 };
  readonly limits: Limits;

  private readonly client: Anthropic;
  private open = 0;
  /** Calls in a row that did not get through. */
  private lost = 0;
  private pausedUntil = 0;

  constructor(client: Anthropic, limits: Partial<Limits> = {}) {
    this.client = client;
    this.limits = { ...LIMITS, ...limits };
  }

  /** If not, do without Claude. Nobody queues. */
  get isFree(): boolean {
    return this.open < this.limits.atOnce && Date.now() >= this.pausedUntil;
  }

  /** Null if there is no answer in time, or none that can be used. Never rejects. */
  async ask<A, R>(q: Ask<A, R>): Promise<R | null> {
    if (!this.isFree) return null;
    // The first call after a pause is a test. Nobody else waits for how it ends.
    if (this.lost >= this.limits.giveUpAfter) this.pause();
    this.calls++;
    this.open++;
    try {
      const message = await this.client.beta.messages.create(
        {
          model: MODEL,
          max_tokens: q.maxTokens,
          output_config: { effort: 'low', format: q.form },
          // If the model declines, the API asks another one before we hear of it.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [{ type: 'text', text: q.system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: q.text }],
        },
        { timeout: q.timeout },
      );
      this.lost = 0;
      this.pausedUntil = 0;
      this.count(message.usage);
      const result = q.use(readForm(q.form, textIn(message)));
      if (result === null) throw new Useless('Claude chose something that does not exist.');
      return result;
    } catch (e) {
      this.failed++;
      this.lastProblem = whatWentWrong(e);
      this.lastError = e;
      if (e instanceof Anthropic.AnthropicError && ++this.lost >= this.limits.giveUpAfter) this.pause();
      return null;
    } finally {
      this.open--;
    }
  }

  private pause(): void {
    this.pausedUntil = Date.now() + this.limits.pauseMs;
  }

  private count(u: Message['usage']): void {
    this.used.input += u.input_tokens;
    this.used.written += u.cache_creation_input_tokens ?? 0;
    this.used.cached += u.cache_read_input_tokens ?? 0;
    this.used.output += u.output_tokens;
  }
}

/** Only a finished answer counts. Half of one can look complete. */
function textIn(m: Message): string {
  switch (m.stop_reason) {
    case 'end_turn':
      break;
    case 'refusal':
      throw new Useless('Claude declined to answer.');
    case 'max_tokens':
      throw new Useless('The answer was cut off.');
    case 'schema_enforcement_failed':
      throw new Useless('The answer did not fit the form.');
    default:
      throw new Useless(`Claude stopped early (${m.stop_reason}).`);
  }
  const last = m.content.findLast((b) => b.type === 'text');
  if (!last) throw new Useless('Claude said nothing.');
  return last.text;
}

function readForm<A>(form: Form<A>, text: string): A {
  try {
    return form.parse(text);
  } catch {
    throw new Useless('The answer did not fit the form.');
  }
}

/** From the most specific kind of error to the most general. */
function whatWentWrong(e: unknown): string {
  if (e instanceof Useless) return e.message;
  if (e instanceof Anthropic.APIConnectionTimeoutError) return 'Claude took too long.';
  if (e instanceof Anthropic.APIConnectionError) return 'There is no connection to the Claude API.';
  if (e instanceof Anthropic.CredentialsError || e instanceof Anthropic.AuthenticationError) return 'The Claude API does not accept the credentials.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This account is not allowed to use the model.';
  if (e instanceof Anthropic.NotFoundError) return 'The Claude API does not know the model.';
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests to the Claude API.';
  if (e instanceof Anthropic.BadRequestError) return 'The Claude API does not accept the request.';
  if (e instanceof Anthropic.OverloadedError) return 'The Claude API is overloaded.';
  if (e instanceof Anthropic.APIError) return `The Claude API answered with an error (${e.status}).`;
  if (e instanceof Anthropic.AnthropicError) return 'The Claude API could not be called.';
  return 'The answer could not be read.';
}

/** Null without credentials, or with CLAUDE=off. */
export function lineFrom(env: NodeJS.ProcessEnv, limits?: Partial<Limits>): Line | null {
  const wish = env.CLAUDE?.trim().toLowerCase();
  if (wish === 'off' || (wish !== 'on' && !canSignIn(env))) return null;
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_AUTH_TOKEN: authToken, ANTHROPIC_PROFILE: profile } = env;
  // The first one that is set, in the SDK's own order. Without any, the SDK looks for a sign-in by itself.
  const credentials = apiKey ? { apiKey } : authToken ? { authToken } : profile ? { profile } : {};
  // No second try: somebody is waiting, and there is always the word list or the planner.
  return new Line(new Anthropic({ ...credentials, baseURL: env.ANTHROPIC_BASE_URL, maxRetries: 0 }), limits);
}

/** Only looks whether there is something to sign in with. Never at what it is. */
function canSignIn(env: NodeJS.ProcessEnv): boolean {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return true;
  if (env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID) return true;
  const folder = signInFolder(env);
  if (!folder) return false;
  const named = join(folder, 'active_config');
  const name = (existsSync(named) && readFileSync(named, 'utf8').trim()) || 'default';
  return existsSync(join(folder, 'configs', `${name}.json`));
}

/** Where `ant auth login` leaves a sign-in, and where the SDK looks for it. */
function signInFolder(env: NodeJS.ProcessEnv): string | null {
  if (env.ANTHROPIC_CONFIG_DIR) return env.ANTHROPIC_CONFIG_DIR;
  if (process.platform === 'win32') {
    const roaming = env.APPDATA || (env.USERPROFILE && join(env.USERPROFILE, 'AppData', 'Roaming'));
    return roaming ? join(roaming, 'Anthropic') : null;
  }
  const config = env.XDG_CONFIG_HOME || (env.HOME && join(env.HOME, '.config'));
  return config ? join(config, 'anthropic') : null;
}
