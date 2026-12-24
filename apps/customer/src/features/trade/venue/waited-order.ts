import type { ApiClient, ApiResult } from '../../../shared/api';
import { giveBackUnsent, inWaitTurn, takeWaitHere, waitTries } from '../../notifications/plain';
import { surelyNotSent, type ActionResult } from './send-action';
import type { Proof } from './unanswered';
import type { WaitProof } from './wait-proof';

export type WaitedWords = 'Answered before' | 'Other exchange' | 'Not taken';
type Refusal = Extract<ActionResult, { kind: 'refused' }>;

/** What became of an order that left. Unknown: no answer came, so nobody here can say. */
export type Became = 'sent' | 'not_sent' | 'unknown';
export const becameOf = (answer: ActionResult): Became =>
  surelyNotSent(answer) ? 'not_sent' : answer.kind === 'outcome' ? 'sent' : 'unknown';

/** The same for what our own engine was asked to keep. */
export const becameHere = (answer: ApiResult<unknown>): Became =>
  answer.ok ? 'sent' : answer.reason === 'uncertain' ? 'unknown' : 'not_sent';

/**
 * An order that waited, on its way through the one review. Our service gives it to one try only, in the step in which it leaves, so
 * whichever tab, window or device comes second sends nothing. What surely didn't go out is given back and asks again, as soon as our
 * service can hear it. What went out, or may have, isn't, until somebody has found out that it never arrived.
 */
export interface WaitedOrder {
  /** `name`: the order that leaves. The same one may be sent again: its own key keeps it one. `proof`: what the exchange shows of it. */
  readonly send: <T>(name: string, send: () => Promise<T>, became: (answer: T) => Became, proof?: Proof) => Promise<T | Refusal>;
  /** Nothing of it went out here or is on its way, and our service didn't say that it was answered elsewhere. */
  readonly asks: () => boolean;
  /** It went out here, or may have. Whatever is sent after that is no part of it. */
  readonly went: () => boolean;
}

export interface WaitInReview extends WaitedOrder {
  /** The person closes its review. That is no answer: they hear what our service says of the order now. */
  readonly left: () => void;
}

export interface WaitedBy {
  readonly api: ApiClient;
  readonly userId: string;
  readonly owner: string;
  readonly say: (words: WaitedWords) => string;
}

export function waitedOrder({ api, userId, owner, say }: WaitedBy, id: string): WaitedOrder {
  const no = (words: WaitedWords, code: string): Refusal => ({ kind: 'refused', code, message: say(words), beforeWallet: true });
  const tries = waitTries(userId);
  let out: { readonly name: string; readonly by: string } | null = null;
  /** Answered somewhere else, or ended with the exchange it was written on, and that doesn't change any more. */
  let over: 'answered' | 'moved' | null = null;
  const ended = (how: 'answered' | 'moved'): Refusal =>
    how === 'moved' ? no('Other exchange', 'trade.wait_moved') : no('Answered before', 'trade.wait_answered');
  let leaving = false;
  /** One that left and was found to have arrived nowhere is back on the list of what sent nothing. */
  const went = () => out !== null && tries.of(out.by)?.is !== 'unsent';

  async function leave<T>(name: string, send: () => Promise<T>, became: (answer: T) => Became, proof?: Proof): Promise<T | Refusal> {
    if (out && went()) {
      if (out.name !== name) return no('Answered before', 'trade.wait_answered');
      const again = await send();
      // A refusal of the second try says nothing about the first.
      if (became(again) === 'sent') tries.drop(out.by);
      return again;
    }
    const taken = await takeWaitHere(api, userId, id);
    if (taken === 'unread') return no('Not taken', 'trade.wait_not_taken');
    if (taken === 'answered' || taken === 'moved') {
      over = taken;
      return ended(taken);
    }
    out = { name, by: taken.by };
    // Written down first: if this page is gone the next moment, the next one finds out.
    const left = { ...taken, is: 'out' as const, proof: proof ? ({ owner, name, proof } satisfies WaitProof) : null };
    tries.put(left);
    const answer = await send().catch((error: unknown) => {
      tries.put({ ...left, is: 'lost' });
      throw error;
    });
    const end = became(answer);
    if (end === 'sent') tries.drop(taken.by);
    else tries.put(end === 'not_sent' ? taken : { ...left, is: 'lost' });
    return answer;
  }

  return {
    asks: () => !leaving && !over && !went(),
    went,
    async send(name, send, became, proof) {
      if (over) return ended(over);
      if (leaving) return no('Not taken', 'trade.wait_not_taken');
      leaving = true;
      try {
        return await inWaitTurn(id, () => leave(name, send, became, proof));
      } finally {
        leaving = false;
        void giveBackUnsent(api, userId);
      }
    },
  };
}
