import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE = join(import.meta.dirname, '../src/core');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const imports = (file: string) => [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]!);

describe('architecture', () => {
  it('keeps the simulator out of reach of the agent', () => {
    // If the agent could import the twin, every result in this project would be worthless.
    const agent = ['sense', 'think', 'guard', 'act', 'case', 'language', 'learn', 'catalog'].flatMap((d) => files(join(CORE, d)));
    expect(agent.length).toBeGreaterThan(10);
    for (const file of agent) expect(imports(file).filter((i) => i.includes('twin')), file).toEqual([]);
  });

  it('keeps the core free of packages, so it runs in a browser, on a server and in a test', () => {
    for (const file of files(CORE)) expect(imports(file).filter((i) => !i.startsWith('.')), file).toEqual([]);
  });

  it('lets the auditor run no code of the guard it checks', () => {
    const lines = readFileSync(join(CORE, 'guard', 'audit.ts'), 'utf8').split('\n').filter((l) => l.startsWith('import'));
    expect(lines.filter((l) => !l.startsWith('import type'))).toEqual([]);
  });
});
