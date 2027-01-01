/**
 * WHAT IS OPEN BESIDE THE TRADES OF THEIR OWN ACCOUNT, and doesn't end with the page: an idea that trades, or is stopped with a trade still
 * open, a trader they copy, an order in their own wallet, a payment that repeats.
 * `plug.also`, one optional field. "What's open", "what can I lose today", "am I safe" and "What comes next" all ask here, so none of them can forget one
 * that another names. What couldn't be read is named, and is never taken for nothing.
 */
import type { Dec } from '../plug.ts';
import type { AloneRun } from './alone.ts';
import type { WalletOrder } from './from-wallet.ts';
import type { PayItem } from './pay.ts';

/** An idea, or with `what` a trader they copy. That one trades in many markets, so it has no coin of its own. */
export type AlsoRun = Pick<
  AloneRun,
  | 'id'
  | 'name'
  | 'state'
  | 'closing'
  | 'leaving'
  | 'holds'
  | 'limits'
  | 'made'
  | 'inAll'
  | 'began'
  | 'ended'
  | 'why'
  | 'worth'
  | 'unread'
  | 'byItself'
  | 'permission'
  | 'needsThem'
> &
  ({ readonly coin: string; readonly what?: undefined } | { readonly coin: null; readonly what: 'copy' });
export interface AlsoIdea {
  readonly run: AlsoRun;
  /**
   * What it can still lose today, in dollars. One that trades stops itself at its limit. One that is over, or whose permission ended, loses no more
   * than its stop. A price that jumps can go past both. Null: something it holds has no stop, or nobody can say what it holds.
   */
  readonly most: Dec | null;
}
/** One that ended by itself, for as long as its account is its own. */
export type EndedIdea = Pick<
  AloneRun,
  'id' | 'name' | 'coin' | 'why' | 'ended' | 'worth' | 'holds' | 'closing' | 'leaving' | 'needsThem' | 'unread'
>;
export interface Also {
  /** What trades by itself: their ideas, and the traders they copy. */
  readonly ideas: readonly AlsoIdea[];
  /** Those that ended by themselves, the newest first, also once their money is back. */
  readonly ended: readonly EndedIdea[];
  /** Their ideas couldn't be read, so one may trade, or have ended, without anybody saying so. */
  readonly ideasUnread: boolean;
  /** Whether what all of their ideas hold is known as it is now. Only then can a sum of everything that moves be made. */
  readonly ideasRead: 'all' | 'reading' | 'unread';
  readonly orders: readonly WalletOrder[];
  readonly pays: readonly PayItem[];
  /** What couldn't be read, as a sentence begins with it: "What your ideas trade". */
  readonly unread: readonly string[];
  /** One of them hasn't answered for the first time. */
  readonly coming: boolean;
}
