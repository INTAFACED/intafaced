import type { ApiResult } from '../../../../shared/api';

const PREVIEW_RETRY_FIRST_MS = 1_000;
export const PREVIEW_RETRY_CAP_MS = 15_000;

const NEVER_ANSWERS = new Set(['trade.user_venue_off', 'edge.upstream_unwired']);

export function previewMayAnswerLater(answer: ApiResult<unknown>): boolean {
  if (answer.ok) return false;
  if (answer.code && NEVER_ANSWERS.has(answer.code)) return false;
  if (answer.code === 'trade.venue.venue_down' || answer.code === 'trade.venue.rate_limited') return true;
  if (answer.status === undefined) return answer.reason === 'uncertain' || answer.reason === 'unreachable';
  return answer.status === 429 || (answer.status >= 500 && answer.status !== 501);
}

export function previewRetryDelayMs(answer: ApiResult<unknown>, attempt: number): number {
  const said = !answer.ok && answer.retryAfterSeconds ? answer.retryAfterSeconds * 1_000 : null;
  const backoff = Math.min(PREVIEW_RETRY_FIRST_MS * 2 ** Math.min(attempt, 10), PREVIEW_RETRY_CAP_MS);
  return said === null ? backoff : Math.min(Math.max(said, PREVIEW_RETRY_FIRST_MS), PREVIEW_RETRY_CAP_MS);
}
