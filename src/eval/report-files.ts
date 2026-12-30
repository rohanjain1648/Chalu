import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toMarkdown, type Results } from './report.ts';

const at = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const RESULTS = at('src/web/results.json');

export const published = (): Results => JSON.parse(readFileSync(RESULTS, 'utf8')) as Results;

/** Writes the numbers for the Proof page and the same numbers as a document. */
export function publish(results: Results): void {
  mkdirSync(at('docs'), { recursive: true });
  // Three decimals are plenty, and keep the file readable.
  const text = `${JSON.stringify(results, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1)}\n`;
  writeFileSync(RESULTS, text);
  writeFileSync(at('docs/RESULTS.md'), toMarkdown(JSON.parse(text) as Results));
}
