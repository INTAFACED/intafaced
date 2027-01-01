/**
 * A trader followed with practice money: `plug.follow.copies`. Our service for traders says what they did, and one of our strategies' own runs trades
 * it, on an account of the person's own and inside the limits of the answer they said yes to. Absent: nobody can be followed here.
 */
import type { Follow } from '@intafaced/follow-contract';
import type { Dec, Live, Time } from '../plug.ts';
import type { AloneAnswer, AloneHeld, AlonePart, AloneRun, AloneStarted, AloneStep } from './alone.ts';
import type { FollowAnswer, FollowLook, FollowTerms } from './follow.ts';

/** What stands between a trade of theirs and the same part of it here. */
export type NotCopied = NonNullable<Follow['trades'][number]['why']>;
/** What they were shown and said yes to. It counts for this one answer, with its money, its limits and its delay. */
export interface CopyAsk {
  /** Its own number, made when the form was opened: the same press again goes on and begins nothing twice. */
  readonly id: string;
  readonly look: FollowLook;
  readonly yes: { readonly verdict: FollowAnswer['verdict']; readonly few: boolean };
}
export interface FollowCopy {
  readonly id: string;
  /** The answer it rests on. */
  readonly look: string;
  /** Whom it follows. */
  readonly address: string;
  /** What they said yes to. */
  readonly terms: FollowTerms;
  /** `waiting`: for their wallet. `over`: it never trades again. */
  readonly state: 'waiting' | 'running' | 'over';
  /** It is over and what it held is still being closed. */
  readonly closing: boolean;
  /** Null: it can't be read right now, which doesn't mean that nothing is open. */
  readonly holds: readonly AloneHeld[] | null;
  /** With what is open at the price of now, its fees and its funding. Null: not known right now. */
  readonly made: { readonly total: Dec } | null;
  /** What lies on its account now. Null: nothing. `unread`: there can be something, and nobody can say how much right now. */
  readonly left: Dec | 'unread' | null;
  /** Until when it may trade, as an idea that trades has it. Once it is over it can't even copy a way out, and only its stops still work. */
  readonly permission: AloneRun['permission'];
  /** It is over and only their own wallet can close what it holds (`bringBack`). */
  readonly needsThem: boolean;
  readonly began: Time | null;
  readonly ended: Time | null;
  /** Why it is over, in a sentence. */
  readonly why: string | null;
  /**
   * Up to when the copy itself knows the trader's trades, and whether it would open something by that now. Null: it doesn't know them right now, and
   * opens nothing.
   */
  readonly sees: { readonly upTo: Time; readonly opens: boolean } | null;
  /** The last trades the trader made since it began, the newest first: also the ones it left alone. */
  readonly theirs: readonly TheirTrade[];
}
export interface TheirTrade {
  readonly id: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly size: Dec;
  readonly price: Dec;
  readonly at: Time;
  /** The next one in the same market came before the copy could act on it. */
  readonly isPassed: boolean;
  /** Why the service that listens to them left it alone, or not all of it. Null: it didn't. */
  readonly why: NotCopied | null;
  /**
   * What the copy itself did about it, by the exchange's record and its own refusals: never what it was meant to hold. `size`: "0" for nothing, null
   * while that can't be read. Null: it sent nothing and refused nothing.
   */
  readonly did: {
    readonly side: 'buy' | 'sell' | null;
    readonly size: Dec | null;
    readonly isOnItsWay: boolean;
    readonly words: string | null;
  } | null;
}
/** What the page would have said about the same days, and what the copy really did. The reasons add up to `byCopy - byPage`, the largest first. */
export type CopyBeside =
  | { readonly is: 'reading' }
  | { readonly is: 'cannot'; readonly why: string }
  | {
      readonly is: 'ready';
      readonly from: Time;
      readonly until: Time;
      readonly byPage: Dec;
      readonly byCopy: Dec;
      readonly reasons: readonly { readonly words: string; readonly amount: Dec }[];
    };

export interface FollowCopies {
  /** Whether one can begin here now. What runs already can be watched and stopped in any case. */
  readonly may: Live<boolean>;
  /** This person's own, the newest first. */
  readonly all: Live<readonly FollowCopy[]>;
  beside(id: string): Live<CopyBeside>;
  /** The number of one that was begun with this answer and doesn't trade yet. Null: there is none. */
  begun(look: string): string | null;
  /** One signature after the other. `step`: which one the wallet is asked for now. */
  start(ask: CopyAsk, step: (now: AloneStep) => void): Promise<AloneStarted>;
  /** Ends it for good and closes what it holds. */
  stop(id: string): Promise<AloneAnswer>;
  /** Lets one go on after its permission ends, with one signature. */
  renew: AlonePart['renew'];
  /** Brings the money of one that is over back to their own account. Null: nothing is there any more. */
  bringBack: AlonePart['bringBack'];
}
