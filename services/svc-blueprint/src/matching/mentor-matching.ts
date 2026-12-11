import type { BlueprintProfile } from '@intafaced/contracts';
import { SCORE_SCALE } from './crew-matching.js';

type MentorAxis = keyof Pick<BlueprintProfile, 'decisionStyle' | 'riskTemperament' | 'crewRole' | 'learningMode' | 'energyRhythm'>;

const GROWTH_AXES: Readonly<Record<string, number>> = {
  decisionStyle: 3,
  riskTemperament: 3,
  crewRole: 2,
};

const AFFINITY_AXES: Readonly<Record<string, number>> = {
  learningMode: 2,
  energyRhythm: 1,
};

const TOTAL_WEIGHT = Object.values(GROWTH_AXES).reduce((a, b) => a + b, 0) + Object.values(AFFINITY_AXES).reduce((a, b) => a + b, 0);

export type MentorProfile = Pick<BlueprintProfile, MentorAxis>;

export interface MentorCandidate {
  readonly userId: string;
  readonly profile: MentorProfile;
}

export interface ScoredMentor {
  readonly mentorId: string;
  readonly fitScore: number;
}

/**
 * Fit between a student and one mentor, in basis points.
 *
 * A perfect fit (differs on every growth axis, matches on every affinity axis)
 * is 10000. A mentor who is the student's twin scores only the growth axes'
 * complement — which is 0 — plus full affinity, i.e. 3000. That floor is
 * intentional: an identical mentor is not useless, just not a mentor.
 */
function mentorFit(student: MentorProfile, mentor: MentorProfile): number {
  let weighted = 0;

  for (const [axis, weight] of Object.entries(GROWTH_AXES)) {
    const key = axis as MentorAxis;
    if (student[key] !== mentor[key]) weighted += weight;
  }

  for (const [axis, weight] of Object.entries(AFFINITY_AXES)) {
    const key = axis as MentorAxis;
    if (student[key] === mentor[key]) weighted += weight;
  }

  return Math.floor((weighted * SCORE_SCALE) / TOTAL_WEIGHT);
}

function publishedShortlistLimit(value: number | undefined | null): number {
  if (value === undefined || value === null) {
    throw new Error('shortlistMentors limit is unset — refuse to invent 3');
  }
  return value;
}

export function shortlistMentors(
  studentId: string,
  student: MentorProfile,
  candidates: readonly MentorCandidate[],
  limit?: number | null,
): ScoredMentor[] {
  const n = publishedShortlistLimit(limit);
  return candidates
    .filter((candidate) => candidate.userId !== studentId)
    .map((candidate) => ({ mentorId: candidate.userId, fitScore: mentorFit(student, candidate.profile) }))
    .sort((a, b) => {
      if (a.fitScore !== b.fitScore) return b.fitScore - a.fitScore;
      return a.mentorId < b.mentorId ? -1 : a.mentorId > b.mentorId ? 1 : 0;
    })
    .slice(0, Math.max(0, n));
}
