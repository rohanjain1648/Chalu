import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp, HOW_TO_BUILD, isBuilt } from './app.ts';
import { claudeFrom } from './claude.ts';
import { feed } from './feed.ts';
import { lanAddresses } from './lan.ts';
import { Rooms } from './rooms.ts';

/**
 * The demo server: cities that several screens share, the partner's phone, and the door for real
 * stations. Settings: PORT, HOST, DATA_DIR, DIST_DIR, FEED_TOKEN and --lan; Claude has its own.
 */
const { env } = process;
const isOpen = process.argv.includes('--lan');
const port = Number(env.PORT || 8787);
const host = env.HOST || (isOpen ? '0.0.0.0' : '127.0.0.1');
const dir = env.DATA_DIR || 'data';
const dist = env.DIST_DIR || join(import.meta.dirname, '../../dist');
if (!Number.isInteger(port) || port < 0 || port > 65_535) stopWith(`PORT has to be a number up to 65535, not "${env.PORT}".`);

const claude = claudeFrom(env);
const door = env.FEED_TOKEN ? feed({ token: env.FEED_TOKEN, dir, claude }) : null;
const rooms = new Rooms({ claude });
const nearby = isOpen ? lanAddresses().map((a) => `http://${a}:${port}`) : [];

const server = serve({ fetch: createApp({ rooms, dist, claude, feed: door, lan: nearby[0] ?? null }).fetch, port, hostname: host }, (at) => {
  const status = claude?.status();
  console.log(
    [
      `Chalu is running at http://localhost:${at.port}`,
      '',
      !isOpen ? 'Phones: off. Start with "npm start -- --lan" to open the partner’s phone on a real one in the same network.'
        : nearby.length === 0 ? 'Phones: this computer is in no network that a phone could join.'
        : `Phones: on, at ${nearby[0]}${nearby.length > 1 ? ` (if that does not open, try ${nearby.slice(1).join(' or ')})` : ''}`,
      status ? `Claude: on. ${status.model} reads what partners write${status.decides ? ' and chooses between the moves' : ''}.`
        : 'Claude: off. Set ANTHROPIC_API_KEY and it reads what partners write. Until then the word list does.',
      door ? `Real stations: on, at /api/feed. Their cases are kept in ${dir}.` : 'Real stations: off. Set FEED_TOKEN to a secret of your own to let them send their readings to /api/feed.',
      ...(isBuilt(dist) ? [] : ['', HOW_TO_BUILD]),
      '',
      'Press Ctrl+C to stop.',
    ].join('\n'),
  );
});
server.on('error', (e: NodeJS.ErrnoException) => {
  stopWith(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Set PORT to another number.` : e.message);
});

let isStopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    // Whoever presses twice means it.
    if (isStopping) process.exit(1);
    isStopping = true;
    door?.stop();
    rooms.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

function stopWith(problem: string): never {
  console.error(problem);
  process.exit(1);
}
