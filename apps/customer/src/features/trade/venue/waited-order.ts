import type { ApiClient } from '../../../shared/api';
import { giveBackWait, takeWait } from '../../notifications';
import type { ActionResult } from './send-action';

export type WaitedWords = 'Answered before' | 'Not taken';
type Refusal = Extract<ActionResult, { kind: 'refused' }>;

/**
 * An order that waited, on its way through the one review. Our service gives it to one try only, in the step in which it leaves, so
 * whichever tab, window or device comes second sends nothing. What surely didn't go out is given back and asks again. What went out, or may
 * have, never is.
 */
export interface WaitedOrder {
  /** `name`: the order that leaves. The same one may be sent again: its own key keeps it one. */
  readonly send: <T>(name: string, send: () => Promise<T>, surelyNotSent: (answer: T) => boolean) => Promise<T | Refusal>;
  /** Nothing of it is on its way and nothing went out, so it still asks. */
  readonly asks: () => boolean;
}

export interface WaitInReview extends WaitedOrder {
  /** The person closes its review. That is no answer: unless it went out, it still asks, and they hear so. */
  readonly left: () => void;
}

const GIVE_BACK_AGAIN_MS = [3_000, 10_000];

export function waitedOrder(api: ApiClient, id: string, say: (words: WaitedWords) => string): WaitedOrder {
  const no = (words: WaitedWords, code: string): Refusal => ({ kind: 'refused', code, message: say(words), beforeWallet: true });
  /** The try our service gave it to, or may have. */
  let taken: string | null = null;
  let went: string | null = null;
  let leaving = false;

  const giveBack = async (): Promise<boolean> => {
    const by = taken;
    if (by === null) return true;
    const back = await giveBackWait(api, id, by);
    if (back && taken === by) taken = null;
    return back;
  };
  const giveBackSoon = async () => {
    const by = taken;
    if (await giveBack()) return;
    for (const wait of GIVE_BACK_AGAIN_MS) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (taken !== by || leaving || (await giveBack())) return;
    }
  };

  return {
    asks: () => !leaving && went === null,
    async send(name, send, surelyNotSent) {
      if (went !== null) return went === name ? send() : no('Answered before', 'trade.wait_answered');
      if (leaving) return no('Not taken', 'trade.wait_not_taken');
      leaving = true;
      try {
        if (!(await giveBack())) return no('Not taken', 'trade.wait_not_taken');
        // No other try, here or on another device, has this name. Two order keys can be equal: a clock makes them.
        taken = crypto.randomUUID();
        const answer = await takeWait(api, id, taken);
        if (answer === 'answered') {
          taken = null;
          return no('Answered before', 'trade.wait_answered');
        }
        if (answer === 'unread') return no('Not taken', 'trade.wait_not_taken');
        went = name;
        const said = await send();
        if (surelyNotSent(said)) went = null;
        return said;
      } finally {
        leaving = false;
        if (went === null) void giveBackSoon();
      }
    },
  };
}
