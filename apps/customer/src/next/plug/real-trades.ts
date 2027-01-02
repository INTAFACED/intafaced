/**
 * WHAT SOMEBODY REALLY MADE ELSEWHERE: every finished trade of a public address, to look at. The plug's part for it: `plug.real`, absent where our service
 * can't read one. Only a public address is ever asked for, never a key or a signature. Nothing of it becomes an account here, and nothing is sent from it.
 */
import type { Dec, Live, MarketId, Plug, Side, Time } from '../plug.ts';

export interface RealTrade {
  readonly id: string;
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
  /** Averages over its fills. */
  readonly entry: Dec;
  readonly exit: Dec;
  /** Before every cost. */
  readonly made: Dec;
  /** Above zero: paid. */
  readonly fees: Dec;
  /** Below zero: paid. Null: not known, or not yet, and then it isn't in `result`. */
  readonly funding: Dec | null;
  /** False: on some days another trade stood in the same market, and what the two paid then is in no trade. */
  readonly fundingWhole: boolean;
  /** `made` less the fees, with the funding that is known. */
  readonly result: Dec;
  readonly openedAt: Time;
  readonly closedAt: Time;
  readonly ended?: 'liquidation';
}
export interface RealPast {
  readonly address: string;
  /** What was typed is a key that only trades, and these are the trades of the account it trades for. */
  readonly byKey: boolean;
  /** The newest first. */
  readonly trades: readonly RealTrade[];
  /** The oldest fill the exchange lists. Since then none is missing. */
  readonly from: Time | null;
  /** What is still being read. What stands here is right without it. */
  readonly coming: 'older' | 'funding' | null;
  /** Ended trades that can't be told whole, and those that are still open. They are in no sum. */
  readonly cut: number;
  readonly open: number;
  /** What the fills of those made, after fees. */
  readonly apart: Dec;
  /** Funding that is in no trade. Null: not known, or not yet. */
  readonly fundingApart: Dec | null;
  /** Times a coin itself was bought or sold. */
  readonly coinFills: number;
  /** The exchange lists older trades than `from`, and they couldn't be read. */
  readonly olderUnread: boolean;
}
export type RealNow =
  | { readonly at: 'none' }
  | { readonly at: 'reading'; readonly address: string }
  | {
      readonly at: 'failed';
      readonly address: string;
      readonly words: string;
      readonly others: readonly { readonly name: string; readonly address: string }[];
    }
  | { readonly at: 'here'; readonly past: RealPast };

export interface RealTrades {
  readonly now: Live<RealNow>;
  /** The address they looked at last, kept in this browser for this person alone. */
  readonly last: Live<string>;
  read(address: string): void;
  /** Forgets the address, here and on the screen. */
  forget(): void;
  /** Everything a screen of results needs, and nothing of the person's own account: no notes, no orders, no balance. */
  desk(plug: Plug, address: string): Plug;
}
