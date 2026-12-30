import { closeSync, existsSync, fdatasyncSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, truncateSync, writeSync } from 'node:fs';
import { join } from 'node:path';

/** Files that only ever grow, one per day, one line of JSON for everything that happened at once. */
export interface Log<T> {
  /** What was there when it was opened, oldest first. */
  readonly lines: T[];
  /** Returns when the line is on the disk, not just on its way there. */
  append(day: string, line: T): void;
  close(): void;
}

const NAME = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

export function openLog<T>(dir: string): Log<T> {
  mkdirSync(dir, { recursive: true });
  const names = readdirSync(dir).filter((n) => NAME.test(n)).sort();
  const lines = names.flatMap((name, i) => readLines<T>(join(dir, name), i === names.length - 1));

  let open: { day: string; fd: number } | null = null;
  const close = () => {
    if (open) closeSync(open.fd);
    open = null;
  };
  return {
    lines,
    append(day, line) {
      if (open?.day !== day) {
        close();
        open = { day, fd: openSync(join(dir, `${day}.jsonl`), 'a') };
      }
      const bytes = Buffer.from(`${JSON.stringify(line)}\n`);
      for (let done = 0; done < bytes.length;) done += writeSync(open.fd, bytes, done);
      fdatasyncSync(open.fd);
    },
    close,
  };
}

/** The last line of the last file may be cut short, if the power went while it was written. Nobody has seen what it says. */
function readLines<T>(file: string, isLast: boolean): T[] {
  const bytes = readFileSync(file);
  const out: T[] = [];
  let from = 0;
  while (from < bytes.length) {
    const end = bytes.indexOf(10, from);
    const next = end < 0 ? bytes.length : end + 1;
    try {
      if (end < 0) throw new Error('cut short');
      out.push(JSON.parse(bytes.toString('utf8', from, end)) as T);
    } catch {
      if (!isLast || next < bytes.length) throw new Error(`Line ${out.length + 1} of ${file} cannot be read. Repair it, or restore the file from a backup.`);
      truncateSync(file, from);
    }
    from = next;
  }
  return out;
}

/** Replaces a small file as a whole. After a crash there is either the old one or the new one. */
export function writeWhole(file: string, value: unknown): void {
  const fd = openSync(`${file}.new`, 'w');
  try {
    writeSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${file}.new`, file);
}

export const readWhole = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null);
