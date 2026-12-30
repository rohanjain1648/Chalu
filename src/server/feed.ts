import type { Hono } from 'hono';
import type { Seconds } from '../core/types.ts';
import type { Claude } from './claude.ts';

export interface FeedOptions {
  /** Callers must send it as `Authorization: Bearer <token>`. */
  token: string;
  /** Folder for the case log, one line per event. */
  dir: string;
  claude?: Claude | null;
  /** Seconds since the epoch. Replaced in tests. */
  now?: () => Seconds;
}

/** The door for real stations: samples and replies in, messages and bookings out. Mounted at /api/feed. */
export function feed(_o: FeedOptions): { routes: Hono; stop(): void } {
  throw new Error('Not built yet.');
}
