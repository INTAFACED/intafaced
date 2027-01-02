/**
 * SAFE MONEY: one figure ("Choose how much money to keep separate from trading.") united with upcoming bills.
 *
 * Pure types live here in `plug/` so `ui/` (Money room, Move form, Money review, Desk, Phone) and `base/`
 * can read and update safe money through `plug.safeMoney` without importing `live/` (`wall.test.ts`).
 */
import type { Dec, Live, Time } from '../plug.ts';
import type { Line, MoneyMove } from './lines.ts';

/** Standard hold duration (ms) when moving money that does NOT dip into safe money (and for all closes/withdrawals). */
export const SAFE_NORMAL_HOLD_MS = 650;
/** Deliberate hold duration (ms) when moving money into trading dips below safe money (no recent loss). */
export const SAFE_DIP_HOLD_MS = 2_500;
/** Deliberate hold duration (ms) when moving money into trading dips below safe money right after a loss. */
export const SAFE_DIP_AFTER_LOSS_HOLD_MS = 5_000;

/** A name for a part of the figure: "Tax", "Holiday". It moves no money, and the pots never add up to more than the figure. */
export interface SafePot {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
}

/** Persisted per-account safe-money preference (scoped per user, wallet, venue, and account). */
export interface SafeMoneySetting {
  /** Explicit figure set by the person, canonical exact decimal string, or `null` if not yet set. */
  readonly target: Dec | null;
  /** When the person last saved or changed the figure (UTC ms), or `null`. */
  readonly updatedAt: Time | null;
  readonly pots?: readonly SafePot[];
  /** Most recent win timestamp already acted on or dismissed, so the same win is not offered twice. */
  readonly winHandledAt: Time | null;
}

/**
 * Honest accounting of what must stay safe vs. what genuinely lies outside trading right now.
 * Money lying in the trading account (perps, exchange spot, unified balance, HIP-3 DEXs, vaults) NEVER counts as safe.
 */
export interface SafeMoneyStatus {
  /** True once the person has either set a safe-money figure or entered active upcoming bills. */
  readonly configured: boolean;
  /** Explicit figure set by the person, or `null` when unset. */
  readonly explicitTarget: Dec | null;
  /** Exact sum of active unlocked upcoming bills (due <= 45 days), or `null` when unreadable. */
  readonly billsTotal: Dec | null;
  /** Unified safe-money figure: `max(explicitTarget, billsTotal + pots)` when known, `null` when unset or unreadable. */
  readonly target: Dec | null;
  /** Suggested pre-fill from bills when no explicit figure is set yet, or `null`. */
  readonly suggestedFromBills: Dec | null;
  /** Portion of `target` above `billsTotal` (`target - billsTotal >= 0`), or `'0'`. */
  readonly extraCushion: Dec;
  /** Settled, usable par-dollar cash genuinely outside trading (`wallet` + `spending`). `null` when unreadable. */
  readonly outsideSafe: Dec | null;
  /** The same in the cents that Home writes for those places. Only to be read: what is missing is worked out from the exact one. */
  readonly outsideCents?: Dec;
  /** Settled cash currently in transit from trading to wallet/spending (NOT counted in `outsideSafe`). */
  readonly inTransitToSafe: Dec;
  /** Exact shortfall `max(0, target - outsideSafe)` when both are known, else `null`. */
  readonly shortfall: Dec | null;
  /** True ONLY when `target` and `outsideSafe` are both known and `outsideSafe >= target`. */
  readonly covered: boolean;
  /** True when the exchange keeps one balance for everything (`unified` / `portfolio_margin`). */
  readonly singleBalanceExchange: boolean;
  /**
   * Maximum withdrawal out of trading proven to leave every open trade at least as far from a forced close as it was.
   * `null` when it cannot be proven (e.g. portfolio margin, unknown mode, unread positions/orders).
   */
  readonly maxSafeWithdraw: Dec | null;
  /** Suggested withdrawal to close the shortfall (or part of it) when proven safe, opening the usual review. */
  readonly moveOffer: {
    readonly amount: Dec;
    readonly fee: Dec;
    readonly arrives: Dec;
    readonly draft: MoneyMove;
    readonly coversAll: boolean;
  } | null;
  /** Honest plain-English reason when part of the status cannot be read. */
  readonly unknownReason: string | null;
  /** Part of the figure isn't outside trading yet, or nobody knows, and what that is told from is still being read. No line about it means nothing then. */
  readonly coming?: true;
}

/** Result of checking an in-progress money transfer against the safe-money figure. Never blocks; never slows withdrawals. */
export interface SafeMoveCheck {
  readonly is: 'clear' | 'dip' | 'unknown';
  /** Exact amount of this transfer coming out of safe money (`min(moveAmount, target - outsideAfter)`), or `null`. */
  readonly dipAmount: Dec | null;
  readonly outsideBefore: Dec | null;
  readonly outsideAfter: Dec | null;
  /** True when a recent losing trade (within 30 min) or negative booked trading day triggered the longer pause. */
  readonly afterLoss: boolean;
  /** Deliberate hold time for confirming this move (`650` normal/withdrawal, `2500` calm dip, `5000` dip after a loss). */
  readonly holdMs: number;
  /** Calm sentence + `"Leave it"` first button when dipping (or honest unread notice), `null` when clear. */
  readonly line: Line | null;
  readonly why: string | null;
}

/** Result of checking whether a recent realized win can safely be swept to safe money. */
export interface SafeWinOffer {
  readonly is: 'offer' | 'none' | 'unknown';
  readonly winAmount: Dec | null;
  readonly moveAmount: Dec | null;
  readonly fee: Dec | null;
  readonly arrivesAmount: Dec | null;
  readonly maxSafeWithdraw: Dec | null;
  readonly line: Line | null;
  readonly why: string | null;
}

/** Exposed on `plug.safeMoney` so Money, Move/Review, Desk, and Phone share one calculation without importing `live/`. */
export interface SafeMoneyPart {
  /** Persisted per-account setting. */
  readonly setting: Live<SafeMoneySetting>;
  /** Live unified safe-money + upcoming-bills status. */
  readonly status: Live<SafeMoneyStatus>;
  /** Single highest-priority SAFE MONEY line (`start` or `win`), or `null` when calm. */
  readonly line: Live<Line | null>;
  /** Set or update how much money to keep separate from trading (canonical exact decimal >= 0, or `null` to clear). Returns false if invalid or unread. */
  setTarget(amount: Dec | null): boolean;
  /** Names a part of the figure, which grows where the parts need more. False if it can't be kept. */
  addPot?(name: string, amount: Dec): boolean;
  /** Takes the name away. The money stays safe. */
  removePot?(id: string): boolean;
  /** Check an in-progress money transfer against safe money. Never blocks; never slows closing or withdrawing. */
  checkMove(draft: MoneyMove | null): SafeMoveCheck;
  /**
   * What can leave for safe money although it brings a forced close nearer, while "Can I walk away?" still says "You can go". Only for
   * somebody who asks: it is worked out at that moment and never offered by itself. Null: nothing, or nobody can tell.
   */
  spare?(): SafeMoneyStatus['moveOffer'];
  /** Record that the person dismissed a line (3 ignores silence non-forced lines) or handled the current win offer. */
  dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void;
  /** Mark wins up to `at` handled (e.g. after opening or sending a win sweep). */
  markWinHandled(at?: Time): void;
  /** Honest error when the most recent save to the account could not be stored (null when clear). */
  readonly saveError?: Live<string | null>;
  /** Ask the account service again when safe money and bills could not be read. */
  readonly retry?: () => void;
}
