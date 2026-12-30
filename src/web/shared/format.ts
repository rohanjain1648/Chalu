import type { Seconds } from '../../core/types.ts';

const two = (n: number) => String(n).padStart(2, '0');
export const clock = (t: Seconds): string => `${two(Math.floor(t / 3600) % 24)}:${two(Math.floor((t % 3600) / 60))}`;

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** With a real minus sign, and never "−0". */
export const whole = (x: number): string => inr.format(Math.round(x) || 0).replace('-', '−');
export const rupees = (x: number): string => `${x < 0 ? '−' : ''}₹${whole(Math.abs(x))}`;
export const percent = (p: number): string => (p >= 0.995 ? '99%' : p < 0.01 ? 'under 1%' : `${Math.round(p * 100)}%`);
export const many = (n: number, one: string, more = `${one}s`): string => `${whole(n)} ${n === 1 ? one : more}`;
export const list = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** "11 min", "74 min", "1 h", "4.4 h". */
export function duration(min: number): string {
  const m = Math.round(min);
  return m < 90 && m !== 60 ? `${m} min` : `${(min / 60).toFixed(1).replace(/\.0$/, '')} h`;
}

/** A share that was counted. "0%" and "100%" only when it is exactly that. */
export function share(p: number): string {
  const n = Math.round(p * 100);
  if (n === 0 && p > 0) return 'under 1%';
  return n === 100 && p < 1 ? 'over 99%' : `${n}%`;
}

/** One decimal below ten, none above. */
export function decimal(x: number): string {
  const r = Math.round(Math.abs(x) * 10) / 10;
  return `${x < 0 && r > 0 ? '−' : ''}${r >= 10 ? whole(r) : r.toFixed(1)}`;
}
