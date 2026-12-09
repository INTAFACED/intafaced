import type { Amount } from '@intafaced/ledger-client';

/**
 * Cancel-all-after (CRITPT-0004).
 *
 * The allowed timeouts are the owner's published set. This file does not
 * invent 10 or 120. Timeout 0 disarms the countdown and cancels nothing,
 * including when the session has already dropped.
 */

export const CANCEL_ALL_AFTER_REJECTED = 'trade.cancel_all_after_rejected' as const;

export type CancelAllAfterOrder = {
  readonly orderId: string;
  readonly callerId: string;
  readonly status: 'open' | 'cancelled';
  readonly holdAmount: Amount;
};

export type ArmedCancelAllAfter = {
  readonly countdownId: string;
  readonly callerId: string;
  readonly timeoutSec: number;
  readonly deadlineMs: number;
};

export function armCancelAllAfter(input: {
  readonly callerId: string;
  readonly timeoutSec: number;
  readonly publishedTimeouts: readonly number[];
  readonly nowMs: number;
  readonly countdownId: string;
}):
  | { readonly ok: true; readonly armed: ArmedCancelAllAfter | null }
  | { readonly ok: false; readonly code: typeof CANCEL_ALL_AFTER_REJECTED } {
  if (!input.publishedTimeouts.includes(input.timeoutSec)) {
    return { ok: false, code: CANCEL_ALL_AFTER_REJECTED };
  }
  if (input.timeoutSec === 0) return { ok: true, armed: null };
  if (input.timeoutSec < 0) return { ok: false, code: CANCEL_ALL_AFTER_REJECTED };
  return {
    ok: true,
    armed: {
      countdownId: input.countdownId,
      callerId: input.callerId,
      timeoutSec: input.timeoutSec,
      deadlineMs: input.nowMs + input.timeoutSec * 1000,
    },
  };
}
