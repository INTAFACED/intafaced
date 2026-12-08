import type { ApiResult } from '../../../../shared/api';

/** The first wait before a preview the venue could not answer is asked again; it doubles each time up to the cap. */
const PREVIEW_RETRY_FIRST_MS = 1_000;
/** The longest wait between two asks while the venue stays busy or down. */
export const PREVIEW_RETRY_CAP_MS = 15_000;

/** Codes that say no venue is connected here at all: asking again never helps. */
const NEVER_ANSWERS = new Set(['trade.user_venue_off', 'edge.upstream_unwired']);

/**
 * A failed preview the venue may answer later: busy (its rate limit holds reads), down, or the call lost on the way.
 * A refusal of the order itself (a 4xx: too small, not enough free, builder fee blank) is the venue's answer and stands.
 */
export function previewMayAnswerLater(answer: ApiResult<unknown>): boolean {
  if (answer.ok) return false;
  if (answer.code && NEVER_ANSWERS.has(answer.code)) return false;
  if (answer.code === 'trade.venue.venue_down' || answer.code === 'trade.venue.rate_limited') return true;
  if (answer.status === undefined) return answer.reason === 'uncertain' || answer.reason === 'unreachable';
  return answer.status === 429 || (answer.status >= 500 && answer.status !== 501);
}

/** How long to wait before asking again after `attempt` failed asks (0 is the first): the service's own wait when it sends one. */
export function previewRetryDelayMs(answer: ApiResult<unknown>, attempt: number): number {
  const said = !answer.ok && answer.retryAfterSeconds ? answer.retryAfterSeconds * 1_000 : null;
  const backoff = Math.min(PREVIEW_RETRY_FIRST_MS * 2 ** Math.min(attempt, 10), PREVIEW_RETRY_CAP_MS);
  return said === null ? backoff : Math.min(Math.max(said, PREVIEW_RETRY_FIRST_MS), PREVIEW_RETRY_CAP_MS);
}
