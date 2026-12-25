/**
 * ONE LINE: the contract and the one place that decides who speaks.
 *
 * Every moment (`start`, `before`, `open`, `day`, `loss`, `win`, `leave`) is a pure function `(facts: Facts) => Line | null`.
 * `pick(facts, speakers, silence)` runs them and returns at most one `Line`, strictly ordered:
 *   forced close near -> unprotected trade -> day's limit -> safe money -> win.
 * Ignored three times, a line goes quiet — except when a forced close is near.
 *
 * Pure data types live in `../../plug/lines.ts` and pure arbitration helpers in `../../base/one-line.ts` so `ui/` and
 * `base/command/` can share the exact same contract without importing `live/`.
 */
export type { Dec, Draft, Time } from '../../plug.ts';
export type { Facts, Line, LineFigure, LinePress, Lines, Moment, MoneyMove, Open, Silence, Speaker, Urgency } from '../../plug/lines.ts';
export {
  EMPTY_SILENCE,
  ONE_LINE_STORAGE_KEY,
  ONE_LINE_SWITCH,
  SILENCE_AFTER,
  URGENCY_ORDER,
  chooseLine,
  clearSilence,
  compareLines,
  deskSlotOf,
  isDraft,
  isMoneyMove,
  isOpen,
  isSilenced,
  isUrgentNotice,
  isValidLine,
  oneLineOn,
  recordDismiss,
  recordIgnore,
  urgencyOf,
} from '../../base/one-line.ts';

import type { Facts, Line, Moment, Silence, Speaker } from '../../plug/lines.ts';
import { EMPTY_SILENCE, chooseLine } from '../../base/one-line.ts';

/** Deterministic business key for a line id (never random). */
export const lineId = (moment: Moment, key: string): string => `${moment}:${key}`;

/**
 * Registered speakers for the live app. Populated as each moment merges (`leave`, `day`, `safe`, `cut`, `before`).
 * REPLAY and tests may pass any explicit `speakers` array directly to `pick`.
 */
export const SPEAKERS: readonly Speaker[] = [];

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
