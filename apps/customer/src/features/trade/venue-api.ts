import { z } from 'zod';
import { authoredRefusal, type ApiClient, type ApiResult } from '../../shared/api';
import type { WalletRead, WalletReader } from './venue/wallet-reads';
import { ENTRY_EXITS_LIST } from '@intafaced/contracts/trade-entry-exits-procedures';
import { VENUE_ORDER_LABELS_LIST } from '@intafaced/contracts/trade-venue-order-labels-procedures';
import { venueAgentsSchema, venueDeparturesSchema } from '@intafaced/contracts/protocol-venue-account';
import { decimalSchema, formatAmount, parseAmount } from '../../shared/money';
import { fundingSchema } from '@intafaced/contracts/customer-screens-charts-studies-data';
import type { TypedDataDocument } from '../protocol';
import {
  type MaybeKnown,
  asOf,
  venueStatusSchema,
  type VenueTimeInForce,
  type VenueMarginMode,
  type VenueAccountMode,
  type VenuePositionMode,
  venueMarketSchema,
  venueMarketMarginSchema,
  venueScheduledCancelSchema,
  venueStatementJobSchema,
  venueFundingPaymentSchema,
  venueSettlementSchema,
  venueBestPricesReadSchema,
  venueBookReadSchema,
  venueTradesReadSchema,
  venueCandlesReadSchema,
  venueBalanceSchema,
  venueOrderSchema,
  venueHistoryPageSchema,
  type VenueHistoryQuery,
  venueOrderRecordSchema,
  venueOrderPageSchema,
  venueFillSchema,
  venueArrivalSchema,
  venuePositionSchema,
  venueLeverageChangeSchema,
  venueIsolatedMarginSchema,
  venueAccountSummarySchema,
  venueAccountHistorySchema,
  type VenueHistoryRange,
  venueAccountModeSchema,
  venuePositionModeSchema,
  venueVaultSchema,
  venueVaultHoldingsSchema,
  venueStakingSchema,
  venueStakingAccountSchema,
  venueLiquidationSchema,
  venueLiquidationStatusSchema,
  venueInsuranceFundSchema,
  venueAdlDisclosureSchema,
  venueDeleverageSchema,
  venueLiquidationAlertSchema,
  venueWithdrawalSchema,
  venueLeverageSchema,
  venuePublicFeesSchema,
  venueFeeTierSchema,
  venuePreviewSchema,
  marketVenuesSchema,
  routePreviewSchema,
  type VenueOutcome,
  preparedAnswerSchema,
  type PreparedAnswer,
  submitAnswerSchema,
  protectionViewSchema,
  protectionCreatedSchema,
  protectionAgentSchema,
  agentRevokeAnswerSchema,
  type ProtectionRequest,
  type SpotOrderKind,
  spotConditionalSchema,
  spotConditionalCreatedSchema,
  venueGatedContractSchema,
  venueEligibleSchema,
  venueBuilderFeeRowSchema,
  agentAccountsReadSchema,
  venueSubAccountSchema,
  venueStatementFileSchema,
  protectionListSchema,
  breakevenAnswerSchema,
  triggerMoveAnswerSchema,
  type BreakevenRequest,
  type TriggerMoveRequest,
  spotConditionalListSchema,
  spotFeeReviewSchema,
} from '@intafaced/contracts/trade-venue-door';

/** The door's reply schemas live once in contracts; this file keeps the calls and the app's own helpers. */
export * from '@intafaced/contracts/trade-venue-door';

/**
 * The customer's own account on a user-signed venue, through svc-trade's user-venue door (B1). The venue is the record of
 * balances, locks, fills, positions and withdrawals: every figure here is the venue's, with the venue's as-of time, and
 * every Amount is a decimal string. A figure the venue does not publish is `known: false` and is shown as "not known".
 *
 * Prepare → the person's wallet signs → submit. The app keeps nothing but the business key of an action: the door stores
 * the prepared action and its first signature under that key, so a second prepare of the key returns the same action (one
 * wallet prompt), and an answer that is not definite is read back by its client id or nonce, never sent as a new action.
 */

/** The signature this page made for one prepared action, kept in memory only. */
export interface KeptSignature {
  digest: string;
  signature: string;
  signedBy: string;
}

/**
 * What to do with the door's answer to a prepare, given what this page itself knows about the key:
 * - a definite answer already recorded stands (`outcome`);
 * - a signed action with no definite answer is read back (`unknown`) and never sent again, unless this page's own last
 *   submit of it was refused definitely before it was sent (`resend` the same bytes);
 * - an unsigned action another tab or press is prompting for (`reused` and not this page's own prompt) waits for that
 *   prompt; a second press here prompts here (`sign`);
 * - otherwise the wallet signs (`sign`).
 */
export type PreparedStep =
  | { step: 'outcome'; outcome: Extract<VenueOutcome, { definite: true }> }
  | { step: 'unknown' }
  | { step: 'resend'; signature: KeptSignature }
  | { step: 'wait' }
  | { step: 'sign' };

export function preparedStep(
  answer: Pick<PreparedAnswer, 'signed' | 'reused' | 'lastOutcome'>,
  local: { kept: KeptSignature | undefined; refusedBeforeSend: boolean; promptedHere: boolean },
): PreparedStep {
  const last = answer.lastOutcome;
  if (answer.signed) {
    if (last?.definite) return { step: 'outcome', outcome: last };
    if (!last && local.kept && local.refusedBeforeSend) return { step: 'resend', signature: local.kept };
    return { step: 'unknown' };
  }
  if (answer.reused && !local.promptedHere) return { step: 'wait' };
  return { step: 'sign' };
}

/** One conditional spot order: only the price fields its kind takes are sent. Amounts are decimal strings. */
export interface SpotConditionalRequest {
  owner: string;
  symbol: string;
  kind: SpotOrderKind;
  side: 'buy' | 'sell';
  quantity: string;
  triggerPrice?: string;
  limitPrice?: string;
  takeProfitPrice?: string;
  entryPrice?: string;
  entryTif?: 'GTC' | 'IOC';
  closePrice?: string;
  /** A good-till-date order's expiry, an ISO time (J-cex-spot-03 #7). */
  expireAt?: string;
  clientOrderId: string;
  /** Who signs the person's own orders here: the owner's wallet when absent, or the desk's trading session key. */
  signer?: { role: 'owner' | 'agent'; address: string };
}

export interface OrderIntent {
  kind: 'place_order';
  symbol: string;
  side: 'buy' | 'sell';
  type: 'limit' | 'market';
  amount: string;
  /** A limit's price, or a market order's worst accepted price (its slippage limit). */
  price: string;
  timeInForce: VenueTimeInForce;
  reduceOnly: boolean;
  /** Optional trader label stored with the order by our door (J-derivatives-04 #2). */
  label?: string | null;
  clientOrderKey: string;
  /** Our builder fee is the door's (the owner value), never the browser's. */
  builderFee: null;
}
export type VenueIntent =
  | OrderIntent
  // Orders the venue takes in one signed action (J-derivatives-03 #9), each keyed `<actionKey>:<part>`.
  | { kind: 'place_orders'; actionKey: string; orders: OrderIntent[] }
  | { kind: 'cancel_order'; symbol: string; clientOrderKey: string }
  // J-cex-spot-05: a resting order lowered in place, replaced in one signed action, or several cancelled in one, each
  // named by the venue's own client id, so an order placed from any page can be changed.
  | { kind: 'amend_order'; symbol: string; venueClientOrderId: string; amount: string; price: string }
  | { kind: 'replace_order'; symbol: string; venueClientOrderId: string; order: OrderIntent }
  | { kind: 'cancel_orders'; orders: Array<{ symbol: string; venueClientOrderId: string }> }
  // J-cex-spot-07: the venue's own scheduled cancel; the door times it from now (`time` is set there), timeout 0 removes it.
  | { kind: 'schedule_cancel'; timeoutSec: number; time: null }
  | { kind: 'update_leverage'; symbol: string; leverageBps: number; marginMode: VenueMarginMode }
  | { kind: 'approve_builder_fee'; builder: string; maxFeeBps: string }
  | { kind: 'withdraw'; asset: string; amount: string; destination: string; withdrawalKey: string }
  // The person's own sub-account (J-portfolio-04 #2): opened and moved into, each signed on the main account.
  | { kind: 'create_sub_account'; name: string; subAccountKey: string }
  | {
      kind: 'sub_account_transfer';
      subAccount: string;
      direction: 'into_sub_account' | 'out_of_sub_account';
      asset: string;
      amount: string;
      moveKey: string;
    }
  | {
      kind: 'market_margin_transfer';
      symbol: string;
      direction: 'into_market' | 'out_of_market';
      asset: string;
      amount: string;
      moveKey: string;
    }
  // J-derivatives-06 #2 #3: margin added to or removed from an open isolated position, one signed venue change.
  | { kind: 'update_isolated_margin'; symbol: string; direction: 'add' | 'remove'; amount: string; changeKey: string }
  // J-derivatives-29: USDC moved between the account's own perps and spot balances, and the account's mode changed, each
  // the person's own signed venue action.
  | { kind: 'spot_perps_transfer'; direction: 'perps_to_spot' | 'spot_to_perps'; asset: string; amount: string; moveKey: string }
  | { kind: 'set_account_mode'; mode: VenueAccountMode; changeKey: string }
  // J-derivatives-05 #3 #7: one perpetual switched between one-way and hedge mode, and an open position moved between the
  // main account and a sub-account, each offered only where the venue offers it and signed by the person's wallet.
  | { kind: 'set_position_mode'; symbol: string; mode: VenuePositionMode; changeKey: string }
  | { kind: 'move_position'; subAccount: string; direction: 'into_sub_account' | 'out_of_sub_account'; symbol: string; moveKey: string }
  // J-derivatives-31 #2 #5: USDC put into a venue vault or taken out of it, the person's own signed venue transfer.
  | { kind: 'vault_transfer'; vault: string; direction: 'deposit' | 'withdraw'; asset: string; amount: string; moveKey: string }
  // J-cex-spot-21: HYPE moved between spot and staking, and delegated to or undelegated from a validator, each the person's
  // own signed venue action.
  | { kind: 'staking_transfer'; direction: 'to_staking' | 'to_spot'; asset: string; amount: string; moveKey: string }
  | { kind: 'staking_delegate'; validator: string; direction: 'delegate' | 'undelegate'; asset: string; amount: string; moveKey: string };

/** A key part: lowercase, no separators the door's key shape reserves. */
const part = (value: string) => value.toLowerCase().replace(/[^a-z0-9.-]/g, '-');

/**
 * The id of one reviewed draft: minted once when Review is pressed and held for every retry of that draft, so a double
 * press, a lost answer or a reload sends the same client order id. A new draft gets a new one.
 */
export function draftId(now: number = Date.now(), counter: number = 0): string {
  return `${now.toString(36)}${counter.toString(36)}`;
}

export const keys = {
  order: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:${draft}`,
  close: (owner: string, symbol: string, draft: string) => `close:${part(owner)}:${part(symbol)}:${draft}`,
  cancel: (clientOrderKey: string) => `cancel:${clientOrderKey}`,
  /** One reverse of a position: its close is `<key>:close` and its open `<key>:open`, each under the one reverse key. */
  reverse: (owner: string, draft: string) => `order:${part(owner)}:reverse:${draft}`,
  /** One split order batch (J-derivatives-02 #5): children are `<key>:1`, `<key>:2`, ... under this action key. */
  split: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:split:${draft}`,
  /** The person's own sub-account, by its name: a second press opens the same one (user-venue-door.ts OWN_SUB_ACCOUNT_PREFIX). */
  ownSubAccount: (owner: string, name: string) => `own:sub-account:${part(owner)}:${part(name.trim())}`,
  /** One move between the main account and an own sub-account, by its reviewed draft (OWN_MOVE_PREFIX). */
  ownMove: (owner: string, draft: string) => `own:move:${part(owner)}:${draft}`,
  leverage: (owner: string, symbol: string, mode: VenueMarginMode, leverageBps: number, draft: string) =>
    `leverage:${part(owner)}:${part(symbol)}:${mode}:${leverageBps}:${draft}`,
  /**
   * One asking for our builder-fee approval, by the draft minted when the page asked: a double press or a lost answer is
   * the same approval, and an approval asked again after a revoke (J-derivatives-30 #4) is a new one, never the stored
   * answer of the approval it revoked.
   */
  builderApproval: (owner: string, builder: string, maxFeeBps: string, venueId: string | undefined, draft: string) =>
    venueId
      ? `builder-approval:${part(owner)}:${part(venueId)}:${part(builder)}:${maxFeeBps}:${draft}`
      : `builder-approval:${part(owner)}:${part(builder)}:${maxFeeBps}:${draft}`,
  /** One reviewed revoke of our builder-fee approval on one venue (J-derivatives-30 #3): pressed again, the same revoke. */
  builderRevoke: (owner: string, venueId: string, builder: string, draft: string) =>
    `builder-revoke:${part(owner)}:${part(venueId)}:${part(builder)}:${draft}`,
  withdraw: (owner: string, draft: string) => `withdraw:${part(owner)}:${draft}`,
  /** One lowering of a resting order, by the venue's client id and the amount left: the same change asked twice is one. */
  amend: (owner: string, venueClientOrderId: string, amount: string) =>
    `amend:${part(owner)}:${part(venueClientOrderId)}:${canonicalDecimal(amount)}`,
  /** One reviewed cancel-and-replace; its replacement is placed under `<key>:new`'s own client id. */
  replace: (owner: string, draft: string) => `replace:${part(owner)}:${draft}`,
  replacement: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:replace-${draft}`,
  /** One confirmed batch cancel. */
  cancelBatch: (owner: string, draft: string) => `cancel-batch:${part(owner)}:${draft}`,
  /** One press of the dead-man switch: arming, refreshing or removing the venue's scheduled cancel (J-cex-spot-07). */
  scheduleCancel: (owner: string, draft: string) => `schedule-cancel:${part(owner)}:${draft}`,
  /** One reviewed margin change on an isolated position (J-derivatives-06 #2 #3). */
  isolatedMargin: (owner: string, symbol: string, direction: 'add' | 'remove', draft: string) =>
    `margin:${part(owner)}:${part(symbol)}:${direction}:${draft}`,
  marketMargin: (owner: string, symbol: string, direction: 'into_market' | 'out_of_market', draft: string) =>
    `market-margin:${part(owner)}:${part(symbol)}:${direction === 'into_market' ? 'in' : 'out'}:${draft}`,
  /** One reviewed move between perps and spot (J-derivatives-29 #3 #4): the same move sent again is the same key. */
  spotPerpsMove: (owner: string, direction: 'perps_to_spot' | 'spot_to_perps', draft: string) =>
    `class-move:${part(owner)}:${direction === 'perps_to_spot' ? 'to-spot' : 'to-perps'}:${draft}`,
  /** One reviewed change of the account's mode (J-derivatives-29 #7 #8). */
  accountMode: (owner: string, mode: VenueAccountMode, draft: string) => `account-mode:${part(owner)}:${part(mode)}:${draft}`,
  /** One switch of a perpetual's position mode (J-derivatives-05 #3). */
  positionMode: (owner: string, symbol: string, mode: VenuePositionMode, draft: string) =>
    `position-mode:${part(owner)}:${part(symbol)}:${mode === 'hedge' ? 'hedge' : 'one-way'}:${draft}`,
  /** One move of an open position between the main account and a sub-account (J-derivatives-05 #7). */
  positionMove: (owner: string, draft: string) => `position-move:${part(owner)}:${draft}`,
  /** One reviewed move into or out of a vault (J-derivatives-31 #2 #5): the same move sent again is the same key. */
  vaultMove: (owner: string, vault: string, direction: 'deposit' | 'withdraw', draft: string) =>
    `vault-move:${part(owner)}:${part(vault)}:${direction}:${draft}`,
  /** One reviewed move between spot and staking (J-cex-spot-21 #2 #7 #9): the same move sent again is the same key. */
  stakeMove: (owner: string, direction: 'to_staking' | 'to_spot', draft: string) =>
    `stake-move:${part(owner)}:${direction === 'to_staking' ? 'to-staking' : 'to-spot'}:${draft}`,
  /** One reviewed delegation or undelegation (J-cex-spot-21 #3 #6). */
  delegation: (owner: string, validator: string, direction: 'delegate' | 'undelegate', draft: string) =>
    `delegation:${part(owner)}:${part(validator)}:${direction}:${draft}`,
};

/** The canonical decimal a service hashes (`formatAmount`): no trailing zeros, no plus sign. */
export function canonicalDecimal(value: string): string {
  return formatAmount(parseAmount(value.trim()));
}

/** A sum of the venue's own figures; `null` when any of them is not known. */
export function sumKnown(values: ReadonlyArray<MaybeKnown<string>>): string | null {
  let total = 0n;
  for (const v of values) {
    if (!v.known) return null;
    total += parseAmount(v.value);
  }
  return formatAmount(total);
}

export function sumDecimals(values: readonly string[]): string {
  return formatAmount(values.reduce((total, v) => total + parseAmount(v), 0n));
}

/** True when `value` is a whole multiple of `step` (tick or lot), compared exactly. */
export function onStep(value: string, step: string): boolean {
  try {
    const v = parseAmount(value);
    const s = parseAmount(step);
    return s > 0n && v > 0n && v % s === 0n;
  } catch {
    return false;
  }
}

/** `percent` (whole number) of `size`, rounded down to the lot. */
export function partOf(size: string, percent: number, lot: string): string {
  const s = parseAmount(size);
  const l = parseAmount(lot);
  const raw = (s * BigInt(percent)) / 100n;
  return formatAmount(l > 0n ? (raw / l) * l : raw);
}

/** Basis points of 1x, as the venue keeps leverage (`100_000` is 10x). */
export const leverageBpsOf = (times: number) => Math.round(times * 10_000);
export const leverageTimes = (bps: number) => bps / 10_000;

/**
 * The venue's typed data as the wallet signs it. The venue's payload leaves `EIP712Domain` implicit; a wallet request
 * declares it, field for field from the domain in the order EIP-712 hashes them, so the wallet signs the same digest.
 */
export function walletTypedData(typedData: PreparedAnswer['prepared']['typedData']): TypedDataDocument {
  const order = ['name', 'version', 'chainId', 'verifyingContract', 'salt'] as const;
  const kind: Record<(typeof order)[number], string> = {
    name: 'string',
    version: 'string',
    chainId: 'uint256',
    verifyingContract: 'address',
    salt: 'bytes32',
  };
  const domain = typedData.domain;
  const declared = order.filter((name) => domain[name] !== undefined).map((name) => ({ name, type: kind[name] }));
  return {
    types: { EIP712Domain: declared, ...typedData.types },
    primaryType: typedData.primaryType,
    domain: domain as TypedDataDocument['domain'],
    message: typedData.message,
  };
}

// ── The person's own-wallet reads, from their own browser where the door names the venue's read endpoint ──

/** How long the door's answer on where wallet reads go is kept, and how soon a failed ask is tried again. */
const WALLET_READS_KEPT_MS = 300_000;
const WALLET_READS_RETRY_MS = 30_000;
const walletReaders = new WeakMap<ApiClient, { at: number; ttl: number; reader: Promise<WalletReader | null> }>();

/** This page's reader of the venue's public endpoint, or null when the door names none: read from the door's status. */
function walletReaderOf(api: ApiClient): Promise<WalletReader | null> {
  const now = Date.now();
  const kept = walletReaders.get(api);
  if (kept && now - kept.at < kept.ttl) return kept.reader;
  const entry = { at: now, ttl: WALLET_READS_KEPT_MS, reader: Promise.resolve<WalletReader | null>(null) };
  entry.reader = api.rest('/venue/status', venueStatusSchema).then(async (status) => {
    if (!status.ok) {
      entry.ttl = WALLET_READS_RETRY_MS;
      return null;
    }
    const s = status.data;
    if (!s.enabled || !s.available || !s.walletReads) return null;
    // The venue's own read code loads only for a door that names the endpoint; while it cannot load, reads go through the
    // door. The person's own order labels come from the door's record, which reads nothing at the venue (J-derivatives-04 #2).
    const code = await import('./venue/wallet-reads').catch(() => null);
    if (!code) {
      entry.ttl = WALLET_READS_RETRY_MS;
      return null;
    }
    return code.walletReader(
      { venueId: s.venue.id, baseUrl: s.walletReads.baseUrl, perpDexs: s.walletReads.perpDexs },
      undefined,
      async (owner) => {
        const read = await api.call(VENUE_ORDER_LABELS_LIST, { owner });
        if (!read.ok) return read;
        const labels = new Map(read.data.labels.map((l) => [l.venueClientOrderId.toLowerCase(), l.label] as const));
        const types = new Map((read.data.types ?? []).map((t) => [t.venueClientOrderId.toLowerCase(), t.type] as const));
        return { ok: true, data: { labels, types } };
      },
    );
  });
  walletReaders.set(api, entry);
  return entry.reader;
}

/** An order-history read's filters and page marker, without the account it names (the reader reads that by address). */
function historyArgs(query: Record<string, string | undefined>): Record<string, string | undefined> {
  const { owner: _owner, subAccount: _subAccount, venueId: _venueId, ...filters } = query;
  return filters;
}

/**
 * Whether a venue read was refused because the venue publishes none of it (`trade.venue.not_offered`): a room reads
 * that as "not published by this venue", never as a read that failed, and never shows the venue's own code name.
 */
export function isNotOffered(failure: { readonly code?: string } | null | undefined): boolean {
  return failure?.code === 'trade.venue.not_offered';
}

/**
 * The whole seconds a refused call waits for, when the door refused it only because the venue's request limit holds its
 * reads (`trade.venue.venue_down` with `retryAfterSeconds`): a wait with a known end, nothing sent. Null for anything else.
 */
export function heldReadSeconds(answer: ApiResult<unknown>): number | null {
  if (answer.ok || answer.code !== 'trade.venue.venue_down') return null;
  const s = answer.retryAfterSeconds;
  return typeof s === 'number' && Number.isInteger(s) && s > 0 ? s : null;
}

/** How long, in all, one preview waits through held reads before it answers with the hold: five minutes. */
export const PREVIEW_HOLD_WAIT_MAX_MS = 300_000;

/** What a preview does while the venue's request limit holds its reads: told each wait, and stopped by `signal`. */
export type HoldWait = {
  /** Told the whole seconds of each wait as it starts, and null once an answer that is not a hold has come. */
  readonly onWait?: (seconds: number | null) => void;
  readonly signal?: AbortSignal;
  /** The most it waits in all, in ms, before it answers with the hold; `PREVIEW_HOLD_WAIT_MAX_MS` when absent. */
  readonly maxMs?: number;
};

/** Resolves after `ms`, or at once when `signal` is aborted (the shared `sleep` cannot be stopped). */
function pauseUnlessStopped(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * One call asked again by itself each time the venue's request limit holds its reads, after the hold the door names,
 * until it answers otherwise, `signal` stops it, or `wait.maxMs` (else `PREVIEW_HOLD_WAIT_MAX_MS`) has passed. Only for a call that a
 * held read leaves undone and that is asked again under the same business key: a preview, a prepare (stored under its
 * `actionKey`), and a protection create (svc-trade reads every market, position and agent before it stores anything,
 * and stores once per `clientOrderId`). A hold is never a reason to send a submit twice.
 */
export async function throughHeldReads<T>(call: () => Promise<ApiResult<T>>, wait: HoldWait = {}): Promise<ApiResult<T>> {
  let answer = await call();
  let waitedMs = 0;
  for (let seconds = heldReadSeconds(answer); seconds !== null; seconds = heldReadSeconds(answer)) {
    if (wait.signal?.aborted || waitedMs + seconds * 1000 > (wait.maxMs ?? PREVIEW_HOLD_WAIT_MAX_MS)) return answer;
    wait.onWait?.(seconds);
    await pauseUnlessStopped(seconds * 1000, wait.signal);
    if (wait.signal?.aborted) return answer;
    waitedMs += seconds * 1000;
    answer = await call();
  }
  wait.onWait?.(null);
  return answer;
}

export function venueApi(api: ApiClient) {
  const read = <T>(path: string, schema: z.ZodType<T>, query: Record<string, string | undefined>, signal?: AbortSignal) =>
    api.rest(`/venue${path}`, schema, { query, signal });
  const write = <T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<ApiResult<T>> =>
    api.rest(`/venue${path}`, schema, { method: 'POST', body });
  /**
   * A main account's own reads at the venue (`WalletRead`: fills, balances, positions, leverage, funding and the rest) on the door's own venue:
   * from this browser where the door names the venue's read endpoint, else through the door. A sub-account, or another venue, always reads through the door,
   * which checks the sub-account is listed under the owner.
   */
  const ownRead = async <T>(
    which: WalletRead,
    path: string,
    schema: z.ZodType<T>,
    query: Record<string, string | undefined> & {
      owner: string;
      since?: string;
      clientOrderId?: string;
      range?: VenueHistoryRange;
      symbol?: string;
    },
    signal?: AbortSignal,
  ): Promise<ApiResult<T>> => {
    if (!query.subAccount) {
      const reader = await walletReaderOf(api);
      if (signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
      if (reader && (query.venueId === undefined || query.venueId === reader.venueId))
        return reader.read(
          which,
          query.owner,
          schema,
          which === 'orderByClientId'
            ? query.clientOrderId
            : which === 'orderHistory'
              ? historyArgs(query)
              : which === 'accountHistory'
                ? query.range
                : which === 'leverage' || which === 'isolatedMargin'
                  ? query.symbol
                  : query.since,
        );
    }
    return read(path, schema, query, signal);
  };
  return {
    status: (signal?: AbortSignal) => api.rest('/venue/status', venueStatusSchema, { signal }),
    markets: (signal?: AbortSignal, venueId?: string) => read('/markets', asOf(z.array(venueMarketSchema)), { venueId }, signal),
    bestPrices: (symbol: string, signal?: AbortSignal) => read('/best-prices', venueBestPricesReadSchema, { symbol }, signal),
    book: (symbol: string, depth: number, signal?: AbortSignal) =>
      read('/book', venueBookReadSchema, { symbol, depth: String(depth) }, signal),
    trades: (symbol: string, limit: number, signal?: AbortSignal) =>
      read('/trades', venueTradesReadSchema, { symbol, limit: String(limit) }, signal),
    candles: (symbol: string, interval: string, limit: number, signal?: AbortSignal, before?: string) =>
      read('/candles', venueCandlesReadSchema, { symbol, interval, limit: String(limit), before }, signal),
    gatedList: (signal?: AbortSignal) => read('/gated-list', asOf(z.array(venueGatedContractSchema)), {}, signal),
    balances: (owner: string, signal?: AbortSignal, subAccount?: string, venueId?: string) =>
      ownRead('balances', '/balances', asOf(z.array(venueBalanceSchema)), { owner, subAccount, venueId }, signal),
    /** The keys the venue lists as trading for the account, each with when it ends (J-wallet-27 #4). */
    agents: (owner: string, signal?: AbortSignal) => ownRead('agents', '/agents', venueAgentsSchema, { owner }, signal),
    /** The sends out of the account to another address, as the venue records them (J-wallet-27 #6). */
    departures: (owner: string, signal?: AbortSignal) => ownRead('departures', '/departures', venueDeparturesSchema, { owner }, signal),
    openOrders: (owner: string, signal?: AbortSignal) =>
      ownRead('openOrders', '/orders/open', asOf(z.array(venueOrderSchema)), { owner }, signal),
    /** The orders this person's door kept on the owner's accounts, oldest first, a page at a time (J-agents-21 #7). */
    keptOrders: (owner: string, cursor?: string, signal?: AbortSignal) => read('/orders', venueOrderPageSchema, { owner, cursor }, signal),
    /** The person's agent accounts, each with its owner wallet and venue sub-account (J-agents-21). */
    agentAccounts: (signal?: AbortSignal) => read('/agent-accounts', agentAccountsReadSchema, {}, signal),
    /** The account's orders in every state as the venue keeps them, filtered and a page at a time (J-cex-spot-06 #1). */
    orderHistory: (owner: string, query: VenueHistoryQuery, signal?: AbortSignal) =>
      ownRead('orderHistory', '/orders/history', venueHistoryPageSchema, { ...query, owner }, signal),
    /** Our record of one order: amendments the venue accepted, and our builder fee on it (J-cex-spot-06 #5 #10). */
    orderRecord: (owner: string, clientOrderId: string, signal?: AbortSignal) =>
      read('/orders/record', venueOrderRecordSchema, { owner, clientOrderId }, signal),
    orderByClientId: (owner: string, clientOrderId: string, signal?: AbortSignal) =>
      ownRead('orderByClientId', '/orders/by-client-id', asOf(venueOrderSchema.nullable()), { owner, clientOrderId }, signal),
    fills: (owner: string, since: string, signal?: AbortSignal, at: { venueId?: string; subAccount?: string } = {}) =>
      ownRead('fills', '/fills', asOf(z.array(venueFillSchema)), { owner, since, ...at }, signal),
    /** Credits into the account from outside it (deposits, transfers in), oldest first (J-portfolio-06 #3). */
    arrivals: (owner: string, signal?: AbortSignal, at: { venueId?: string; subAccount?: string } = {}) =>
      read('/arrivals', asOf(z.array(venueArrivalSchema)), { owner, ...at }, signal),
    /** The positions on one account: the main account, or one of the owner's sub-accounts, on a venue (J-derivatives-05). */
    positions: (owner: string, signal?: AbortSignal, at: { venueId?: string; subAccount?: string } = {}) =>
      ownRead('positions', '/positions', asOf(z.array(venuePositionSchema)), { owner, ...at }, signal),
    /** The owner's own sub-accounts, as the venue lists them on the main account (J-agents-08 #2). */
    subAccounts: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/sub-accounts', asOf(z.array(venueSubAccountSchema)), { owner, venueId }, signal),
    /** What a leverage change would do to the open position's margin, read before anything is signed (J-derivatives-05 #4). */
    leverageChange: (
      owner: string,
      q: { symbol: string; leverageBps: number; marginMode: VenueMarginMode; venueId?: string },
      signal?: AbortSignal,
    ) =>
      read(
        '/leverage-change',
        asOf(venueLeverageChangeSchema),
        { owner, symbol: q.symbol, leverageBps: String(q.leverageBps), marginMode: q.marginMode, venueId: q.venueId },
        signal,
      ),
    /** An open isolated position's margin and the venue's removal limit, read before anything is signed (J-derivatives-06 #2 #3). */
    isolatedMargin: (owner: string, q: { symbol: string; venueId?: string }, signal?: AbortSignal) =>
      ownRead(
        'isolatedMargin',
        '/isolated-margin',
        asOf(venueIsolatedMarginSchema),
        { owner, symbol: q.symbol, venueId: q.venueId },
        signal,
      ),
    /** The account's equity, free, used margin, maintenance and margin ratio as the venue reports them (J-derivatives-06 #1). */
    accountSummary: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountSummary', '/account-summary', asOf(venueAccountSummarySchema), { owner, venueId }, signal),
    accountHistory: (owner: string, range: VenueHistoryRange, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountHistory', '/account-history', asOf(venueAccountHistorySchema), { owner, range, venueId }, signal),
    /** The account's mode, its spot and perps balances in standard mode, and the day's action count (J-derivatives-29). */
    accountMode: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountMode', '/account-mode', asOf(venueAccountModeSchema), { owner, venueId }, signal),
    /** The position mode the account holds one perpetual in, as the venue reports it (J-derivatives-05 #3). */
    positionMode: (owner: string, q: { symbol: string; venueId: string }, signal?: AbortSignal) =>
      read('/position-mode', asOf(venuePositionModeSchema), { owner, symbol: q.symbol, venueId: q.venueId }, signal),
    /** The position's liquidation state on one market and the venue's rules (J-derivatives-07 #1 #3). */
    liquidation: (owner: string, q: { symbol: string; venueId?: string }, signal?: AbortSignal) =>
      read('/liquidation', asOf(venueLiquidationStatusSchema), { owner, symbol: q.symbol, venueId: q.venueId }, signal),
    /** Each liquidation the venue reports on the account, every part listed (J-derivatives-07 #2). */
    liquidations: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/liquidations', asOf(z.array(venueLiquidationSchema)), { owner, venueId }, signal),
    /** Each auto-deleveraging of the account's positions, with the venue's notice (J-derivatives-07 #6). */
    deleverages: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/deleverages', asOf(z.array(venueDeleverageSchema)), { owner, venueId }, signal),
    /** The venue's insurance fund, or not published; signed in or not (J-derivatives-07 #4). */
    insuranceFund: (signal?: AbortSignal, venueId?: string) => read('/insurance-fund', venueInsuranceFundSchema, { venueId }, signal),
    /** The vaults the venue lists, with its lock-up, profit share, value and past return (J-derivatives-31 #1). */
    vaults: (signal?: AbortSignal, venueId?: string) => read('/vaults', asOf(z.array(venueVaultSchema)), { venueId }, signal),
    /** The account's vault positions, its account value as the venue counts it, and its vault transfers (J-derivatives-31). */
    vaultHoldings: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/vault-holdings', asOf(venueVaultHoldingsSchema), { owner, venueId }, signal),
    /** The venue's staking terms: validators, reward rate, discount tiers, lock-up, queue and limit (J-cex-spot-21 #1). */
    staking: (signal?: AbortSignal, venueId?: string) => read('/staking', asOf(venueStakingSchema), { venueId }, signal),
    /** The account's staking balance, delegations, queued and arrived withdrawals and rewards (J-cex-spot-21). */
    stakingAccount: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/staking-account', asOf(venueStakingAccountSchema), { owner, venueId }, signal),
    /** The venue's public liquidation and auto-deleveraging alerts, newest first (J-derivatives-07 #7). */
    liquidationAlerts: (q: { symbol?: string; limit?: number; venueId?: string }, signal?: AbortSignal) =>
      read(
        '/liquidation-alerts',
        asOf(z.array(venueLiquidationAlertSchema)),
        { symbol: q.symbol, limit: q.limit === undefined ? undefined : String(q.limit), venueId: q.venueId },
        signal,
      ),
    /** The venue's auto-deleveraging rules and whether this person acknowledged their version (J-derivatives-07 #5). */
    adlDisclosure: (signal?: AbortSignal, venueId?: string) => read('/adl-disclosure', venueAdlDisclosureSchema, { venueId }, signal),
    /** "I have read this": stores the version read; a version the venue replaced is refused. */
    acknowledgeAdl: (version: string, venueId?: string) =>
      write('/adl-disclosure/ack', venueAdlDisclosureSchema, { version, ...(venueId ? { venueId } : {}) }),
    /** The owner's balance in the margin account a market's deployer keeps for it (J-derivatives-27 #7). */
    marketMargin: (owner: string, symbol: string, signal?: AbortSignal) =>
      read('/market-margin', asOf(venueMarketMarginSchema), { owner, symbol }, signal),
    /** The owner's settlements in a deployer's halt or a split since `since` (J-derivatives-27 #9 #10). */
    settlements: (owner: string, since: string, signal?: AbortSignal) =>
      read('/settlements', asOf(z.array(venueSettlementSchema)), { owner, since }, signal),
    /**
     * The funding rates the venue published on the listed perpetual on `base` since `since`, each with its premium and its
     * rate a year (J-derivatives-08 #6): public market data, no account.
     */
    fundingHistory: (base: string, since: string, signal?: AbortSignal) => read('/funding-history', fundingSchema, { base, since }, signal),
    /** The funding the venue charged or paid on the owner's positions since `since` (J-derivatives-08 #3 #4 #5). */
    fundingPayments: (owner: string, since: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('fundingPayments', '/funding-payments', asOf(z.array(venueFundingPaymentSchema)), { owner, since, venueId }, signal),
    /** Our builder fee on each fill of the person's own orders on the account, with its ledger transaction (J-derivatives-12 #4). */
    builderFees: (owner: string, since: string, signal?: AbortSignal, venueId?: string) =>
      read('/builder-fees', asOf(z.array(venueBuilderFeeRowSchema)), { owner, since, venueId }, signal),
    /** The perpetuals this account is eligible for, each with its settle asset, or none with the reason (J-derivatives-12 #5). */
    eligibleInstruments: (signal?: AbortSignal, venueId?: string) =>
      read('/eligible-instruments', asOf(venueEligibleSchema), { venueId }, signal),
    /** The venue's scheduled cancel on the owner's account: when it cancels, and when it last did (J-cex-spot-07). */
    scheduledCancel: (owner: string, signal?: AbortSignal) =>
      read('/scheduled-cancel', asOf(venueScheduledCancelSchema), { owner }, signal),
    /** The statement job for this request key: created once and built once from the venue's own records (J-cex-spot-07 #5). */
    statement: (input: { owner: string; from: string; to: string; requestKey: string }) =>
      write('/statements', venueStatementJobSchema, input),
    statementFile: (id: string) => api.rest(`/venue/statements/${encodeURIComponent(id)}/file`, venueStatementFileSchema, {}),
    leverage: (owner: string, symbol: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('leverage', '/leverage', asOf(venueLeverageSchema.nullable()), { owner, symbol, venueId }, signal),
    builderFeeApproval: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/builder-fee-approval', asOf(decimalSchema), { owner, venueId }, signal),
    /** The venue's published fees, its builder-fee caps and ours, signed in or not (J-cex-spot-10 #2). */
    publicFees: (signal?: AbortSignal, venueId?: string) => read('/fees', venuePublicFeesSchema, { venueId }, signal),
    /** The owner's own fee tier as the venue reports it (J-cex-spot-10 #6). */
    feeTier: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('feeTier', '/fee-tier', venueFeeTierSchema, { owner, venueId }, signal),
    marketVenues: (symbol: string, owner: string, side: 'buy' | 'sell', signal?: AbortSignal) =>
      api.rest(`/venue/markets/${encodeURIComponent(symbol)}/venues`, marketVenuesSchema, { query: { owner, side }, signal }),
    routePreview: (owner: string, intent: OrderIntent) => write('/route-preview', routePreviewSchema, { owner, intent }),
    ordersByClientIdOn: (venueId: string, owner: string, clientOrderId: string, signal?: AbortSignal) =>
      ownRead('orderByClientId', '/orders/by-client-id', asOf(venueOrderSchema.nullable()), { owner, clientOrderId, venueId }, signal),
    withdrawal: (owner: string, nonce: string, signal?: AbortSignal) =>
      api.rest(`/venue/withdrawals/${encodeURIComponent(nonce)}`, asOf(venueWithdrawalSchema.nullable()), { query: { owner }, signal }),
    preview: (owner: string, intent: OrderIntent, wait?: HoldWait) =>
      throughHeldReads(() => write('/preview', asOf(venuePreviewSchema), { owner, intent }), wait),
    prepare: (input: {
      owner: string;
      /** One of the person's own sub-accounts under `owner`, which the wallet signs for as its owner; omitted is the main account. */
      subAccount?: string | null;
      intent: VenueIntent;
      actionKey?: string;
      stepUpApprovalId?: string | null;
      venueId?: string;
      /** Who signs it: the owner's wallet (the default), or a trading session's agent key (session-signer.ts). */
      signer?: { role: 'owner' | 'agent'; address: string };
      /** An order the venue definitely refused, sent again under the same client order id (J-derivatives-33 #5). */
      retryRefused?: boolean;
      instant?: boolean;
    }) =>
      throughHeldReads(() =>
        write('/prepare', preparedAnswerSchema, {
          ...(input.venueId ? { venueId: input.venueId } : {}),
          ...(input.subAccount ? { subAccount: input.subAccount } : {}),
          owner: input.owner,
          signer: input.signer ?? { role: 'owner', address: input.owner },
          intent: input.intent,
          actionKey: input.actionKey ?? null,
          stepUpApprovalId: input.stepUpApprovalId ?? null,
          ...(input.retryRefused ? { retryRefused: true } : {}),
          ...(input.instant ? { instant: true } : {}),
        }),
      ),
    submit: async (actionKey: string, signature: { digest: string; signature: string; signedBy: string }) => {
      const answer = await write('/submit', submitAnswerSchema, { actionKey, signature });
      // The person's own action changed their fills, balances and positions: the next read from this browser is fresh.
      (await walletReaderOf(api))?.forgetOwnReads();
      return answer;
    },
    /** The person's protections: the venue's trigger orders our door sent and our engine's stops (J-derivatives-03). */
    protections: (owner: string, signal?: AbortSignal) => read('/protections', protectionListSchema, { owner }, signal),
    entryExits: (owner: string, signal?: AbortSignal) => api.call(ENTRY_EXITS_LIST, { owner }, { signal }),
    createProtection: (input: ProtectionRequest, wait?: HoldWait) =>
      throughHeldReads(() => write('/protections', protectionCreatedSchema, input), wait),
    cancelProtection: (id: string) => api.rest(`/venue/protections/${encodeURIComponent(id)}`, protectionViewSchema, { method: 'DELETE' }),
    protectionAgent: (owner: string, signal?: AbortSignal) => read('/protection-agent', protectionAgentSchema, { owner }, signal),
    prepareProtectionAgent: (owner: string) => write('/protection-agent/prepare', preparedAnswerSchema, { owner }),
    revokeProtectionAgent: (owner: string) => write('/protection-agent/revoke', agentRevokeAnswerSchema, { owner }),
    /** The stop moved to the position's fee-adjusted breakeven: the actions to sign, in order (J-derivatives-32 #5 #6). */
    breakeven: (input: BreakevenRequest) => write('/protections/breakeven', breakevenAnswerSchema, input),
    /** A dragged stop or target line: the one action that moves that venue order in place (J-derivatives-32 #3 #4). */
    moveTrigger: (input: TriggerMoveRequest) => write('/protections/move', triggerMoveAnswerSchema, input),
    /** The person's conditional spot orders: stops, OCOs, brackets and linked closes (J-cex-spot-08). */
    spotOrders: (owner: string, signal?: AbortSignal) => read('/spot-orders', spotConditionalListSchema, { owner }, signal),
    createSpotOrder: (input: SpotConditionalRequest) => write('/spot-orders', spotConditionalCreatedSchema, input),
    reviewSpotOrder: (input: SpotConditionalRequest) => write('/spot-orders/review', spotFeeReviewSchema, input),
    modifySpotOrder: (id: string, body: { triggerPrice: string; limitPrice?: string }) =>
      api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'PATCH', body }),
    cancelSpotOrder: (id: string) => api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'DELETE' }),
    spotAgent: (owner: string, signal?: AbortSignal) => read('/spot-agent', protectionAgentSchema, { owner }, signal),
    prepareSpotAgent: (owner: string) => write('/spot-agent/prepare', preparedAnswerSchema, { owner }),
    revokeSpotAgent: (owner: string) => write('/spot-agent/revoke', agentRevokeAnswerSchema, { owner }),
  };
}
export type VenueApi = ReturnType<typeof venueApi>;
