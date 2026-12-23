export const CANCEL_ALL_AFTER_REJECTED = 'trade.cancel_all_after_rejected' as const;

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
