/** Small seeded random source, so any run can be replayed exactly. */
export type Rng = () => number;

export function rng(seed: number): Rng {
  let a = (seed >>> 0) + 0x6d2b79f5;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bell-curve noise with mean 0 and the given spread. */
export function noise(r: Rng, sd: number): number {
  return sd * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

export function between(r: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * r();
}

export function pick<T>(r: Rng, items: readonly T[]): T {
  return items[Math.floor(r() * items.length)]!;
}

/** Right-skewed waiting time: most are near the median, a few are long. */
export function wait(r: Rng, median: number, spread = 0.5): number {
  return median * Math.exp(noise(r, spread));
}
