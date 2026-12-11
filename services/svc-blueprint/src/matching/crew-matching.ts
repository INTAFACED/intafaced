import type { BlueprintProfile, CrewRole } from '@intafaced/contracts';
import { deterministicUuid, digest, pick } from '../deterministic.js';

export const CREW_AXES = ['crewRole', 'decisionStyle', 'riskTemperament', 'energyRhythm', 'learningMode'] as const;
export type CrewAxis = (typeof CREW_AXES)[number];

export const AXIS_WEIGHTS: Readonly<Record<CrewAxis, number>> = {
  crewRole: 3,
  decisionStyle: 2,
  riskTemperament: 2,
  energyRhythm: 1,
  learningMode: 1,
};

const TOTAL_WEIGHT = Object.values(AXIS_WEIGHTS).reduce((a, b) => a + b, 0);

export const SCORE_SCALE = 10_000;

export const EMPTY_CREW_SCORE = 6_000;

export type MatchableProfile = Pick<BlueprintProfile, CrewAxis>;

export interface CrewCandidate {
  readonly crewId: string;
  readonly capacity: number;
  readonly members: readonly MatchableProfile[];
  readonly occupied: number;
}

export interface ScoredCrew {
  readonly crewId: string;
  readonly score: number;
  readonly size: number;
}

export function isFull(candidate: CrewCandidate): boolean {
  return candidate.occupied >= candidate.capacity;
}

export function complementarity(profile: MatchableProfile, members: readonly MatchableProfile[]): number {
  if (members.length === 0) return EMPTY_CREW_SCORE;

  let weighted = 0;
  for (const axis of CREW_AXES) {
    const differing = members.reduce((acc, member) => acc + (member[axis] === profile[axis] ? 0 : 1), 0);
    weighted += AXIS_WEIGHTS[axis] * differing;
  }

  return Math.floor((weighted * SCORE_SCALE) / (members.length * TOTAL_WEIGHT));
}

export function rankCrews(profile: MatchableProfile, candidates: readonly CrewCandidate[]): ScoredCrew[] {
  return candidates
    .filter((candidate) => !isFull(candidate))
    .map((candidate) => ({
      crewId: candidate.crewId,
      score: complementarity(profile, candidate.members),
      size: candidate.members.length,
    }))
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.size !== b.size) return b.size - a.size;
      return a.crewId < b.crewId ? -1 : a.crewId > b.crewId ? 1 : 0;
    });
}

export interface CrewChoice {
  readonly crewId: string;
  readonly score: number;
  readonly ranked: readonly ScoredCrew[];
}

export function chooseCrew(
  profile: MatchableProfile,
  candidates: readonly CrewCandidate[],
  formThreshold: number = EMPTY_CREW_SCORE,
): CrewChoice | null {
  const ranked = rankCrews(profile, candidates);
  const best = ranked[0];
  if (!best || best.score < formThreshold) return null;
  return { crewId: best.crewId, score: best.score, ranked };
}

const CREW_PREFIXES = [
  'Meridian',
  'Vector',
  'Halcyon',
  'Lumen',
  'Cinder',
  'Tessera',
  'Verge',
  'Quorum',
  'Solstice',
  'Aperture',
  'Bastion',
  'Cadence',
  'Drift',
  'Ember',
  'Fathom',
  'Gradient',
] as const;

const CREW_SUFFIXES = [
  'Circuit',
  'Current',
  'Signal',
  'Array',
  'Cohort',
  'Lattice',
  'Chorus',
  'Compass',
  'Foundry',
  'Beacon',
  'Cascade',
  'Anchorage',
] as const;

export function crewName(crewId: string): string {
  const seed = digest('crew-name', crewId);
  return `${pick(CREW_PREFIXES, seed, 0)} ${pick(CREW_SUFFIXES, seed, 1)}`;
}

export function newCrewId(season: number, founderUserId: string): string {
  return deterministicUuid(`crew:s${season}`, founderUserId);
}

export function missingRoles(members: readonly MatchableProfile[]): CrewRole[] {
  const present = new Set(members.map((m) => m.crewRole));
  return (['anchor', 'scout', 'builder', 'catalyst'] as const).filter((role) => !present.has(role));
}
