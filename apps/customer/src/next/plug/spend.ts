/**
 * "You can spend": what somebody can pay with now, without an open trade paying for it. Both figures come from `@intafaced/spendable`, which the
 * services ask too. A screen shows them and adds nothing up itself: what may leave trading is no part of `now`, it takes minutes and a yes of its own.
 */
import type { Dec, Live, MarketId, Time } from '../plug.ts';

export type Pocket = 'spending' | 'savings' | 'wallet';
export interface SpendNow {
  /** All that can be paid with now, in whole cents. */
  readonly now: Dec;
  /** What of it a card can take. Null: nobody can tell. */
  readonly atShop: Dec | null;
  /** What of `now` the limit for 24 hours lets go at this moment. Left out: all of it, or nobody can tell. */
  readonly today?: Dec;
  /** They stopped payments from their wallet, so `today` is what Spending alone lets go. Left out: they didn't, or nobody can tell. */
  readonly stopped?: true;
  /** Dollars on their way into one of them. They are no part of `now` until they have arrived. */
  readonly stillComing: Dec;
  /** Dollars in the wallet that the network takes nowhere before its own fee is there. They are no part of `now` either. */
  readonly noFee?: Dec;
  /** What of the wallet is signed away in links and payments that haven't left it yet: it is no part of `now`. Left out: nothing is, or nobody can tell. */
  readonly promised?: Dec;
  /** Dollars in the wallet that no payment by name can take, because they are another coin or lie on another network. No part of `now`. Left out: none are. */
  readonly elsewhere?: Dec;
  /**
   * The open wallet is one they brought, by its `name`. `pays`: it pays by itself, so it is the wallet in `now` and `parts`. Left out: it can't, and nothing of
   * it or of the one we made is in `now`. `amount`: the dollars in the open one. Null:
   * they couldn't be read. `ours`: what the one we made could pay, once it is the open one. `move`: what of `amount` can go into Spending.
   * `home`: what of it can be sent to the one we made, by the way to any address, and where that is. Left out: none, or nobody can tell.
   */
  readonly brought?: {
    readonly name: string;
    readonly amount: Dec | null;
    readonly pays?: true;
    readonly ours?: Dec;
    readonly move?: Dec;
    readonly home?: { readonly to: string; readonly amount: Dec };
  };
  /** What lies in Spending for bills: it is no part of `now`. `name` and `due`: the first of them. Null: nothing does, or nobody can tell. */
  readonly bills: { readonly amount: Dec; readonly many: number; readonly name: string; readonly due: number } | null;
  /** Null: that one couldn't be read. It is no zero, and `now` is without it. */
  readonly parts: readonly { readonly pocket: Pocket; readonly amount: Dec | null }[];
  /**
   * The same places in the cents that come to `now`, for the words that stand under it. What one place can pay alone says `parts`, which is never more than lies
   * there. Left out: `parts` come to `now` themselves.
   */
  readonly split?: SpendNow['parts'];
  /**
   * The same dollars in the cents that Home writes for each place, which come to its total. Only for the words on what there is: what can go is never more than
   * `now`. Left out: Home writes the same, or more lies in a place than is counted here.
   */
  readonly there?: { readonly all: Dec; readonly parts: SpendNow['parts'] };
  /**
   * Only on an old one, or while payments can't go: the last reading in which every place had answered and payments could go. What goes silent leaves the figures above, so they are
   * no longer what stood there at that time. Left out: there was none.
   */
  readonly earlier?: { readonly at: Time; readonly of: SpendNow };
}
export interface FromTrading {
  /** The most that may leave, the exchange's fee included, in whole cents. Null: nobody can tell. */
  readonly most: Dec | null;
  /** What of it arrives. */
  readonly arrives: Dec | null;
  /** What the exchange keeps of it. */
  readonly fee: Dec | null;
  /** Where it arrives. */
  readonly to: 'spending' | 'wallet' | null;
  /** What holds back the rest. `free`: the exchange itself. `trades`: their way to their stops. `small`: less than one withdrawal takes. `shut`: money can't leave there at all. */
  readonly held: 'free' | 'shut' | 'trades' | 'missing' | 'small' | 'unread';
  /** Trades are open, each has its stop, and each still reaches it after `most` has left. Only then may anybody say so. */
  readonly reaches: boolean;
  /** Where a trade isn't ready, nothing can leave, or something can't be read. */
  readonly words: string | null;
  /** The one stop that would let more leave. `first`: that trade has no stop for all of it yet. `more`: so much more would arrive. */
  readonly next: { readonly market: MarketId; readonly stop: Dec; readonly first: boolean; readonly more: Dec } | null;
}
export interface SpendPart {
  /** Unknown: nothing could be read. Null, here and below: whoever looks has no account of their own here. */
  readonly now: Live<SpendNow | null>;
  readonly trading: Live<FromTrading | null>;
  /** Asked with the newest reading, right before that much leaves trading: the fee is inside it. */
  mayLeave(out: Dec): boolean;
  /** The network, by its number, on which savings come back into the wallet and payments by name go out. Null: nobody can say. */
  savesOn?(): number | null;
  /** Opens the wallet we made instead of the one they brought, so that Pay can use it. */
  openOurs?(): Promise<void>;
}
/** What the open trades feel when an amount leaves trading, in one sentence. `holds`: each still reaches its stop. */
export interface Behind {
  readonly holds: boolean;
  readonly words: string;
}
