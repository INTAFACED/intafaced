/**
 * Registered speakers and the single `pick` entry point.
 * Kept separate from `live.ts` and `index.ts` so there are zero circular imports.
 */
import { EMPTY_SILENCE, chooseLine } from '../../base/one-line.ts';
import type { Facts, Line, Moment, Silence, Speaker } from '../../plug/lines.ts';
import { day } from './day.ts';
import { leave } from './leave.ts';

/** Deterministic business key for a line id (never random). */
export const lineId = (moment: Moment, key: string): string => `${moment}:${key}`;

/**
 * Registered speakers for the live app. Additional moments (`safe`, `cut`, `before`) join here as they merge.
 * REPLAY and tests may pass any explicit `speakers` array directly to `pick`.
 */
export const SPEAKERS: readonly Speaker[] = [leave, day];

/**
 * Evaluate every speaker on `facts` and pick the single most urgent valid line, or `null` when calm.
 *
 * - Read-only watched public accounts (`facts.mode === 'watching'`) stay completely silent.
 * - Pure and deterministic: same `(facts, speakers, silence)` always returns the exact same `Line | null`.
 */
export function pick(facts: Facts, speakers: readonly Speaker[] = SPEAKERS, silence: Silence = EMPTY_SILENCE): Line | null {
  if (facts.mode === 'watching') return null;
  const candidates: (Line | null)[] = [];
  for (const speaker of speakers) candidates.push(speaker(facts));
  return chooseLine(candidates, facts.now, silence);
}
