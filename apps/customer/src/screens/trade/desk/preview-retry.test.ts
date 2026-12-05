import { describe, expect, it } from 'vitest';
import { PREVIEW_RETRY_CAP_MS, previewMayAnswerLater, previewRetryDelayMs } from './preview-retry';

const busy = {
  ok: false as const,
  reason: 'error' as const,
  status: 503,
  code: 'trade.venue.venue_down',
  message: "info userFees not sent: the venue's rate limit holds reads for 8 s more",
};

describe('a preview the venue could not answer', () => {
  it('is asked again when the venue is busy, down, or the call was lost', () => {
    expect(previewMayAnswerLater(busy)).toBe(true);
    expect(previewMayAnswerLater({ ok: false, reason: 'uncertain', message: 'lost', status: 502 })).toBe(true);
    expect(previewMayAnswerLater({ ok: false, reason: 'uncertain', message: 'lost' })).toBe(true);
    expect(previewMayAnswerLater({ ok: false, reason: 'error', message: 'slow down', status: 429 })).toBe(true);
  });

  it('is not asked again when the venue refused the order itself, or no venue is connected here', () => {
    expect(previewMayAnswerLater({ ok: true, data: null })).toBe(false);
    expect(previewMayAnswerLater({ ok: false, reason: 'error', status: 422, code: 'trade.venue.insufficient', message: 'x' })).toBe(false);
    expect(
      previewMayAnswerLater({ ok: false, reason: 'error', status: 422, code: 'trade.venue.builder_fee_not_published', message: 'x' }),
    ).toBe(false);
    expect(previewMayAnswerLater({ ok: false, reason: 'error', status: 503, code: 'trade.user_venue_off', message: 'x' })).toBe(false);
    expect(previewMayAnswerLater({ ok: false, reason: 'not_supported', status: 501, message: 'x' })).toBe(false);
    expect(previewMayAnswerLater({ ok: false, reason: 'unauthorized', status: 401, message: 'x' })).toBe(false);
  });

  it('waits 1 s, then twice as long each time, never more than the cap; the service’s own wait wins', () => {
    expect([0, 1, 2, 3, 4, 5, 40].map((n) => previewRetryDelayMs(busy, n))).toEqual([
      1_000,
      2_000,
      4_000,
      8_000,
      PREVIEW_RETRY_CAP_MS,
      PREVIEW_RETRY_CAP_MS,
      PREVIEW_RETRY_CAP_MS,
    ]);
    expect(previewRetryDelayMs({ ...busy, retryAfterSeconds: 8 }, 0)).toBe(8_000);
    expect(previewRetryDelayMs({ ...busy, retryAfterSeconds: 600 }, 0)).toBe(PREVIEW_RETRY_CAP_MS);
  });
});
