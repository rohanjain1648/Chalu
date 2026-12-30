import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

/**
 * Builds the page into a folder of its own and serves it the way any static host would, so that
 * neither dist/ nor a development server is touched. `close()` removes everything again.
 */
export async function servePage() {
  const dir = await mkdtemp(join(tmpdir(), 'chalu-page-'));
  const remove = () => rm(dir, { recursive: true, force: true });
  try {
    await build({ root: ROOT, logLevel: 'error', build: { outDir: dir, emptyOutDir: true } });
  } catch (e) {
    await remove();
    throw e;
  }
  const server = createServer(async (request, answer) => {
    const path = decodeURIComponent(new URL(request.url, 'http://page').pathname);
    const file = normalize(join(dir, path === '/' ? 'index.html' : path));
    try {
      if (!file.startsWith(dir + sep)) throw new Error('outside');
      const body = await readFile(file);
      answer.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      answer.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    }
  });
  await new Promise((ready, failed) => server.once('error', failed).listen(0, '127.0.0.1', ready));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await remove();
    },
  };
}

/** The Chrome that is installed on this computer. CHROME can name another Chromium-based browser. */
export async function openChrome(options = {}) {
  const which = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' };
  try {
    return await chromium.launch({ ...which, ...options });
  } catch (e) {
    const reason = String(e.message).split('\n')[0];
    throw new Error(`Chrome did not start. This script needs Google Chrome, or the path of another Chromium-based browser in the variable CHROME. (${reason})`);
  }
}

/**
 * Notes everything that goes wrong in a page. A static host has no server to offer, and the
 * browser itself reports the page's question for one as an error, so that one is left out.
 */
export function listenForErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !new URL(m.location().url || 'http://page/').pathname.startsWith('/api/')) errors.push(m.text());
  });
  return errors;
}
