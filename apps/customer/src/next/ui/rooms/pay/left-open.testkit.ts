import type { LeftOpen, LeftPay } from '../../../plug/rooms/pay.ts';

/** What this browser keeps of a pressed payment, for a test. It outlives the page that is drawn, as the real one does. */
export function keepsLeft(now: LeftPay | null = null): LeftOpen {
  return {
    read: () => now,
    pressed: (where) => void (now = { where, at: Date.now() }),
    told: (where) => void (now = now?.where === where ? null : now),
  };
}
