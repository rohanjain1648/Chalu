import { rng } from '../core/twin/rng.ts';

export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const at = (s.length - 1) * q;
  const i = Math.floor(at);
  return s[i]! + ((s[Math.min(i + 1, s.length - 1)]! - s[i]!) * (at - i));
}
export const median = (xs: readonly number[]): number => quantile(xs, 0.5);
export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * 95% bootstrap interval. Whole days are drawn again, not single faults, because faults on one
 * day share the same weather, traffic and technicians.
 */
export function interval<T>(days: readonly T[], measure: (days: T[]) => number, draws = 1000): { value: number; low: number; high: number } {
  const r = rng(20_270_131);
  const values = Array.from({ length: draws }, () => measure(days.map(() => days[Math.floor(r() * days.length)]!)));
  return { value: measure([...days]), low: quantile(values, 0.025), high: quantile(values, 0.975) };
}
