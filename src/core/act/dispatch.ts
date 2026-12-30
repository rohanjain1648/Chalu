import { CAUSES, CAUSE_IDS } from '../catalog/causes.ts';
import { CONFIG } from '../config.ts';
import type { Belief, Part, Point, TechnicianView } from '../types.ts';
import { roadKm } from './drivers.ts';

export interface Visit {
  technicianId: string;
  name: string;
  etaMin: number;
  /** Parts the likely causes call for. */
  carry: Part[];
  /** Of those, the ones this technician does not have on the vehicle. */
  missing: Part[];
}

/** Minutes lost, on average, by sending someone who then cannot finish the job. */
const WRONG_SKILL_MIN = 60;
const MISSING_PART_MIN = 90;

export function etaOf(t: TechnicianView, at: Point, when: 'now' | 'planned'): number {
  return when === 'planned' ? t.plannedIn : t.busyFor + roadKm(t, at) / CONFIG.technicianKmPerMin;
}

/** Not the nearest technician: the one expected to finish the job soonest. */
export function pickTechnician(input: {
  belief: Belief;
  at: Point;
  technicians: readonly TechnicianView[];
  when: 'now' | 'planned';
}): Visit | null {
  const { belief, at, technicians, when } = input;
  const candidates = technicians.map((t) => {
    const eta = etaOf(t, at, when);
    let expected = eta;
    for (const c of CAUSE_IDS) {
      const { skill, part, endedBy } = CAUSES[c];
      if (endedBy === 'power company') continue;
      if (!t.skills.includes(skill)) expected += belief[c] * WRONG_SKILL_MIN;
      if (part && !t.parts[part]) expected += belief[c] * MISSING_PART_MIN;
    }
    return { t, eta, expected };
  });
  const best = candidates.sort((a, b) => a.expected - b.expected)[0];
  if (!best) return null;

  const carry = partsFor(belief);
  return {
    technicianId: best.t.id,
    name: best.t.name,
    etaMin: Math.round(best.eta),
    carry,
    missing: carry.filter((p) => !best.t.parts[p]),
  };
}

/** Every part that has at least a one in ten chance of being needed. */
export function partsFor(belief: Belief): Part[] {
  const parts = new Set<Part>();
  for (const c of CAUSE_IDS) {
    const { part } = CAUSES[c];
    if (part && belief[c] >= 0.1) parts.add(part);
  }
  return [...parts];
}
