import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const SERVER = 'http://127.0.0.1:8787';

/** While developing, the page uses the server next door (npm run serve) if there is one. */
const serverNextDoor: Plugin = {
  name: 'chalu-server',
  apply: 'serve',
  async transformIndexHtml() {
    const isThere = await fetch(`${SERVER}/api/health`, { signal: AbortSignal.timeout(300) }).then((r) => r.ok, () => false);
    return isThere ? [{ tag: 'meta', attrs: { name: 'chalu-server', content: 'here' }, injectTo: 'head' }] : [];
  },
};

export default defineConfig({
  plugins: [react(), serverNextDoor],
  server: {
    port: 5173,
    proxy: { '/api': SERVER },
  },
  build: { outDir: 'dist', target: 'es2022' },
  // Some tests live through a whole simulated day, which can take a while on a busy machine.
  // More workers than this run a laptop out of memory.
  test: { include: ['tests/**/*.test.ts'], environment: 'node', maxWorkers: 4, testTimeout: 60_000, hookTimeout: 60_000 },
});
