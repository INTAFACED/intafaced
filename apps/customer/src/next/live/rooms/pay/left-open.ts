/** The payment to a shop that was pressed in this browser and whose end they haven't read yet: its number alone, so that a page that loads again can look it up. */
import type { LeftOpen, LeftPay } from '../../../plug/rooms/pay.ts';
import { keeper, type Scope } from '../../kept.ts';

/** So long they are still told. After that it is an old payment, and the lists of payments have it. */
const TOLD_MS = 24 * 60 * 60_000;
/** Kept under the person, and gone with a sign-out (`left-behind.ts`). */
export function leftOpen(userId: Scope): LeftOpen {
  const kept = keeper(userId, { visitor: false })<LeftPay | null>('shop-pressed', null),
    read = (): LeftPay | null => {
      // Another tab may have pressed, or read the end of it.
      kept.look();
      const now = kept.read(),
        one = 'value' in now ? now.value : null,
        since = one ? Date.now() - one.at : 0;
      return one && typeof one.where === 'string' && since >= 0 && since < TOLD_MS ? one : null;
    };
  return {
    read,
    pressed: (where) => void kept.set({ where, at: Date.now() }),
    told(where) {
      if (read()?.where === where) kept.set(null);
    },
  };
}
