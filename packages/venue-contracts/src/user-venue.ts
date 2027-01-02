import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { compare, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { VenueOrderStatus, VenueOrderType } from './account.js';
import type { OrderBuilderFee } from './builder-fee.js';
import type {
  AccountCopyForget,
  AccountCopyFrom,
  AccountBefore,
  AccountTrades,
  AccountTradesAsk,
  AccountReading,
  AccountCopyUndo,
  AccountCopyWanted,
  BorrowedBook,
  UserVenueAccountCopy,
} from './account-copy.js';
import type { PracticeRunAdd, PracticeRunBack, PracticeRunStart, UserVenuePracticeRuns, WithStrategies } from './practice-runs.js';
import type {
  ReplayAddressResult,
  ReplayFrom,
  ReplayLookupRequest,
  ReplayLookupState,
  ReplayOwnLookupRequest,
  ReplayRunRequest,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayScenarioSummary,
} from './replay.js';

export interface UserVenueAccount {
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
}

export type VenueSignerRole = 'owner' | 'agent';

export interface VenueSigner {
  readonly role: VenueSignerRole;
  readonly address: string;
}

export type VenueTimeInForce = 'GTC' | 'IOC' | 'ALO';

export type VenueTriggerSource = 'mark' | 'last';

/** How far behind the best price a stop follows it: a distance in the market's own price, or a percent ("2" is 2%) of the best price. */
export interface VenueTrail {
  readonly by: 'price' | 'percent';
  readonly retracement: Amount;
  /** The best mark price since it began. Only the exchange writes it. Absent or null: it hasn't begun, because its entry still waits. */
  readonly watermark?: Amount | null;
}

export interface VenueTrigger {
  /** Of a stop that follows the price: where it stands now. In an order that is only asked for: where it would begin. */
  readonly price: Amount;
  readonly source: VenueTriggerSource;
  readonly role: 'take_profit' | 'stop_loss';
  /** The exchange moves this stop after the price, never back (`trail.ts`). */
  readonly trail?: VenueTrail | null;
}

/** What tells one stop that follows the price from another, where the venue gives them no name of ours. */
export interface TrailingStopAsked {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly trail: VenueTrail;
}

export type VenueSelfTradeMode = 'cancel_resting' | 'cancel_new' | 'cancel_both';

export type VenueOrderOrigin = 'user' | 'stop' | 'take_profit' | 'liquidation' | 'adl';
export const VENUE_ORDER_ORIGINS: readonly VenueOrderOrigin[] = ['user', 'stop', 'take_profit', 'liquidation', 'adl'];

export function orderOriginOf(order: Pick<UserVenueOrder, 'origin' | 'trigger'>): VenueOrderOrigin {
  if (order.origin) return order.origin;
  if (order.trigger) return order.trigger.role === 'take_profit' ? 'take_profit' : 'stop';
  return 'user';
}

export function withOwnOrderLabel(
  order: UserVenueOrder,
  labels: ReadonlyMap<string, string>,
  types: ReadonlyMap<string, VenueOrderType> = new Map(),
): UserVenueOrder {
  const id = order.venueClientOrderId?.toLowerCase() ?? null;
  const label = order.label ?? (id ? (labels.get(id) ?? null) : null);
  const type = (id ? types.get(id) : undefined) ?? order.type;
  return { ...order, type, origin: orderOriginOf(order), originRef: order.originRef ?? null, label };
}

export interface ExitOnFill {
  readonly role: VenueTrigger['role'];
  readonly price: Amount;
  readonly source: VenueTrigger['source'];
}

export interface PlaceUserOrderIntent {
  readonly kind: 'place_order';
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  readonly amount: Amount;
  readonly price: Amount;
  readonly timeInForce: VenueTimeInForce;
  readonly reduceOnly: boolean;
  readonly label?: string | null;
  readonly trigger?: VenueTrigger | null;
  readonly parentClientOrderKey?: string | null;
  /**
   * The entry this order closes a filled part of. It acts at once, where an exit with a `parentClientOrderKey` waits for its entry. Sent
   * only to a venue that says `countsExitsByEntry`.
   */
  readonly closesEntryKey?: string | null;
  /**
   * The stop and the target of an entry that waits for its price. External: a venue takes such an entry only on its own (Hyperliquid signs exits with
   * a plain entry), so our service keeps them and sets them on what fills. It never sends the entry before they are kept.
   */
  readonly exitsOnFill?: readonly ExitOnFill[];
  /** Practice only. The schedule's start, even on a retry after a close. */
  readonly practiceSpreadSinceMs?: number;
  /** A whole market exit also closes any piece of the same trade that just landed. */
  readonly practiceCloseSpread?: boolean;
  /** Practice only. Sign the same reduce-only stop with every piece. The first installs it atomically. */
  readonly practiceSpreadStop?: {
    readonly key: string;
    readonly first: boolean;
    readonly total: Amount;
    readonly trigger: Amount;
    readonly price: Amount;
  };
  readonly clientOrderKey: string;
  readonly builderFee: OrderBuilderFee | null;
}

/**
 * External: Set a perpetual's leverage and margin mode for this account. A separate
 * signed action, because a venue sets them per account and market, not per
 * order (Hyperliquid: `updateLeverage`; its order action has no leverage).
 * A perp order uses the account's current setting; `prepare` refuses it
 * `leverage_not_set` when there is none, so the Review screen never shows a
 * margin the venue will not lock. An agent may sign it.
 */
export interface UpdateLeverageIntent {
  readonly kind: 'update_leverage';
  readonly symbol: string;
  /**
   * External: Basis points of 1x: `100_000` is 10x. A venue that takes only whole
   * leverage (Hyperliquid) refuses a value that is not a multiple of `10_000`
   * as `not_offered` at prepare.
   */
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

export interface UserVenueLeverage {
  readonly symbol: string;
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

/** What the venue itself lets this account open in one market now. `margin` is what an order of that side may take, `size` the largest one at the mark. */
export interface UserVenueOpeningRoom {
  readonly symbol: string;
  readonly leverageBps: number;
  readonly markPrice: Amount;
  readonly buy: UserVenueSideRoom;
  readonly sell: UserVenueSideRoom;
}

export interface UserVenueSideRoom {
  readonly margin: Amount;
  readonly size: Amount;
}

export interface AmendUserOrderIntent {
  readonly kind: 'amend_order';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly amount: Amount;
  readonly price: Amount;
}

export interface ReplaceUserOrderIntent {
  readonly kind: 'replace_order';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly order: PlaceUserOrderIntent;
}

export interface MoveTriggerIntent {
  readonly kind: 'move_trigger';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly triggerPrice: Amount;
  readonly price: Amount;
}

/**
 * `venueClientOrderId` also takes the venue's own number (`venueOrderId`), for an order without a client id: one placed on the venue's own
 * site. A venue that can't cancel by number refuses it. One batch names all its orders the same way.
 */
export interface CancelUserOrdersIntent {
  readonly kind: 'cancel_orders';
  readonly orders: readonly { readonly symbol: string; readonly venueClientOrderId: string }[];
}

export interface ScheduleCancelIntent {
  readonly kind: 'schedule_cancel';
  readonly timeoutSec: number;
  readonly time: string | null;
}

export interface CancelUserOrderIntent {
  readonly kind: 'cancel_order';
  readonly symbol: string;
  readonly clientOrderKey: string;
}

export interface WithdrawIntent {
  readonly kind: 'withdraw';
  readonly asset: VenueAsset<'withdrawal'>;
  readonly amount: Amount;
  readonly destination: string;
  readonly withdrawalKey: string;
  /** One of the venue's `fast` routes, with the fees the person confirmed. Without it the venue's standing route is taken. */
  readonly route?: WithdrawalRouteChosen;
}

export interface WithdrawalRouteChosen {
  readonly chainId: number;
  readonly networkFee: Amount;
  readonly openingFee: Amount;
}

/**
 * External: Send USDC from this account to another account on the same venue (Hyperliquid's `usdSend`), signed by the owner's
 * wallet on the MAIN account. Nothing leaves the venue. A venue may charge a one-time fee to open an account that has
 * never held anything. svc-trade's door sends only to the person's own post-quantum account
 * (J-wallet-27 #3); the venue itself sends wherever the owner signed. The fee shows on the arrival it opened
 * (`UserVenueArrival.accountFee`).
 */
export interface UsdSendIntent {
  readonly kind: 'usd_send';
  readonly destination: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly sendKey: string;
}

export interface ApproveBuilderFeeIntent {
  readonly kind: 'approve_builder_fee';
  readonly builder: string;
  /**
   * External: The most the customer lets us charge, in basis points of notional, as a
   * scaled decimal (`parseAmount('0.5')` is half a basis point). Every `...Bps:
   * Amount` in this file has this scale, so fractional fees (Hyperliquid sets
   * builder fees in tenths of a basis point) compare exactly.
   */
  readonly maxFeeBps: Amount;
}

/**
 * External: Approve an agent key. Never re-approve an address that was revoked: a venue
 * that prunes old nonces per signer (Hyperliquid) could then accept a replay of
 * that key's old signed actions. A new agent gets a new key.
 */
export interface ApproveAgentIntent {
  readonly kind: 'approve_agent';
  readonly agentAddress: string;
  readonly agentName: string;
  readonly validUntil: Date | null;
}

export interface RevokeAgentIntent {
  readonly kind: 'revoke_agent';
  readonly agentAddress: string;
}

export interface CreateSubAccountIntent {
  readonly kind: 'create_sub_account';
  readonly name: string;
  readonly subAccountKey: string;
}

export interface SubAccountTransferIntent {
  readonly kind: 'sub_account_transfer';
  readonly subAccount: string;
  readonly direction: 'into_sub_account' | 'out_of_sub_account';
  readonly asset: VenueAsset<'sub_account_transfer'>;
  readonly amount: Amount;
  readonly moveKey: string;
}

export interface MarketMarginTransferIntent {
  readonly kind: 'market_margin_transfer';
  readonly symbol: string;
  readonly direction: 'into_market' | 'out_of_market';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
}

export interface SpotPerpsTransferIntent {
  readonly kind: 'spot_perps_transfer';
  readonly direction: 'perps_to_spot' | 'spot_to_perps';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
}

/**
 * Everything the exchange owes this address for fees of ours that others paid there, in one payment into its own account. The exchange
 * decides the amount when it gets this, so a second one finds nothing left and pays nothing twice.
 */
export interface ClaimRewardsIntent {
  readonly kind: 'claim_rewards';
}

/** Names who brought this account to the exchange. It can be done once and never changed, so nothing of ours sends it without the person's own yes. */
export interface SetReferrerIntent {
  readonly kind: 'set_referrer';
  readonly code: string;
}

export interface SetAccountModeIntent {
  readonly kind: 'set_account_mode';
  readonly mode: VenueAccountMode;
  readonly changeKey: string;
}

export interface SetPositionModeIntent {
  readonly kind: 'set_position_mode';
  readonly symbol: string;
  readonly mode: VenuePositionMode;
  readonly changeKey: string;
}

export interface MovePositionIntent {
  readonly kind: 'move_position';
  readonly subAccount: string;
  readonly direction: 'into_sub_account' | 'out_of_sub_account';
  readonly symbol: string;
  readonly moveKey: string;
}

export interface UpdateIsolatedMarginIntent {
  readonly kind: 'update_isolated_margin';
  readonly symbol: string;
  readonly direction: 'add' | 'remove';
  readonly amount: Amount;
  readonly changeKey: string;
}

export interface PlaceUserOrdersIntent {
  /** Signed only where the venue itself sizes the attached exits at each fill, including a cancelled remainder. */
  readonly protectEachFill?: true;
  readonly kind: 'place_orders';
  readonly orders: readonly PlaceUserOrderIntent[];
  readonly actionKey: string;
}

/**
 * External: Put USDC into a venue vault, or take it out, signed by the owner's wallet on the main account (J-derivatives-31 #2 #5;
 * Hyperliquid: `vaultTransfer`). The vault and the money in it are the venue's: the venue keeps the position, its lock-up
 * and the leader's profit share, and refuses a withdrawal before the position's lock-up ends, naming the time it ends. A
 * deposit moves only free balance. Nothing leaves the venue and the ledger posts nothing.
 */
export interface VaultTransferIntent {
  readonly kind: 'vault_transfer';
  readonly vault: string;
  readonly direction: 'deposit' | 'withdraw';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
}

/**
 * External: Move HYPE (the venue's staking asset) between the account's spot balance and its staking balance, signed by the owner's
 * wallet on the main account (J-cex-spot-21 #2 #7; Hyperliquid: `cDeposit` and `cWithdraw`). Into staking it moves at
 * once; back to spot it waits in the venue's unstaking queue for the venue's own time, and the venue refuses a new one
 * while its limit of pending withdrawals is already pending. Nothing leaves the venue and the ledger posts nothing.
 */
export interface StakingTransferIntent {
  readonly kind: 'staking_transfer';
  readonly direction: 'to_staking' | 'to_spot';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
}

/**
 * External: Delegate staked HYPE to one validator, or undelegate it back to the staking balance, signed by the owner's wallet on the
 * main account (J-cex-spot-21 #3 #6; Hyperliquid: `tokenDelegate`). The venue sets the delegation's lock-up and refuses an
 * undelegation before it ends, naming the time it ends.
 */
export interface StakingDelegateIntent {
  readonly kind: 'staking_delegate';
  readonly validator: string;
  readonly direction: 'delegate' | 'undelegate';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
}

/**
 * Dollars borrowed at the venue against a coin the person keeps, signed by the owner's wallet on the main account. Exactly `behind.amount` more of that coin
 * stands behind the loan from then on, so the price at which the venue would sell is the one they read. Where that isn't enough at the venue's own price,
 * the loan is refused and nothing of the coin is taken.
 * External: Hyperliquid calls the two steps of it `supply` and `borrow` (its page on manual borrows, read 31 Dec 2026).
 */
export interface BorrowIntent {
  readonly kind: 'borrow';
  readonly asset: string;
  readonly amount: Amount;
  readonly behind: { readonly asset: string; readonly amount: Amount };
  readonly moveKey: string;
  /** How often the loan had changed when they read it (`UserVenueLoan.changes`). Has it changed since, on another device too, it is refused. */
  readonly changes?: number;
}

/** Pays back up to `amount` of what is owed, never more than that, and frees the coins the rest no longer needs. */
export interface RepayIntent {
  readonly kind: 'repay';
  readonly asset: string;
  readonly amount: Amount;
  readonly moveKey: string;
  /** As for a loan: what was read before the press. */
  readonly changes?: number;
}

export type VenueIntent =
  | PlaceUserOrderIntent
  | PlaceUserOrdersIntent
  | UpdateLeverageIntent
  | AmendUserOrderIntent
  | ReplaceUserOrderIntent
  | MoveTriggerIntent
  | CancelUserOrderIntent
  | CancelUserOrdersIntent
  | ScheduleCancelIntent
  | WithdrawIntent
  | UsdSendIntent
  | ApproveBuilderFeeIntent
  | ClaimRewardsIntent
  | SetReferrerIntent
  | ApproveAgentIntent
  | RevokeAgentIntent
  | CreateSubAccountIntent
  | SubAccountTransferIntent
  | MarketMarginTransferIntent
  | UpdateIsolatedMarginIntent
  | SpotPerpsTransferIntent
  | SetAccountModeIntent
  | SetPositionModeIntent
  | MovePositionIntent
  | VaultTransferIntent
  | StakingTransferIntent
  | StakingDelegateIntent
  | BorrowIntent
  | RepayIntent;

export type VenueIntentKind = VenueIntent['kind'];

export const OWNER_ONLY_INTENTS: ReadonlySet<VenueIntentKind> = new Set<VenueIntentKind>([
  'withdraw',
  'usd_send',
  'approve_builder_fee',
  'claim_rewards',
  'set_referrer',
  'approve_agent',
  'revoke_agent',
  'create_sub_account',
  'sub_account_transfer',
  'market_margin_transfer',
  'spot_perps_transfer',
  'set_account_mode',
  'set_position_mode',
  'move_position',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
  'borrow',
  'repay',
]);

export const MAIN_ACCOUNT_ONLY_INTENTS: ReadonlySet<VenueIntentKind> = new Set<VenueIntentKind>([
  'usd_send',
  'claim_rewards',
  'set_referrer',
  'create_sub_account',
  'sub_account_transfer',
  'move_position',
  'market_margin_transfer',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
  'borrow',
  'repay',
]);

export type VenueMarginMode = 'cross' | 'isolated';

export type VenueAccountMode = 'standard' | 'unified' | 'portfolio_margin';
export const VENUE_ACCOUNT_MODES: readonly VenueAccountMode[] = ['standard', 'unified', 'portfolio_margin'];

export interface PreparedVenueAction {
  readonly venueId: string;
  readonly account: UserVenueAccount;
  readonly signer: VenueSigner;
  readonly intent: VenueIntent;
  /**
   * External: The venue's anti-replay value for this action (Hyperliquid: a millisecond
   * nonce). Fixed at prepare, so a re-submit of the same signed bytes is the
   * same action to the venue.
   */
  readonly nonce: string;
  readonly venueClientOrderId: string | null;
  readonly typedData: unknown;
  readonly digest: string;
  readonly builderFee: OrderBuilderFee | null;
  readonly preparedAt: Date;
  /**
   * External: The instant, in milliseconds since 1970 on the venue's own clock, from which the venue never applies these signed
   * bytes: the end of its nonce window (Hyperliquid: a nonce more than two days older than the block is refused). So a
   * signed action with no answer that the venue has no record of once this has passed can never land, and is read as
   * refused. Absent where the venue declares no such window: such an action is never ended by age. Where the bytes carry
   * a signed expiry, it is that instant.
   */
  readonly expiresAtMs?: number;
  /**
   * External: The expiry inside the signed bytes, in milliseconds since 1970 on the venue's own clock: the venue refuses the
   * action from then on (Hyperliquid: `expiresAfter`). It ends only when the action may land, never how long an order
   * that landed in time rests. Absent on an action the venue takes none on (Hyperliquid: every user-signed action).
   */
  readonly signedExpiryMs?: number;
}

export interface VenueSignature {
  readonly digest: string;
  readonly signature: string;
  readonly signedBy: string;
}

export type VenueSubmitOutcome =
  | {
      readonly definite: true;
      readonly accepted: true;
      readonly venueRef: string | null;
      readonly order: UserVenueOrder | null;
      readonly legs?: readonly VenueLegOutcome[];
      readonly asOf: Date;
    }
  | {
      readonly definite: true;
      readonly accepted: false;
      readonly refusal: VenueRefusal;
      readonly asOf: Date;
    }
  | {
      readonly definite: false;
      readonly reason: 'timeout' | 'connection_lost' | 'venue_error_after_send' | 'already_submitted';
    };

export type VenueLegOutcome = Extract<VenueSubmitOutcome, { definite: true }>;

export type VenueRefusalCode =
  | 'venue_down'
  | 'not_offered'
  | 'builder_fee_not_published'
  | 'builder_fee_not_approved'
  | 'builder_fee_above_cap'
  | 'builder_approval_limit'
  | 'agent_not_permitted'
  | 'signer_not_authorised'
  | 'signature_mismatch'
  | 'insufficient_balance'
  | 'unknown_market'
  | 'leverage_not_set'
  | 'leverage_above_cap'
  | 'feed_stale'
  | 'market_off_hours'
  | 'unknown_order'
  | 'order_final'
  /** Ours, never a venue's: our own service stopped the action, so nothing reached the venue. */
  | 'never_sent'
  | 'test_venue_outside_test'
  /** Ours, never a venue's: no release of the founders covers this, so nothing was signed or sent. The detail says which part is missing. */
  | 'real_money_locked'
  | 'invalid_client_order_key'
  | 'nonce_rejected'
  | 'agent_removal_pending'
  | 'venue_rejected'
  | 'unknown_sub_account'
  | 'agent_cap_exceeded'
  | 'market_halted'
  | 'market_limit_only'
  | 'market_cancel_only'
  | 'market_closed'
  | 'opening_window'
  | 'higher_risk_zone'
  | 'zone_cap_exceeded'
  | 'market_delisted'
  | 'order_above_venue_max'
  | 'order_below_venue_min'
  | 'price_outside_venue_band'
  | 'open_orders_above_venue_cap'
  | 'open_interest_above_cap'
  | 'agent_cap_inactive'
  | 'agent_cap_unmeasured'
  | 'agent_outside_capped_account';

export interface VenueRefusal {
  readonly venueId: string;
  readonly code: VenueRefusalCode;
  readonly detail: string;
  readonly retryAfterSeconds?: number;
}

export class VenueRefusalError extends Error {
  constructor(readonly refusal: VenueRefusal) {
    super(`${refusal.venueId}: ${refusal.code}: ${refusal.detail}`);
    this.name = 'VenueRefusalError';
  }
}

export class VenueReadsHeldError extends VenueRefusalError {
  readonly heldForMs: number;
  constructor(venueId: string, detail: string, heldForMs: number) {
    const held = Math.max(0, heldForMs);
    super({ venueId, code: 'venue_down', detail, ...(held > 0 ? { retryAfterSeconds: Math.ceil(held / 1000) } : {}) });
    this.heldForMs = held;
    this.name = 'VenueReadsHeldError';
  }
}

export type MaybeKnown<T> = { readonly known: true; readonly value: T } | { readonly known: false };

export type LiquidationPrice = MaybeKnown<Amount> | { readonly known: false; readonly none: true };

export interface VenueBuilderTotals {
  readonly builder: string;
  readonly assets: readonly VenueBuilderTotal[];
}

export interface VenueBuilderTotal {
  readonly asset: string;
  readonly earned: Amount;
  readonly unclaimed: Amount;
}

/**
 * External: Our builder address's account mode at the venue (J-ops-console-28), beside the mode the venue requires an address to be
 * in to accrue builder fees. Each is the venue's own name for it: on Hyperliquid, "Builder code addresses must be in
 * standard mode to accrue builder fees". `mode` not known is a mode that can't be read, never "ok"; `required` not known
 * is a requirement the venue does not publish.
 */
export interface VenueBuilderAccountMode {
  readonly builder: string;
  readonly mode: MaybeKnown<string>;
  readonly required: MaybeKnown<string>;
}

export interface UserVenueReferral {
  /** Who brought this account there, for good. Null: nobody was named yet. */
  readonly referredBy: { readonly address: string; readonly code: string } | null;
  /** What the exchange takes off its own fees for an account that names somebody, and what it pays that one of them. Shares of one. */
  readonly takesOff: Amount;
  readonly pays: Amount;
}

export interface UserVenueBuilderClaim {
  readonly claimId: string;
  readonly builder: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly claimedAt: Date;
}

export interface UserVenueBalance {
  readonly asset: string;
  readonly free: Amount;
  readonly locked: Amount;
  readonly total: Amount;
  readonly lockedBy?: UserVenueLockSplit;
  readonly marginFor?: UserVenuePositionMargin;
  /** What of it is borrowed and has to go back, with its interest. It lies in `total`, and is no money of theirs. Absent: the venue doesn't say it. */
  readonly owed?: Amount;
}

/**
 * What the open positions hold of a balance's `locked`, never more than it. `amount` can be above the sum of `positions`
 * where the venue lets nobody withdraw below a share of the positions' value, and below it where the balance has run short.
 */
export interface UserVenuePositionMargin {
  readonly amount: Amount;
  readonly positions: readonly { readonly symbol: string; readonly side: 'long' | 'short'; readonly margin: Amount }[];
}

export interface UserVenueLockSplit {
  readonly inOrders: Amount;
  readonly margin: Amount;
  readonly staked: Amount;
  readonly delegated?: Amount;
  readonly unstaking?: Amount;
}

export interface UserVenueFill {
  readonly fillId: string;
  readonly venueClientOrderId: string | null;
  /** The venue's own number of the order it belongs to. Absent: the venue doesn't say it with the fill. */
  readonly venueOrderId?: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly amount: Amount;
  readonly role: 'maker' | 'taker';
  readonly venueFee: Amount;
  readonly builderFee: Amount;
  readonly feeAsset: string;
  readonly realisedPnl: Amount | null;
  /** Gross result the venue actually booked, before fees, when it differs from the result at its displayed entry price. */
  readonly settledPnl?: Amount;
  /** Separate collateral settlement on this fill. Add to the booked gross result before fees. Positive covers a loss, negative forfeits margin. */
  readonly settlementAdjustment?: Amount;
  readonly filledAt: Date;
  readonly positionBefore?: Amount;
  /** The venue itself closed this account's position with it, and says so on the fill. It lists only its newest orders, so theirs may be gone. */
  readonly origin?: 'liquidation';
}

export interface UserVenueOrder {
  readonly venueOrderId: string | null;
  readonly venueClientOrderId: string | null;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  readonly timeInForce: VenueTimeInForce;
  readonly price: Amount;
  readonly amount: Amount;
  /** The size it was sent with, where the venue made it smaller since, without a trade. Then `amount` is what traded and what is left. */
  readonly sentAmount?: Amount;
  readonly filled: Amount;
  /** A reduction may include a cut by the venue. Only remaining is firm until the trades have been read. */
  readonly fillUnverified?: true;
  readonly remaining: Amount;
  readonly averagePrice: Amount | null;
  readonly status: VenueOrderStatus;
  readonly locked: Amount;
  readonly lockedAsset: string;
  readonly reduceOnly: boolean;
  readonly trigger?: UserVenueOrderTrigger | null;
  readonly parentClientOrderId?: string | null;
  /**
   * External: An exit the venue holds behind an entry that still rests: it reads as open and closes nothing until that entry has
   * filled whole (Hyperliquid's "TP/SL associated with a parent order": the children "enter an untriggered state").
   */
  readonly waitsForEntry?: boolean;
  readonly cancelReason?: VenueEndReason | null;
  readonly origin?: VenueOrderOrigin;
  readonly originRef?: string | null;
  readonly label?: string | null;
}

/** Why the venue ended an order, where it says so. */
export type VenueEndReason =
  | 'position_closed'
  | 'linked'
  | 'entry_ended'
  | 'scheduled_cancel'
  | 'self_trade'
  | 'margin'
  | 'reduce_only'
  | 'sibling_filled'
  | 'liquidated'
  | 'delisted'
  | 'open_interest_cap'
  | 'no_liquidity'
  | 'post_only'
  | 'price_step'
  | 'below_minimum'
  | 'trigger_price'
  | 'spot_balance'
  | 'far_from_oracle'
  | 'position_limit';

export interface UserVenueOrderRecord {
  readonly order: UserVenueOrder;
  readonly placedAt: Date;
  /** When an order that is over reached its last status. Left out while it is open, and where the venue doesn't say. */
  readonly endedAt?: Date;
}

/** An order the venue itself carries out in small pieces over a set time (a TWAP), while it runs or waits for its price. */
export interface UserVenueOrderOverTime {
  readonly venueOrderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  /** What it was sent for. More than `filled` may never trade: the venue doesn't make up every piece it missed. */
  readonly amount: Amount;
  /** What its pieces have traded. Null: the venue no longer has them all, and nothing else says it. Never a part of it as if it were all. */
  readonly filled: Amount | null;
  readonly reduceOnly: boolean;
  /** Null for both: it waits for `startsAt`, and its time hasn't begun. */
  readonly startedAt: Date | null;
  readonly endsAt: Date | null;
  readonly startsAt: { readonly price: Amount; readonly above: boolean } | null;
}

export interface UserVenueOrderTrigger extends VenueTrigger {
  readonly state: 'waiting' | 'triggered' | 'failed';
  readonly triggeredAt: Date | null;
  readonly failure: string | null;
}

export function triggerChangeRule(role: VenueTrigger['role']): string {
  const name = role === 'take_profit' ? 'a take profit' : 'a stop loss';
  return `${name} changes only by moving its trigger (move_trigger, where the venue offers it), or by cancelling it and placing a new one; it is never amended or replaced as a plain order`;
}

export interface UserVenuePosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly markPrice: Amount;
  /** What it is worth, where the venue says so itself. Size times `markPrice` can be a cent beside it, because that price is rounded. */
  readonly value?: Amount;
  readonly unrealisedPnl: Amount;
  readonly marginMode: VenueMarginMode;
  readonly margin: Amount;
  readonly leverageBps: number;
  readonly liquidationPrice: LiquidationPrice;
  readonly maintenanceMargin?: MaybeKnown<Amount>;
}

export interface UserVenueIsolatedMargin {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly margin: Amount;
  readonly minimumMargin: Amount;
  readonly removable: Amount;
  readonly free: Amount;
  readonly asset: string;
  readonly liquidationPrice: LiquidationPrice;
  readonly rule: string;
}

export type UserVenueHistoryRange = 'day' | 'week' | 'month' | 'all';
export const USER_VENUE_HISTORY_RANGES: readonly UserVenueHistoryRange[] = ['day', 'week', 'month', 'all'];

export interface UserVenueHistoryPoint {
  readonly at: Date;
  readonly value: Amount;
}

export interface UserVenueAccountHistory {
  readonly range: UserVenueHistoryRange;
  readonly asset: string;
  readonly accountValue: MaybeKnown<readonly UserVenueHistoryPoint[]>;
  readonly pnl: MaybeKnown<readonly UserVenueHistoryPoint[]>;
  /** What all of the account was worth, coins and vaults too, where the venue records that beside the futures. Left out: it doesn't. */
  readonly whole?: MaybeKnown<readonly UserVenueHistoryPoint[]>;
}

export interface UserVenueAccountSummary {
  /** Practice only. Includes the owner's earlier accounts, excludes orders inherited with a copy. */
  readonly hasPlacedOrder?: boolean;
  readonly asset: string;
  readonly equity: Amount;
  /** Practice only, on a main account: the person's money that stands with their strategies. It is not in `equity`. Not there: none does. */
  readonly strategies?: WithStrategies;
  /**
   * What the whole account is worth, given only where the venue's own record of its futures holds a part of it. `equity` says the same
   * wherever it is known. Not known where the venue names no such figure: then `equity` is that part.
   */
  readonly whole?: MaybeKnown<Amount>;
  /**
   * Separate futures accounts outside `equity`, `usedMargin` and every trading and withdrawal limit, each with its own worth and the margin its
   * trades use, in its own collateral. Unknown if any configured account couldn't be read.
   */
  readonly dexEquity?: MaybeKnown<
    readonly { readonly dex: string; readonly asset: string; readonly equity: Amount; readonly usedMargin: Amount }[]
  >;
  /**
   * What the next order may use. `withdrawable` is what may leave, and is less where the venue keeps more back from a withdrawal.
   * Null: what the venue says isn't enough to know it. `withdrawable` is then left out where that isn't known either.
   */
  readonly free: Amount | null;
  /** The same for an order with margin of its own, where the venue lets it use less than a cross one. Not there: `free` holds for both. */
  readonly freeIsolated?: Amount | null;
  /**
   * The same for an order in a list of markets beside the venue's own, which has a figure of its own. Not there: `free` holds in every list.
   * A list that is missing here isn't known.
   */
  readonly freeOn?: readonly { readonly dex: string; readonly free: Amount | null }[];
  /**
   * Markets where the venue holds more for a new order than the figures above say, or less where that is below zero: those with an open
   * trade and own orders that rest against it. Null: it isn't known. A market that isn't named has nothing apart. `side`: only for a new order
   * on that side, beside what an entry without one says.
   */
  readonly heldAt?: readonly { readonly symbol: string; readonly heldMore: Amount | null; readonly side?: 'buy' | 'sell' }[];
  /** What the waiting orders for futures hold of `equity`, as the venue itself reckons it. Not there: its figures don't say. */
  readonly ordersHold?: Amount;
  readonly usedMargin: Amount;
  readonly maintenanceMargin: Amount;
  readonly marginRatio: MaybeKnown<Amount>;
  readonly withdrawable?: Amount;
  /** Why less may leave than lies free, the largest part first. Not there: nothing is kept back, or this venue doesn't say. */
  readonly heldBack?: readonly UserVenueHeldBack[];
  readonly crossAvailable?: MaybeKnown<Amount>;
  readonly cross?: UserVenueCrossMargin | null;
  readonly marginMode?: VenueMarginMode;
  readonly crossTiers?: MaybeKnown<readonly UserVenueMarginTier[]>;
  readonly collateral?: MaybeKnown<readonly UserVenueCollateralHolding[]>;
  readonly buyingPower?: Amount;
}

/** One trade or one market's waiting orders that keep money from leaving. */
export interface UserVenueHeldBack {
  /** `unread`: something about it couldn't be read, so nobody can say how much may leave. */
  readonly what: 'trade' | 'order' | 'unread';
  /** Null: it is about more than one market, or about the account. */
  readonly symbol: string | null;
  /** The most it may need. Null: it holds back everything, or nobody can tell. */
  readonly upTo: Amount | null;
  /** A whole sentence, for the person. */
  readonly words: string;
}

export interface UserVenueCollateralHolding {
  readonly asset: string;
  readonly amount: Amount;
  readonly value: Amount;
  readonly haircut: Amount;
  readonly creditValue: Amount;
}

export interface UserVenueCrossMargin {
  readonly state: 'healthy' | 'margin_call';
  readonly equity: Amount;
  readonly maintenanceMargin: Amount;
  readonly marginRatio: MaybeKnown<Amount>;
  readonly liquidationEquity: Amount;
  readonly rule: string;
}

/** What an account holds, without saying how it counts: enough to see that nothing moved, and never a balance to show a person. */
export interface UserVenueBalanceGlance {
  readonly spot: readonly { readonly asset: string; readonly total: Amount }[];
  readonly perps: {
    /** The name `balances` gives this money where the account keeps it apart. */
    readonly asset: string;
    readonly total: Amount;
    /** The part a moving price leaves alone: a fill, a fee, funding or a transfer changes it. Null: the venue doesn't say. */
    readonly settled: Amount | null;
  };
}

export interface UserVenueAccountMode {
  readonly mode: VenueAccountMode | null;
  readonly spot: readonly UserVenueBalance[] | null;
  readonly perps: readonly UserVenueBalance[] | null;
  readonly actions: { readonly usedToday: number; readonly dailyLimit: number | null } | null;
  readonly portfolioMargin?: UserVenuePortfolioMarginRule | null;
}

export interface UserVenuePortfolioMarginRule {
  readonly rule: string;
  readonly minAccountValue: Amount | null;
  readonly asset: string;
  readonly accountValue: Amount | null;
  readonly blocking: readonly string[];
  readonly eligible: boolean;
}

export type VenueLiquidationState = 'none' | 'in_progress' | 'done';

export interface UserVenueLiquidationPart {
  readonly partId: string;
  readonly size: Amount;
  readonly price: Amount;
  readonly fee: Amount;
  readonly feeAsset: string;
  readonly liquidatedAt: Date;
}

export interface UserVenueLiquidation {
  readonly liquidationId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly state: Exclude<VenueLiquidationState, 'none'>;
  readonly parts: readonly UserVenueLiquidationPart[];
  readonly startedAt: Date;
}

export interface UserVenueLiquidationStatus {
  readonly symbol: string;
  readonly state: VenueLiquidationState;
  readonly liquidationId: string | null;
  readonly priceRule: string;
  readonly feeRule: string | null;
}

export interface UserVenueVault {
  readonly address: string;
  readonly name: string;
  readonly kind: 'protocol' | 'user';
  readonly leader: string | null;
  readonly asset: string;
  readonly lockUpSeconds: number | null;
  readonly profitShareBps: number | null;
  readonly vaultValue: Amount | null;
  readonly pastReturn: { readonly bps: number; readonly days: number } | null;
}

export interface UserVenueVaultPosition {
  readonly vault: string;
  readonly name: string;
  readonly asset: string;
  readonly equity: Amount;
  readonly lockUpEndsAt: Date;
}

export interface UserVenueVaultTransfer {
  readonly vault: string;
  readonly direction: 'deposit' | 'withdraw';
  readonly amount: Amount;
  readonly creditedAmount: Amount;
  readonly leaderShare: Amount | null;
  readonly transferredAt: Date;
  readonly nonce: string;
}

export interface UserVenueVaultHoldings {
  readonly positions: readonly UserVenueVaultPosition[];
  readonly accountValue: { readonly asset: string; readonly amount: Amount } | null;
  readonly transfers: readonly UserVenueVaultTransfer[];
}

export interface UserVenueValidator {
  readonly address: string;
  readonly name: string;
  readonly commissionBps: number | null;
  readonly totalStake: Amount | null;
  readonly status: 'active' | 'jailed' | 'inactive';
}

export interface UserVenueStakingTier {
  readonly name: string;
  readonly fromStaked: Amount;
  readonly discountBps: number;
}

export interface UserVenueStaking {
  readonly asset: string;
  readonly validators: readonly UserVenueValidator[];
  readonly rewardRateBps: number | null;
  readonly discountTiers: readonly UserVenueStakingTier[] | null;
  readonly delegationLockUpSeconds: number | null;
  readonly unstakingQueueSeconds: number | null;
  readonly maxPendingWithdrawals: number | null;
}

export interface UserVenueStakingAccount {
  readonly asset: string;
  readonly staked: Amount;
  readonly delegations: readonly {
    readonly validator: string;
    readonly name: string;
    readonly amount: Amount;
    readonly lockUpEndsAt: Date;
  }[];
  readonly pending: readonly { readonly amount: Amount; readonly requestedAt: Date; readonly arrivesAt: Date; readonly nonce: string }[];
  readonly arrived: readonly { readonly amount: Amount; readonly requestedAt: Date; readonly arrivedAt: Date; readonly nonce: string }[];
  readonly rewards: {
    readonly total: Amount;
    readonly recent: readonly { readonly validator: string; readonly amount: Amount; readonly rewardedAt: Date }[];
  };
}

export interface VenueStakingDiscount {
  readonly asset: string;
  readonly countedStake: Amount;
  readonly tierName: string | null;
  readonly discountBps: number;
  readonly markets: readonly {
    readonly symbol: string;
    readonly kind: 'spot' | 'perpetual';
    readonly before: VenueFeeRates;
    readonly after: VenueFeeRates;
  }[];
}

export interface UserVenueInsuranceFund {
  readonly name: string;
  readonly asset: string;
  readonly balance: Amount;
  readonly whereToRead: string;
  readonly rule: string;
}

export interface UserVenueAdlRules {
  readonly version: string;
  readonly text: string;
}

export interface UserVenueDeleverage {
  readonly adlId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly price: Amount;
  readonly realisedPnl: Amount;
  readonly notice: string;
  readonly deleveragedAt: Date;
}

export interface VenueLiquidationAlert {
  readonly kind: 'liquidation' | 'deleverage';
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly price: Amount;
  readonly alertedAt: Date;
}

export interface UserVenueLeverageChange {
  readonly symbol: string;
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
  readonly maxLeverageBps: number | null;
  readonly positionSize: Amount;
  readonly marginNow: Amount;
  readonly marginAfter: Amount;
  readonly difference: Amount;
}

/** The network a withdrawal arrives on, and the token it arrives as. */
export interface UserVenueWithdrawalNetwork {
  readonly chainId: number;
  readonly network: string;
  readonly token: string;
  readonly tokenDecimals: number;
}

/** A way out that is open now, beside the standing one. Its fees are read from who charges them. */
export interface UserVenueFastWithdrawal extends UserVenueWithdrawalNetwork {
  /** Taken out of what arrives. */
  readonly networkFee: Amount;
  /** Taken from the venue account on top of the amount, once in the account's life. Zero when it isn't owed. */
  readonly openingFee: Amount;
  /** Taken from the venue account on top of the amount for sending: at most this. */
  readonly sendFee: Amount;
  /** How long it took lately. Null: nobody can say now. */
  readonly arrivalSeconds: number | null;
}

export interface UserVenueWithdrawalTerms {
  readonly asset: string;
  /** Taken from the venue account on top of the amount. */
  readonly fee: MaybeKnown<Amount>;
  /** Taken out of what arrives. */
  readonly networkFee: MaybeKnown<Amount>;
  readonly arrivalSeconds: number | null;
  readonly arrivesOn?: UserVenueWithdrawalNetwork;
  /** Named for one account only. Empty: none is open now. Null: that can't be read now. Left out: the venue has none. */
  readonly fast?: readonly UserVenueFastWithdrawal[] | null;
}

/** Why a withdrawal on a `fast` route may not go as the person confirmed it, or null. Asked before the wallet signs and before it is sent. */
export function fastWithdrawalRefusal(
  terms: Pick<UserVenueWithdrawalTerms, 'fast'>,
  { amount, route }: Pick<WithdrawIntent, 'amount' | 'route'>,
): 'closed' | 'dearer' | 'below_fee' | null {
  if (route === undefined) return null;
  const open = terms.fast?.find((r) => r.chainId === route.chainId);
  if (open === undefined) return 'closed';
  if (compare(open.networkFee, route.networkFee) > 0 || compare(open.openingFee, route.openingFee) > 0) return 'dearer';
  return compare(amount, open.networkFee) > 0 ? null : 'below_fee';
}

export type UserVenueWithdrawalStatus = 'pending' | 'done' | 'failed';

export interface UserVenueWithdrawal {
  readonly nonce: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly destination: string | null;
  readonly status: UserVenueWithdrawalStatus;
  readonly fee: MaybeKnown<Amount>;
  readonly networkFee: MaybeKnown<Amount>;
  readonly txHash?: string;
  readonly requestedAt?: Date;
  /** When the venue took it out of the account, where it says so before the money has arrived. */
  readonly leftAt?: Date;
  readonly arrivedAt?: Date;
  /** The network it arrives on. Left out: the venue hasn't said. */
  readonly arrivesOn?: UserVenueWithdrawalNetwork;
  /** How long the way it went usually takes. */
  readonly arrivalSeconds?: number | null;
}

export interface UserVenueDepositRoute {
  readonly chainId: number;
  readonly token: string;
  readonly tokenDecimals: number;
  readonly address: string;
  readonly asset: string;
  readonly minimum?: string | null;
  readonly confirmations?: number | null;
  readonly network?: string | null;
  readonly warning?: string | null;
  readonly credits?: 'sender' | 'account';
  readonly arrivalSeconds?: number | null;
  /** The payment says which of the wallet's accounts it is for (`withDepositAccount`). Only practice on its TEST chain reads that. */
  readonly namesAccount?: true;
}

/**
 * Money that goes in over Circle's CCTP and not by a plain transfer: `address` is Circle's contract on that network, and what arrives is the
 * amount less `circle.fee`. A plain transfer to that address is lost, so this route always travels under a name of its own and never as a
 * `UserVenueDepositRoute` somebody could take for the usual one.
 */
export interface UserVenueCircleRoute extends UserVenueDepositRoute {
  readonly circle: CircleDepositWay;
}

export interface CircleDepositWay {
  /** In the coin itself, as a decimal string. Circle keeps it out of the amount. */
  readonly fee: string;
  /** Circle's number for where it arrives, and the contract there that pays it into the account. */
  readonly domain: number;
  readonly forwarder: string;
  /** What the coin's own contract calls itself in a signature. */
  readonly tokenName: string;
  readonly tokenVersion: string;
}

export interface UserVenueAssetRoute {
  readonly asset: string;
  readonly network: string | null;
  readonly how: string | null;
}

export interface UserVenueDeposit {
  readonly depositRef: string;
  readonly txHash: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly status: 'confirming' | 'credited' | 'not_credited';
  readonly confirmations: number;
  readonly required: number;
  readonly reason: 'below_minimum' | null;
  readonly seenAt: Date;
  /** When it is credited. Absent: the venue doesn't know. */
  readonly arrivesAt?: Date;
  readonly explorerUrl: string | null;
}

export interface UserVenueArrival {
  readonly arrivalId: string;
  readonly kind: 'deposit' | 'transfer_in';
  readonly asset: string;
  readonly amount: Amount;
  readonly arrivedAt: Date;
  readonly accountFee?: Amount;
}

/** Money that left the account. `amount` plus `accountFee` is what it cost the account. */
export interface UserVenueDeparture {
  readonly departureId: string;
  readonly kind: 'withdrawal' | 'transfer_out';
  readonly asset: string;
  readonly amount: Amount;
  /** `null`: the venue doesn't say where a withdrawal went. */
  readonly destination: string | null;
  readonly leftAt: Date;
  readonly accountFee?: Amount;
  /** The coin the fee was paid in. Absent: `asset`. */
  readonly accountFeeAsset?: string;
  /** The nonce the owner signed, the one `withdrawal` is asked by: a withdrawal signed here is also in the list of those. */
  readonly nonce?: string;
}

/**
 * Between the account and a sub-account of its owner, a vault, its owner's stake or what they lend and borrow at the exchange: it left or reached
 * the account, and nobody else got it or sent it. And between the account and the exchange itself: a `reward` that was claimed, an `airdrop` (what
 * a new coin gives out before anybody can trade it; `out`: what was put into one), what `opening` the account cost, and what an `auction` did.
 * `interest`: what a loan cost in a day. It moved nothing, and is owed from then on (`debt`).
 */
export interface UserVenueOwnMove {
  readonly moveId: string;
  readonly with: 'sub_account' | 'vault' | 'staking' | 'lending' | 'loan' | 'interest' | 'reward' | 'airdrop' | 'opening' | 'auction';
  /** `in`: it reached the account that was asked about. */
  readonly direction: 'in' | 'out';
  readonly asset: string;
  readonly amount: Amount;
  /** The address of the other account or of the vault. Empty for every other kind, which has none. */
  readonly place: string;
  readonly movedAt: Date;
  /** What the venue kept on top of `amount`, in `asset`. */
  readonly accountFee?: Amount;
  /** What it added to the debt that the balances name (`owed`), or took off it, below zero, in the asset that is owed. */
  readonly debt?: Amount;
  /** Of what was lent or borrowed (`lending`, `loan`): what of `amount` is interest. The rest stayed theirs, or was owed before as after. */
  readonly interest?: Amount;
}

/** A coin that can stand behind a loan. */
export interface UserVenueLoanCoin {
  readonly asset: string;
  /** What of it no order and no loan holds. */
  readonly free: Amount;
  /** What of it stands behind the loan now. */
  readonly pledged: Amount;
  /** The price the loan is counted at. Null: it isn't known right now. */
  readonly price: Amount | null;
  /** How much more can be borrowed with all that is free of it put behind. Null: not known without a price or this year's rate. */
  readonly room: Amount | null;
  /** When the venue sells of it for the debt, it may pay so much less than its price, as a share of one. The most it can be. */
  readonly soldBelow: Amount;
  /** The venue sells of the coins once the debt is more than this share of their worth, each coin counted at its own. */
  readonly sellsAt: Amount;
}
export interface UserVenueLoan {
  readonly asset: string;
  readonly owed: Amount;
  /** What the loans of this account have cost so far, in `asset`. */
  readonly charged: Amount;
  /** How often something was borrowed, paid back or sold for it. Interest doesn't count. */
  readonly changes: number;
  /** A year's interest as a share of one: 0.05 is 5%. Null: not known, and then nothing is charged and nothing new is lent. */
  readonly yearly: Amount | null;
  /** The most that is lent, as a share of what stands behind it, and the least amount of one loan. */
  readonly most: Amount;
  readonly least: Amount;
  readonly coins: readonly UserVenueLoanCoin[];
  /**
   * When the venue sells of the coins behind it. `fall`: how far they have to fall together until then, as a share of one, and zero while it sells. `price`:
   * where that is, while a single coin stands behind it. Null inside: a price isn't known. Null: nothing is owed.
   */
  readonly sells: { readonly fall: Amount | null; readonly price: Amount | null } | null;
}

/**
 * One coin of an account that lends out at the venue or borrowed there. All of it is of one moment, because the venue tells what lies in an account and
 * what it lends and owes in two answers: theirs is `total` and `lentOut` less `owed`.
 */
export interface UserVenueLentCoin {
  readonly asset: string;
  /** What lies in the account. What was borrowed lies in it, and what is lent out doesn't. */
  readonly total: Amount;
  /** What is lent out, and what is owed, each with its interest until now. */
  readonly lentOut: Amount;
  readonly owed: Amount;
  /** What of the two is interest that no move has told yet: below zero where the debt costs more than the lending brings. */
  readonly interest: Amount;
}

export function venueDepositRef(chainId: number, txHash: string, logIndex: number): string {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`deposit chain id must be a positive integer, got ${chainId}`);
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error(`deposit tx hash must be 0x and 64 hex, got ${JSON.stringify(txHash)}`);
  if (!Number.isSafeInteger(logIndex) || logIndex < 0) throw new Error(`deposit log index must be a whole number, got ${logIndex}`);
  return `${chainId}:${txHash.toLowerCase()}:${logIndex}`;
}

export interface UserVenueAgent {
  readonly address: string;
  readonly name: string;
  readonly validUntil: Date | null;
}

export interface UserVenueSubAccount {
  readonly subAccount: string;
  readonly name: string;
}

/** What the venue asks of an owner before it opens a sub-account for them. */
export interface UserVenueSubAccountOpening {
  /** The volume the owner has to have traded there first, in US dollars, and what the venue counts for them. Null: it asks for none. */
  readonly volumeRule: { readonly neededVolume: Amount; readonly tradedVolume: Amount } | null;
}

export interface UserVenueTransfer {
  readonly nonce: string;
  readonly subAccount: string;
  readonly direction: SubAccountTransferIntent['direction'];
  readonly asset: string;
  readonly amount: Amount;
  readonly status: 'done';
  readonly settledAt: Date;
}

export interface UserVenueMarginChange {
  readonly nonce: string;
  readonly symbol: string;
  readonly direction: UpdateIsolatedMarginIntent['direction'];
  readonly amount: Amount;
  readonly appliedAt: Date;
}

export interface AsOf<T> {
  readonly venueId: string;
  /** Which account was read, where another one can come to stand behind the same address. Answers about two of them are never added up. */
  readonly account?: string;
  readonly value: T;
  readonly asOf: Date;
  readonly reportedAt?: Date | null;
}

export interface UserVenueListing {
  readonly kind: 'venue' | 'hip3' | 'ostium';
  readonly name: string;
}

export interface UserVenueFeed {
  readonly state: 'live' | 'stale';
  readonly lastOracleUpdateAt: Date;
  readonly staleRule: MaybeKnown<string>;
}

export interface UserVenueSession {
  readonly state: 'open' | 'off_hours' | 'closed';
  readonly homeMarket: string;
  readonly offHoursMode: MaybeKnown<string>;
  readonly offHoursBand: MaybeKnown<string>;
  readonly offHoursMaxLeverageBps: number | null;
  readonly reopensAt: Date | null;
  readonly offHoursRule: MaybeKnown<string>;
  /** Present when the session is worked out from hours the market's operator publishes, and not reported live by the venue. */
  readonly schedule?: {
    readonly publishedBy: string;
    readonly covers: 'stocks' | 'indices' | 'commodities' | 'currencies';
    /** The home exchange's last close, where the market's change counts from it: 4 PM in New York for a US stock, holidays and half days counted. */
    readonly lastCloseAt?: Date;
  };
  /** The weekend or holiday that runs now, or the next one: a day or longer without an outside price. Null when it isn't published. */
  readonly longClose?: {
    readonly closesAt: Date;
    readonly reopensAt: Date | null;
    /** How far the price may move from the last outside price in that time, and how often that band may itself move each way. */
    readonly bandBps: number;
    readonly bandMoves: number;
  } | null;
}

export interface UserVenueMarginAccountRule {
  readonly name: string;
  readonly collateralAsset: string;
  readonly marginMode: VenueMarginMode;
}

export interface UserVenueMarketMargin extends UserVenueMarginAccountRule {
  readonly symbol: string;
  readonly free: Amount;
  readonly locked: Amount;
  readonly total: Amount;
}

export interface UserVenueMarginTier {
  readonly fromNotional: Amount;
  readonly maxLeverageBps: number;
  readonly maintenanceRate: Amount;
  readonly maintenanceDeduction?: Amount;
}

export interface UserVenueCollateral {
  readonly asset: string;
  readonly haircut: MaybeKnown<Amount>;
}

export interface UserVenuePriceBand {
  readonly widthBps: Amount;
  readonly usualWidthBps: Amount;
  readonly bandReference: Amount;
  readonly bandLow: Amount;
  readonly bandHigh: Amount;
  readonly widened: boolean;
  readonly reason: string | null;
}

export interface UserVenueOpenInterest {
  readonly size: Amount;
  readonly capSize: Amount | null;
  /** External: Hyperliquid's HIP-3 deployers cap the notional of a market's open interest, not its size. Absent: the market has no such cap. */
  readonly capNotional?: MaybeKnown<Amount>;
}

export interface UserVenueLongShort {
  readonly longAccounts: number;
  readonly shortAccounts: number;
}

export interface UserVenueMarketEvent {
  readonly kind: 'deployer_halt' | 'split';
  readonly eventAt: Date;
  readonly settlementPrice: Amount;
  readonly reopenedAt: Date | null;
  readonly splitRatio: string | null;
}

export interface UserVenueSettlement {
  readonly symbol: string;
  readonly kind: UserVenueMarketEvent['kind'];
  readonly side: 'long' | 'short' | null;
  readonly size: Amount;
  readonly price: Amount;
  readonly realisedPnl: Amount;
  readonly cancelledOrders: readonly (string | null)[];
  readonly settledAt: Date;
}

export interface UserVenueFunding {
  readonly rate: Amount;
  readonly intervalSeconds: number;
  readonly nextFundingAt: Date;
  readonly inputs?: MaybeKnown<UserVenueFundingInputs>;
}

/** `unread`: the venue's answer about funding could not be read, so nobody may say the venue publishes none. */
export type UserVenueFundingRead =
  { readonly known: true; readonly value: UserVenueFunding } | { readonly known: false; readonly unread?: true };

export interface UserVenueFundingInputs {
  readonly premium: Amount;
  readonly interestRate: Amount;
  readonly rateCap: Amount;
  readonly markPrice: Amount;
  readonly indexPrice: Amount;
  readonly rule: MaybeKnown<string>;
}

export interface UserVenueFundingPayment {
  readonly paymentId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly markPrice: Amount | null;
  readonly rate: Amount;
  readonly amount: Amount;
  readonly asset: string;
  readonly periodAt: Date;
  /** Number of hourly funding settlements summed into this UTC-day row (`1..24`). Absent on a row of one hour that stands at its own hour. */
  readonly samples?: number;
}

export interface VenuePriceSample {
  readonly sampledAt: Date;
  readonly price: Amount;
}

/**
 * What a market charges of the account's own rate for its kind (`VenueAccountFees`, or a tier): a fee is `feeTimes` that rate, and a
 * rebate, a rate below zero, is `rebateTimes` it. Use `marketFeeRate`.
 */
export interface UserVenueFeeTerms {
  readonly feeTimes: Amount;
  readonly rebateTimes: Amount;
}

export interface UserVenueMarket {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly marginBalance: string | null;
  readonly orderTypes: readonly VenueOrderType[];
  readonly timeInForce: readonly VenueTimeInForce[];
  readonly marginModes: readonly VenueMarginMode[];
  readonly maxLeverageBps: number | null;
  readonly tickSize: Amount;
  /**
   * External: The most significant figures the venue takes in a price that is not a whole number, so the step coarsens as the
   * price grows (Hyperliquid: 5, so BTC at 54,731 steps by 1, not by its tick of 0.1). Absent or null: no such cap.
   */
  readonly priceSignificantFigures?: number | null;
  readonly lotSize: Amount;
  readonly makerFeeBps: MaybeKnown<Amount>;
  readonly takerFeeBps: MaybeKnown<Amount>;
  /** Absent or not known: the account's rate doesn't say what this market charges, so its fee is not known from it. */
  readonly feeTerms?: MaybeKnown<UserVenueFeeTerms>;
  readonly status: UserVenueMarketStatus | null;
  readonly maxOrderQty: Amount | null;
  readonly maxOrderNotional: Amount | null;
  readonly minOrderNotional: Amount | null;
  readonly priceBandBps: Amount | null;
  readonly priceBand?: MaybeKnown<UserVenuePriceBand>;
  readonly maxOpenOrders: number | null;
  readonly attachedExits?: boolean;
  readonly builderFeeCapBps: MaybeKnown<Amount>;
  readonly listedBy: MaybeKnown<UserVenueListing>;
  readonly oracleRule: MaybeKnown<string>;
  readonly markRule: MaybeKnown<string>;
  readonly tradingHours: MaybeKnown<string>;
  readonly feed: MaybeKnown<UserVenueFeed>;
  readonly session: MaybeKnown<UserVenueSession>;
  readonly marginAccount: MaybeKnown<UserVenueMarginAccountRule>;
  readonly openInterest: MaybeKnown<UserVenueOpenInterest>;
  readonly longShort?: MaybeKnown<UserVenueLongShort>;
  readonly lastEvent: MaybeKnown<UserVenueMarketEvent>;
  readonly contractSize: MaybeKnown<Amount>;
  readonly mark: MaybeKnown<Amount>;
  readonly funding: UserVenueFundingRead;
  readonly triggerSources?: readonly VenueTriggerSource[];
  readonly index?: MaybeKnown<Amount>;

  readonly selfTrade?: MaybeKnown<VenueSelfTradeMode>;

  readonly marginTiers?: MaybeKnown<readonly UserVenueMarginTier[]>;
  readonly maintenanceMarginRate?: MaybeKnown<Amount>;
  readonly collateral?: MaybeKnown<readonly UserVenueCollateral[]>;
  readonly openingWindowEndsAt?: Date | null;
  readonly zone?: 'higher_risk' | null;
  readonly zoneOrderCap?: Amount | null;
  readonly assetClass?: 'crypto' | 'equity' | null;
}

export interface VenueFundingRow {
  readonly fundingAt: Date;
  readonly rate: Amount;
  readonly premium?: Amount | null;
}

export interface VenueBestPrices {
  readonly symbol: string;
  readonly bid: Amount | null;
  readonly ask: Amount | null;
}

export interface VenuePerpetualPrice {
  readonly symbol: string;
  readonly markPrice: Amount;
  readonly indexPrice?: Amount;
  readonly openPrice?: Amount;
  readonly baseVolume?: Amount;
  readonly volume?: Amount;
  /** Its live prices are away, and these are the last ones: when they came. Left out while they come in. */
  readonly pricesOf?: Date;
}

export interface VenueSpotDay {
  readonly symbol: string;
  readonly openPrice?: Amount;
  readonly highPrice?: Amount;
  readonly lowPrice?: Amount;
  readonly baseVolume?: Amount;
  readonly volume?: Amount;
}

export type UserVenueMarketStatus = 'trading' | 'limit_only' | 'halted' | 'cancel_only' | 'delisted';

export interface VenueBookLevel {
  readonly price: Amount;
  readonly amount: Amount;
}

/** How many leading figures of a price a wide book keeps. Fewer figures are wider steps, and the same number of levels reaches further. */
export const VENUE_BOOK_FIGURES = [2, 3, 4] as const;
export type VenueBookFigures = (typeof VENUE_BOOK_FIGURES)[number];

export interface VenueBookListener {
  readonly onBook: (book: AsOf<VenueBook>) => void;
  readonly onRefusal: (refusal: VenueRefusal) => void;
}

export interface VenueTradesListener {
  readonly onTrades: (prints: readonly VenuePrint[]) => void;
  readonly onRefusal: (refusal: VenueRefusal) => void;
}

export interface VenueMarksUpdate {
  readonly whole: boolean;
  readonly marks: readonly { readonly symbol: string; readonly mark: Amount }[];
}

export interface VenueMarksListener {
  readonly onMarks: (update: AsOf<VenueMarksUpdate>) => void;
  readonly onRefusal: (refusal: VenueRefusal) => void;
}

export interface VenueBook {
  readonly symbol: string;
  readonly bids: readonly VenueBookLevel[];
  readonly asks: readonly VenueBookLevel[];
  readonly sequence?: number;
}

export interface VenuePrint {
  readonly tradeId: string;
  readonly symbol: string;
  readonly price: Amount;
  readonly amount: Amount;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: Date;
}

/** A coin's own market right now: the best of its book, and its newest trade. */
export interface VenueSpotNow extends VenueBestPrices {
  readonly newest: VenuePrint | null;
}

export const VENUE_CANDLE_INTERVALS = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1_800,
  '1h': 3_600,
  '2h': 7_200,
  '4h': 14_400,
  '6h': 21_600,
  '12h': 43_200,
  '1d': 86_400,
  '1w': 604_800,
} as const;
export type VenueCandleInterval = keyof typeof VENUE_CANDLE_INTERVALS;

export interface VenueCandleQuery {
  readonly limit: number;
  readonly since?: Date;
  readonly openBefore?: Date;
  /** What the venue knows right now is enough: `reportedAt` says until when, and it may be a while ago. */
  readonly soFar?: boolean;
}

export interface VenueCandle {
  readonly openAt: Date;
  readonly openPrice: Amount;
  readonly highPrice: Amount;
  readonly lowPrice: Amount;
  readonly closePrice: Amount;
  readonly baseVolume: Amount;
}

/** One market's candles for looking back. Each list is one text, its figures with a space between, oldest first: twenty markets are one small answer. */
export interface VenuePastPrices {
  readonly symbol: string;
  /** When its oldest candle opened. */
  readonly openAt: Date;
  /** How many candle lengths after `openAt` each one opened. A time in which nobody traded has none. */
  readonly at: string;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
}

/** How the contracts open in one market changed since a moment, as the exchange's own notes have it. */
export interface VenueOpenInterestChange {
  readonly symbol: string;
  /** What it really counts from: later than asked for where nothing older was noted. */
  readonly since: Date;
  /** 0.0125 is 1.25% more contracts than then, to a ten-thousandth of a percent and rounded towards zero. */
  readonly change: Amount;
  /** The mark price at that moment. */
  readonly markPrice: Amount;
}

export interface VenueAssetAmount {
  readonly asset: string;
  readonly amount: Amount;
}

export interface VenuePreviewFill {
  readonly amount: Amount;
  readonly averagePrice: Amount | null;
}

export interface VenueFeeRates {
  readonly makerFeeBps: MaybeKnown<Amount>;
  readonly takerFeeBps: MaybeKnown<Amount>;
}

export interface VenueFeeTier {
  readonly name: string;
  readonly fromVolume: Amount;
  readonly spot: VenueFeeRates;
  readonly perpetual: VenueFeeRates;
}

export interface VenueFeeTiers {
  readonly tiers: readonly VenueFeeTier[] | null;
  readonly volumeAsset: string;
  readonly volumeDays: number;
}

export interface VenueAccountFees {
  readonly tierName: string | null;
  readonly volume: MaybeKnown<Amount>;
  readonly spot: VenueFeeRates;
  readonly perpetual: VenueFeeRates;
  readonly tierUpdatedAt: Date | null;
  readonly stakingDiscount?: VenueStakingDiscount | null;
}

export interface VenueOtherFee {
  readonly kind: 'settlement' | 'liquidation' | 'other';
  readonly name: string;
  readonly symbol: string | null;
  readonly feeBps: Amount;
  readonly rule: string;
}

export interface VenueFeeStatus {
  readonly schedule: VenueFeeTiers;
  readonly account: VenueAccountFees | null;
  readonly otherFees?: readonly VenueOtherFee[] | null;
  readonly ratesByTier?: boolean;
}

export interface VenueOrderPreview {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly lock: VenueAssetAmount;
  readonly role: 'maker' | 'taker';
  readonly venueFee: MaybeKnown<VenueAssetAmount>;
  readonly builderFee: MaybeKnown<VenueAssetAmount>;
  readonly rates?: VenueFeeRates;
  readonly fill: MaybeKnown<VenuePreviewFill>;
  readonly refusal?: VenueRefusal | null;
  /**
   * External: Set for an entry that waits for its trigger: every other figure here is what the order would cost and lock at its own
   * price when it fires, and `holds` is what the venue sets aside for it until then, not known where the venue doesn't say.
   */
  readonly atTrigger?: { readonly holds: MaybeKnown<Amount> };
  readonly perpetual: {
    readonly leverageBps: number;
    readonly marginMode: VenueMarginMode;
    readonly initialMargin: MaybeKnown<Amount>;
    readonly liquidationPrice: LiquidationPrice;
    readonly riskTier?: {
      readonly current: number | null;
      readonly projected: number;
      readonly maxLeverageBps: number;
      readonly maintenanceRate: Amount;
      readonly confirmRequired: boolean;
    } | null;
  } | null;
}

export interface VenueDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly kind: 'internal' | 'external-cex' | 'external-dex' | 'amm' | 'otc' | 'fx-bridge';
  readonly sequencedDepth: boolean;
}

export interface UserVenueDescriptor extends VenueDescriptor {
  readonly proofLevel: 'simulator' | 'partner-sandbox' | 'live';
  /** Play money at the real market's prices: every balance and order here is practice, never money a person can lose or take out. */
  readonly practice?: true;
  /**
   * External: This venue itself shows every account to anybody who knows its wallet address (Hyperliquid's `info` endpoint takes any
   * `user`). On a venue that doesn't say so, an account is shown only to the person whose wallet it is.
   */
  readonly publicAccounts?: true;
  readonly figureStaleAfterMs?: number;
  readonly agentValidityMaxMs?: number;
  readonly namedAgentsOnMain?: number;
  readonly agentPermissionReach?: AgentPermissionReach;
  /**
   * External: The volume in US dollars, as a decimal string, that this venue wants an owner to have traded there before it opens a
   * sub-account for them. A venue that declares none asks for none. What it counts for one owner: `subAccountOpening`.
   */
  readonly subAccountVolume?: string;
  readonly ordersPerAction?: number;
  /**
   * External: The venue takes an entry and its take profit and stop loss as one signed action and holds the exits itself
   * (Hyperliquid: `grouping: 'normalTpsl'`, "TP/SL associated with a parent order"). Read through `takesExitsWithEntry`.
   */
  readonly exitsWithEntry?: boolean;
  /** An entry may carry several take profits, each for a part of it. Read through `takesSeveralTargets`. */
  readonly severalTargets?: true;
  /** Everything that closes one entry (`parentClientOrderKey`, `closesEntryKey`) closes together at most what that entry filled. */
  readonly countsExitsByEntry?: true;
  /** Accepts a signed protectEachFill group. Older groups still wait for the entire entry. */
  readonly protectsEachFill?: true;
  /**
   * External: The venue holds an order that opens or grows a perpetual position once its mark price reaches a trigger (Hyperliquid:
   * "Stop Market", "Stop Limit", "Take Market" and "Take Limit" orders, `t.trigger` with `r: false`). Read through `takesTriggerEntry`.
   */
  readonly entersOnTrigger?: boolean;
  readonly amendsInPlace?: boolean;
  readonly replacesCarryBuilderFee?: boolean;
  readonly movesTriggersInPlace?: boolean;
  /** External: The venue itself holds a stop that follows the price (`trigger.trail`). Read through `trailsStops`. */
  readonly trailsStops?: true;
  /**
   * External: such a stop goes out alone, without a client id and without our fee (Hyperliquid's `trailingStop` action). The venue names it by its
   * own number only, and after a lost answer it is found by what it is (`trailingStopPlaced`).
   */
  readonly trailsStopsUnnamed?: true;
  /**
   * External: an entry carries one stop and one target, both for all of it, and the stop ends once that target has filled (Hyperliquid's `normalTpsl`).
   * So an entry with several targets goes out as one entry for each, with a stop of its own: the exchange holds all of it, whatever happens to us.
   */
  readonly targetsByPart?: true;
  readonly replacedOrdersPostOnly?: boolean;
  readonly cancelsPerAction?: number;
  readonly scheduledCancel?: { readonly minLeadMs: number; readonly firesPerDay?: number };
  readonly positionModes?: readonly VenuePositionMode[];
  readonly positionMoves?: boolean;
  /**
   * External: Who signs this venue's trading actions (orders, cancels, changes, leverage): `owner_wallet` when the owner's wallet
   * signs them on the network it is on; `session_key` when their EIP-712 domain names a chain no wallet signs on
   * (Hyperliquid's L1 actions name chain 1337), so they are signed by an agent key the owner approved once (the trading
   * session, svc-trade src/venue/session-key.ts). A venue that declares none is read as `owner_wallet` (`tradesSignedByOf`).
   */
  readonly tradesSignedBy?: VenueTradeSigner;
  /**
   * External: That this venue also takes one order that only closes with the signature of the owner's wallet itself, in a domain a wallet signs in. So
   * somebody whose keys have all ended, as in a frozen account, still closes a trade without giving a new one. A venue that declares none needs a key.
   */
  readonly ownerSignsCloses?: true;
  /**
   * External: Whether this venue takes an expiry inside the signed bytes of an order action, so it refuses one that arrives late
   * (Hyperliquid: `expiresAfter` on L1 actions). A venue that declares none may still apply late bytes until its nonce window ends.
   */
  readonly signsExpiry?: boolean;
  /**
   * External: That this venue holds a reduce-only order to reducing, and what it does with one larger than the position: `rejects`
   * the order, or `caps` it at the position. A venue that declares none is not trusted with a close during an unanswered order.
   */
  readonly reduceOnly?: { readonly oversized: 'rejects' | 'caps' };
  readonly withdrawalAssets?: Readonly<Record<string, string>>;
  /**
   * External: The venue's own name for an asset a `sub_account_transfer` moves, where it names it apart from what the caller counts
   * in (Hyperliquid moves only its perpetual account's USDC between a main account and a sub-account, `USDC-PERP`). A venue that declares none takes the caller's asset as it is (`subAccountTransferAssetOf`).
   */
  readonly subAccountTransferAssets?: Readonly<Record<string, string>>;
  readonly withdrawalChainId?: number;
  /** Every network and token a withdrawal can arrive as, so a wallet that received one counts it. */
  readonly withdrawalNetworks?: readonly UserVenueWithdrawalNetwork[];
  readonly withdrawalDecimals?: number;
}

export function withdrawalChainOf(venue: Pick<UserVenueDescriptor, 'withdrawalChainId'>): number | null {
  const id = venue.withdrawalChainId;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export type VenueTradeSigner = 'owner_wallet' | 'session_key';

export function tradesSignedByOf(venue: Pick<UserVenueDescriptor, 'tradesSignedBy'>): VenueTradeSigner {
  return venue.tradesSignedBy === 'session_key' ? 'session_key' : 'owner_wallet';
}

export function withdrawalAssetOf(venue: Pick<UserVenueDescriptor, 'withdrawalAssets'>, asset: string): VenueAsset<'withdrawal'> {
  return venueAssetOf<'withdrawal'>(venue.withdrawalAssets, asset);
}

export function subAccountTransferAssetOf(
  venue: Pick<UserVenueDescriptor, 'subAccountTransferAssets'>,
  asset: string,
): VenueAsset<'sub_account_transfer'> {
  return venueAssetOf<'sub_account_transfer'>(venue.subAccountTransferAssets, asset);
}

export type VenueAsset<Move extends string> = string & { readonly venueAssetFor: Move };

function venueAssetOf<Move extends string>(map: Readonly<Record<string, string>> | undefined, asset: string): VenueAsset<Move> {
  const mapped = map && Object.hasOwn(map, asset) ? map[asset] : undefined;
  const named = typeof mapped === 'string' && mapped.trim() !== '' ? mapped : asset;
  if (!namesAsset<Move>(named)) throw new RangeError('a venue move must name an asset');
  return named;
}

function namesAsset<Move extends string>(asset: string): asset is VenueAsset<Move> {
  return asset.trim() !== '';
}

export type VenuePositionMode = 'one_way' | 'hedge';
const VENUE_POSITION_MODES: readonly VenuePositionMode[] = ['one_way', 'hedge'];

export function positionModesOf(venue: UserVenueDescriptor): readonly VenuePositionMode[] {
  return venue.positionModes && venue.positionModes.length > 0 ? venue.positionModes : ['one_way'];
}

export interface SignedScheduledCancels {
  readonly unanswered: boolean;
  readonly accepted: readonly { readonly preparedAt: Date; readonly cancelsAt: Date | null }[];
}

export function signedScheduledCancelsOf(
  sent: readonly { readonly preparedAt: Date; readonly intent: ScheduleCancelIntent; readonly outcome: VenueSubmitOutcome | null }[],
): SignedScheduledCancels {
  let unanswered = false;
  const accepted: { preparedAt: Date; cancelsAt: Date | null }[] = [];
  for (const { preparedAt, intent, outcome } of sent) {
    if (!outcome?.definite) {
      unanswered = true;
      continue;
    }
    unanswered = false;
    if (outcome.accepted) accepted.push({ preparedAt, cancelsAt: intent.time === null ? null : new Date(intent.time) });
  }
  return { unanswered, accepted };
}

export interface UserVenueScheduledCancel {
  readonly cancelsAt: Date | null;
  readonly lastFired: { readonly firedAt: Date; readonly canceled: number } | null;
}

export function cancelsTakenTogether(venue: Pick<UserVenueDescriptor, 'cancelsPerAction'>): number {
  const n = venue.cancelsPerAction;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function ordersTakenTogether(venue: Pick<UserVenueDescriptor, 'ordersPerAction'>): number {
  const n = venue.ordersPerAction;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 1 ? n : 1;
}

export type AgentPermissionReach = 'own_account_only' | 'owner_accounts';

export function agentPermissionReach(venue: UserVenueDescriptor): AgentPermissionReach {
  return venue.agentPermissionReach === 'own_account_only' ? 'own_account_only' : 'owner_accounts';
}

export function isTestVenue(venue: UserVenueDescriptor): boolean {
  return venue.proofLevel !== 'live';
}

export interface UserVenue {
  readonly venue: UserVenueDescriptor;

  markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>>;

  book(symbol: string, depth: number): Promise<AsOf<VenueBook>>;

  watchBook?(symbol: string, depth: number, listener: VenueBookListener): () => void;

  /** What rests far from the price, joined by the venue in wide steps. A look at the market, and not the prices an order would meet. */
  wideBook?(symbol: string, figures: VenueBookFigures): Promise<AsOf<VenueBook>>;

  preview(account: UserVenueAccount, intent: PlaceUserOrderIntent): Promise<AsOf<VenueOrderPreview>>;

  bestPrices?(symbol: string): Promise<AsOf<VenueBestPrices>>;

  perpetualPrices?(): Promise<AsOf<readonly VenuePerpetualPrice[]>>;

  spotDays?(): Promise<AsOf<readonly VenueSpotDay[]>>;

  /** `bestPrices` and the newest of `trades`, of every coin in one answer. */
  spotNow?(): Promise<AsOf<readonly VenueSpotNow[]>>;

  fundingHistory?(symbol: string, since: Date): Promise<AsOf<readonly VenueFundingRow[]>>;

  priceHistory?(
    symbol: string,
    kind: 'mark' | 'index',
    since: Date,
  ): Promise<
    AsOf<{ readonly known: true; readonly value: readonly VenuePriceSample[] } | { readonly known: false; readonly reason: string }>
  >;

  trades?(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>>;

  watchTrades?(symbol: string, listener: VenueTradesListener): () => void;

  watchMarks?(listener: VenueMarksListener): () => void;

  candles?(symbol: string, interval: VenueCandleInterval, query: number | VenueCandleQuery): Promise<AsOf<readonly VenueCandle[]>>;

  /** The newest `limit` candles of each market in one answer. One that can't be read right now, or not soon, is left out: the others don't wait for it. */
  pastPrices?(symbols: readonly string[], interval: VenueCandleInterval, limit: number): Promise<AsOf<readonly VenuePastPrices[]>>;

  /** Of every market over the last `hours`. One that can't be told is left out: it wasn't noted then, or its prices are away now. */
  openInterestChanges?(hours: number): Promise<AsOf<readonly VenueOpenInterestChange[]>>;

  prepare(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent, landBy?: Date): Promise<PreparedVenueAction>;

  submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome>;

  balances(account: UserVenueAccount): Promise<AsOf<readonly UserVenueBalance[]>>;
  /** A look that costs less than `balances`, for a job that only has to know whether something moved. */
  balanceGlance?(account: UserVenueAccount): Promise<AsOf<UserVenueBalanceGlance>>;
  openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>>;
  /**
   * The stop that follows the price and was placed in this time, where the venue gives it no name of ours (`trailsStopsUnnamed`). One that still waits
   * goes before one that ended. Null: the venue has none like it.
   */
  trailingStopPlaced?(
    account: UserVenueAccount,
    stop: TrailingStopAsked,
    times: { readonly since: Date; readonly until: Date },
  ): Promise<AsOf<UserVenueOrder | null>>;
  orderByClientId(account: UserVenueAccount, venueClientOrderId: string): Promise<AsOf<UserVenueOrder | null>>;
  /** `past`: with the trades that came along when a public account was copied (`COPIED`). Only what a person reads asks for them. */
  fills(
    account: UserVenueAccount,
    since: Date,
    past?: boolean,
    opts?: { readonly fresh?: boolean },
  ): Promise<AsOf<readonly UserVenueFill[]>>;
  /** On fresh practice reads, the revision changes with any booking, even a round trip between two flat reads. */
  positions(
    account: UserVenueAccount,
    opts?: { readonly fresh?: boolean },
  ): Promise<AsOf<readonly UserVenuePosition[]> & { readonly practiceRevision?: number }>;
  withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>>;
  /** `account` also reads the routes open to that account now (`fast`). */
  withdrawalTerms?(asset: string, account?: UserVenueAccount): Promise<AsOf<UserVenueWithdrawalTerms>>;
  depositRoutes?(): Promise<AsOf<readonly UserVenueAssetRoute[]>>;
  /**
   * External: The account's orders in every state, newest placed first, as the venue keeps them (J-cex-spot-06 #1): open, filled,
   * partly filled and cancelled. A venue keeps a bounded history (Hyperliquid: its 2000 most recent orders). Optional: a
   * venue that publishes no order history leaves it out, and the door refuses the read `not_offered`.
   */
  orderHistory?(account: UserVenueAccount, opts?: { readonly fresh?: boolean }): Promise<AsOf<readonly UserVenueOrderRecord[]>>;
  /** Left out by a venue that carries out no order over time. */
  ordersOverTime?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderOverTime[]>>;
  deposits?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>>;
  /** `past`: as for `fills`, with what came and left there before the account was copied. So for the next two. */
  arrivals?(account: UserVenueAccount, past?: boolean): Promise<AsOf<readonly UserVenueArrival[]>>;
  departures?(account: UserVenueAccount, past?: boolean): Promise<AsOf<readonly UserVenueDeparture[]>>;
  /** What `arrivals` and `departures` leave out: moves to and from sub-accounts and vaults. */
  ownMoves?(account: UserVenueAccount, past?: boolean): Promise<AsOf<readonly UserVenueOwnMove[]>>;
  marketMargin?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueMarketMargin>>;
  settlements?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueSettlement[]>>;
  /** `past`: as with `fills`. */
  fundingPayments?(account: UserVenueAccount, since: Date, past?: boolean): Promise<AsOf<readonly UserVenueFundingPayment[]>>;

  scheduledCancel?(account: UserVenueAccount, signed?: SignedScheduledCancels): Promise<AsOf<UserVenueScheduledCancel>>;
  feeStatus?(account: UserVenueAccount | null): Promise<AsOf<VenueFeeStatus>>;
  builderFeeApproval(account: UserVenueAccount, builder: string): Promise<AsOf<Amount>>;
  referral?(account: UserVenueAccount): Promise<AsOf<UserVenueReferral>>;
  builderTotals?(builder: string): Promise<AsOf<MaybeKnown<VenueBuilderTotals>>>;
  builderClaims?(builder: string): Promise<AsOf<readonly UserVenueBuilderClaim[]>>;
  builderAccountMode?(builder: string): Promise<AsOf<VenueBuilderAccountMode>>;
  /** `now`: asked of the venue itself, never answered from what was read before. */
  agents(account: UserVenueAccount, now?: boolean): Promise<AsOf<readonly UserVenueAgent[]>>;
  leverage(account: UserVenueAccount, symbol: string, opts?: { readonly fresh?: boolean }): Promise<AsOf<UserVenueLeverage | null>>;

  leverageChange?(
    account: UserVenueAccount,
    symbol: string,
    leverageBps: number,
    marginMode: VenueMarginMode,
  ): Promise<AsOf<UserVenueLeverageChange>>;

  isolatedMargin?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueIsolatedMargin>>;
  marginChange?(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueMarginChange | null>>;
  accountSummary?(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary>>;
  accountHistory?(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>>;
  accountMode?(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>>;
  positionMode?(account: UserVenueAccount, symbol: string): Promise<AsOf<VenuePositionMode>>;
  vaults?(): Promise<AsOf<readonly UserVenueVault[]>>;
  vaultHoldings?(account: UserVenueAccount): Promise<AsOf<UserVenueVaultHoldings>>;
  /**
   * Every coin of an account that ever lent or borrowed here. Null: it never did, or its balances count both already. Where the two answers can't be brought
   * to one moment it is refused, and never told without one of them.
   */
  lentAndOwed?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueLentCoin[] | null>>;
  staking?(): Promise<AsOf<UserVenueStaking>>;
  stakingAccount?(account: UserVenueAccount): Promise<AsOf<UserVenueStakingAccount>>;

  liquidationStatus?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLiquidationStatus>>;
  liquidations?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>>;
  insuranceFund?(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>>;
  adlRules?(): Promise<AsOf<UserVenueAdlRules | null>>;
  deleverages?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueDeleverage[]>>;
  liquidationAlerts?(symbol: string | null, limit: number): Promise<AsOf<readonly VenueLiquidationAlert[]>>;

  /** What was read of a public account of the real exchange, and what this account is a copy of. */
  accountCopy?(account: UserVenueAccount): Promise<AsOf<UserVenueAccountCopy>>;
  /** Starts to read a public account and answers at once. Somebody who has never traded here gets the copy by itself, right behind it. */
  readForCopy?(account: UserVenueAccount, from: AccountCopyFrom): Promise<AsOf<UserVenueAccountCopy>>;
  /**
   * Reads a public account for somebody without an account here, and says how far it is when `from` is null. `visitor` is a name nobody can guess, and
   * whoever has it sees this reading. It waits behind everybody with an account, is never copied, and is forgotten after a quarter of an hour.
   */
  visitorReading?(visitor: string, from: AccountCopyFrom | null): Promise<AsOf<AccountReading | null>>;
  /** What the account of this reading did before. The first call asks the exchange, and the next ones say how far it is. Null: that reading is gone. */
  visitorBefore?(visitor: string, reading: string): Promise<AsOf<AccountBefore | null>>;
  /** Every finished trade of a public address, for whoever only looks. Null: nothing was asked for, or it is forgotten. */
  visitorTrades?(visitor: string, ask: AccountTradesAsk): Promise<AsOf<AccountTrades | null>>;
  accountBefore?(account: UserVenueAccount, reading: string): Promise<AsOf<AccountBefore | null>>;
  /** Books anybody may borrow. Empty: they are being picked, or none was found. */
  borrowedBooks?(): Promise<AsOf<readonly BorrowedBook[]>>;
  /** Puts what was read in the place of this account. The same reading is never copied twice. */
  copyAccount?(account: UserVenueAccount, wanted: AccountCopyWanted): Promise<AsOf<UserVenueAccountCopy>>;
  /** Takes the copy back: the account from before stands there again, as it was. */
  undoCopy?(account: UserVenueAccount, undo: AccountCopyUndo): Promise<AsOf<UserVenueAccountCopy>>;
  /** Nobody knows any more whose account the copy was made of. The copy stays. */
  forgetCopied?(account: UserVenueAccount, forget: AccountCopyForget): Promise<AsOf<UserVenueAccountCopy>>;

  /** Settled trading result across this owner's accounts, including prior runs. Excludes money transfers and imported history. */
  practiceEarnings?(account: UserVenueAccount, range: { since: Date; until: Date; asset: string }): Promise<AsOf<Amount>>;
  /** Checked again on the account being debited. Null when there is no reliable reading. */
  /** What somebody owes the venue on the coins they keep, and what they could still borrow. Absent: it lends nothing here. */
  loan?(account: UserVenueAccount): Promise<AsOf<UserVenueLoan>>;
  practiceWithdrawal?(
    account: UserVenueAccount,
    amount: Amount,
  ): Promise<AsOf<{ allowed: boolean; most?: Amount; why?: string | null } | null>>;
  /** The person's play-money accounts: the one that stands here, and those that are kept. */
  practiceRuns?(account: UserVenueAccount): Promise<AsOf<UserVenuePracticeRuns>>;
  /** Opens a fresh one with dollars of its own and keeps the one before. The same call twice opens one. */
  startRun?(account: UserVenueAccount, wanted: PracticeRunStart): Promise<AsOf<UserVenuePracticeRuns>>;
  /** Puts a kept one in its place again, as it was, and keeps the one that stood there. */
  addToRun?(account: UserVenueAccount, wanted: PracticeRunAdd): Promise<AsOf<UserVenuePracticeRuns>>;
  bringRunBack?(account: UserVenueAccount, wanted: PracticeRunBack): Promise<AsOf<UserVenuePracticeRuns>>;

  /** Built-in recorded ten-minute replay scenarios. */
  replayScenarios?(): Promise<AsOf<readonly ReplayScenarioSummary[]>>;
  /** One scenario's state at T0 with leading candles only — post-T0 prices stay hidden until replayRun. */
  replayScenario?(scope: string, scenarioId: string): Promise<AsOf<ReplayScenarioPublic | null>>;
  /** Builds a caller-scoped ten-minute replay from a public Hyperliquid address or borrowed book. */
  replayFromAddress?(scope: string, from: ReplayFrom): Promise<AsOf<ReplayAddressResult>>;
  /** Non-blocking start, poll, or cancel for a caller-scoped public replay lookup with live progress words. */
  replayLookup?(scope: string, req: ReplayLookupRequest): Promise<AsOf<ReplayLookupState | null>>;
  /** Non-blocking start, poll, or cancel for the signed-in person's own play account (or the public address a copy came from). */
  replayOwnAccount?(scope: string, account: UserVenueAccount, req: ReplayOwnLookupRequest): Promise<AsOf<ReplayLookupState | null>>;
  /** Runs two isolated in-memory practice engines over the exact same ten-minute market tape. */
  replayRun?(scope: string, request: ReplayRunRequest): Promise<AsOf<ReplayRunResult | null>>;
}

export interface UserVenueSubAccountReads {
  /** `wanted`: the address or the name of one the caller looks for. A list kept from before that lacks it is asked for again first. */
  subAccounts(account: UserVenueAccount, wanted?: string): Promise<AsOf<readonly UserVenueSubAccount[]>>;
  transfer(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueTransfer | null>>;
  subAccountOpening(account: UserVenueAccount): Promise<AsOf<UserVenueSubAccountOpening>>;
}

export function hasSubAccountReads(venue: UserVenue): venue is UserVenue & UserVenueSubAccountReads {
  const v = venue as Partial<UserVenueSubAccountReads>;
  return typeof v.subAccounts === 'function' && typeof v.transfer === 'function' && typeof v.subAccountOpening === 'function';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUSINESS_KEY_RE = /^[a-z][a-z0-9.-]*:.+$/;

/**
 * External: Map a business key to the venue's 128-bit client order id (`0x` + 32 hex,
 * Hyperliquid's `cloid` format), deterministically: the same key always gives
 * the same id, so a retried intent can only ever name the same venue order.
 *
 * Refuses a blank key, a bare UUID and a key without a `<kind>:` prefix. That
 * catches the obvious mistakes only: `order:${randomUUID()}` passes, because a
 * real key may hold a user's UUID. What makes a key a business key (AGENTS.md
 * floor 3) is that the caller derives it from the intent, and the caller's own
 * retry test proves it is stable.
 */
export function venueClientOrderId(venueId: string, clientOrderKey: string): string {
  const key = assertBusinessKey(venueId, clientOrderKey, 'client order key');
  const hex = bytesToHex(sha256(utf8ToBytes(`${venueId}\u0000${key}`))).slice(0, 32);
  return `0x${hex}`;
}

export function assertBusinessKey(venueId: string, key: unknown, label: string): string {
  const trimmed = typeof key === 'string' ? key.trim() : '';
  if (UUID_RE.test(trimmed) || !BUSINESS_KEY_RE.test(trimmed)) {
    throw new VenueRefusalError({
      venueId,
      code: 'invalid_client_order_key',
      detail: `${label} "${String(key)}" is not a business key (expected "<kind>:<owner>:<intent>", never a random id)`,
    });
  }
  return trimmed;
}

export const REFERRAL_CODE_RE = /^[A-Za-z0-9]{1,20}$/;

export function assertSignerMaySign(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent): void {
  const venueId = account.venueId;
  if (signer.role === 'owner' && signer.address.toLowerCase() !== account.owner.toLowerCase()) {
    throw new VenueRefusalError({
      venueId,
      code: 'signer_not_authorised',
      detail: `${signer.address.toLowerCase()} is not the owner of this account (${account.owner.toLowerCase()})`,
    });
  }
  if (signer.role === 'agent' && OWNER_ONLY_INTENTS.has(intent.kind)) {
    throw new VenueRefusalError({
      venueId,
      code: 'agent_not_permitted',
      detail: `an agent key cannot sign ${intent.kind}; only the account owner's wallet can`,
    });
  }
  if (account.subAccount !== null && MAIN_ACCOUNT_ONLY_INTENTS.has(intent.kind)) {
    throw new VenueRefusalError({
      venueId,
      code: 'not_offered',
      detail: `${intent.kind} is signed on the owner's main account, not on a sub-account`,
    });
  }
  if (intent.kind === 'sub_account_transfer') {
    if (intent.direction !== 'into_sub_account' && intent.direction !== 'out_of_sub_account') {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `transfer direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a transfer must be positive' });
    }
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
  if (intent.kind === 'borrow' || intent.kind === 'repay') {
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0)
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: `a ${intent.kind} must be positive` });
    if (intent.kind === 'borrow') {
      const { asset, amount } = intent.behind ?? {};
      if (typeof asset !== 'string' || typeof amount !== 'bigint' || compare(amount, ZERO) < 0)
        throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a loan names the coin behind it, and how much of it' });
    }
    if (intent.changes !== undefined && (!Number.isSafeInteger(intent.changes) || intent.changes < 0))
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'how often a loan changed is a whole number' });
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
  if (intent.kind === 'usd_send') {
    if (typeof intent.destination !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(intent.destination)) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a send names the address of the account it goes to' });
    }
    if (intent.destination.toLowerCase() === account.owner.toLowerCase()) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a send goes to another account, not this one' });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a send must be positive' });
    }
    assertBusinessKey(venueId, intent.sendKey, 'send key');
  }
  if (intent.kind === 'create_sub_account') assertBusinessKey(venueId, intent.subAccountKey, 'sub-account key');
  if (intent.kind === 'update_isolated_margin') {
    if (intent.direction !== 'add' && intent.direction !== 'remove') {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `margin direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a margin change must be positive' });
    }
    assertBusinessKey(venueId, intent.changeKey, 'change key');
  }
  if (intent.kind === 'set_referrer' && !REFERRAL_CODE_RE.test(intent.code)) {
    throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a referral code is 1 to 20 letters and digits' });
  }
  if (intent.kind === 'spot_perps_transfer') {
    if (intent.direction !== 'perps_to_spot' && intent.direction !== 'spot_to_perps') {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `transfer direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a transfer must be positive' });
    }
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
  if (intent.kind === 'staking_transfer' || intent.kind === 'staking_delegate') {
    const directions = intent.kind === 'staking_transfer' ? ['to_staking', 'to_spot'] : ['delegate', 'undelegate'];
    if (!directions.includes(intent.direction)) {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `${intent.kind} direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    if (intent.kind === 'staking_delegate' && (typeof intent.validator !== 'string' || intent.validator.trim() === '')) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a delegation names its validator' });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: `a ${intent.kind} must be positive` });
    }
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
  if (intent.kind === 'vault_transfer') {
    if (intent.direction !== 'deposit' && intent.direction !== 'withdraw') {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `vault transfer direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    if (typeof intent.vault !== 'string' || intent.vault.trim() === '') {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a vault transfer names its vault' });
    }
    if (typeof intent.amount !== 'bigint' || compare(intent.amount, ZERO) <= 0) {
      throw new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'a vault transfer must be positive' });
    }
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
  if (intent.kind === 'set_account_mode') {
    if (!VENUE_ACCOUNT_MODES.includes(intent.mode)) {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `account mode "${String(intent.mode)}" is not one the venue knows`,
      });
    }
    assertBusinessKey(venueId, intent.changeKey, 'change key');
  }
  if (intent.kind === 'set_position_mode') {
    if (!VENUE_POSITION_MODES.includes(intent.mode)) {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `position mode "${String(intent.mode)}" is not one the venue knows`,
      });
    }
    assertBusinessKey(venueId, intent.changeKey, 'change key');
  }
  if (intent.kind === 'move_position') {
    if (intent.direction !== 'into_sub_account' && intent.direction !== 'out_of_sub_account') {
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `move direction "${String(intent.direction)}" is not one the venue knows`,
      });
    }
    assertBusinessKey(venueId, intent.moveKey, 'move key');
  }
}

export function assertSignatureMatches(prepared: PreparedVenueAction, signature: VenueSignature): void {
  if (signature.digest.toLowerCase() !== prepared.digest.toLowerCase()) {
    throw new VenueRefusalError({
      venueId: prepared.venueId,
      code: 'signature_mismatch',
      detail: 'the signature is for a different payload than the one prepared',
    });
  }
  if (signature.signedBy.toLowerCase() !== prepared.signer.address.toLowerCase()) {
    throw new VenueRefusalError({
      venueId: prepared.venueId,
      code: 'signature_mismatch',
      detail: `signed by ${signature.signedBy.toLowerCase()}, prepared for ${prepared.signer.address.toLowerCase()}`,
    });
  }
}

export function refuseTestVenueOutsideTest(
  venue: UserVenueDescriptor,
  appEnv: string | null | undefined,
  betaPosture?: string | null,
): void {
  const beta = appEnv === 'staging' && betaPosture === 'test-networks';
  if (isTestVenue(venue) && appEnv !== 'dev' && appEnv !== 'test' && !beta) {
    throw new VenueRefusalError({
      venueId: venue.id,
      code: 'test_venue_outside_test',
      detail: `${venue.displayName} is a TEST venue and is refused outside APP_ENV dev or test and the beta posture (APP_ENV: ${appEnv ?? 'unset'})`,
    });
  }
}

/** The other way round: real money is only ever reached from APP_ENV prod, and never beside the beta posture. */
export function refuseRealVenueOutsideProd(
  venue: UserVenueDescriptor,
  appEnv: string | null | undefined,
  betaPosture?: string | null,
): void {
  if (isTestVenue(venue) || (appEnv === 'prod' && (betaPosture ?? '').trim() === '')) return;
  throw new VenueRefusalError({
    venueId: venue.id,
    code: 'real_money_locked',
    detail: `${venue.displayName} holds real money and is refused outside APP_ENV prod (APP_ENV: ${appEnv ?? 'unset'})`,
  });
}

/** The running practice exchange, distinct from any outside venue. */
export const PRACTICE_VENUE_ID = 'intafaced-practice';
