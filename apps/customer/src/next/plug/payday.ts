import type { Dec, Fill, Time, Trade } from '../plug.ts';

export interface PastPay {
  from: Time | null;
  trades: readonly Pick<Trade, 'market' | 'openedAt' | 'closedAt' | 'result'>[];
  open: readonly { market: string; openedAt: Time | null }[];
  fills: readonly Pick<Fill, 'id' | 'at' | 'size' | 'market' | 'price' | 'side' | 'fee'>[];
  withdrawals: readonly { at: Time; amount: Dec; asset: string }[];
}

/** Why it hasn't left yet, and from when the bank tries again. */
export interface BillWait {
  reason: 'day' | 'firstDay' | 'turn' | 'spending' | 'frozen' | 'bank' | 'sent' | 'checking';
  fromMs?: string | undefined;
  /** Which limit has no room for it, in dollars. Only of `day`. */
  limit?: '1000' | '5000' | undefined;
}
export interface DueBill {
  wait?: BillWait | undefined;
  pause?: string | undefined;
  bankRouted?: boolean | undefined;
  releaseFrozen?: boolean | undefined;
  id: string;
  name: string;
  amount: Dec;
  dueAt: string;
  stage: 'waiting' | 'reserved' | 'checking' | 'cancelling' | 'cancelled' | 'paid';
  receipt: string | null;
  /** The money is there, and only today's allowance keeps it waiting. */
  why?: 'day' | undefined;
  /** Later than its day: the first larger bill to somebody waits a day after it was set up. */
  leavesAt?: string | undefined;
}
export type BillEstimate = Pick<DueBill, 'id' | 'dueAt' | 'wait'> & { refused?: 'controls' | 'day' | 'locked' | 'frozen' | 'date' };
export type PaydayReply =
  boolean | 'day' | 'frozen' | 'locked' | 'unread' | 'duplicate' | 'releasing' | 'controls' | { paid: string } | { retryAt: string };
export type PaydayEdit =
  | { kind: 'wallet'; owner: string; weekday: string; cap: Dec; earnings: string }
  | { kind: 'rule'; weekday: 'friday'; earnings: 'fixed' | 'share' | 'paused'; cap: Dec }
  /** This week's payday before its day. The rest is the rule as it is, and stays so. No money moves. */
  | { kind: 'early'; weekday: string; cap: Dec; earnings: string }
  | { kind: 'skip'; weekday: string; cap: Dec; skip: string }
  | {
      kind: 'bill';
      action: 'reserve' | 'cancel' | 'release' | 'resume';
      pause?: string | undefined;
      account?: string | undefined;
      id: string;
      name: string;
      amount: Dec;
      dueAt: string;
    };
export interface PaydayPlan {
  readonly weekly?: boolean | undefined;
  /** Where a payday goes: with one press into their own wallet, or to Spending. Left out by an older bank: to Spending. */
  readonly paydayTo?: 'wallet' | 'spending' | undefined;
  /** Where their dollars live: in their own wallet, or in Spending. Left out by an older bank: in Spending. */
  readonly dollarsIn?: 'wallet' | 'spending' | undefined;
  readonly paydayWallets?: readonly string[] | undefined;
  readonly paydayUnread?: boolean | undefined;
  /** What they could be paid for this week now, fee included. "0": this week made nothing new yet. Left out or null: nothing to offer. */
  readonly early?: { readonly amount: Dec } | null | undefined;
  readonly rule: null | {
    earningOwner?: string | null | undefined;
    weekday: string;
    cap: Dec;
    earnings?: string | undefined;
    nextRunAt: string;
    rewardedHigh?: Dec | undefined;
  };
  /** Already in the bank's summary. Only a confirmed credit proves when the dollars could be spent. */
  readonly credits?: readonly {
    txHash: string;
    amount: Dec;
    status: 'available' | 'pending';
    held: boolean;
    availableAt: string | null;
  }[];
  readonly moves: readonly {
    moveKey: string;
    owner: string | null;
    amount: Dec;
    source: string;
    status: string;
    venueNonce: string | null;
    windowFrom?: string | null;
    windowTo?: string | null;
  }[];
  readonly bills?: readonly DueBill[] | undefined;
}
export interface PaydayGuard {
  /** `into`: where this one would go. It has to be where the bank lets a payday go now. */
  allowed(key: string, owner: string, amount: Dec, into: 'wallet' | 'spending'): boolean;
  recorded(key: string, owner: string, amount: Dec, nonce: string): Promise<void>;
}
