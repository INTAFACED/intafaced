import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { compare, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { VenueDescriptor } from './adapter.js';
import type { VenueOrderStatus, VenueOrderType } from './account.js';

/**
 * THE USER-SIGNED VENUE — orders the customer signs, on an account the customer owns.
 *
 * WHY THIS IS NOT `TradeAdapter`
 *
 * `TradeAdapter` (adapter.ts) is us acting as a broker: we hold a trade-only API
 * key and route OUR flow. At launch INTAFACED holds no customer money (OWNER
 * 226): the customer's funds sit in the customer's own account on the venue,
 * and every order, cancel, withdrawal and approval is signed by the customer's
 * wallet (or by an agent key the customer approved). We never hold a key that
 * can move the customer's funds, so the shape has to be different:
 *
 *   · **Prepare, sign, submit.** `prepare()` returns the exact payload the
 *     wallet will sign. Nothing is sent. The wallet signs it — or refuses —
 *     outside this interface, and `submit()` sends the signed bytes. Every
 *     check that must happen "before the wallet is asked" (step-up, the agent
 *     cap, a blank builder fee) runs on the `PreparedVenueAction`, between the
 *     two calls, and can refuse with nothing signed and nothing sent.
 *   · **The venue is the record.** Balances, locks, fills, fees, positions and
 *     withdrawals are read from the venue, each with the venue's as-of time.
 *     The ledger records only what is ours (the builder fee earned), against
 *     the venue's record of the fill (AGENTS.md floor 1; OWNER 237).
 *   · **An unknown answer stays unknown.** A submit that times out may have
 *     landed. It returns `{ definite: false }`, and the caller reads the order
 *     back by its client id — it never re-signs or re-sends a new intent.
 *
 * Our own order book becomes one more implementation of this interface
 * (OWNER 237: "every venue behind an adapter"); the TEST venue simulator and
 * the Hyperliquid testnet adapter are the first two.
 *
 * Types and pure functions only. No transport, no venue names, no keys.
 */

// WHO THE ACCOUNT IS, AND WHO SIGNS

/** The customer's own account on a venue. Identified by the wallet that owns it. */
export interface UserVenueAccount {
  readonly venueId: string;
  /** The owner wallet's address, lowercase. The venue keys the account by it. */
  readonly owner: string;
  /**
   * A venue sub-account under the owner, or `null` for the main account.
   * An agent gets its own sub-account so its exposure is separable (R5 §3.2).
   */
  readonly subAccount: string | null;
}

/**
 * Who signs an action.
 *
 * `owner` is the customer's wallet. `agent` is a key the owner approved on the
 * venue (`approve_agent`) to trade for it. An agent can never withdraw, approve
 * a builder fee, or approve or revoke an agent: those need the owner, and
 * `assertSignerMaySign` refuses them before the payload reaches any signer.
 */
export type VenueSignerRole = 'owner' | 'agent';

export interface VenueSigner {
  readonly role: VenueSignerRole;
  /** Lowercase address of the signing key. For an agent, the agent key's own address. */
  readonly address: string;
}

// INTENTS — what the customer asked for, before anything is signed

export type VenueTimeInForce = 'GTC' | 'IOC' | 'ALO';

/**
 * The price a venue trigger order is judged on: the venue's mark, or its last traded price. A source a market does not
 * list in `triggerSources` refuses `not_offered` at prepare. An index trigger is never a venue trigger here: where the
 * venue lists none, our engine judges it on the venue's published index (`UserVenueMarket.index`).
 */
export type VenueTriggerSource = 'mark' | 'last';
export const VENUE_TRIGGER_SOURCES: readonly VenueTriggerSource[] = ['mark', 'last'];

/**
 * A trigger order's trigger (Hyperliquid: an order's `trigger` with `tpsl`, read 2026-11-12): the order rests on the
 * venue, unseen by the book, until its source crosses `price`, then it is sent as the order it carries (a market order
 * at its worst price, or a limit at its price). A take profit fires when the price moves in the position's favour to
 * `price`, a stop loss when it moves against it; for a sell (closing a long) that is at or above, and at or below,
 * `price`; for a buy the other way round. A trigger order is always reduce-only: it closes, never opens or grows.
 */
export interface VenueTrigger {
  readonly price: Amount;
  readonly source: VenueTriggerSource;
  readonly role: 'take_profit' | 'stop_loss';
}

/**
 * What the venue does when a new order would trade against the same account's own resting order (J-cex-spot-03 #8):
 * cancel the resting one, cancel the new one, or cancel both. A venue applies its own rule; none is chosen per order.
 */
export type VenueSelfTradeMode = 'cancel_resting' | 'cancel_new' | 'cancel_both';

/**
 * Where a venue order came from, as the venue reports it (J-derivatives-04 #2): `user` for an order the account
 * placed directly, `stop` for a stop trigger order, `take_profit` for a take-profit trigger order, `liquidation` for
 * a liquidation order the venue placed on the account, `adl` for an auto-deleverage.
 */
export type VenueOrderOrigin = 'user' | 'stop' | 'take_profit' | 'liquidation' | 'adl';
export const VENUE_ORDER_ORIGINS: readonly VenueOrderOrigin[] = ['user', 'stop', 'take_profit', 'liquidation', 'adl'];

/** Where an order came from, using the venue's own `origin` first and falling back to its trigger role. */
export function orderOriginOf(order: Pick<UserVenueOrder, 'origin' | 'trigger'>): VenueOrderOrigin {
  if (order.origin) return order.origin;
  if (order.trigger) return order.trigger.role === 'take_profit' ? 'take_profit' : 'stop';
  return 'user';
}

/**
 * A venue order as the door shows it to its owner: its resolved origin and origin ref, the person's own label
 * (J-derivatives-04 #2) from `labels` (by lower-case venue client order id) where the venue carries none, and the type
 * the person placed it as from `types`: a venue may record a market order as the limit order it was sent as.
 * An order placed elsewhere keeps the venue's word. The door and the person's browser (which reads their own orders from
 * the venue itself) both show an order through this one function.
 */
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

export interface PlaceUserOrderIntent {
  readonly kind: 'place_order';
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  /** Base units, always positive. */
  readonly amount: Amount;
  /** Required on a limit. On a market order, the worst price accepted (the slippage limit). */
  readonly price: Amount;
  /** `ALO` is post-only. A market order is sent as `IOC` at its worst price. */
  readonly timeInForce: VenueTimeInForce;
  readonly reduceOnly: boolean;
  /**
   * Optional trader label on this order (J-derivatives-04 #2): up to 36 letters, digits and `. _ : -` with no spaces.
   * Stored with the prepared order by our door (and echoed by the TEST venue); a real venue that carries no label
   * ignores it and our door attaches it on read.
   */
  readonly label?: string | null;
  /**
   * Set on a trigger order: it rests on the venue until `trigger.source` crosses `trigger.price`, then is sent as this
   * order. Absent or `null`: an ordinary order, sent to the book at once.
   */
  readonly trigger?: VenueTrigger | null;
  /**
   * Set on a trigger order attached to an entry order (Hyperliquid's `normalTpsl` grouping): the entry's own
   * `clientOrderKey`. It arms on what the entry has filled and no more, and waits while the entry has filled nothing.
   */
  readonly parentClientOrderKey?: string | null;
  /**
   * The business key of this intent (AGENTS.md floor 3), e.g.
   * `order:<userId>:<deskSession>:<n>`. Never a random id: a retry of the same
   * intent must carry the same key, so the venue sees the same client order id
   * and places at most one order. `venueClientOrderId()` maps it to the venue's
   * own id format.
   */
  readonly clientOrderKey: string;
  /**
   * Our builder fee on this order, from the owner's published value, or
   * `null` for none. The app refuses `builder_fee_not_published` itself when
   * the owner value is blank (floor 8); `prepare` refuses
   * `builder_fee_not_approved` when the account approved less.
   */
  readonly builderFee: {
    readonly builder: string;
    /** Basis points of notional as a scaled decimal (`parseAmount('0.5')` is half a bp), the same scale as `maxFeeBps`, so the two compare directly. */
    readonly feeBps: Amount;
  } | null;
}

/**
 * Set a perpetual's leverage and margin mode for this account. A separate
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
   * Basis points of 1x: `100_000` is 10x. A venue that takes only whole
   * leverage (Hyperliquid) refuses a value that is not a multiple of `10_000`
   * as `not_offered` at prepare.
   */
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

/** An account's leverage setting on one perpetual market, as the venue records it. */
export interface UserVenueLeverage {
  readonly symbol: string;
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

/**
 * A change to one resting order in place (J-cex-spot-05 #2), named by the venue's own client id so an order placed from
 * any page or device can be changed: `amount` is the amount left after the change and `price` its price. Offered only on
 * a venue whose descriptor declares `amendsInPlace`; elsewhere the change is a `replace_order`, signed once. Stored under
 * the caller's business key (`amend:<owner>:<client id>:<amount>`).
 */
export interface AmendUserOrderIntent {
  readonly kind: 'amend_order';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly amount: Amount;
  readonly price: Amount;
}

/**
 * One resting order cancelled and a new one placed in its place, in one signed action (J-cex-spot-05 #2, #4): the venue
 * cancels `venueClientOrderId` first (its lock released once), then places `order` under its own client order key. The
 * venue answers both (`legs`: the cancel, then the order): a refused replacement leaves the original cancelled, and it is
 * never said to be safe. A replacement whose original is no longer resting is not placed.
 */
export interface ReplaceUserOrderIntent {
  readonly kind: 'replace_order';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly order: PlaceUserOrderIntent;
}

/**
 * A resting stop or take profit moved in place (J-derivatives-32 #3, #4, #7): the same trigger order, named by the venue's
 * own client id, now waiting at `triggerPrice`, its worst price (a market exit) or limit price now `price`. The venue
 * changes nothing else: its side, size, reduce-only, role, source and builder fee stay as they rest. A refused move
 * leaves the order exactly as it rested, so a position is never left with two of one role or none. Offered only on a
 * venue whose descriptor declares `movesTriggersInPlace`. Stored under the caller's business key
 * (`trigger-move:<owner>:<client id>:<trigger price>`), so the same move sent again is the same action.
 */
export interface MoveTriggerIntent {
  readonly kind: 'move_trigger';
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly triggerPrice: Amount;
  readonly price: Amount;
}

/**
 * Several resting orders cancelled in one signed action (J-cex-spot-05 #5, #6), each named by the venue's client id. The
 * venue answers each (`legs`, in the order sent): one unknown or already final is reported and the rest are cancelled.
 * Offered only on a venue whose descriptor declares `cancelsPerAction`; at most that many ids.
 */
export interface CancelUserOrdersIntent {
  readonly kind: 'cancel_orders';
  readonly orders: readonly { readonly symbol: string; readonly venueClientOrderId: string }[];
}

/**
 * The venue's own scheduled cancel (J-cex-spot-07, the dead-man switch): at `time` the venue itself cancels every open
 * order of the account, whatever placed it, unless a later signed `schedule_cancel` moved the time or removed it. `time:
 * null` removes it (timeout 0). `timeoutSec` is the timeout the person chose, kept beside the time it gave so a retry of
 * the same key is the same action. Offered only on a venue whose descriptor declares `scheduledCancel`.
 */
export interface ScheduleCancelIntent {
  readonly kind: 'schedule_cancel';
  readonly timeoutSec: number;
  /** ISO time the venue cancels at, or `null` to remove the schedule. */
  readonly time: string | null;
}

export interface CancelUserOrderIntent {
  readonly kind: 'cancel_order';
  readonly symbol: string;
  readonly clientOrderKey: string;
}

export interface WithdrawIntent {
  readonly kind: 'withdraw';
  readonly asset: string;
  readonly amount: Amount;
  /** Lowercase destination address. The customer's own wallet. */
  readonly destination: string;
  /** Business key of this withdrawal: what the caller stores the prepared, signed action under (see `prepare`). */
  readonly withdrawalKey: string;
}

/**
 * Send USDC from this account to another account on the same venue (Hyperliquid's `usdSend`), signed by the owner's
 * wallet on the MAIN account. Nothing leaves the venue. A venue may charge a one-time fee to open an account that has
 * never held anything. svc-trade's door sends only to the person's own post-quantum account
 * (J-wallet-27 #3); the venue itself sends wherever the owner signed. The fee shows on the arrival it opened
 * (`UserVenueArrival.accountFee`).
 */
export interface UsdSendIntent {
  readonly kind: 'usd_send';
  /** Lowercase address of the venue account the USDC goes to. */
  readonly destination: string;
  readonly asset: string;
  /** What leaves this account. Always positive. */
  readonly amount: Amount;
  /** Business key of this send (`pq-send:<owner>:<moment>`): what the prepared, signed action is stored under. */
  readonly sendKey: string;
}

export interface ApproveBuilderFeeIntent {
  readonly kind: 'approve_builder_fee';
  /** Our builder address on this venue. */
  readonly builder: string;
  /**
   * The most the customer lets us charge, in basis points of notional, as a
   * scaled decimal (`parseAmount('0.5')` is half a basis point). Every `...Bps:
   * Amount` in this file has this scale, so fractional fees (Hyperliquid sets
   * builder fees in tenths of a basis point) compare exactly.
   */
  readonly maxFeeBps: Amount;
}

/**
 * Approve an agent key. Never re-approve an address that was revoked: a venue
 * that prunes old nonces per signer (Hyperliquid) could then accept a replay of
 * that key's old signed actions. A new agent gets a new key.
 */
export interface ApproveAgentIntent {
  readonly kind: 'approve_agent';
  readonly agentAddress: string;
  /** For humans and the venue's own list. Never parsed. */
  readonly agentName: string;
  /** When the approval lapses on the venue, or `null` for the venue's default. */
  readonly validUntil: Date | null;
}

export interface RevokeAgentIntent {
  readonly kind: 'revoke_agent';
  readonly agentAddress: string;
}

/**
 * Open a sub-account under the owner's main account: the agent account's home
 * (J-agents-21). Signed by the owner's wallet on the MAIN account. The venue
 * names the sub-account; its id comes back as the accepted answer's
 * `venueRef`, and `subAccounts()` lists it. A sub-account has no key of its
 * own: its funds move only by the owner's `sub_account_transfer`, and an
 * agent approved on it (`approve_agent` on the sub-account) can trade it and
 * nothing else.
 */
export interface CreateSubAccountIntent {
  readonly kind: 'create_sub_account';
  /** For humans and the venue's own list; the venue may require it unique per owner. Never parsed. */
  readonly name: string;
  /**
   * The business key of this sub-account (AGENTS.md floor 3), e.g.
   * `agent:account:<agentAccountId>`: what the caller stores the prepared,
   * signed action under, so a double press opens one sub-account.
   */
  readonly subAccountKey: string;
}

/**
 * Move funds between the owner's main account and one of its sub-accounts,
 * signed by the owner's wallet on the MAIN account. Only free balance moves:
 * what is locked by orders or held as margin stays where it is, and the venue
 * refuses `insufficient_balance` for more. Moves value only between two
 * accounts the same wallet owns; nothing leaves the venue.
 */
export interface SubAccountTransferIntent {
  readonly kind: 'sub_account_transfer';
  /** The sub-account's venue id, as `create_sub_account` returned it. */
  readonly subAccount: string;
  /** `into_sub_account`: main → sub. `out_of_sub_account`: sub → main. */
  readonly direction: 'into_sub_account' | 'out_of_sub_account';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /**
   * The business key of this move, e.g. `agent:move:<moveId>`: stored with the
   * prepared, signed action before submit, so a retry re-sends the same bytes
   * and the money moves once.
   */
  readonly moveKey: string;
}

/**
 * Move collateral between the owner's main account and the margin account a market's deployer keeps for it (a
 * Hyperliquid HIP-3 deployer's own margin, apart from the main account), signed by the owner's wallet on the MAIN
 * account. Only free balance moves, and only the collateral asset the deployer set; nothing leaves the venue.
 */
export interface MarketMarginTransferIntent {
  readonly kind: 'market_margin_transfer';
  /** A market whose deployer keeps its own margin account (`UserVenueMarket.marginAccount`). */
  readonly symbol: string;
  /** `into_market`: main → the market's margin account. `out_of_market`: back to the main account. */
  readonly direction: 'into_market' | 'out_of_market';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this move, e.g. `market-margin:<owner>:<symbol>:<draft>`: a retry re-sends the same bytes. */
  readonly moveKey: string;
}

/**
 * Move USDC between the account's own perps and spot balances, while the venue holds the account in standard mode
 * (J-derivatives-29 #2 #3 #6; Hyperliquid: `usdClassTransfer`), signed by the owner's wallet. Only free balance moves;
 * the venue refuses `insufficient_balance` for more than the source balance holds free, and refuses outright where the
 * account's mode keeps one balance per asset. Nothing leaves the venue and the ledger posts nothing.
 */
export interface SpotPerpsTransferIntent {
  readonly kind: 'spot_perps_transfer';
  readonly direction: 'perps_to_spot' | 'spot_to_perps';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this move (`class-move:<owner>:<draft>`): a retry re-sends the same bytes and it moves once. */
  readonly moveKey: string;
}

/**
 * Change the venue account's mode (J-derivatives-29 #7 #8), the person's own signed venue action; the venue may refuse it,
 * and the mode is then unchanged. Only the owner's wallet signs it; INTAFACED never changes it for them.
 */
export interface SetAccountModeIntent {
  readonly kind: 'set_account_mode';
  readonly mode: VenueAccountMode;
  /** The business key of this change (`account-mode:<owner>:<draft>`). */
  readonly changeKey: string;
}

/**
 * Switch one perpetual between one-way and hedge mode on the owner's account (J-derivatives-05 #3), signed by the owner's
 * wallet. Offered only on a venue whose descriptor declares more than one of `positionModes`. The venue refuses a switch
 * while the account holds a position or a resting order on `symbol`, in its own words.
 */
export interface SetPositionModeIntent {
  readonly kind: 'set_position_mode';
  readonly symbol: string;
  readonly mode: VenuePositionMode;
  /** The business key of this change (`position-mode:<owner>:<symbol>:<mode>:<draft>`). */
  readonly changeKey: string;
}

/**
 * Move the whole open position on `symbol`, with the margin it holds, between the owner's main account and one of its
 * sub-accounts (J-derivatives-05 #7), signed by the owner's wallet on the MAIN account. Offered only on a venue whose
 * descriptor declares `positionMoves`. Nothing leaves the venue and the ledger posts nothing.
 */
export interface MovePositionIntent {
  readonly kind: 'move_position';
  /** The sub-account's venue id, as `create_sub_account` returned it. */
  readonly subAccount: string;
  /** `into_sub_account`: main → sub. `out_of_sub_account`: sub → main. */
  readonly direction: 'into_sub_account' | 'out_of_sub_account';
  readonly symbol: string;
  /** The business key of this move (`position-move:<owner>:<draft>`): a retry re-sends the same bytes, so it moves once. */
  readonly moveKey: string;
}

/**
 * Add margin to, or remove margin from, the account's open isolated position on one perpetual (J-derivatives-06 #2 #3),
 * one signed venue action (Hyperliquid: `updateIsolatedMargin`). `add` moves free collateral into the position's margin;
 * `remove` moves it back, and the venue refuses a removal that would take the margin below its own limit for the
 * position (`isolatedMargin().minimumMargin`), in words. Nothing leaves the venue and the ledger posts nothing. An agent
 * may sign it (the auto top-up). Stored under its business key (`margin:<owner>:<symbol>:<draft>`).
 */
export interface UpdateIsolatedMarginIntent {
  readonly kind: 'update_isolated_margin';
  readonly symbol: string;
  readonly direction: 'add' | 'remove';
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this change: a retry re-sends the same bytes, and the venue applies it once. */
  readonly changeKey: string;
}

/**
 * Several orders the venue takes in one signed action, applied in the order given (Hyperliquid: one `order` action with
 * several `orders`, grouping `na`, read 2026-11-15): the wallet signs once, and each order keeps its own client order key,
 * so each is placed at most once and read back by its own client id. Offered only on a venue whose descriptor declares
 * `ordersPerAction` of at least the number of orders (`ordersTakenTogether`); elsewhere each order is signed on its own.
 * J-derivatives-03 #9's one-tap reverse sends its close and its open this way. The venue answers each order apart
 * (`legs` on the accepted outcome): one refused does not undo the other.
 */
export interface PlaceUserOrdersIntent {
  readonly kind: 'place_orders';
  /** At least two, each an ordinary order with its own business key. */
  readonly orders: readonly PlaceUserOrderIntent[];
  /** The business key of the whole action (e.g. `reverse:<owner>:<draft>`), never a random id: a retry re-sends the same bytes. */
  readonly actionKey: string;
}

/**
 * Put USDC into a venue vault, or take it out, signed by the owner's wallet on the main account (J-derivatives-31 #2 #5;
 * Hyperliquid: `vaultTransfer`). The vault and the money in it are the venue's: the venue keeps the position, its lock-up
 * and the leader's profit share, and refuses a withdrawal before the position's lock-up ends, naming the time it ends. A
 * deposit moves only free balance. Nothing leaves the venue and the ledger posts nothing.
 */
export interface VaultTransferIntent {
  readonly kind: 'vault_transfer';
  /** The vault's address, as `vaults()` lists it. */
  readonly vault: string;
  readonly direction: 'deposit' | 'withdraw';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this move (`vault-move:<owner>:<vault>:<direction>:<draft>`): a retry re-sends the same bytes. */
  readonly moveKey: string;
}

/**
 * Move HYPE (the venue's staking asset) between the account's spot balance and its staking balance, signed by the owner's
 * wallet on the main account (J-cex-spot-21 #2 #7; Hyperliquid: `cDeposit` and `cWithdraw`). Into staking it moves at
 * once; back to spot it waits in the venue's unstaking queue for the venue's own time, and the venue refuses a new one
 * while its limit of pending withdrawals is already pending. Nothing leaves the venue and the ledger posts nothing.
 */
export interface StakingTransferIntent {
  readonly kind: 'staking_transfer';
  readonly direction: 'to_staking' | 'to_spot';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this move (`stake-move:<owner>:<direction>:<draft>`): a retry re-sends the same bytes. */
  readonly moveKey: string;
}

/**
 * Delegate staked HYPE to one validator, or undelegate it back to the staking balance, signed by the owner's wallet on the
 * main account (J-cex-spot-21 #3 #6; Hyperliquid: `tokenDelegate`). The venue sets the delegation's lock-up and refuses an
 * undelegation before it ends, naming the time it ends.
 */
export interface StakingDelegateIntent {
  readonly kind: 'staking_delegate';
  /** The validator's address, as `staking()` lists it. */
  readonly validator: string;
  readonly direction: 'delegate' | 'undelegate';
  readonly asset: string;
  /** Always positive. */
  readonly amount: Amount;
  /** The business key of this move (`delegation:<owner>:<validator>:<direction>:<draft>`). */
  readonly moveKey: string;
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
  | StakingDelegateIntent;

export type VenueIntentKind = VenueIntent['kind'];

/** Actions only the owner wallet may sign. */
export const OWNER_ONLY_INTENTS: ReadonlySet<VenueIntentKind> = new Set<VenueIntentKind>([
  'withdraw',
  'usd_send',
  'approve_builder_fee',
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
]);

/** Actions signed on the owner's MAIN account only, never on a sub-account. */
export const MAIN_ACCOUNT_ONLY_INTENTS: ReadonlySet<VenueIntentKind> = new Set<VenueIntentKind>([
  'usd_send',
  'create_sub_account',
  'sub_account_transfer',
  'move_position',
  'market_margin_transfer',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
]);

export type VenueMarginMode = 'cross' | 'isolated';

/**
 * The venue's own setting on the person's account for how it keeps their money (J-derivatives-29; Hyperliquid
 * `account-abstraction-modes`): `standard` keeps separate spot and perps balances; `unified` and `portfolio_margin` hold one
 * balance for each asset, used by spot and perps alike.
 */
export type VenueAccountMode = 'standard' | 'unified' | 'portfolio_margin';
export const VENUE_ACCOUNT_MODES: readonly VenueAccountMode[] = ['standard', 'unified', 'portfolio_margin'];

// PREPARED → SIGNED → SUBMITTED

/**
 * What the wallet is asked to sign. Produced by `prepare()`; nothing is sent.
 *
 * Carries the intent it was built from, so a check between prepare and sign
 * (the agent cap, step-up, the builder fee) reads the same figures the wallet
 * will sign and cannot be shown one order while signing another.
 */
export interface PreparedVenueAction {
  readonly venueId: string;
  readonly account: UserVenueAccount;
  readonly signer: VenueSigner;
  readonly intent: VenueIntent;
  /**
   * The venue's anti-replay value for this action (Hyperliquid: a millisecond
   * nonce). Fixed at prepare, so a re-submit of the same signed bytes is the
   * same action to the venue.
   */
  readonly nonce: string;
  /** The venue's own client order id for an order intent; `null` otherwise. */
  readonly venueClientOrderId: string | null;
  /** The payload to sign: EIP-712 typed data as the venue defines it. Opaque here. */
  readonly typedData: unknown;
  /** Hex digest of `typedData`. What the wallet must sign, and what `submit` checks. */
  readonly digest: string;
  /** Builder fee attached to an order, as the venue will charge it; `null` when none. */
  readonly builderFee: { readonly builder: string; /** Scaled decimal bps, as `maxFeeBps`. */ readonly feeBps: Amount } | null;
  readonly preparedAt: Date;
  /**
   * The instant, in milliseconds since 1970 on the venue's own clock, from which the venue never applies these signed
   * bytes: the end of its nonce window (Hyperliquid: a nonce more than two days older than the block is refused). So a
   * signed action with no answer that the venue has no record of once this has passed can never land, and is read as
   * refused. Absent where the venue declares no such window: such an action is never ended by age.
   */
  readonly expiresAtMs?: number;
}

export interface VenueSignature {
  /** The digest that was signed. Must equal the prepared action's. */
  readonly digest: string;
  /** Hex signature bytes. */
  readonly signature: string;
  /** Lowercase address recovered or asserted by the wallet. Must equal the prepared signer's. */
  readonly signedBy: string;
}

/**
 * The answer to a submit.
 *
 * `definite: true` — the venue answered and the answer is the record.
 * `definite: false` — the request may or may not have landed (a timeout, a
 * dropped connection, a 5xx after send, or a re-send the venue refuses as a
 * used nonce). The caller MUST read back by client id (`orderByClientId`) or
 * by nonce (`withdrawal`); it never prepares a fresh action for the same
 * intent, because that is how a second order or withdrawal is made. A venue's
 * "nonce already used" answer is never mapped to a definite refusal.
 */
export type VenueSubmitOutcome =
  | {
      readonly definite: true;
      readonly accepted: true;
      readonly venueRef: string | null;
      readonly order: UserVenueOrder | null;
      /**
       * A `place_orders` action: the venue's own answer for each of its orders, in the order sent; a `cancel_orders`
       * action: its answer for each cancel; a `replace_order`: the cancel, then the replacement. The action is accepted
       * when the venue took the signed action; each part may still be refused on its own.
       */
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
      /**
       * What we know: the bytes were sent and no definite answer came back
       * (`timeout`, `connection_lost`, `venue_error_after_send`), or the venue
       * says it has already seen this nonce (`already_submitted`) — so the
       * first send may have landed, and only a read-back can say.
       */
      readonly reason: 'timeout' | 'connection_lost' | 'venue_error_after_send' | 'already_submitted';
    };

/** The venue's definite answer for one order of a `place_orders` action. */
export type VenueLegOutcome = Extract<VenueSubmitOutcome, { definite: true }>;

/** True when the caller must read back before anything else: the answer is not definite. */
export function needsReadBack(outcome: VenueSubmitOutcome): outcome is Extract<VenueSubmitOutcome, { definite: false }> {
  return !outcome.definite;
}

// REFUSALS — typed, named, never a plausible-looking rejected order

export type VenueRefusalCode =
  /** The venue is down or unreachable. Its controls refuse with this; nothing is sent. */
  | 'venue_down'
  /** The order type, time in force or margin mode is not offered on this venue or market. */
  | 'not_offered'
  /** Our builder fee is blank (no owner value): orders with a builder fee refuse (floor 8). */
  | 'builder_fee_not_published'
  /** The account has not approved our builder fee, or approved less than the order carries. */
  | 'builder_fee_not_approved'
  /** The order's builder fee is above the venue's own published cap for its market (`UserVenueMarket.builderFeeCapBps`). */
  | 'builder_fee_above_cap'
  /**
   * The account already holds the most active builder-fee approvals the venue allows at a time, so it refuses one for
   * another builder. The detail is the venue's own reason with its limit; revoking one of the others frees a place.
   */
  | 'builder_approval_limit'
  /** An agent key tried an owner-only action (withdraw, approvals). */
  | 'agent_not_permitted'
  /** The signer is not the account's owner or an approved agent. */
  | 'signer_not_authorised'
  /** The signature is over a different payload, or from a different key, than the one prepared. */
  | 'signature_mismatch'
  /** The venue's free balance does not cover the lock or the withdrawal. */
  | 'insufficient_balance'
  /** The market is not listed on this venue. */
  | 'unknown_market'
  /** A perpetual order on an account with no leverage set for that market (`update_leverage` first). */
  | 'leverage_not_set'
  /**
   * A leverage above the most the venue offers on this market. The detail names the venue's own cap
   * (`XAU-PERP allows at most 10x`); nothing is applied.
   */
  | 'leverage_above_cap'
  /**
   * The market's price feed (its oracle) is stale, and the venue's own stale-feed rule refuses this order (a venue
   * that takes only reduce-only orders while stale refuses an opening one). The detail is the venue's rule.
   */
  | 'feed_stale'
  /**
   * The market's home market is closed and the venue's own off-hours rule refuses this order (a market order, a
   * leverage above the off-hours cap, a price outside the off-hours band). The detail is the venue's rule.
   */
  | 'market_off_hours'
  /** No order with that client id exists on the venue. */
  | 'unknown_order'
  /** The order is already final (filled, cancelled, rejected). */
  | 'order_final'
  /** A TEST venue (simulator, testnet) asked for outside APP_ENV dev or test. */
  | 'test_venue_outside_test'
  /** The client order key is not a business key (blank, or a random id). */
  | 'invalid_client_order_key'
  /**
   * The venue refused the action's nonce for a reason that guarantees it was
   * not applied (below the venue's kept set, or outside its time window).
   * A "nonce already used" answer is never this: that is `already_submitted`.
   */
  | 'nonce_rejected'
  /**
   * The venue still holds an ended agent's removal and refuses any agent approval until it clears, a few seconds. Nothing
   * was applied; the same signed approval may be sent again once it clears.
   */
  | 'agent_removal_pending'
  /** The venue refused for its own stated reason; the text is in `detail`. */
  | 'venue_rejected'
  /** No sub-account with that id under this owner on the venue. */
  | 'unknown_sub_account'
  /** An agent order would commit more than the room left under the person's cap (agent-cap.ts). Nothing signed. */
  | 'agent_cap_exceeded'
  /** The venue's market is halted: it takes no new order. */
  | 'market_halted'
  /** The venue's market takes limit orders only (J-cex-spot-14 #3). */
  | 'market_limit_only'
  /** The venue's market takes cancels only. */
  | 'market_cancel_only'
  /** The venue's market session is closed; orders are not queued while it is closed (J-cex-spot-14 #6). */
  | 'market_closed'
  /** The venue's market is inside its opening window and takes limit orders only (J-cex-spot-14 #7). */
  | 'opening_window'
  /** The venue's market is in the higher-risk zone and takes limit orders only (J-cex-spot-14 #7). */
  | 'higher_risk_zone'
  /** An order on a higher-risk zone market exceeds the zone's per-order cap (J-cex-spot-14 #7). */
  | 'zone_cap_exceeded'
  /** The venue delisted the market. */
  | 'market_delisted'
  /** The order is larger than the venue's own largest order size or notional for the market. */
  | 'order_above_venue_max'
  /** The order's value is below the venue's smallest order value for the market (`UserVenueMarket.minOrderNotional`). */
  | 'order_below_venue_min'
  /** A limit price outside the venue's price band around its reference price (`UserVenueMarket.priceBandBps`). */
  | 'price_outside_venue_band'
  /** The account already holds the most open orders the venue allows (`UserVenueMarket.maxOpenOrders`). */
  | 'open_orders_above_venue_cap'
  /**
   * An opening order would take the market's open interest past the cap its deployer set
   * (`UserVenueMarket.openInterest.capSize`). The detail names the cap; nothing is signed.
   */
  | 'open_interest_above_cap'
  /** The agent's cap is revoked or expired: only cancels are signed. */
  | 'agent_cap_inactive'
  /** The room under the cap can't be measured (a holding with no known mark, a market in another quote). Nothing signed. */
  | 'agent_cap_unmeasured'
  /** Not the cap's agent key, or not the agent's own sub-account. */
  | 'agent_outside_capped_account';

export interface VenueRefusal {
  readonly venueId: string;
  readonly code: VenueRefusalCode;
  /** The venue's own words, or ours where the refusal is ours. Never a raw code alone. */
  readonly detail: string;
  /** Whole seconds until asking again can help, when the venue named it (its rate limit holding reads); absent otherwise. */
  readonly retryAfterSeconds?: number;
}

export class VenueRefusalError extends Error {
  constructor(readonly refusal: VenueRefusal) {
    super(`${refusal.venueId}: ${refusal.code}: ${refusal.detail}`);
    this.name = 'VenueRefusalError';
  }
}

/**
 * A read not sent because the venue's rate limit holds reads for a while (a 429 answered, its hold not over yet). The venue
 * is up: the read waits. It stays a `venue_down` refusal for every caller that only knows that code; a reader that can wait
 * tells it apart by this class and reads again once `heldForMs` has passed.
 */
export class VenueReadsHeldError extends VenueRefusalError {
  readonly heldForMs: number;
  constructor(venueId: string, detail: string, heldForMs: number) {
    const held = Math.max(0, heldForMs);
    super({ venueId, code: 'venue_down', detail, ...(held > 0 ? { retryAfterSeconds: Math.ceil(held / 1000) } : {}) });
    this.heldForMs = held;
    this.name = 'VenueReadsHeldError';
  }
}

// READS — the venue's record, each with its as-of time

/** A figure the venue may not publish. `known: false` is shown as "not known", never as 0. */
export type MaybeKnown<T> = { readonly known: true; readonly value: T } | { readonly known: false };

/**
 * A position's liquidation price: the venue's figure; `none` when the venue gives none because the account's money covers
 * the position at this size, so no fall in price liquidates it shown in words, never as 0; else not known.
 */
export type LiquidationPrice = MaybeKnown<Amount> | { readonly known: false; readonly none: true };

/**
 * The venue's own figures for one builder address (OWNER 288 change 1e), per fee asset: what it has credited the builder
 * in builder fees since the start, and what of that the builder has not yet claimed. The recon compares them with the
 * ledger's builder-fee totals for the venue, so a fee we never read, a dropped side or a foreign fee shows as a break.
 */
export interface VenueBuilderTotals {
  readonly builder: string;
  readonly assets: readonly VenueBuilderTotal[];
}

export interface VenueBuilderTotal {
  readonly asset: string;
  /** Every builder fee the venue has credited the builder, since the start. */
  readonly earned: Amount;
  /** What of `earned` the builder has not claimed yet. */
  readonly unclaimed: Amount;
}

/**
 * Our builder address's account mode at the venue (J-ops-console-28), beside the mode the venue requires an address to be
 * in to accrue builder fees. Each is the venue's own name for it: on Hyperliquid, "Builder code addresses must be in
 * standard mode to accrue builder fees". `mode` not known is a mode that can't be read, never "ok"; `required` not known
 * is a requirement the venue does not publish.
 */
export interface VenueBuilderAccountMode {
  readonly builder: string;
  readonly mode: MaybeKnown<string>;
  readonly required: MaybeKnown<string>;
}

/**
 * One claim of builder fees, as the venue itself records it (J-derivatives-17; launch money model, rule 5): the venue paid
 * `amount` of the builder's earned fees into the builder's own account at the venue. `claimId` is the venue's own id for
 * it, so a claim read twice is one claim.
 */
export interface UserVenueBuilderClaim {
  readonly claimId: string;
  /** The builder address the venue paid, lowercase. */
  readonly builder: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly claimedAt: Date;
}

export interface UserVenueBalance {
  readonly asset: string;
  /** Free to trade or withdraw. */
  readonly free: Amount;
  /** Locked by resting orders or used as margin. */
  readonly locked: Amount;
  /** As the venue reports it, not derived (see account.ts `VenueBalance.total`). */
  readonly total: Amount;
  /**
   * What holds the locked figure, as the venue itself splits it (J-portfolio-01 #4): resting orders, posted margin
   * (collateral) and stake. The three add to `locked` exactly. Optional: a venue that does not split its lock leaves it
   * out, and the split is shown as not reported, never guessed.
   */
  readonly lockedBy?: UserVenueLockSplit;
}

export interface UserVenueLockSplit {
  readonly inOrders: Amount;
  readonly margin: Amount;
  /** Staked and not delegated (J-cex-spot-21 #8: the staking balance). */
  readonly staked: Amount;
  /** Delegated to validators (J-cex-spot-21 #8); absent on a venue or asset with none. With it the parts still add to `locked`. */
  readonly delegated?: Amount;
  /** Waiting in the venue's unstaking queue (J-cex-spot-21 #8); absent on a venue or asset with none. */
  readonly unstaking?: Amount;
}

export interface UserVenueFill {
  /** The venue's own stable trade id. Our ledger keys the builder fee earned on it (once per fill). */
  readonly fillId: string;
  readonly venueClientOrderId: string | null;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly amount: Amount;
  readonly role: 'maker' | 'taker';
  /** The venue's own fee for this fill. */
  readonly venueFee: Amount;
  /** Our builder fee on this fill, as the venue charged it. Zero when none was attached. */
  readonly builderFee: Amount;
  readonly feeAsset: string;
  /** Realised result the venue reports for a closing fill; `null` on an opening fill or spot. */
  readonly realisedPnl: Amount | null;
  readonly filledAt: Date;
  /**
   * The signed position on the fill's market just before it, as the venue reports it on the fill (above zero: long).
   * Absent where the venue names none. The trade journal pairs fills from it (svc-trade trade-journal.ts), so a
   * position read taken at another moment than the fills never shifts the pairing.
   */
  readonly positionBefore?: Amount;
}

export interface UserVenueOrder {
  readonly venueOrderId: string | null;
  /**
   * `null` for an order the customer placed on the venue directly, without a
   * client id: it still locks funds, so it is listed, never dropped or given
   * an invented id.
   */
  readonly venueClientOrderId: string | null;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  readonly timeInForce: VenueTimeInForce;
  readonly price: Amount;
  readonly amount: Amount;
  readonly filled: Amount;
  readonly remaining: Amount;
  readonly averagePrice: Amount | null;
  readonly status: VenueOrderStatus;
  /** What the venue locks for this order now. Zero once final. */
  readonly locked: Amount;
  readonly lockedAsset: string;
  readonly reduceOnly: boolean;
  /** A trigger order's trigger and where it stands, as the venue reports it; absent or `null` on an ordinary order. */
  readonly trigger?: UserVenueOrderTrigger | null;
  /** On a trigger order attached to an entry: the entry's venue client order id. */
  readonly parentClientOrderId?: string | null;
  /**
   * Why the venue cancelled it, where it says: `position_closed` when the position it closed is gone (a trigger order
   * or a reduce-only order is cancelled with it, so the other leg of a pair never fires on nothing); `linked` when the
   * other trigger order attached to the same entry filled first, so this one never closes what that one already did;
   * `scheduled_cancel` when the account's scheduled cancel (`schedule_cancel`, J-cex-spot-07) reached its time;
   * `self_trade` when the account's own new order would have traded with it and the venue's self-trade rule
   * (`selfTrade`, `cancel_resting`) cancelled it instead (J-derivatives-04 #7); `margin` when, at its fill, the account
   * no longer had the margin for what it would open (the position it was to close had shrunk since it was placed).
   */
  readonly cancelReason?: 'position_closed' | 'linked' | 'scheduled_cancel' | 'self_trade' | 'margin' | null;
  /** Where the order came from, as the venue reports it (J-derivatives-04 #2). Absent on an older adapter. */
  readonly origin?: VenueOrderOrigin;
  /** The venue's own id for what placed it (e.g. a liquidation part id `liq-1-1`), when not the person directly. */
  readonly originRef?: string | null;
  /** The trader's label on this order, when one was set (J-derivatives-04 #2). */
  readonly label?: string | null;
}

/**
 * A trigger order's state on the venue: `waiting` while its source has not crossed its price; `triggered` once it was
 * sent (the order's own status says how it filled); `failed` when it was triggered and the venue could not carry it
 * out, with the venue's reason in its own words (`failure`) and the position left as it was.
 */
/**
 * One order in the venue's own order history (J-cex-spot-06 #1): the order as the venue reports it now, and when the venue
 * says it was placed.
 */
export interface UserVenueOrderRecord {
  readonly order: UserVenueOrder;
  readonly placedAt: Date;
}

export interface UserVenueOrderTrigger extends VenueTrigger {
  readonly state: 'waiting' | 'triggered' | 'failed';
  readonly triggeredAt: Date | null;
  readonly failure: string | null;
}

/**
 * Why a resting trigger order is never amended or replaced: rebuilt as a plain limit it would trade at once
 * where its trigger waits (a long's stop below the mark sells now). The one sentence the door and every adapter refuse
 * with, saying how such an order does change.
 */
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
  readonly unrealisedPnl: Amount;
  readonly marginMode: VenueMarginMode;
  readonly margin: Amount;
  readonly leverageBps: number;
  /** `known: false` where the venue publishes none — never read as "far away"; `none` where no fall liquidates it. */
  readonly liquidationPrice: LiquidationPrice;
  /**
   * The margin the venue requires to keep this position open (J-derivatives-05 #2: the margin ratio is this over the
   * position's margin and its unrealised result). Absent or `known: false` where the venue publishes none.
   */
  readonly maintenanceMargin?: MaybeKnown<Amount>;
}

/**
 * One isolated position's margin as the venue holds it, and how far it may be lowered (J-derivatives-06 #3), read before
 * anything is signed: `minimumMargin` is the venue's own limit for the position now, `removable` what a removal may
 * take (margin less that limit, never below zero), and `free` what an addition may draw on.
 */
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
  /** The venue's words for its removal limit, shown as written. */
  readonly rule: string;
}

/** The ranges a venue account's value and P&L are read over (`accountHistory`). */
export type UserVenueHistoryRange = 'day' | 'week' | 'month' | 'all';
export const USER_VENUE_HISTORY_RANGES: readonly UserVenueHistoryRange[] = ['day', 'week', 'month', 'all'];

/** One point of an account's series: its time and the venue's own figure then. */
export interface UserVenueHistoryPoint {
  readonly at: Date;
  readonly value: Amount;
}

/**
 * The account's value and its P&L over one range, oldest point first, in `asset`, as the venue reports them. Each series
 * is `known: false` where the venue publishes none, never a zero.
 */
export interface UserVenueAccountHistory {
  readonly range: UserVenueHistoryRange;
  readonly asset: string;
  readonly accountValue: MaybeKnown<readonly UserVenueHistoryPoint[]>;
  readonly pnl: MaybeKnown<readonly UserVenueHistoryPoint[]>;
}

/**
 * The account's margin as the venue reports it (J-derivatives-06 #1): equity (collateral and unrealised result), free
 * collateral, the margin its positions use, their maintenance requirement, and the margin ratio (maintenance over equity,
 * a fraction), each an exact decimal in the collateral asset. `marginRatio` is `known: false` where equity is not above
 * zero.
 */
export interface UserVenueAccountSummary {
  readonly asset: string;
  readonly equity: Amount;
  readonly free: Amount;
  readonly usedMargin: Amount;
  readonly maintenanceMargin: Amount;
  readonly marginRatio: MaybeKnown<Amount>;
  /**
   * The most a withdrawal of `asset` may ask for now, as the venue reports it (J-derivatives-25 #10 #11): the amount a
   * `withdraw` action of exactly this figure is accepted at, the venue's own fee and any loss its cross positions hold
   * already counted. Absent where the venue reports none: the app then refuses a move out before anything is signed.
   */
  readonly withdrawable?: Amount;
  /**
   * What the account's cross positions can lose before the venue liquidates them: its cross value less their maintenance
   * requirement. `known: false` where the venue's answer doesn't give it; absent where the adapter reads none.
   */
  readonly crossAvailable?: MaybeKnown<Amount>;
  /**
   * The account's cross margin as the venue judges it (J-derivatives-26), or `null` with no cross position open (and on a
   * venue that reads none). Absent where the venue reports no cross figure at all.
   */
  readonly cross?: UserVenueCrossMargin | null;
  /** The account's margin mode as the venue reports it (J-derivatives-25 #5). Absent where the venue reports none. */
  readonly marginMode?: VenueMarginMode;
  /**
   * The venue's cross maintenance tiers, lowest notional first (J-derivatives-25 #5 #6), or `known: false` where it
   * publishes none: a switch to cross is then refused before anything is signed. Absent: the venue reports none.
   */
  readonly crossTiers?: MaybeKnown<readonly UserVenueMarginTier[]>;
  /**
   * What the venue counts as the account's cross collateral (J-derivatives-25 #7): each asset it takes, with its haircut
   * and credit value, or `known: false` where it publishes none. Absent: the venue reports none.
   */
  readonly collateral?: MaybeKnown<readonly UserVenueCollateralHolding[]>;
  /** The account's buying power as the venue reports it: the sum of its collateral's credit values (J-derivatives-25 #7). */
  readonly buyingPower?: Amount;
}

/**
 * One asset the venue counts as the account's cross collateral (J-derivatives-25 #7), every figure the venue's own:
 * `amount` held, `value` in the summary's asset at the venue's price, its `haircut` (a scaled fraction) and its
 * `creditValue`, `value` times (1 minus `haircut`).
 */
export interface UserVenueCollateralHolding {
  readonly asset: string;
  readonly amount: Amount;
  readonly value: Amount;
  readonly haircut: Amount;
  readonly creditValue: Amount;
}

/**
 * Cross margin on one venue account, every figure the venue's own: the cross positions share the account's equity, the
 * venue calls for margin while equity is below their maintenance requirement (`margin_call`), and liquidates every cross
 * position of the account once equity falls to `liquidationEquity`, the account's liquidation level. `rule` is the venue's
 * own words for both. A cross loss reaches only this venue account, never a balance outside it.
 */
export interface UserVenueCrossMargin {
  readonly state: 'healthy' | 'margin_call';
  readonly equity: Amount;
  readonly maintenanceMargin: Amount;
  /** Maintenance over equity, a fraction; `known: false` where equity is not above zero. */
  readonly marginRatio: MaybeKnown<Amount>;
  readonly liquidationEquity: Amount;
  readonly rule: string;
}

/**
 * The account's mode as the venue reports it (J-derivatives-29 #1 #9 #11). `mode` is `null` where the venue does not
 * report it: never a guess. In standard mode `spot` and `perps` are the two balances, each as the venue reports it (and
 * `balances()` is then the perps balance); in a mode with one balance per asset both are `null` and `balances()` holds it.
 * `actions` is the venue's count of the account's actions today and its daily limit for the mode (`dailyLimit` `null`:
 * the mode has none), or `null` where the venue reports no count.
 */
export interface UserVenueAccountMode {
  readonly mode: VenueAccountMode | null;
  readonly spot: readonly UserVenueBalance[] | null;
  readonly perps: readonly UserVenueBalance[] | null;
  readonly actions: { readonly usedToday: number; readonly dailyLimit: number | null } | null;
  /**
   * The venue's portfolio-margin rule and how this account stands against it (J-derivatives-25 #13 #14), each figure the
   * venue's own; absent or `null` where the venue reports none, and the app hard-codes no rule of its own.
   */
  readonly portfolioMargin?: UserVenuePortfolioMarginRule | null;
}

/** The venue's portfolio-margin rule as it states it, and this account against it (J-derivatives-25 #13 #14). */
export interface UserVenuePortfolioMarginRule {
  /** The rule in the venue's own words. */
  readonly rule: string;
  /** The account value the rule asks for: more than `minAccountValue` of `asset`; `null` where the venue names none. */
  readonly minAccountValue: Amount | null;
  readonly asset: string;
  /** The account's value as the venue counts it for the rule; `null` where it reports none. */
  readonly accountValue: Amount | null;
  /** What the venue says holds this account back now, each in its own words; empty when it may switch. */
  readonly blocking: readonly string[];
  /** The venue's own verdict: the account may switch to portfolio margin now. */
  readonly eligible: boolean;
}

// The venue liquidates, charges its fee and runs its insurance fund and auto-deleveraging: every figure below is the
// venue's own, with the venue's ids, and the app computes none of them. INTAFACED runs no fund, and our ledger posts
// nothing for a liquidation (the launch money model).

/** Where a position's liquidation stands on the venue: none, in progress (parts closed, more to come) or done. */
export type VenueLiquidationState = 'none' | 'in_progress' | 'done';

/** One part of a liquidation the venue carried out: it closed `size` of the position at `price` and charged `fee`. */
export interface UserVenueLiquidationPart {
  /** The venue's own id for this part. */
  readonly partId: string;
  readonly size: Amount;
  readonly price: Amount;
  /** The venue's liquidation fee on this part, as the venue charged it. */
  readonly fee: Amount;
  readonly feeAsset: string;
  readonly liquidatedAt: Date;
}

/** One liquidation of one position, as the venue reports it, with every part it closed (a partial one lists each). */
export interface UserVenueLiquidation {
  /** The venue's own id for the liquidation. */
  readonly liquidationId: string;
  readonly symbol: string;
  /** The side of the position the venue liquidated. */
  readonly side: 'long' | 'short';
  readonly state: Exclude<VenueLiquidationState, 'none'>;
  readonly parts: readonly UserVenueLiquidationPart[];
  readonly startedAt: Date;
}

/**
 * A position's liquidation state on one perpetual and the venue's rules for it, in the venue's own words: how it prices
 * a liquidation (`priceRule`) and what fee it charges (`feeRule`, `null` where it publishes none). `liquidationId` names
 * the venue's latest liquidation there, `null` when there has been none.
 */
export interface UserVenueLiquidationStatus {
  readonly symbol: string;
  readonly state: VenueLiquidationState;
  readonly liquidationId: string | null;
  readonly priceRule: string;
  readonly feeRule: string | null;
}

// A vault is the venue's: the venue runs it, holds its money, sets its lock-up and the leader's profit share, and counts a
// depositor's position in their account value. Every figure below is the venue's own; `null` is a figure the venue does
// not publish, never a zero or a guess of ours.

/** One vault the venue lists: a protocol vault the venue runs itself, or a user vault one leader trades. */
export interface UserVenueVault {
  /** The vault's address on the venue, what a `vault_transfer` names. */
  readonly address: string;
  readonly name: string;
  readonly kind: 'protocol' | 'user';
  /** The leader's address for a user vault; `null` for a protocol vault. */
  readonly leader: string | null;
  /** The one asset it takes and pays back. */
  readonly asset: string;
  /** How long each deposit is locked before it can be withdrawn, in seconds; `null`: not published. */
  readonly lockUpSeconds: number | null;
  /** The share of a depositor's profit the leader takes on withdrawal, in basis points; `null`: not published. */
  readonly profitShareBps: number | null;
  /** What the vault holds, in `asset`; `null`: not published. */
  readonly vaultValue: Amount | null;
  /** The vault's return over its last `days` days, in basis points (negative is a loss); `null`: not published. */
  readonly pastReturn: { readonly bps: number; readonly days: number } | null;
}

/** The account's position in one vault, as the venue reports it. */
export interface UserVenueVaultPosition {
  readonly vault: string;
  readonly name: string;
  readonly asset: string;
  /** What the position is worth now, as the venue values it. */
  readonly equity: Amount;
  /** When the position's lock-up ends, as the venue sets it; before then a withdrawal is refused. */
  readonly lockUpEndsAt: Date;
}

/** One deposit into or withdrawal from a vault, as the venue records it. */
export interface UserVenueVaultTransfer {
  readonly vault: string;
  readonly direction: 'deposit' | 'withdraw';
  /** The amount asked for, in the vault's asset. */
  readonly amount: Amount;
  /** What reached the account's free balance (a withdrawal), or left it (a deposit). */
  readonly creditedAmount: Amount;
  /** The leader's profit share the venue took on a withdrawal; `null` on a deposit. */
  readonly leaderShare: Amount | null;
  readonly transferredAt: Date;
  /** The signed action's nonce, the one id the venue knows it by. */
  readonly nonce: string;
}

/**
 * The account's vault positions and its account value as the venue counts it (Hyperliquid `portfolio-graphs.md`: "Account
 * value includes ... vault balances"): `accountValue` is the venue's own figure, in `asset`, or `null` where it publishes
 * none. Its transfers into and out of vaults, newest first.
 */
export interface UserVenueVaultHoldings {
  readonly positions: readonly UserVenueVaultPosition[];
  readonly accountValue: { readonly asset: string; readonly amount: Amount } | null;
  readonly transfers: readonly UserVenueVaultTransfer[];
}

// Staking is the venue's: it lists the validators, sets the reward rate, the delegation lock-up, the unstaking queue and
// its limit, and the fee discount a stake earns on its own fee. Every figure is the venue's; `null` is one it does not
// publish, never a zero or a guess of ours.

/** One validator the venue lists, as it reports it. */
export interface UserVenueValidator {
  /** What a `staking_delegate` names. */
  readonly address: string;
  readonly name: string;
  /** The validator's commission on rewards, in whole basis points; `null`: not published. */
  readonly commissionBps: number | null;
  /** What is delegated to it, in the staking asset; `null`: not published. */
  readonly totalStake: Amount | null;
  readonly status: 'active' | 'jailed' | 'inactive';
}

/** One staking tier of the venue's fee discount: from `fromStaked` staked, `discountBps` off the venue's own fee. */
export interface UserVenueStakingTier {
  readonly name: string;
  readonly fromStaked: Amount;
  /** Whole basis points off the venue's fee (1000 is 10%). */
  readonly discountBps: number;
}

/** The venue's staking terms (J-cex-spot-21 #1). */
export interface UserVenueStaking {
  /** The asset staked (HYPE). */
  readonly asset: string;
  readonly validators: readonly UserVenueValidator[];
  /** The yearly reward rate, in whole basis points; `null`: not published. */
  readonly rewardRateBps: number | null;
  /** The fee-discount tiers, lowest first; `null`: not published. */
  readonly discountTiers: readonly UserVenueStakingTier[] | null;
  /** How long a delegation is locked before it can be undelegated, in seconds; `null`: not published. */
  readonly delegationLockUpSeconds: number | null;
  /** How long a move from staking to spot waits in the queue, in seconds; `null`: not published. */
  readonly unstakingQueueSeconds: number | null;
  /** The most staking withdrawals the venue lets wait at once; `null`: not published. */
  readonly maxPendingWithdrawals: number | null;
}

/** The account's staking as the venue reports it (J-cex-spot-21 #2 #3 #6 #7 #8). */
export interface UserVenueStakingAccount {
  readonly asset: string;
  /** Staked and not delegated: the staking balance. */
  readonly staked: Amount;
  readonly delegations: readonly {
    readonly validator: string;
    readonly name: string;
    readonly amount: Amount;
    /** When the venue lets it be undelegated. */
    readonly lockUpEndsAt: Date;
  }[];
  /** Moves from staking to spot waiting in the venue's queue, oldest first, each with the time the venue says it arrives. */
  readonly pending: readonly { readonly amount: Amount; readonly requestedAt: Date; readonly arrivesAt: Date; readonly nonce: string }[];
  /** Moves that came through the queue to spot, newest first. */
  readonly arrived: readonly { readonly amount: Amount; readonly requestedAt: Date; readonly arrivedAt: Date; readonly nonce: string }[];
  /** The rewards the venue paid the account's delegations, in all and newest first. */
  readonly rewards: {
    readonly total: Amount;
    readonly recent: readonly { readonly validator: string; readonly amount: Amount; readonly rewardedAt: Date }[];
  };
}

/**
 * The venue's staking discount on its own fee for one account (J-cex-spot-21 #4): the stake it counts, the tier and its
 * discount, and each listed market's venue rates before and after it, as the venue charges them. Our builder fee is not
 * the venue's fee and the discount never touches it.
 */
export interface VenueStakingDiscount {
  readonly asset: string;
  readonly countedStake: Amount;
  /** `null`: below the first tier. */
  readonly tierName: string | null;
  /** Whole basis points off the venue's fee; 0 below the first tier. */
  readonly discountBps: number;
  readonly markets: readonly {
    readonly symbol: string;
    readonly kind: 'spot' | 'perpetual';
    readonly before: VenueFeeRates;
    readonly after: VenueFeeRates;
  }[];
}

/** The venue's own insurance fund or vault: its name, what it holds, where to read it and its rule, as it publishes them. */
export interface UserVenueInsuranceFund {
  readonly name: string;
  readonly asset: string;
  readonly balance: Amount;
  /** Where a person reads the fund on the venue itself, in the venue's words or as its address. */
  readonly whereToRead: string;
  readonly rule: string;
}

/** The venue's auto-deleveraging rules, as it publishes them, with the version a person acknowledges. */
export interface UserVenueAdlRules {
  readonly version: string;
  readonly text: string;
}

/** One auto-deleveraging of the account's position, as the venue reports it: the close, and the venue's notice. */
export interface UserVenueDeleverage {
  /** The venue's own id for it. */
  readonly adlId: string;
  readonly symbol: string;
  /** The side of the account's position the venue closed. */
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly price: Amount;
  readonly realisedPnl: Amount;
  /** The venue's notice to the account, as written. */
  readonly notice: string;
  readonly deleveragedAt: Date;
}

/** One public liquidation or auto-deleveraging alert: the market, side, size and price, and no account identity. */
export interface VenueLiquidationAlert {
  readonly kind: 'liquidation' | 'deleverage';
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly price: Amount;
  readonly alertedAt: Date;
}

/**
 * What a leverage change on one market would do to the account's open position there, by the venue's own margin rule,
 * with nothing signed (J-derivatives-05 #4): the margin it holds now and after, and the difference, posted from free
 * (positive) or released to free (negative). With no position open, every margin figure is zero.
 */
export interface UserVenueLeverageChange {
  readonly symbol: string;
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
  /** The venue's published cap on `symbol`, in basis points of 1x; `null` where it publishes none. */
  readonly maxLeverageBps: number | null;
  readonly positionSize: Amount;
  readonly marginNow: Amount;
  readonly marginAfter: Amount;
  /** `marginAfter - marginNow`: positive is posted from free, negative released to free. */
  readonly difference: Amount;
}

/**
 * The venue's published terms for a withdrawal of one asset, read BEFORE anything is signed (J-bank-31 #3): its
 * withdrawal fee and the network fee, each `known: false` when the venue publishes none (shown as "not known", never 0),
 * and how long it says a withdrawal takes to arrive, in seconds, or `null` when it publishes none ("not published").
 */
export interface UserVenueWithdrawalTerms {
  readonly asset: string;
  readonly fee: MaybeKnown<Amount>;
  readonly networkFee: MaybeKnown<Amount>;
  readonly arrivalSeconds: number | null;
}

export type UserVenueWithdrawalStatus = 'pending' | 'done' | 'failed';

export interface UserVenueWithdrawal {
  /** The nonce of the signed withdrawal. Our `withdrawalKey` lives in our own records, not the venue's. */
  readonly nonce: string;
  readonly asset: string;
  readonly amount: Amount;
  /**
   * Lowercase destination address, or `null` when the venue does not report
   * it for this withdrawal (its record names none, and the reader did not
   * send it). Never a made-up value (AGENTS.md floor 8).
   */
  readonly destination: string | null;
  readonly status: UserVenueWithdrawalStatus;
  /** The venue's withdrawal fee, or `known: false` when it does not publish one. */
  readonly fee: MaybeKnown<Amount>;
  /**
   * The network fee for sending the withdrawal on chain, in `asset`, as the venue reports it: taken from what arrives
   * at `destination`, never from the venue balance a second time. `known: false` when the venue does not publish it,
   * shown as "not known", never as 0.
   */
  readonly networkFee: MaybeKnown<Amount>;
  /**
   * The chain transaction that paid a `done` withdrawal, lowercase, when the venue reports it. Absent when it does not:
   * never made up, and a reader that needs it waits (J-campaigns-03: a move of our own funds is keyed by it).
   */
  readonly txHash?: string;
  /** When the venue took the signed withdrawal, where it reports it (J-cex-spot-07 #5: a statement places it by this). */
  readonly requestedAt?: Date;
}

/**
 * Where a customer's own wallet sends a token on chain to fund their venue account (a venue's deposit bridge). The
 * venue credits the SENDER's account, by the transfer's own id (`depositRef` = `<chainId>:<txHash>:<logIndex>`), once.
 * INTAFACED moves nothing and the ledger posts nothing: the transfer is the customer's, signed in their wallet.
 */
export interface UserVenueDepositRoute {
  /** The chain the transfer is sent on. */
  readonly chainId: number;
  /** The token contract the venue credits, lowercase. */
  readonly token: string;
  /** The token's on-chain decimals. */
  readonly tokenDecimals: number;
  /** The venue's deposit address on that chain, lowercase. */
  readonly address: string;
  /** The venue asset the transfer is credited as. */
  readonly asset: string;
  /**
   * The venue's published terms for this route (J-dex-protocol-05 #1), each `null` when the venue publishes none (shown
   * as "not published", never a made-up value). `minimum` is a decimal string in `asset`: a transfer below it is never
   * credited. `confirmations` is how many confirmations the venue waits for before it credits. `network` is the venue's
   * own name for the chain. Each deposit carries its own explorer link (`UserVenueDeposit.explorerUrl`).
   */
  readonly minimum?: string | null;
  readonly confirmations?: number | null;
  readonly network?: string | null;
  /** The venue's own warning for a transfer sent on any other chain (J-wallet-24 #1), word for word; null when it publishes none. */
  readonly warning?: string | null;
}

/**
 * How the venue takes one of its assets as a deposit, as it publishes it (J-wallet-24 #5 #6). An asset its bridge takes
 * is `UserVenueDepositRoute.asset`; every other asset is either taken by another route the venue names (`network`, the
 * venue's own name for where to send it, and `how`, its own words), or not offered (`network` null): the venue publishes
 * no route for it. INTAFACED adds no route of its own.
 */
export interface UserVenueAssetRoute {
  readonly asset: string;
  readonly network: string | null;
  readonly how: string | null;
}

/**
 * One on-chain deposit the venue has seen for an account (J-dex-protocol-05 #2), as the venue reports it: confirming
 * (`confirmations` of `required`), credited, or not credited (`reason` says why: below the venue's minimum). The venue's
 * own record: INTAFACED keeps no copy and the ledger posts nothing.
 */
export interface UserVenueDeposit {
  /** The transfer's id, `<chainId>:<txHash>:<logIndex>` (`venueDepositRef`). */
  readonly depositRef: string;
  readonly txHash: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly status: 'confirming' | 'credited' | 'not_credited';
  readonly confirmations: number;
  readonly required: number;
  readonly reason: 'below_minimum' | null;
  /** When the venue first saw the transfer on chain. */
  readonly seenAt: Date;
  /** The transfer on the network's explorer, as the venue links it; `null` when the network has no explorer. */
  readonly explorerUrl: string | null;
}

/**
 * One credit of coins into an account from outside it, as the venue records it (J-portfolio-02 #6): a deposit, or a
 * transfer in from another address. Its cost is not known to the venue; INTAFACED keeps no copy and the ledger posts
 * nothing.
 */
export interface UserVenueArrival {
  /** The venue's own id for the credit (a deposit's `depositRef`): the same credit always has the same id. */
  readonly arrivalId: string;
  readonly kind: 'deposit' | 'transfer_in';
  readonly asset: string;
  readonly amount: Amount;
  /** The venue's own time for the credit. */
  readonly arrivedAt: Date;
  /**
   * On the transfer in that opened the account: the one-time fee the venue took out of what was sent, so `amount` is what
   * arrived after it (J-wallet-27 #3). Absent on every other credit.
   */
  readonly accountFee?: Amount;
}

/**
 * One send of coins out of an account to another address, as the venue records it (J-wallet-27 #6): the post-quantum
 * account's withdrawal to one of its waited addresses. INTAFACED keeps no copy and the ledger posts nothing.
 */
export interface UserVenueDeparture {
  /** The venue's own id for the send: the same send always has the same id. */
  readonly departureId: string;
  readonly kind: 'transfer_out';
  readonly asset: string;
  /** What left for the destination, the fee apart. */
  readonly amount: Amount;
  /** The address it went to. */
  readonly destination: string;
  /** The venue's own time for the send. */
  readonly leftAt: Date;
  /**
   * On a send that opened the destination's account: the one-time fee the venue took from this account on top of
   * `amount`. Absent on every other send.
   */
  readonly accountFee?: Amount;
}

/** The venue's id for one on-chain deposit: the same transfer always gives the same id, so a replay credits nothing. */
export function venueDepositRef(chainId: number, txHash: string, logIndex: number): string {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`deposit chain id must be a positive integer, got ${chainId}`);
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error(`deposit tx hash must be 0x and 64 hex, got ${JSON.stringify(txHash)}`);
  if (!Number.isSafeInteger(logIndex) || logIndex < 0) throw new Error(`deposit log index must be a whole number, got ${logIndex}`);
  return `${chainId}:${txHash.toLowerCase()}:${logIndex}`;
}

export interface UserVenueAgent {
  readonly address: string;
  readonly name: string;
  /** `null` when the venue sets no expiry. */
  readonly validUntil: Date | null;
}

/** A sub-account under an owner, as the venue lists it. */
export interface UserVenueSubAccount {
  /** The venue's own id for it: what `UserVenueAccount.subAccount` holds. */
  readonly subAccount: string;
  readonly name: string;
}

/** A move between the main account and a sub-account, as the venue records it. */
export interface UserVenueTransfer {
  /** The nonce of the signed transfer, the only id the venue knows it by. */
  readonly nonce: string;
  readonly subAccount: string;
  readonly direction: SubAccountTransferIntent['direction'];
  readonly asset: string;
  /** What the venue moved. */
  readonly amount: Amount;
  /** A move between one owner's own accounts settles at once, or the venue refuses it. */
  readonly status: 'done';
  /** The venue's own time for the move: when the coins left one account and reached the other. */
  readonly settledAt: Date;
}

/**
 * One signed `update_isolated_margin` the venue applied, by its nonce: the venue's own record of the change, what a
 * change whose answer was lost is settled from (J-derivatives-06 #4).
 */
export interface UserVenueMarginChange {
  /** The nonce of the signed change, the only id the venue knows it by. */
  readonly nonce: string;
  readonly symbol: string;
  readonly direction: UpdateIsolatedMarginIntent['direction'];
  /** What the venue moved between free collateral and the position's margin. */
  readonly amount: Amount;
  /** The venue's own time for the change. */
  readonly appliedAt: Date;
}

/** Every read is a snapshot of the venue's record at the venue's own time. */
export interface AsOf<T> {
  readonly venueId: string;
  readonly value: T;
  /** The venue's own timestamp for the record, or when we read it if the venue gives none. */
  readonly asOf: Date;
  /**
   * The venue's own time for the record, as the displayed-figure contract reads it (b2 change 6; held-figure.ts): `null`
   * when the venue sent none (then `asOf` is only our read time). An adapter that leaves it out has not said, and its
   * figures read "not known", never known at our read time.
   */
  readonly reportedAt?: Date | null;
}

/**
 * Who lists a market on the venue: the venue itself, or a deployer on it (a Hyperliquid HIP-3 deployer, an Ostium
 * market). `name` is the lister's own published name.
 */
export interface UserVenueListing {
  readonly kind: 'venue' | 'hip3' | 'ostium';
  readonly name: string;
}

/**
 * The state of a market's price feed (its oracle) as the venue publishes it, with the venue's own rule for what it does
 * while the feed is stale. Never ours: the app shows this and claims no protection of its own.
 */
export interface UserVenueFeed {
  readonly state: 'live' | 'stale';
  /** The venue's time of the oracle's last update. */
  readonly lastOracleUpdateAt: Date;
  /** The venue's own published rule while the feed is stale, or `known: false` when it publishes none. */
  readonly staleRule: MaybeKnown<string>;
}

/**
 * A market that tracks something traded on a home market with its own hours (a stock perpetual): whether that home
 * market is open now, and the venue's own off-hours mode while it is closed, as the venue publishes them. Each rule is
 * the venue's, `known: false` (or `null`) where it publishes none; never ours.
 */
export interface UserVenueSession {
  readonly state: 'open' | 'off_hours' | 'closed';
  /** The home market's name, as the venue publishes it. */
  readonly homeMarket: string;
  /** What the venue does with the market while its home market is closed, in its words. */
  readonly offHoursMode: MaybeKnown<string>;
  /** The price band the venue holds the market to while closed, in its words. */
  readonly offHoursBand: MaybeKnown<string>;
  /** The most leverage the venue allows on an open while closed, in bps (`20000` is 2x), or `null` when not published. */
  readonly offHoursMaxLeverageBps: number | null;
  /** While closed: when the venue says the home market reopens, or `null` when it publishes no time (and while open). */
  readonly reopensAt: Date | null;
  /** The venue's rule for what it refuses while closed, in its words. */
  readonly offHoursRule: MaybeKnown<string>;
}

/**
 * The margin account a market's deployer keeps for it, apart from the owner's main account (a Hyperliquid HIP-3
 * deployer's own margin): its name, the collateral asset and the margin mode the deployer set. Funded only by the
 * owner's own signed `market_margin_transfer`; orders on the market draw their margin from it.
 */
export interface UserVenueMarginAccountRule {
  readonly name: string;
  readonly collateralAsset: string;
  readonly marginMode: VenueMarginMode;
}

/** One owner's balance in a market's own margin account, as the venue reports it (`UserVenue.marketMargin`). */
export interface UserVenueMarketMargin extends UserVenueMarginAccountRule {
  readonly symbol: string;
  /** Free to move back or to post as margin. */
  readonly free: Amount;
  /** Locked by resting orders or used as margin on the market's positions. */
  readonly locked: Amount;
  readonly total: Amount;
}

/**
 * One of a perpetual's margin tiers as the venue publishes it (J-derivatives-02 #2): from a position notional of
 * `fromNotional` (in the quote asset) upward, the most leverage the venue allows and the maintenance margin rate it
 * charges (a scaled fraction of notional, `parseAmount('0.025')` is 2.5%). The venue's figures, never ours.
 */
export interface UserVenueMarginTier {
  readonly fromNotional: Amount;
  readonly maxLeverageBps: number;
  readonly maintenanceRate: Amount;
  /**
   * Taken off `notional * maintenanceRate` at this tier, on a venue that judges a position on its value at the mark
   * (`position-liquidation.ts`). Absent: the venue takes the rate on the position's entry value, with nothing off.
   */
  readonly maintenanceDeduction?: Amount;
}

/**
 * One asset the venue takes as margin on a market (J-derivatives-02 #3): the asset, and the haircut the venue applies to
 * it (a scaled fraction, `parseAmount('0.02')` is 2%), or `known: false` where the venue publishes none.
 */
export interface UserVenueCollateral {
  readonly asset: string;
  readonly haircut: MaybeKnown<Amount>;
}

/**
 * The venue's current price band around its reference price (J-derivatives-02 #5 #8): `widthBps` is the band width in
 * force now (scaled bps), `usualWidthBps` its usual width, `bandReference` the price it is centered on, `bandLow` and
 * `bandHigh` the resulting bounds in the quote asset, `widened` true while wider than usual, and `reason` the venue's
 * own words for why (or `null` when usual).
 */
export interface UserVenuePriceBand {
  readonly widthBps: Amount;
  readonly usualWidthBps: Amount;
  readonly bandReference: Amount;
  readonly bandLow: Amount;
  readonly bandHigh: Amount;
  readonly widened: boolean;
  readonly reason: string | null;
}

/** A market's open interest as the venue reports it: the size open now, and the cap its deployer set (`null`: none). */
export interface UserVenueOpenInterest {
  readonly size: Amount;
  readonly capSize: Amount | null;
}

/**
 * How many accounts hold a long and how many a short on a perpetual, as the venue counts its own open positions
 * (J-derivatives-14 #4: the long/short ratio is read from positions, never from a book of ours).
 */
export interface UserVenueLongShort {
  readonly longAccounts: number;
  readonly shortAccounts: number;
}

/**
 * The latest event the venue reports that settled a market's positions (J-derivatives-27 #9 #10): its deployer halted it,
 * or a split in what it tracks. The venue cancelled every order on the market and settled every position at
 * `settlementPrice` at `eventAt`; `reopenedAt` is when it took orders again, `null` while it has not.
 */
export interface UserVenueMarketEvent {
  readonly kind: 'deployer_halt' | 'split';
  readonly eventAt: Date;
  readonly settlementPrice: Amount;
  readonly reopenedAt: Date | null;
  /** A split's ratio as the venue publishes it (`2` for 2 for 1), text; `null` for a halt. */
  readonly splitRatio: string | null;
}

/** One account's settlement in a market event (`UserVenue.settlements`): its position settled and its orders cancelled. */
export interface UserVenueSettlement {
  readonly symbol: string;
  readonly kind: UserVenueMarketEvent['kind'];
  /** The settled position's side and size, or `null` when the account held none (only its orders were cancelled). */
  readonly side: 'long' | 'short' | null;
  readonly size: Amount;
  readonly price: Amount;
  /** The realised result the venue booked on the settled position (zero with no position). */
  readonly realisedPnl: Amount;
  /** The client order ids of the account's orders the venue cancelled (`null` for an order placed without one). */
  readonly cancelledOrders: readonly (string | null)[];
  readonly settledAt: Date;
}

/**
 * A perpetual's funding as the venue publishes it now: the signed rate it applies at the next settlement (a scaled
 * fraction of notional, `parseAmount('0.0001')` is one basis point; positive means longs pay shorts), how many seconds
 * lie between settlements, and when the next one is. The venue's figures, never ours.
 */
export interface UserVenueFunding {
  readonly rate: Amount;
  readonly intervalSeconds: number;
  readonly nextFundingAt: Date;
  /**
   * What the venue built the rate from, as it publishes them (J-derivatives-08 #1), or `known: false` where it publishes
   * none. Optional on the wire for venues that report none: read as not published.
   */
  readonly inputs?: MaybeKnown<UserVenueFundingInputs>;
}

/**
 * The parts of a perpetual's funding rate, each the venue's own figure: its premium (a signed scaled fraction, how far the
 * mark sits from the index), its interest component (a signed scaled fraction per interval), the cap it holds the rate
 * within (either way), and the mark and index prices the premium was taken from. Never recomputed by us.
 */
export interface UserVenueFundingInputs {
  readonly premium: Amount;
  readonly interestRate: Amount;
  readonly rateCap: Amount;
  readonly markPrice: Amount;
  readonly indexPrice: Amount;
  /** The venue's own published rule for the rate, in its words, or `known: false`. */
  readonly rule: MaybeKnown<string>;
}

/**
 * One funding payment on one of the account's positions, as the venue booked it when it closed a funding period
 * (J-derivatives-08 #3 #4 #5): the period it closed (`periodAt`), the position's side and size then, the mark it charged
 * against (null where the venue names none with the payment, never derived), the period's signed rate and the signed
 * amount (positive: the account received it; negative: it paid it), in the venue's settle asset. The venue's figures,
 * never recomputed by us; our ledger holds none of it.
 */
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
}

/** One sample of a perpetual's mark or index price as the venue published it (J-derivatives-08 #6). */
export interface VenuePriceSample {
  readonly sampledAt: Date;
  readonly price: Amount;
}

export interface UserVenueMarket {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly baseAsset: string;
  readonly quoteAsset: string;
  /**
   * The balance (`UserVenueBalance.asset`, as `balances` names it) whose free amount pays a new order's margin on this
   * market, set by the adapter from its own name for that account: a perpetual always names one (Hyperliquid's perp
   * account is `USDC-PERP`, never its spot `USDC`); a spot market, which takes no margin, is `null`. A screen reads
   * the margin available from this row and never guesses it from the quote asset; a row the balances leave out is not
   * read, never zero.
   */
  readonly marginBalance: string | null;
  /** What this venue offers on this market. Anything else refuses `not_offered`. */
  readonly orderTypes: readonly VenueOrderType[];
  readonly timeInForce: readonly VenueTimeInForce[];
  readonly marginModes: readonly VenueMarginMode[];
  readonly maxLeverageBps: number | null;
  /** The finest price step the venue takes on this market. */
  readonly tickSize: Amount;
  /**
   * The most significant figures the venue takes in a price that is not a whole number, so the step coarsens as the
   * price grows (Hyperliquid: 5, so BTC at 54,731 steps by 1, not by its tick of 0.1). Absent or null: no such cap.
   */
  readonly priceSignificantFigures?: number | null;
  readonly lotSize: Amount;
  /** The venue's published fee for this account, or `known: false`. */
  readonly makerFeeBps: MaybeKnown<Amount>;
  readonly takerFeeBps: MaybeKnown<Amount>;
  /**
   * The venue's own trading state for this market, as it reports it, or `null` when the venue does not report one.
   * Ours (a listing, a routing state) is never written here: this is the venue's word, shown beside ours.
   */
  readonly status: UserVenueMarketStatus | null;
  /** The venue's largest order size in base units, or `null` when it does not report one (never a guessed cap). */
  readonly maxOrderQty: Amount | null;
  /** The venue's largest order notional in the quote asset, or `null` when it does not report one. */
  readonly maxOrderNotional: Amount | null;
  /**
   * The venue's smallest order value in the quote asset (price times size), or `null` when it publishes none. An order
   * below it is refused `order_below_venue_min`. Never a guessed floor: when a venue leaves a rule unpublished (`null`),
   * the desk shows it as not published and leaves enforcement to the venue (J-cex-spot-04 #6).
   */
  readonly minOrderNotional: Amount | null;
  /**
   * The venue's price band in bps (scaled, as `builderFeeCapBps`): a limit price further than this from the venue's
   * reference price (the middle of its own book, or the one side it has) is refused `price_outside_venue_band`; `null`
   * when the venue publishes no band.
   */
  readonly priceBandBps: Amount | null;
  /**
   * The venue's current price band with its usual width, bounds and whether a dynamic range has widened it
   * (J-derivatives-02 #5 #8); `known: false` or absent where the venue publishes none (never invented by us).
   */
  readonly priceBand?: MaybeKnown<UserVenuePriceBand>;
  /**
   * The most open orders the venue lets one account hold, or `null` when it publishes none. An order past it is refused
   * `open_orders_above_venue_cap`.
   */
  readonly maxOpenOrders: number | null;
  /**
   * Whether this venue links a trigger order to an entry order (`PlaceUserOrderIntent.parentClientOrderKey`), arming it
   * on what the entry fills. Absent or `false`: an intent with a parent is refused `not_offered`, and an exit for a
   * filled entry is sent as a plain reduce-only trigger on the position (svc-trade protections.ts `create`).
   */
  readonly attachedExits?: boolean;
  /**
   * The most builder fee the venue lets any builder attach to an order on this market, in bps of notional (scaled, as
   * `maxFeeBps`), as the venue publishes it; `known: false` when it publishes none. An order carrying more is refused
   * `builder_fee_above_cap`, and our builder-fee versions are never written above it (J-cex-spot-17 #3).
   */
  readonly builderFeeCapBps: MaybeKnown<Amount>;
  /**
   * The venue's own published words for this market, each `known: false` where the venue publishes none (shown as "not
   * published by this venue", never filled with our own text): who lists it, the oracle and mark-price rules it is priced
   * by, its trading hours, and its price feed's state with the venue's rule while it is stale.
   */
  readonly listedBy: MaybeKnown<UserVenueListing>;
  readonly oracleRule: MaybeKnown<string>;
  readonly markRule: MaybeKnown<string>;
  readonly tradingHours: MaybeKnown<string>;
  readonly feed: MaybeKnown<UserVenueFeed>;
  /** Its home market's session and the venue's off-hours mode (a stock perpetual), or `known: false` for a market with none. */
  readonly session: MaybeKnown<UserVenueSession>;
  /** The deployer's own margin account for this market, or `known: false` where orders draw on the main account. */
  readonly marginAccount: MaybeKnown<UserVenueMarginAccountRule>;
  /** The market's open interest and its deployer's cap (in base units), or `known: false` where the venue reports none. */
  readonly openInterest: MaybeKnown<UserVenueOpenInterest>;
  /**
   * The accounts long and short on the market from the venue's own positions, or `known: false` where it publishes no
   * count. Optional on the wire for venues that report none.
   */
  readonly longShort?: MaybeKnown<UserVenueLongShort>;
  /** The latest halt or split that settled the market's positions, or `known: false` when the venue reports none. */
  readonly lastEvent: MaybeKnown<UserVenueMarketEvent>;
  /**
   * The contract strip's figures (J-derivatives-01 #4), each the venue's own, `known: false` where it publishes none:
   * how many base units one contract is, the market's mark price now, and its funding (perpetuals). Never filled with
   * our own figure, and never a zero for "not published".
   */
  readonly contractSize: MaybeKnown<Amount>;
  readonly mark: MaybeKnown<Amount>;
  readonly funding: MaybeKnown<UserVenueFunding>;
  /**
   * The prices this venue judges its trigger orders on for this market (empty: it takes no trigger orders here). A
   * trigger on any other source refuses `not_offered` at prepare. Optional on the wire for venues that report none.
   */
  readonly triggerSources?: readonly VenueTriggerSource[];
  /** The venue's published index (oracle) price for the market now, or `known: false` where it publishes none. */
  readonly index?: MaybeKnown<Amount>;

  /**
   * The venue's own self-trade rule on this market, as it publishes it, or `known: false` (absent from an older venue:
   * not published). Never our guess of what the venue does.
   */
  readonly selfTrade?: MaybeKnown<VenueSelfTradeMode>;

  /**
   * The venue's published margin tiers for a perpetual, lowest notional first, or `known: false` where it publishes none
   * (shown as "not published by this venue", never a tier of ours). Optional on the wire for venues that report none.
   */
  readonly marginTiers?: MaybeKnown<readonly UserVenueMarginTier[]>;
  /**
   * A perpetual's one maintenance margin rate, a scaled fraction of notional (`0.005` is 0.5 %), where the venue publishes
   * one rate for every position size; `known: false` where it publishes none or publishes tiers instead. The venue closes
   * a position when its equity falls to this share of its value. Optional on the wire for venues that report none.
   */
  readonly maintenanceMarginRate?: MaybeKnown<Amount>;
  /**
   * What the venue takes as margin on this market, each asset with its haircut, or `known: false` where it publishes no
   * list. Nothing else the account holds counts toward buying power. Optional on the wire for venues that report none.
   */
  readonly collateral?: MaybeKnown<readonly UserVenueCollateral[]>;
  /**
   * When a new listing's opening window ends (limit orders only until then, J-cex-spot-14 #7), or `null` when none is
   * in force. Optional on the wire for venues that report none.
   */
  readonly openingWindowEndsAt?: Date | null;
  /** Higher-risk zone flag (`'higher_risk'`) and its per-order quote cap (J-cex-spot-14 #7). Optional on the wire. */
  readonly zone?: 'higher_risk' | null;
  readonly zoneOrderCap?: Amount | null;
  /**
   * The asset class the venue publishes for the market (J-cex-spot-14 #10): `'equity'` for a tokenized equity, `'crypto'`
   * for a token, or `null` (absent: an older venue) where it publishes none. Never our guess from the symbol.
   */
  readonly assetClass?: 'crypto' | 'equity' | null;
}

/** One settled funding interval as the venue published it: when it settled and its signed rate per interval. */
export interface VenueFundingRow {
  readonly fundingAt: Date;
  /** A signed scaled fraction of notional per interval (as `UserVenueFunding.rate`), never a percent. */
  readonly rate: Amount;
  /**
   * The period's premium as the venue published it (J-derivatives-08 #6), or `null` where it publishes none. Optional on
   * the wire for venues that report none.
   */
  readonly premium?: Amount | null;
}

/**
 * The best resting prices on one market, as the venue's own public book shows them now: the highest bid and the lowest
 * ask, or `null` for an empty side. What a market order's worst price (its slippage limit) is set from.
 */
export interface VenueBestPrices {
  readonly symbol: string;
  readonly bid: Amount | null;
  readonly ask: Amount | null;
}

/**
 * A perpetual's prices as the venue publishes them in one public read, no account: its mark, its oracle (index) price,
 * its price 24 hours ago and its 24h volume in contracts (`baseVolume`) and in the quote asset (`volume`). A figure the
 * venue does not publish is left out, never guessed.
 */
export interface VenuePerpetualPrice {
  readonly symbol: string;
  readonly markPrice: Amount;
  readonly indexPrice?: Amount;
  readonly openPrice?: Amount;
  readonly baseVolume?: Amount;
  readonly volume?: Amount;
}

/**
 * A spot market's last 24 hours as the venue publishes them in one public read, no account: its price 24 hours
 * ago (`openPrice`), the day's highest and lowest price and its volume in the base asset (`baseVolume`) and in the quote
 * asset (`volume`). A figure the venue does not publish is left out, never made from a part of the day (a tape that answers only its newest trades).
 */
export interface VenueSpotDay {
  readonly symbol: string;
  readonly openPrice?: Amount;
  readonly highPrice?: Amount;
  readonly lowPrice?: Amount;
  readonly baseVolume?: Amount;
  readonly volume?: Amount;
}

/**
 * A venue market's own state: `trading` takes orders; `limit_only` takes limit orders only; `halted` takes no new order;
 * `cancel_only` takes cancels only; `delisted` is gone from the venue. The venue refuses an order its state does not
 * admit (`market_limit_only`, `market_halted`, `market_cancel_only`, `market_delisted`).
 */
export type UserVenueMarketStatus = 'trading' | 'limit_only' | 'halted' | 'cancel_only' | 'delisted';
export const USER_VENUE_MARKET_STATUSES: readonly UserVenueMarketStatus[] = ['trading', 'limit_only', 'halted', 'cancel_only', 'delisted'];

/** One price level of a venue's book: the size resting there, in the base asset. */
export interface VenueBookLevel {
  readonly price: Amount;
  readonly amount: Amount;
}

/**
 * The top of a venue's own book for one market, as the venue reports it: bids best (highest) first, asks best (lowest)
 * first, each level the total resting at that price. What a ticket shows as a venue's price and depth before an order
 * is entered (J-derivatives-28 #1). An empty side is an empty list, never an invented level.
 */
/** What a `watchBook` caller hears. */
export interface VenueBookListener {
  readonly onBook: (book: AsOf<VenueBook>) => void;
  readonly onRefusal: (refusal: VenueRefusal) => void;
}

/** What a `watchTrades` caller hears: the market's newest prints now (none is an empty list), then each new one. */
export interface VenueTradesListener {
  /** New prints, oldest first, each told once per watch. */
  readonly onTrades: (prints: readonly VenuePrint[]) => void;
  readonly onRefusal: (refusal: VenueRefusal) => void;
}

export interface VenueBook {
  readonly symbol: string;
  readonly bids: readonly VenueBookLevel[];
  readonly asks: readonly VenueBookLevel[];
  /** Monotonic book sequence incremented on every resting-book change, for delta/resume streams (J-cex-spot-14 #8). */
  readonly sequence?: number;
}

/**
 * One public trade print on a venue market, as the venue publishes it (J-cex-spot-01 #5: the spot desk's tape and its
 * ticker's last price). `takerSide` is the side that crossed, or `null` where the venue does not publish it.
 */
export interface VenuePrint {
  readonly tradeId: string;
  readonly symbol: string;
  readonly price: Amount;
  readonly amount: Amount;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: Date;
}

/** The candle intervals a venue's `candles` read takes, in seconds by name. */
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

/**
 * One candle of a venue market's own prints (J-cex-spot-01 #5: the spot desk's chart): an interval with at least one
 * print, its first, highest, lowest and last price and the base traded. An interval with no print is not sent; the
 * chart carries the previous close across it.
 */
export interface VenueCandle {
  readonly openAt: Date;
  readonly openPrice: Amount;
  readonly highPrice: Amount;
  readonly lowPrice: Amount;
  readonly closePrice: Amount;
  readonly baseVolume: Amount;
}

/** One figure of a preview: an amount in a named asset. */
export interface VenueAssetAmount {
  readonly asset: string;
  readonly amount: Amount;
}

/** The part of a previewed order that would fill now (`VenueOrderPreview.fill`). */
export interface VenuePreviewFill {
  readonly amount: Amount;
  readonly averagePrice: Amount | null;
}

/** A maker and a taker rate in bps (scaled, as `UserVenueMarket.makerFeeBps`); a maker rate below zero is the venue's rebate. */
export interface VenueFeeRates {
  readonly makerFeeBps: MaybeKnown<Amount>;
  readonly takerFeeBps: MaybeKnown<Amount>;
}

/** One row of the venue's published trading-fee tiers (J-cex-spot-10 #2 #6), lowest `fromVolume` first. */
export interface VenueFeeTier {
  /** The venue's own name for the tier. */
  readonly name: string;
  /** The counted volume the tier starts at, in `VenueFeeTiers.volumeAsset` (the first from zero). */
  readonly fromVolume: Amount;
  readonly spot: VenueFeeRates;
  readonly perpetual: VenueFeeRates;
}

/** The venue's published fee tiers and how it counts the volume that places an account in one. */
export interface VenueFeeTiers {
  /** `null`: the venue publishes no tiers. */
  readonly tiers: readonly VenueFeeTier[] | null;
  readonly volumeAsset: string;
  /** The days of trading the venue counts. */
  readonly volumeDays: number;
}

/** One account's own fees as the venue reports them: its tier, the volume it counted, the rates it charges now. */
export interface VenueAccountFees {
  /** The tier's name, or `null` when the venue reports none. */
  readonly tierName: string | null;
  readonly volume: MaybeKnown<Amount>;
  readonly spot: VenueFeeRates;
  readonly perpetual: VenueFeeRates;
  /** When the venue last placed the account in its tier; `null` when it does not say. */
  readonly tierUpdatedAt: Date | null;
  /** The venue's staking discount on its own fee (J-cex-spot-21 #4); absent or `null`: the venue reports none. */
  readonly stakingDiscount?: VenueStakingDiscount | null;
}

/**
 * A fee the venue publishes beside its trading fees (J-derivatives-12 #2): its settlement fee and any other it charges,
 * each in bps of the value it is charged on, with the venue's own words for when.
 */
export interface VenueOtherFee {
  readonly kind: 'settlement' | 'liquidation' | 'other';
  /** The venue's own name for the fee. */
  readonly name: string;
  /** The market it is charged on, or `null` for every market. */
  readonly symbol: string | null;
  readonly feeBps: Amount;
  /** The venue's own words for what it is charged on. */
  readonly rule: string;
}

/** `UserVenue.feeStatus`: the schedule, and the account's own fees when an account was named. */
export interface VenueFeeStatus {
  readonly schedule: VenueFeeTiers;
  readonly account: VenueAccountFees | null;
  /** The venue's settlement and other fees (J-derivatives-12 #2); absent or `null`: the venue publishes none. */
  readonly otherFees?: readonly VenueOtherFee[] | null;
  /**
   * `true` when the venue charges each fill by the account's tier and publishes no rate of a market's own, so a market
   * read with no account has none: a new account pays the first tier's rate on every market of that kind. Absent: the
   * venue's markets carry their own rates, and a blank one is blank.
   */
  readonly ratesByTier?: boolean;
}

/**
 * What an order would do, as the venue would compute it now, without sending
 * anything (the Review screen's figures). Every line is the venue's, never
 * ours: a figure the venue does not publish is `known: false`, never zero.
 */
export interface VenueOrderPreview {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  /** What the venue locks for this order when it is accepted, and in which asset. */
  readonly lock: VenueAssetAmount;
  /**
   * The role the order's first fill takes: `taker` when it meets resting
   * liquidity now (or is IOC/market), `maker` when it would rest.
   */
  readonly role: 'maker' | 'taker';
  /**
   * The venue's own fee if the order fills in full: the part that meets the
   * book now at the taker rate and its fill prices, the rest (a resting order)
   * at the maker rate and the limit price. An IOC's unfilled rest pays nothing.
   */
  readonly venueFee: MaybeKnown<VenueAssetAmount>;
  /** Our builder fee on the same basis; known zero when the order carries none. */
  readonly builderFee: MaybeKnown<VenueAssetAmount>;
  /**
   * The venue's maker and taker rates for this account on this market, as the venue charges them now (J-cex-spot-10 #1).
   * Absent on an adapter that does not report them.
   */
  readonly rates?: VenueFeeRates;
  /**
   * What the order would fill now against the venue's book, and at what price:
   * `amount` in the base asset (zero when nothing crosses, then `averagePrice`
   * is `null`), `averagePrice` the fill's volume-weighted price in the quote
   * asset (rounded against the customer: down on a sell, up on a buy). A
   * resting remainder is not in it. `known: false` where the venue does not
   * say. Like the rest of a preview, it is not a quote: the book can move.
   */
  readonly fill: MaybeKnown<VenuePreviewFill>;
  /**
   * The refusal `submit` would give this order on the book as it stands (a post-only order that would take), in the
   * venue's own words; then nothing would fill or rest, so both fee lines are known zero. The preview still answers, so
   * the order can be reviewed and sent and the venue refuses it there. `null` or absent: the venue names none now.
   */
  readonly refusal?: VenueRefusal | null;
  /** Perpetuals only; `null` on spot. */
  readonly perpetual: {
    readonly leverageBps: number;
    readonly marginMode: VenueMarginMode;
    /** Margin the order posts at its limit price (zero for reduce-only). */
    readonly initialMargin: MaybeKnown<Amount>;
    /** Of the position after the order fills in full; `known: false` where the venue publishes none; `none` where no fall liquidates it. */
    readonly liquidationPrice: LiquidationPrice;
    /**
     * The venue margin tier this order puts the position into (J-derivatives-02 #6), where the venue publishes margin
     * tiers; `null` or absent when the venue publishes no tiers. `confirmRequired` is true when an opening order moves
     * into a higher tier than the current same-side position (or opens directly past tier 1).
     */
    readonly riskTier?: {
      readonly current: number | null;
      readonly projected: number;
      readonly maxLeverageBps: number;
      readonly maintenanceRate: Amount;
      readonly confirmRequired: boolean;
    } | null;
  } | null;
}

// THE INTERFACE

export interface UserVenueDescriptor extends VenueDescriptor {
  /**
   * Which proof level its results count as (R5 §3.2). Anything but `live` is
   * a TEST venue (`isTestVenue`): every figure from it is labelled TEST, and
   * `refuseTestVenueOutsideTest` refuses it outside APP_ENV dev or test
   * (AGENTS.md floor 8). One field, so the two can never disagree.
   */
  readonly proofLevel: 'simulator' | 'partner-sandbox' | 'live';
  /**
   * How old this venue's figures may be before they are shown as old (b2 change 6): each venue declares its own. A venue
   * that declares none has its figures refused (`venueFigure` throws), never given a silent default.
   */
  readonly figureStaleAfterMs?: number;
  /**
   * The longest an agent permission with an end date may last on this venue, from the moment it is approved (J-agents-21
   * #19): an assistant's key that ends later than this is refused at connect, naming it. A venue that declares none has
   * every dated key refused (`agents.venue_agent_expiry_max_unknown`), never given a silent default. A permission with no
   * end date is the venue's own `validUntil: null` and is not bounded by this.
   */
  readonly agentValidityMaxMs?: number;
  /**
   * How many named agents the venue keeps on an owner's main account at once: approving a key under a new name
   * when that many live named agents already hold the places is refused by the venue. A key under a name already in use
   * replaces that one and takes no new place. A venue that declares none is never refused in advance by us, only by itself.
   */
  readonly namedAgentsOnMain?: number;
  /**
   * How far an agent permission approved on one of the owner's sub-accounts reaches (J-agents-21 #3 and its money line):
   * `own_account_only` when the venue lets that agent trade the sub-account it was approved on and nothing else, so the
   * venue itself holds the agent account's cap; `owner_accounts` when the venue lets it act for the owner's other
   * accounts too, so the app says so before the wallet signs and our policy check is the only limit. A venue that
   * declares none is read as `owner_accounts` (`agentPermissionReach`): a limit nobody declared is never promised.
   */
  readonly agentPermissionReach?: AgentPermissionReach;
  /**
   * The most orders this venue takes in one signed action (`place_orders`). A venue that declares none takes one order
   * per signature (`ordersTakenTogether` reads it as 1), so a close and an open are each signed.
   */
  readonly ordersPerAction?: number;
  /**
   * True when this venue changes a resting order's amount in place (`amend_order`), keeping its place in the queue. A
   * venue that declares none is changed by a cancel-and-replace signed once (`replace_order`).
   */
  readonly amendsInPlace?: boolean;
  /**
   * False when this venue's one-action cancel-and-replace (`replace_order`) carries no builder fee, so a replacement that
   * would carry ours is refused before anything is signed, and the app changes such an order by a cancel and then a place
   * instead. A venue that declares none takes the fee on a replacement as on any order.
   */
  readonly replacesCarryBuilderFee?: boolean;
  /**
   * True when this venue moves a resting trigger order's price in place (`move_trigger`, J-derivatives-32), the order
   * unchanged if it refuses. On a venue that declares none, svc-trade moves one by placing it anew, then cancelling the old.
   */
  readonly movesTriggersInPlace?: boolean;
  /** The most orders this venue cancels in one signed action (`cancel_orders`). None declared: one cancel per signature. */
  readonly cancelsPerAction?: number;
  /**
   * The venue's own scheduled cancel (`schedule_cancel`, J-cex-spot-07): declared, with the least time ahead it accepts a
   * cancel time (`minLeadMs`) and, where the venue publishes one, the most times a day it fires one for an account
   * (`firesPerDay`). A venue that declares none offers no scheduled cancel, and the app says so.
   */
  readonly scheduledCancel?: { readonly minLeadMs: number; readonly firesPerDay?: number };
  /**
   * The position modes this venue offers (J-derivatives-05 #3): `one_way` holds one net position per contract, `hedge` a
   * long and a short side by side. A venue that declares none is read as one-way only (`positionModesOf`): a mode nobody
   * declared is never offered.
   */
  readonly positionModes?: readonly VenuePositionMode[];
  /**
   * True when the venue moves an open position, with its margin, between the owner's main account and a sub-account
   * (`move_position`, J-derivatives-05 #7). A venue that declares nothing moves none: the room refuses the move in words.
   */
  readonly positionMoves?: boolean;
  /**
   * Who signs this venue's trading actions (orders, cancels, changes, leverage): `owner_wallet` when the owner's wallet
   * signs them on the network it is on; `session_key` when their EIP-712 domain names a chain no wallet signs on
   * (Hyperliquid's L1 actions name chain 1337), so they are signed by an agent key the owner approved once (the trading
   * session, svc-trade src/venue/session-key.ts). A venue that declares none is read as `owner_wallet` (`tradesSignedByOf`).
   */
  readonly tradesSignedBy?: VenueTradeSigner;
  readonly withdrawalAssets?: Readonly<Record<string, string>>;
  /**
   * The venue's own name for an asset a `sub_account_transfer` moves, where it names it apart from what the caller counts
   * in (Hyperliquid moves only its perpetual account's USDC between a main account and a sub-account, `USDC-PERP`). A venue that declares none takes the caller's asset as it is (`subAccountTransferAssetOf`).
   */
  readonly subAccountTransferAssets?: Readonly<Record<string, string>>;
  /**
   * The chain a withdrawal from this venue is paid on, to the person's own wallet (INTAFACED/intafaced#13178): where the
   * venue's bridge or sender pays it, which can differ from the network the wallet signs on. A move that forwards what
   * arrived to a pay-in on another chain is refused before anything is signed. A venue that declares none has no payout
   * chain promised for it (`withdrawalChainOf` reads null).
   */
  readonly withdrawalChainId?: number;
}

/** The chain `venue` pays a withdrawal on, as it declares it; null when it declares none or what it declares is no chain id. */
export function withdrawalChainOf(venue: Pick<UserVenueDescriptor, 'withdrawalChainId'>): number | null {
  const id = venue.withdrawalChainId;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export type VenueTradeSigner = 'owner_wallet' | 'session_key';

/** Who signs `venue`'s trading actions: what it declares, or the owner's wallet when it declares none. */
export function tradesSignedByOf(venue: Pick<UserVenueDescriptor, 'tradesSignedBy'>): VenueTradeSigner {
  return venue.tradesSignedBy === 'session_key' ? 'session_key' : 'owner_wallet';
}

export function withdrawalAssetOf(venue: Pick<UserVenueDescriptor, 'withdrawalAssets'>, asset: string): string {
  return venueAssetOf(venue.withdrawalAssets, asset);
}

/** The asset `venue` moves in a `sub_account_transfer` for the caller's `asset`: what it declares, else `asset` itself. */
export function subAccountTransferAssetOf(venue: Pick<UserVenueDescriptor, 'subAccountTransferAssets'>, asset: string): string {
  return venueAssetOf(venue.subAccountTransferAssets, asset);
}

function venueAssetOf(map: Readonly<Record<string, string>> | undefined, asset: string): string {
  if (!map || !Object.hasOwn(map, asset)) return asset;
  const mapped = map[asset];
  return typeof mapped === 'string' && mapped.trim() !== '' ? mapped : asset;
}

/** How a venue holds positions on one contract: one net position, or a long and a short side by side. */
export type VenuePositionMode = 'one_way' | 'hedge';
const VENUE_POSITION_MODES: readonly VenuePositionMode[] = ['one_way', 'hedge'];

/** The position modes `venue` offers: what it declares, or one-way only when it declares none. */
export function positionModesOf(venue: UserVenueDescriptor): readonly VenuePositionMode[] {
  return venue.positionModes && venue.positionModes.length > 0 ? venue.positionModes : ['one_way'];
}

/** The venue's scheduled cancel as it records it for one account: when it cancels, and what it last did. */
/**
 * The scheduled cancels signed for one account through svc-trade's door and the venue's answers, from svc-trade's store:
 * kept across restarts and shared by every instance, unlike anything an adapter holds in memory.
 */
export interface SignedScheduledCancels {
  /** A signed change whose answer is not known, with no answered change after it: the schedule is not known. */
  readonly unanswered: boolean;
  /** Each change the venue accepted, oldest first: when it was prepared, and the time it set (`null`: removed). */
  readonly accepted: readonly { readonly preparedAt: Date; readonly cancelsAt: Date | null }[];
}

/**
 * The record from each scheduled cancel signed for one account, oldest first: when it was prepared, its intent, and the
 * venue's answer (`null`: none recorded yet, so it may have gone out). A later definite answer makes an earlier lost one
 * moot, as the venue holds one schedule and the later change replaced it.
 */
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
  /** When the venue cancels every open order of the account; `null` when nothing is scheduled. */
  readonly cancelsAt: Date | null;
  /** The last time the schedule fired, and how many orders it cancelled then; `null` when it never fired. */
  readonly lastFired: { readonly firedAt: Date; readonly canceled: number } | null;
}

/** The most orders the venue cancels in one signed action; 0 when it declares none (`cancel_orders` is not offered). */
export function cancelsTakenTogether(venue: Pick<UserVenueDescriptor, 'cancelsPerAction'>): number {
  const n = venue.cancelsPerAction;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/** The most orders the venue takes in one signed action; 1 when it declares none. */
export function ordersTakenTogether(venue: Pick<UserVenueDescriptor, 'ordersPerAction'>): number {
  const n = venue.ordersPerAction;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 1 ? n : 1;
}

export type AgentPermissionReach = 'own_account_only' | 'owner_accounts';

/** The venue's declared reach of a sub-account's agent permission; undeclared reads as reaching the owner's accounts. */
export function agentPermissionReach(venue: UserVenueDescriptor): AgentPermissionReach {
  return venue.agentPermissionReach === 'own_account_only' ? 'own_account_only' : 'owner_accounts';
}

/** True for the TEST simulator and any testnet or partner sandbox. */
export function isTestVenue(venue: UserVenueDescriptor): boolean {
  return venue.proofLevel !== 'live';
}

export interface UserVenue {
  readonly venue: UserVenueDescriptor;

  /** Markets this venue lists for this account and region. Throws `VenueRefusalError('venue_down')` when down. */
  markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>>;

  /**
   * The top `depth` levels a side of the venue's own book for `symbol`. Throws `unknown_market` for a symbol it does not
   * list and `venue_down` when down.
   */
  book(symbol: string, depth: number): Promise<AsOf<VenueBook>>;

  /**
   * The same book pushed as it moves: `listener` hears the book now, then each change, until the returned stop
   * is called. A refusal while watching (the venue down, the market gone) is told to `onRefusal`, and the watch keeps
   * going: the next book heard means it is back. A venue with no push leaves this out, and a reader says it is not offered.
   */
  watchBook?(symbol: string, depth: number, listener: VenueBookListener): () => void;

  /**
   * What `intent` would lock and cost on `account` now, from the same rules
   * `submit` applies, with nothing prepared, signed or sent. Refuses what
   * `prepare` refuses on its face (`unknown_market`, `not_offered`,
   * `leverage_not_set`, ...). A preview is not a quote: the book can move
   * before the order lands.
   */
  preview(account: UserVenueAccount, intent: PlaceUserOrderIntent): Promise<AsOf<VenueOrderPreview>>;

  /**
   * The best bid and ask on `symbol` from the venue's public book, no account. Refuses `unknown_market` for a symbol it
   * does not list. Optional: a venue that publishes no book leaves it out, and a market order then has no worst price.
   */
  bestPrices?(symbol: string): Promise<AsOf<VenueBestPrices>>;

  /**
   * Every listed perpetual's published prices in one read, no account (the markets list's perpetual rows). Optional: a
   * venue (or an adapter) that publishes none leaves it out, and those rows then show no price.
   */
  perpetualPrices?(): Promise<AsOf<readonly VenuePerpetualPrice[]>>;

  /**
   * Every listed spot market's last 24 hours as the venue publishes them, in one read, no account (the markets list's spot
   * rows). Optional: a venue (or an adapter) that publishes none leaves it out, and those rows then show no day's figures.
   */
  spotDays?(): Promise<AsOf<readonly VenueSpotDay[]>>;

  /**
   * The funding rates this venue published for the perpetual `symbol` at each settled interval since `since`, oldest
   * first, no account (J-charts-desk-04 #6: a chart's funding study). Refuses `unknown_market` for a symbol it does not
   * list and `not_offered` for a market with no published funding. Optional: a venue (or an adapter) that does not read
   * its funding history leaves it out, and the chart then refuses the study by name.
   */
  fundingHistory?(symbol: string, since: Date): Promise<AsOf<readonly VenueFundingRow[]>>;

  /**
   * The mark or index price this venue published for the perpetual `symbol` since `since`, oldest first, no account
   * (J-derivatives-08 #6). `known: false` with the venue's reason where it publishes no such series (an index it does not
   * publish), never a series of ours. Optional: absent, the door refuses `not_offered`.
   */
  priceHistory?(
    symbol: string,
    kind: 'mark' | 'index',
    since: Date,
  ): Promise<
    AsOf<{ readonly known: true; readonly value: readonly VenuePriceSample[] } | { readonly known: false; readonly reason: string }>
  >;

  /**
   * The newest `limit` public prints on `symbol`, newest first, no account (J-cex-spot-01 #5: the desk's tape). Refuses
   * `unknown_market` for a symbol it does not list. Optional: a venue (or an adapter) that does not read its prints leaves
   * it out, and the desk then shows the tape refused by name.
   */
  trades?(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>>;

  /**
   * The same prints pushed as they happen: `listener` hears the newest now (oldest first, an empty list when none is
   * held), then each new print once, until the returned stop is called. A refusal while watching is told to `onRefusal`
   * and the watch keeps going; the next prints heard mean it is back. A venue with no push leaves this out.
   */
  watchTrades?(symbol: string, listener: VenueTradesListener): () => void;

  /**
   * The newest `limit` candles of `symbol`'s own prints on `interval`, oldest first, no account (J-cex-spot-01 #5: the
   * desk's chart; J-charts-desk-01: the chart workbench). When `since` is given, only candles whose bucket starts at or
   * after `since` are returned (at most the newest `limit` of those). When `openBefore` is given, only candles that open before
   * it: a chart dragged back reads its older candles a page at a time, and an empty answer is the venue's end. Refuses `unknown_market` for a symbol it does not
   * list. Optional, as `trades`.
   */
  candles?(
    symbol: string,
    interval: VenueCandleInterval,
    query: number | { readonly limit: number; readonly since?: Date; readonly openBefore?: Date },
  ): Promise<AsOf<readonly VenueCandle[]>>;

  /**
   * Build the payload `signer` will sign for `intent`. Sends nothing.
   *
   * Refuses (throws `VenueRefusalError`) what would fail on its face, so the
   * wallet is never asked to sign an action that cannot succeed:
   * `not_offered`, `unknown_market`, `leverage_not_set`, `agent_not_permitted`,
   * `signer_not_authorised` (an owner address that is not the account's, or an
   * agent the venue's `agents()` record does not hold), `builder_fee_not_approved`
   * (the venue's `builderFeeApproval()` is below the order's fee), and
   * `not_offered` for a withdrawal from a sub-account (a venue sub-account has
   * no key of its own; its funds come back by `sub_account_transfer`), and
   * `not_offered` for a sub-account intent on a venue that offers none. Balance
   * checks are the venue's, at submit.
   *
   * ONE PREPARED ACTION PER BUSINESS KEY. The nonce is fixed here, so two
   * prepares of one intent are two digests and two wallet prompts. The caller
   * stores the prepared action and its signature under the intent's business
   * key (`clientOrderKey`, `withdrawalKey`, or one the caller derives for an
   * approval) BEFORE `submit`, and never prepares a stored key again: a double
   * press re-uses the stored action, and asks for one signature. After a
   * `definite: false` answer it reads back (by client id or nonce) and may
   * re-send the same stored bytes. This, not the venue, is the guarantee; the
   * same order intent also always maps to the same `venueClientOrderId`, so a
   * venue that refuses a duplicate client id is a second line of defence.
   */
  prepare(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent): Promise<PreparedVenueAction>;

  /**
   * Send a signed action. Refuses `signature_mismatch` with nothing sent when
   * the signature's digest or signer does not match the prepared action
   * (`assertSignatureMatches`), and must verify the signature bytes
   * themselves against `prepared.signer.address` — the wallet's `signedBy` is
   * a claim, not proof.
   * Re-submitting the same signed action is never a second action: it returns
   * the venue's first answer, or `definite: false, reason: 'already_submitted'`
   * when the venue only says the nonce is used.
   */
  submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome>;

  balances(account: UserVenueAccount): Promise<AsOf<readonly UserVenueBalance[]>>;
  openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>>;
  /** `null` is a confirmed miss: the venue has no order with this client id. */
  orderByClientId(account: UserVenueAccount, venueClientOrderId: string): Promise<AsOf<UserVenueOrder | null>>;
  fills(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFill[]>>;
  positions(account: UserVenueAccount): Promise<AsOf<readonly UserVenuePosition[]>>;
  /** By the signed action's nonce, the only id the venue knows it by. `null` is a confirmed miss. */
  withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>>;
  /**
   * The venue's published withdrawal terms for `asset` (J-bank-31 #3). Optional: a venue whose adapter does not read
   * them leaves it out, and the door refuses the read `not_offered`, so the review shows every term as not known.
   */
  withdrawalTerms?(asset: string): Promise<AsOf<UserVenueWithdrawalTerms>>;
  /**
   * How the venue takes each of its assets as a deposit (J-wallet-24 #5 #6): one row per asset it lists. Optional: a
   * venue whose adapter does not read them leaves it out, and the door refuses the read `not_offered`.
   */
  depositRoutes?(): Promise<AsOf<readonly UserVenueAssetRoute[]>>;
  /**
   * The account's orders in every state, newest placed first, as the venue keeps them (J-cex-spot-06 #1): open, filled,
   * partly filled and cancelled. A venue keeps a bounded history (Hyperliquid: its 2000 most recent orders). Optional: a
   * venue that publishes no order history leaves it out, and the door refuses the read `not_offered`.
   */
  orderHistory?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderRecord[]>>;
  /**
   * The on-chain deposits the venue has seen for this account, newest first (J-dex-protocol-05 #2). Optional: a venue
   * that publishes no deposit list leaves it out, and the door refuses the read `not_offered`.
   */
  deposits?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>>;
  /**
   * The coins credited to this account from outside it (a deposit, or a transfer from another address), oldest first, as
   * the venue records them (J-portfolio-02 #6). Not a fill and not a move between the person's own accounts. Optional: a
   * venue whose adapter does not read them leaves it out, and a coin that arrived that way stays unknown in the lot book.
   */
  arrivals?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueArrival[]>>;
  /**
   * The coins this account sent out to another address, oldest first, as the venue records them (J-wallet-27 #6). Not a
   * withdrawal to a chain and not a move between the person's own accounts. Optional: a venue whose adapter does not read
   * them leaves it out, and the door refuses the read `not_offered`.
   */
  departures?(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeparture[]>>;
  /**
   * The owner's balance in the margin account a market's deployer keeps for it (`UserVenueMarket.marginAccount`), read on
   * the main account. A market with none refuses `not_offered`. Absent on an adapter that does not read it.
   */
  marketMargin?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueMarketMargin>>;
  /** The account's settlements in market events (a deployer's halt, a split) since `since`, oldest first. Absent: not read. */
  settlements?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueSettlement[]>>;
  /**
   * The funding the venue charged or paid on the account's positions since `since`, one payment per position per period
   * it closed, oldest first (J-derivatives-08 #3 #4 #5). Absent: not read, and the door refuses `not_offered`.
   */
  fundingPayments?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFundingPayment[]>>;

  /**
   * The venue's scheduled cancel for this account (J-cex-spot-07), as the venue records it. Present only on a venue whose
   * descriptor declares `scheduledCancel`. `signed` is svc-trade's own record of the scheduled cancels signed for the
   * account through its door: a venue that publishes no read of the schedule it holds answers from it, and without it
   * says the schedule is not known; a venue that reads its own schedule ignores it.
   */
  scheduledCancel?(account: UserVenueAccount, signed?: SignedScheduledCancels): Promise<AsOf<UserVenueScheduledCancel>>;
  /**
   * The venue's published fee tiers, and with an account its tier, counted volume and rates as the venue reports them
   * (J-cex-spot-10 #2 #6). Absent on an adapter that does not read them; the door then refuses `not_offered`.
   */
  feeStatus?(account: UserVenueAccount | null): Promise<AsOf<VenueFeeStatus>>;
  /** The most the account has approved for `builder`, in bps; zero when never approved. */
  builderFeeApproval(account: UserVenueAccount, builder: string): Promise<AsOf<Amount>>;
  /**
   * The venue's own builder-fee totals for `builder` (OWNER 288 change 1e), or not known: a venue that publishes none,
   * or a figure whose meaning is not settled yet, answers `{ known: false }`, never a zero. Absent on an adapter that
   * does not read them; the recon then reads the venue's totals as not known.
   */
  builderTotals?(builder: string): Promise<AsOf<MaybeKnown<VenueBuilderTotals>>>;
  /**
   * Every claim of builder fees the venue records for `builder`, oldest first (J-derivatives-17: "the venue records each
   * claim of our builder fees"). Absent on an adapter that does not read the claim record; nothing is then collected.
   */
  builderClaims?(builder: string): Promise<AsOf<readonly UserVenueBuilderClaim[]>>;
  /**
   * Our builder address's account mode as the venue reports it, and the mode the venue requires for it to accrue builder
   * fees (J-ops-console-28). Absent on an adapter that does not read it; the console then reads the mode as unknown.
   */
  builderAccountMode?(builder: string): Promise<AsOf<VenueBuilderAccountMode>>;
  agents(account: UserVenueAccount): Promise<AsOf<readonly UserVenueAgent[]>>;
  /**
   * The account's leverage setting on `symbol`, or `null` when none is set
   * (a venue with a default per market reports that default). What the Review
   * screen's margin is computed from, and what an `update_leverage` answer
   * that is not definite is read back by.
   */
  leverage(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLeverage | null>>;

  /**
   * What `update_leverage` to `leverageBps` in `marginMode` would do to the open position on `symbol` (J-derivatives-05 #4),
   * read before anything is signed. Refuses what `prepare` refuses on its face (above the cap, a mode not offered).
   * Optional: a venue that reads none leaves it out, and the app says the venue states no margin difference.
   */
  leverageChange?(
    account: UserVenueAccount,
    symbol: string,
    leverageBps: number,
    marginMode: VenueMarginMode,
  ): Promise<AsOf<UserVenueLeverageChange>>;

  /**
   * The open isolated position's margin on `symbol` and the venue's limit for removing it (J-derivatives-06 #2 #3).
   * Refuses `venue_rejected` with no isolated position open there. Optional: a venue that reads none leaves it out.
   */
  isolatedMargin?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueIsolatedMargin>>;
  /**
   * One signed `update_isolated_margin` by its nonce, as the venue applied it. `null` is a confirmed miss: the venue
   * applied no change under that nonce. Optional: a venue that reads none leaves it out, and a change whose answer was
   * lost stays unsettled.
   */
  marginChange?(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueMarginChange | null>>;
  /** The account's margin summary as the venue reports it (J-derivatives-06 #1). Optional: absent, not read. */
  accountSummary?(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary>>;
  /**
   * The account's value and its P&L over `range`, as the venue reports them. Optional: absent, the venue
   * publishes none and the door refuses `not_offered`.
   */
  accountHistory?(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>>;
  /** The account's mode, its spot and perps balances in standard mode, and its daily action count (J-derivatives-29). */
  accountMode?(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>>;
  /**
   * The position mode the account holds `symbol` in, as the venue reports it (J-derivatives-05 #3). A venue with one mode
   * need not offer the read: its descriptor's one mode is the mode.
   */
  positionMode?(account: UserVenueAccount, symbol: string): Promise<AsOf<VenuePositionMode>>;
  /** The vaults the venue lists, each with its lock-up, profit share, value and past return (J-derivatives-31 #1). */
  vaults?(): Promise<AsOf<readonly UserVenueVault[]>>;
  /** The account's vault positions, its account value as the venue counts it, and its vault transfers (J-derivatives-31). */
  vaultHoldings?(account: UserVenueAccount): Promise<AsOf<UserVenueVaultHoldings>>;
  /** The venue's staking terms: validators, reward rate, discount tiers, lock-up, queue and its limit (J-cex-spot-21 #1). */
  staking?(): Promise<AsOf<UserVenueStaking>>;
  /** The account's staking balance, delegations, queued and arrived withdrawals and rewards (J-cex-spot-21). */
  stakingAccount?(account: UserVenueAccount): Promise<AsOf<UserVenueStakingAccount>>;

  /**
   * The account's position's liquidation state on `symbol` and the venue's price and fee rules (J-derivatives-07 #1 #3).
   * Optional: a venue (or an adapter) that reads none leaves it out, and the door refuses `not_offered`.
   */
  liquidationStatus?(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLiquidationStatus>>;
  /** The account's liquidations the venue reports since `since`, oldest first, each with its parts (J-derivatives-07 #2). */
  liquidations?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>>;
  /** The venue's insurance fund, or `known: false` where it publishes none, never a zero (J-derivatives-07 #4). */
  insuranceFund?(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>>;
  /** The venue's auto-deleveraging rules and their version, or `null` where it publishes none (J-derivatives-07 #5). */
  adlRules?(): Promise<AsOf<UserVenueAdlRules | null>>;
  /** The account's auto-deleveragings since `since`, oldest first, with the venue's notice (J-derivatives-07 #6). */
  deleverages?(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueDeleverage[]>>;
  /**
   * The newest `limit` public liquidation and auto-deleveraging alerts, newest first, on `symbol` or on every market when
   * `null`, with no account identity (J-derivatives-07 #7). Optional, as the reads above.
   */
  liquidationAlerts?(symbol: string | null, limit: number): Promise<AsOf<readonly VenueLiquidationAlert[]>>;
}

/**
 * The sub-account reads, for a venue that offers sub-accounts. Separate from
 * `UserVenue` so a venue (or a transport) that has not built them yet is not
 * made to pretend: its `prepare` refuses the two sub-account intents
 * `not_offered`, and a caller needing these reads checks `hasSubAccountReads`.
 */
export interface UserVenueSubAccountReads {
  /** The owner's sub-accounts. `account` is the main account (`subAccount: null`). */
  subAccounts(account: UserVenueAccount): Promise<AsOf<readonly UserVenueSubAccount[]>>;
  /** A transfer by its signed nonce, on the main account that signed it. `null` is a confirmed miss. */
  transfer(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueTransfer | null>>;
}

export function hasSubAccountReads(venue: UserVenue): venue is UserVenue & UserVenueSubAccountReads {
  const v = venue as Partial<UserVenueSubAccountReads>;
  return typeof v.subAccounts === 'function' && typeof v.transfer === 'function';
}

// PURE GUARDS every implementation and every caller share

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUSINESS_KEY_RE = /^[a-z][a-z0-9.-]*:.+$/;

/**
 * Map a business key to the venue's 128-bit client order id (`0x` + 32 hex,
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
  // sha256 from @noble/hashes, not node:crypto, so the app's browser bundle can carry this package.
  const hex = bytesToHex(sha256(utf8ToBytes(`${venueId}\u0000${key}`))).slice(0, 32);
  return `0x${hex}`;
}

/**
 * The one business-key rule (AGENTS.md floor 3): refuses `invalid_client_order_key` for a missing or blank key, a bare
 * UUID, or a key without a `<kind>:` prefix. Returns the trimmed key.
 */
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

/**
 * Refuse, before anything is signed: an `owner` signer whose address is not
 * the account's owner, and an owner-only intent from an agent key. Whether an
 * agent key is approved on the account is the venue's record (`agents()`),
 * which `prepare` reads; this guard needs no venue.
 */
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

/**
 * Refuse a signature that does not belong to the prepared action. Nothing is sent.
 *
 * A cheap pre-check on what the wallet claims, NOT verification: `signedBy` is
 * the wallet's own report. Every `submit` must also verify the signature
 * bytes against the prepared signer (a real venue does so itself; the TEST
 * simulator must recover the signer the same way).
 */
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

/**
 * A TEST venue (simulator, testnet, partner sandbox) is refused unless
 * `appEnv` is exactly `dev` or `test` — the same rule as `isExplicitDevOrTest`
 * (packages/config/src/app-env.ts), restated here so this package keeps no
 * config dependency — or the process is in the beta posture: `appEnv` exactly
 * `staging` and `betaPosture` (raw `INTAFACED_BETA_POSTURE`) exactly
 * `test-networks` (`isBetaPosture`, same file). Pass the RAW values, never a
 * parsed config value that defaults to `dev`: unset, blank and anything else
 * count as live.
 */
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
