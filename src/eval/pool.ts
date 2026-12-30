import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { RunScore } from './play.ts';
import type { Done, Task } from './worker.ts';

const WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url));

/** Plays every task, several at a time, and returns the scores in the order of the tasks. */
export function playAll(
  tasks: readonly Omit<Task, 'id'>[],
  { processes = Math.max(1, Math.min(10, availableParallelism() - 2)), onDone = (_done: number) => {} } = {},
): Promise<RunScore[]> {
  return new Promise((resolve, reject) => {
    const scores: RunScore[] = [];
    let [next, done] = [0, 0];
    const workers = Array.from({ length: Math.min(processes, tasks.length) }, () => fork(WORKER, { execArgv: ['--import', 'tsx'] }));
    const stop = () => workers.forEach((w) => w.kill());
    const give = (w: (typeof workers)[number]) => {
      if (next < tasks.length) w.send({ id: next, ...tasks[next++]! } satisfies Task);
    };
    for (const w of workers) {
      w.on('message', ({ id, score }: Done) => {
        scores[id] = score;
        onDone(++done);
        if (done < tasks.length) return give(w);
        stop();
        resolve(scores);
      });
      w.on('error', reject);
      w.on('exit', (code) => {
        if (done === tasks.length) return;
        stop();
        reject(new Error(`A worker stopped early (exit code ${code}).`));
      });
      give(w);
    }
  });
}
