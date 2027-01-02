import { keccak256, toHex } from 'viem';
import { abs, add, compare, div, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  marketFeeRates,
  assertSignatureMatches,
  assertSignerMaySign,
  entryWithExitsOf,
  entryWithExitsProblem,
  isTriggerEntry,
  trailProblem,
  triggerEntryProblem,
  venueClientOrderId,
  triggerChangeRule,
  builderFeeOnOrder,
  builderFeeSharesProblem,
  type AsOf,
  type MaybeKnown,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAgent,
  type UserVenueOrder,
  type VenueAssetAmount,
  type VenueIntent,
  type VenueOrderPreview,
  type VenueRefusalCode,
  type VenueSignature,
  type VenueSigner,
  type VenueTrail,
  type VenueTrigger,
  type VenueSubmitOutcome,
  type VenueTimeInForce,
  type VenueLegOutcome,
  type VenueAccountMode,
  type OrderBuilderFee,
} from '@intafaced/venue-contracts';
import {
  BPS_PER_X,
  HL_CANCELS_PER_ACTION,
  HL_SCHEDULED_CANCEL,
  HL_ORDERS_PER_ACTION,
  PERP_COLLATERAL_ASSET,
  PERP_QUOTE,
  AGENT_EXPIRY_MAX_MS,
  NO_ACCOUNT,
  WITHDRAW_DECIMALS,
  amt,
  arr,
  int,
  messageOf,
  obj,
  refusal,
  str,
  type FetchLike,
  type HlMarket,
  type HyperliquidOptions,
  type Json,
  type Traded,
  numberOfOrder,
} from './core.js';
import { isObj } from './account-feed.js';
import { assertSigningAgrees, SigningCrossCheckError } from './cross-check.js';
import type { MsgpackValue } from './msgpack.js';
import { FAST_WITHDRAWAL_GAS } from './fast-withdrawal.js';
import { NOT_OFFERED, isBuiltIntent } from './not-offered.js';
import { accountFeeRates } from './fee-rates.js';
import { L2_LEVELS } from './l2-book.js';
import { HyperliquidMarketStream } from './market-stream.js';
import { unpack } from './unpack.js';
import { BUILDER_FEE_CAP_BPS } from './market-terms.js';
import { waitingRow, type QuietPress } from './own-press.js';
import { HyperliquidReads, marginAccountOf, orderAsked } from './reads.js';
import { realMoneyMoves, type WhatIsSigned } from './real-money.js';
import type { RealMoneyLock, RealMoneyMove } from '@intafaced/real-money-lock';
import { HL_TESTNET, type HlMainnet, type HlTestnet } from './network.js';
import {
  USER_SIGNED_TYPES,
  type HlAbstraction,
  actionHash,
  assertSignedFor,
  CLAIM_REWARDS_ACTION,
  setReferrerAction,
  createSubAccountAction,
  l1TypedData,
  subAccountTransferAction,
  recoverTypedDataSigner,
  splitSignature,
  typedDataDigest,
  userSignedTypedData,
  type HlTypedData,
  type UserSignedPrimaryType,
  type UserSignedTypedData,
} from './signing.js';
import { bpsToPercentString, bpsToTenths, priceProblem, sizeProblem, toWire, usdIntOf, USD_INT_DECIMALS } from './wire.js';

const MODE_ABSTRACTION: Readonly<Record<VenueAccountMode, HlAbstraction>> = {
  standard: 'disabled',
  unified: 'unifiedAccount',
  portfolio_margin: 'portfolioMargin',
};
const MODE_READ_BACKS = 3;

/**
 * External: How long after its millisecond nonce the venue may still apply a signed action: Hyperliquid's docs ("Nonces and API
 * wallets") take a nonce only within (T - 2 days, T + 1 day) of the block time T, so bytes signed under nonce n are
 * never applied from n + 2 days (`PreparedVenueAction.expiresAtMs`).
 */
export const NONCE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
function isApproveAgentTypedData(typed: unknown): typed is UserSignedTypedData {
  return (
    typeof typed === 'object' &&
    typed !== null &&
    'primaryType' in typed &&
    typed.primaryType === 'HyperliquidTransaction:ApproveAgent' &&
    'domain' in typed &&
    'types' in typed &&
    'message' in typed &&
    typeof typed.message === 'object' &&
    typed.message !== null
  );
}

export const AGENT_NAME_MAX_LENGTH = 16;
export const AGENT_NAME_WITH_EXPIRY_MAX_LENGTH = 15;

export const SUB_ACCOUNT_NAME_MAX_LENGTH = 16;
const EXPIRY_IN_NAME = / valid_until \d+$/;

export function keylessStandIn(revoked: string, nonce: string): string {
  return `0x${keccak256(toHex(`intafaced hyperliquid revoked agent ${revoked.toLowerCase()} ${nonce}`)).slice(-40)}`;
}

export {
  FILLS_GRID_MS,
  FILLS_PAGE_CAP,
  HL_TESTNET_VENUE_ID,
  InMemoryNonceSource,
  PERP_COLLATERAL_ASSET,
  type FetchLike,
  type HlBook,
  type HlBookLevel,
  type HyperliquidNonceSource,
  type HyperliquidOptions,
} from './core.js';
export { mapOrderStatus, withCancelReason } from './reads.js';

interface BuiltAction {
  readonly action: Record<string, MsgpackValue>;
  readonly typedData: HlTypedData;
  readonly vaultAddress: string | null;
  readonly expiresAfter?: number;
}

const TIF_WIRE: Record<VenueTimeInForce, 'Gtc' | 'Ioc' | 'Alo'> = { GTC: 'Gtc', IOC: 'Ioc', ALO: 'Alo' };

/**
 * External: Map a venue's error text to a typed outcome. Matched on the venue's words,
 * which it does not version; every unmatched text is `venue_rejected` with the
 * text kept, never dropped.
 *
 * Nonces. The venue's documented rule (Hyperliquid docs, "Nonces and API
 * wallets"): it keeps the 100 highest nonces per signer, a new one must be
 * above the smallest of them and never used before, and within
 * (T - 2 days, T + 1 day) of the block time. The docs give no error text.
 * The wording below is what the venue has been seen to answer, from public
 * user reports, not from Hyperliquid's own docs or SDK:
 *   · "Invalid nonce: duplicate nonce <n>" — this nonce was already used, so
 *     this exact action may have landed: `already_submitted`, never definite;
 *   · "Invalid nonce: nonce too low ..." — below the kept set or the window.
 * The wording for a nonce too far in the future was not found in any public
 * source. Every nonce answer other than the duplicate one guarantees the
 * action was not applied, so it is a definite `nonce_rejected`.
 * "User has pending agent removal" answers an agent approval sent while the venue still removes an agent ended
 * moments before (seen on the test network): nothing applied, `agent_removal_pending`.
 * "Order must have minimum value of $10." is as its test network answered on 25 Dec 2026; a price too far away as its error page words it.
 */
const FAR_PRICE = /(too far|away) from (the )?(oracle|reference)/i;

export function classifyVenueError(venueId: string, text: string, asOf: Date): VenueSubmitOutcome {
  if (/invalid nonce:\s*duplicate nonce/i.test(text)) return { definite: false, reason: 'already_submitted' };
  if (/cloid|client order id/i.test(text) && /duplicate|already/i.test(text)) return { definite: false, reason: 'already_submitted' };
  const code: VenueRefusalCode = /\bnonce\b/i.test(text)
    ? 'nonce_rejected'
    : /pending agent removal/i.test(text)
      ? 'agent_removal_pending'
      : /builder/i.test(text) && /approv|max(imum)? ?fee|exceed/i.test(text)
        ? 'builder_fee_not_approved'
        : /insufficient|not enough/i.test(text) && /margin|balance|funds/i.test(text)
          ? 'insufficient_balance'
          : /does not exist/i.test(text) && /user|wallet|agent|signer/i.test(text)
            ? 'signer_not_authorised'
            : /minimum value/i.test(text)
              ? 'order_below_venue_min'
              : FAR_PRICE.test(text)
                ? 'price_outside_venue_band'
                : /cannot modify/i.test(text) && /canceled|cancelled|filled/i.test(text)
                  ? 'order_final'
                  : /never placed|already canceled|already cancelled/i.test(text)
                    ? 'unknown_order'
                    : /unknown asset|invalid asset|asset not found/i.test(text)
                      ? 'unknown_market'
                      : 'venue_rejected';
  return { definite: true, accepted: false, refusal: { venueId, code, detail: text }, asOf };
}

function traderWords(text: string, about: VenueIntent | VenueSymbol): string {
  const order = 'kind' in about && about.kind === 'replace_order' ? about.order : about;
  const symbol = 'symbol' in order ? order.symbol : null;
  if (symbol !== null && FAR_PRICE.test(text)) {
    return 'type' in order && order.type === 'market'
      ? `The prices in the ${symbol} order book are too far from the venue's reference price for a market order. Place a limit order nearer the reference price, or wait for the book to come back to it.`
      : `The order's price is too far from the venue's reference price for ${symbol}. Place a limit order nearer the reference price, or wait for it to move.`;
  }
  const said = text.replace(/\s*\basset=\d+/gi, '').trim();
  return said === text || symbol === null ? said : `${symbol}: ${said}`;
}

type VenueSymbol = { readonly symbol: string };

function inTraderWords(outcome: VenueSubmitOutcome, intent: VenueIntent): VenueSubmitOutcome {
  const reworded = (leg: VenueLegOutcome, about: VenueIntent | VenueSymbol): VenueLegOutcome =>
    leg.accepted ? leg : { ...leg, refusal: { ...leg.refusal, detail: traderWords(leg.refusal.detail, about) } };
  if (!outcome.definite) return outcome;
  const entry = intent.kind === 'place_orders' ? entryWithExitsOf(intent.orders)?.entry : undefined;
  if (!outcome.accepted || !outcome.legs) return reworded(outcome, entry ?? intent);
  const each = intent.kind === 'place_orders' || intent.kind === 'cancel_orders' ? intent.orders : [];
  return { ...outcome, legs: outcome.legs.map((leg, i) => reworded(leg, each[i] ?? intent)) };
}

type StatusLine =
  | { kind: 'accepted'; venueRef: string | null; placed?: 'resting' | 'filled'; held?: true; traded?: Traded }
  | { kind: 'error'; text: string };

function statusLine(response: Json): StatusLine {
  const r = obj(response, 'response');
  if (r.type === 'default') return { kind: 'accepted', venueRef: null };
  if (r.type === 'createSubAccount') {
    const address = str(r.data, 'new sub-account address').toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error(`venue answer: ${address} is not a sub-account address`);
    return { kind: 'accepted', venueRef: address };
  }
  const data = obj(r.data, 'response.data');
  if (r.type === 'trailingStop') return { kind: 'accepted', venueRef: String(int(data.oid, 'oid')), placed: 'resting' };
  const statuses = arr(data.statuses, 'response.data.statuses');
  if (statuses.length !== 1) throw new Error(`venue answer: expected one status, got ${statuses.length}`);
  return oneStatus(statuses[0]!);
}

function oneStatus(s: Json): StatusLine {
  if (s === 'waitingForFill' || s === 'waitingForTrigger') return { kind: 'accepted', venueRef: null, held: true };
  if (s === 'success') return { kind: 'accepted', venueRef: null };
  // Any other word is one we don't know, so it is neither taken nor refused until it is read back.
  const o = obj(s, 'status');
  if (typeof o.error === 'string') return { kind: 'error', text: o.error };
  const placed = (o.resting ?? o.filled) as Json | undefined;
  if (placed !== undefined)
    return {
      kind: 'accepted',
      venueRef: String(int(obj(placed, 'status.order').oid, 'oid')),
      placed: o.filled !== undefined ? 'filled' : 'resting',
      ...(o.filled !== undefined ? tradedAt(obj(o.filled, 'status.filled')) : {}),
    };
  throw new Error('venue answer: an order status with neither resting, filled nor error');
}

/** External: an order that traded at once is answered with how much of it did, and at which average price (its exchange-endpoint page). */
function tradedAt({ totalSz, avgPx }: { readonly [key: string]: Json }): { readonly traded?: Traded } {
  if (typeof totalSz !== 'string' || typeof avgPx !== 'string') return {};
  return { traded: { size: amt(totalSz, 'totalSz'), price: amt(avgPx, 'avgPx') } };
}

const venueRefOf = (line: StatusLine) => (line.kind === 'accepted' ? line.venueRef : null);

const READ_BACK_PACE = [0.2, 0.3, 0.5, 1, 2, 2];
const nextReadBack = (gapMs: number, n: number) => new Promise((r) => setTimeout(r, gapMs * (READ_BACK_PACE[n] ?? 1)));
const CANCEL_READ_BACKS = READ_BACK_PACE.length;
const lagging = (order: UserVenueOrder | null) => order === null || order.status === 'open' || order.status === 'partially_filled';

const PLACE_READ_BACKS = READ_BACK_PACE.length;
const placeLagging = (line: StatusLine, order: UserVenueOrder | null) =>
  line.kind === 'accepted' &&
  (line.placed !== undefined || line.held === true) &&
  (order === null || (line.placed === 'filled' && (order.status === 'open' || order.status === 'partially_filled')));

async function cancelAnswer({
  venueId,
  read,
  line,
  asOf,
  gapMs = 0,
}: {
  readonly venueId: string;
  readonly read: (fresh: boolean) => Promise<UserVenueOrder | null>;
  readonly line: StatusLine;
  readonly asOf: Date;
  readonly gapMs?: number;
}): Promise<VenueLegOutcome> {
  let order: UserVenueOrder | null;
  try {
    order = await read(false);
    for (let n = 0; n < CANCEL_READ_BACKS && line.kind === 'accepted' && lagging(order); n++) {
      if (gapMs > 0) await nextReadBack(gapMs, n);
      order = await read(true);
    }
  } catch {
    if (line.kind === 'accepted') return { definite: true, accepted: true, venueRef: null, order: null, asOf };
    return { definite: true, accepted: false, refusal: { venueId, code: 'venue_rejected', detail: line.text }, asOf };
  }
  if (order === null) {
    if (line.kind === 'accepted') return { definite: true, accepted: true, venueRef: null, order: null, asOf };
    return {
      definite: true,
      accepted: false,
      refusal: { venueId, code: 'unknown_order', detail: 'no order with this client id on the venue' },
      asOf,
    };
  }
  if (order.status === 'canceled') return { definite: true, accepted: true, venueRef: order.venueOrderId, order, asOf };
  if (line.kind === 'accepted' && (order.status === 'open' || order.status === 'partially_filled'))
    return { definite: true, accepted: true, venueRef: order.venueOrderId, order: null, asOf };
  if (line.kind === 'accepted') return { definite: true, accepted: true, venueRef: order.venueOrderId, order, asOf };
  return {
    definite: true,
    accepted: false,
    refusal: { venueId, code: 'order_final', detail: `the order is already ${order.status}` },
    asOf,
  };
}

const GONE_ORDER = /never placed|already canceled|already cancelled|filled/i;

async function cancelsOutcome(
  venueId: string,
  json: Json,
  {
    cloids,
    asOf,
    gone,
  }: { readonly cloids: readonly string[]; readonly asOf: Date; readonly gone: (cloid: string, text: string) => Promise<VenueLegOutcome> },
): Promise<VenueSubmitOutcome> {
  let lines: (VenueLegOutcome | { readonly gone: string; readonly cloid: string })[];
  try {
    const answer = obj(json, 'exchange answer');
    if (answer.status === 'err') return classifyVenueError(venueId, str(answer.response, 'error text'), asOf);
    if (answer.status !== 'ok') return { definite: false, reason: 'venue_error_after_send' };
    const statuses = arr(obj(obj(answer.response ?? null, 'response').data, 'response.data').statuses, 'response.data.statuses');
    if (statuses.length !== cloids.length) return { definite: false, reason: 'venue_error_after_send' };
    lines = statuses.map((s, i) => {
      if (s === 'success') return { definite: true, accepted: true, venueRef: null, order: null, asOf };
      const error = obj(s, 'status').error;
      if (typeof error !== 'string') throw new Error('venue answer: a cancel status with neither success nor error');
      const cloid = cloids[i];
      if (cloid === undefined) throw new Error('venue answer: more cancel statuses than cancels sent');
      if (GONE_ORDER.test(error)) return { gone: error, cloid };
      const leg = classifyVenueError(venueId, error, asOf);
      if (!leg.definite) throw new Error('venue answer: a cancel status that is not a definite answer');
      return leg;
    });
  } catch {
    return { definite: false, reason: 'venue_error_after_send' };
  }
  const legs = await Promise.all(lines.map((line) => ('gone' in line ? gone(line.cloid, line.gone) : line)));
  return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf };
}

function fullFillFromReply(
  intent: PlaceUserOrderIntent,
  line: StatusLine,
): { readonly venueOrderId: string; readonly traded: { readonly size: Amount; readonly price: Amount } } | null {
  if (line.kind !== 'accepted' || line.placed !== 'filled') return null;
  if (line.venueRef === null || line.venueRef === '') return null;
  if (intent.trigger || intent.reduceOnly) return null;
  const { traded } = line;
  if (
    !traded ||
    traded.size !== intent.amount ||
    compare(traded.size, ZERO) <= 0 ||
    traded.price === null ||
    compare(traded.price, ZERO) <= 0
  ) {
    return null;
  }
  return { venueOrderId: line.venueRef, traded: { size: traded.size, price: traded.price } };
}

function synthesizedFullFill({
  intent,
  cloid,
  lockedAsset,
  venueOrderId,
  traded,
}: {
  readonly intent: PlaceUserOrderIntent;
  readonly cloid: string;
  readonly lockedAsset: string;
  readonly venueOrderId: string;
  readonly traded: { readonly size: Amount; readonly price: Amount };
}): UserVenueOrder {
  return {
    venueOrderId,
    venueClientOrderId: cloid.toLowerCase(),
    symbol: intent.symbol,
    side: intent.side,
    type: intent.type,
    timeInForce: intent.type === 'market' ? 'IOC' : intent.timeInForce,
    price: intent.price,
    amount: intent.amount,
    filled: traded.size,
    remaining: ZERO,
    averagePrice: traded.price,
    status: 'filled',
    locked: ZERO,
    lockedAsset,
    reduceOnly: false,
    origin: 'user',
    originRef: null,
  };
}

async function placedOrder({
  read,
  line,
  gapMs,
}: {
  readonly read: (fresh: boolean) => Promise<UserVenueOrder | null>;
  readonly line: StatusLine;
  readonly gapMs: number;
}): Promise<UserVenueOrder | null> {
  let order: UserVenueOrder | null = null;
  try {
    order = await read(false);
    for (let n = 0; n < PLACE_READ_BACKS && placeLagging(line, order); n++) {
      if (gapMs > 0) await nextReadBack(gapMs, n);
      order = await read(true);
    }
  } catch {}
  if (placeLagging(line, order)) return null;
  const traded = line.kind === 'accepted' ? line.traded : undefined;
  return order && traded && order.filled === traded.size ? { ...order, averagePrice: traded.price } : order;
}

/**
 * External: What Hyperliquid answers for orders sent in one action, one status per order. "Error responses": an error that is a
 * function of the payload itself is returned once for the whole batch, so one error for several orders refuses them all.
 * An entry sent with its exits (`grouping: 'normalTpsl'`) answers `waitingForFill` or `waitingForTrigger` for an exit it
 * holds, and an exit exists only with its entry: a refused entry refuses the action.
 */
async function ordersOutcome(
  venueId: string,
  json: Json,
  {
    cloids,
    entryFirst,
    asOf,
    placed,
  }: {
    readonly cloids: readonly string[];
    readonly entryFirst: boolean;
    readonly asOf: Date;
    readonly placed: (cloid: string, line: StatusLine, at: number) => Promise<UserVenueOrder | null>;
  },
): Promise<VenueSubmitOutcome> {
  let lines: StatusLine[];
  try {
    const answer = obj(json, 'exchange answer');
    if (answer.status === 'err') return classifyVenueError(venueId, str(answer.response, 'error text'), asOf);
    if (answer.status !== 'ok') return { definite: false, reason: 'venue_error_after_send' };
    const statuses = arr(obj(obj(answer.response ?? null, 'response').data, 'response.data').statuses, 'response.data.statuses');
    lines = statuses.map(oneStatus);
    const whole = lines[0];
    if (whole?.kind === 'error' && (lines.length === 1 || entryFirst)) return classifyVenueError(venueId, whole.text, asOf);
    if (lines.length !== cloids.length) return { definite: false, reason: 'venue_error_after_send' };
  } catch {
    return { definite: false, reason: 'venue_error_after_send' };
  }
  const answers = lines.map((line) => (line.kind === 'error' ? classifyVenueError(venueId, line.text, asOf) : null));
  const unclear = answers.find((answer) => answer !== null && !answer.definite);
  if (unclear) return unclear;
  const waits = entryFirst && lines[0]?.kind === 'accepted' && lines[0].placed === 'resting';
  const legs = await Promise.all(
    lines.map(async (line, i): Promise<VenueLegOutcome> => {
      const refused = answers[i];
      if (refused?.definite) return refused;
      const read = await placed(cloids[i] ?? '', line, i);
      const order = read && waits && i > 0 ? { ...read, waitsForEntry: true, parentClientOrderId: cloids[0] ?? null } : read;
      return { definite: true, accepted: true, venueRef: venueRefOf(line), order, asOf };
    }),
  );
  return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf };
}

/**
 * External: A trigger order's condition (the Python SDK's `test_l1_action_signing_tpsl_order_matches`): the venue holds
 * it unseen until its mark price crosses `triggerPx`, then sends it as a market order bounded by `p` (`isMarket`) or a
 * limit at `p`. Hyperliquid judges every trigger on its mark price, on a perpetual only. A reduce-only trigger closes: a stop loss is
 * `sl`, a take profit `tp`. One that isn't opens (that same SDK test signs `r: false`): `sl` is its "Stop Market" or "Stop Limit"
 * order, a buy above the price and a sell below it, and `tp` its "Take Market" or "Take Limit", the other way round (Hyperliquid's
 * order-types page, read 22 Dec 2026). Anything else is refused before signing, so no order goes out without its condition.
 */
function triggerWire(
  venue: { readonly id: string; readonly displayName: string },
  m: HlMarket,
  intent: PlaceUserOrderIntent & { readonly trigger: VenueTrigger },
): Record<string, MsgpackValue> {
  const venueId = venue.id;
  const trigger = intent.trigger;
  if (m.kind !== 'perpetual') throw refusal(venueId, 'not_offered', `${m.symbol} is spot: a trigger order is offered on perpetuals only`);
  if (trigger.source !== 'mark')
    throw refusal(
      venueId,
      'not_offered',
      `${venue.displayName} judges a trigger order on its mark price only, not the ${trigger.source} price`,
    );
  // It has an action of its own (`trailWire`). In a group or a replacement a plain stop would go out in its place and stand still.
  if (trigger.trail)
    throw refusal(venueId, 'not_offered', `on ${venue.displayName} a stop that follows the price goes out alone, once the trade is open`);
  const entryIssue = isTriggerEntry(intent) ? triggerEntryProblem(intent) : null;
  if (entryIssue) throw refusal(venueId, 'not_offered', entryIssue);
  if (intent.type === 'limit' && intent.timeInForce !== 'GTC')
    throw refusal(venueId, 'not_offered', 'a triggered limit rests on the book until it fills: its time in force is GTC');
  const triggerIssue = priceProblem(trigger.price, m.szDecimals, m.kind);
  if (triggerIssue) throw refusal(venueId, 'venue_rejected', `${m.symbol} trigger: ${triggerIssue}`);
  return { isMarket: intent.type === 'market', triggerPx: toWire(trigger.price), tpsl: trigger.role === 'take_profit' ? 'tp' : 'sl' };
}

/**
 * External: Hyperliquid's own trailing stop (exchange endpoint page, read 31 Dec 2026; each part tried on its test network on 1 Jan 2027). It follows
 * the best mark price from now on. A percent carries its sign. A client order id or a builder's fee makes it unreadable there. The venue bounds the
 * market order itself, a tenth beyond the trigger.
 */
function trailWire(
  venue: { readonly id: string; readonly displayName: string },
  m: HlMarket,
  intent: PlaceUserOrderIntent,
  trail: VenueTrail,
): Record<string, MsgpackValue> {
  if (m.kind !== 'perpetual') throw refusal(venue.id, 'not_offered', `${m.symbol} is spot: a stop is offered on perpetuals only`);
  const problem = trailProblem(intent);
  if (problem) throw refusal(venue.id, 'not_offered', problem);
  if (intent.parentClientOrderKey)
    throw refusal(venue.id, 'not_offered', `on ${venue.displayName} a stop that follows the price goes out alone, once the trade is open`);
  if (intent.builderFee)
    throw refusal(venue.id, 'not_offered', `${venue.displayName} takes no builder fee on a stop that follows the price`);
  const issue =
    sizeProblem(intent.amount, m.szDecimals) ?? (trail.by === 'price' ? priceProblem(trail.retracement, m.szDecimals, m.kind) : null);
  if (issue) throw refusal(venue.id, 'venue_rejected', `${m.symbol}: ${issue}`);
  const away = toWire(trail.retracement);
  return {
    type: 'trailingStop',
    asset: m.asset,
    isBuy: intent.side === 'buy',
    sz: toWire(intent.amount),
    reduceOnly: true,
    retracement: trail.by === 'percent' ? { pct: `${away}%` } : { px: away },
    activationPx: null,
  };
}

/**
 * External: the venue hashes `b, f, s`, and `b, s` inside each part, in this order: any other recovers a different signer (asked on its test
 * network, 22 Dec 2026). Without parts the action is byte for byte `b, f`.
 */
function builderWire(venueId: string, fee: OrderBuilderFee): Record<string, MsgpackValue> {
  const f = bpsToTenths(fee.feeBps);
  if (f === null || f < 0) throw refusal(venueId, 'not_offered', 'the builder fee must be a whole number of tenths of a basis point');
  const problem = builderFeeSharesProblem(fee);
  if (problem) throw refusal(venueId, 'not_offered', problem);
  const { builder: b, shares } = builderFeeOnOrder(fee);
  return shares ? { b, f, s: shares.map((one) => ({ b: one.address, s: one.perHundredThousand })) } : { b, f };
}

const sharesText = (fee: OrderBuilderFee): string => JSON.stringify(builderFeeOnOrder(fee).shares ?? []);

function togetherBuilderFee(venueId: string, orders: readonly PlaceUserOrderIntent[]): OrderBuilderFee | null {
  const first = orders[0]?.builderFee ?? null;
  for (const order of orders) {
    const fee = order?.builderFee ?? null;
    const same =
      fee === null || first === null
        ? fee === first
        : fee.builder.toLowerCase() === first.builder.toLowerCase() &&
          compare(fee.feeBps, first.feeBps) === 0 &&
          sharesText(fee) === sharesText(first);
    if (!same)
      throw refusal(venueId, 'not_offered', 'orders signed together carry one builder fee: these differ, so sign each order on its own');
  }
  return first;
}

function heldAgainst(reads: { state: Json | null; openOrders: readonly Json[] | null }, coin: string, side: 'buy' | 'sell'): Amount {
  const { state, openOrders } = reads;
  if (state === null) return ZERO;
  let held = ZERO;
  for (const ap of arr(obj(state, 'clearinghouseState').assetPositions, 'assetPositions')) {
    const p = obj(obj(ap, 'assetPosition').position, 'position');
    if (str(p.coin, 'position coin') !== coin) continue;
    const szi = amt(p.szi, 'szi');
    const against = side === 'sell' ? compare(szi, ZERO) > 0 : compare(szi, ZERO) < 0;
    held = against ? abs(szi) : ZERO;
    break;
  }
  if (held === ZERO || openOrders === null) return held;
  let claimed = ZERO;
  for (const raw of openOrders) {
    const o = obj(raw, 'open order');
    if (str(o.coin, 'open order coin') !== coin || o.reduceOnly === true || o.isTrigger === true) continue;
    if (str(o.side, 'open order side') !== (side === 'buy' ? 'B' : 'A')) continue;
    claimed = add(claimed, amt(o.sz, 'open order sz'));
  }
  return max(ZERO, sub(held, claimed));
}

function entryIdOf(venueId: string, orders: readonly PlaceUserOrderIntent[]): string | null {
  const group = entryWithExitsOf(orders);
  return group ? venueClientOrderId(venueId, group.entry.clientOrderKey) : null;
}

/** What this adapter asks of the founders' lock. */
export type VenueLock = Pick<RealMoneyLock, 'check' | 'take' | 'giveBack' | 'counted' | 'release'>;

/** The one network, fixed at the start. The real one can't be had without the lock. */
export type HlStart = { readonly network: HlTestnet; readonly lock?: never } | { readonly network: HlMainnet; readonly lock: VenueLock };

const lockRefused = (error: unknown): error is Error & { readonly reason: string } =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('real_money.');

export class HyperliquidUserVenue extends HyperliquidReads implements UserVenue {
  private readonly lock: VenueLock | null;

  constructor(options: HyperliquidOptions, start: HlStart) {
    super(options, start.network, (stream) => new HyperliquidMarketStream({ ...stream, unpack }));
    this.lock = start.lock ?? null;
    if (start.network.proofLevel === 'live' && this.lock === null)
      throw refusal(this.venue.id, 'real_money_locked', 'the real exchange is never opened without the lock');
  }

  async preview(account: UserVenueAccount, intent: PlaceUserOrderIntent): Promise<AsOf<VenueOrderPreview>> {
    this.checkAccount(account);
    const venueId = this.venue.id;
    if (intent?.kind !== 'place_order') throw refusal(venueId, 'not_offered', 'preview takes an order intent');
    const m = await this.market(intent.symbol);
    this.orderWire(m, intent);
    const waits = isTriggerEntry(intent);
    if (intent.trigger && !waits)
      throw refusal(venueId, 'not_offered', 'a take profit or stop loss is not previewed: it closes only once its price is crossed');
    const perp = m.kind === 'perpetual';

    const user = this.user(account);
    const dex: Record<string, Json> = m.dex ? { dex: m.dex.name } : {};
    const [book, fees, assetData, held, resting] = await Promise.all([
      waits ? null : this.info({ type: 'l2Book', coin: m.coin }),
      this.info({ type: 'userFees', user }),
      perp ? this.info({ type: 'activeAssetData', user, coin: m.coin }) : Promise.resolve(null),
      perp ? this.info({ type: 'clearinghouseState', user, ...dex }) : Promise.resolve(null),
      perp && !intent.reduceOnly ? this.waitingOrders(user, dex) : Promise.resolve(null),
    ]);

    const levels = book === null ? [[], []] : arr(obj(book, 'l2Book').levels, 'l2Book levels');
    const contra = arr(levels[intent.side === 'buy' ? 1 : 0], 'l2Book side');
    const takes: Array<{ qty: Amount; price: Amount }> = waits ? [{ qty: intent.amount, price: intent.price }] : [];
    let left = waits ? ZERO : intent.amount;
    const crossesNow = (raw: Json | undefined): boolean => {
      if (raw === undefined) return false;
      const price = amt(obj(raw, 'l2Book level').px, 'level px');
      return intent.side === 'buy' ? compare(price, intent.price) <= 0 : compare(price, intent.price) >= 0;
    };
    const venueRefuses: VenueOrderPreview['refusal'] =
      intent.timeInForce === 'ALO' && crossesNow(contra[0])
        ? { venueId, code: 'venue_rejected', detail: 'post-only order would take liquidity' }
        : null;
    if (venueRefuses) left = ZERO;
    for (const raw of contra) {
      if (left === ZERO) break;
      const level = obj(raw, 'l2Book level');
      const price = amt(level.px, 'level px');
      const crosses = intent.side === 'buy' ? compare(price, intent.price) <= 0 : compare(price, intent.price) >= 0;
      if (!crosses) break;
      const qty = min(left, amt(level.sz, 'level sz'));
      takes.push({ qty, price });
      left = sub(left, qty);
    }
    const immediate = intent.type === 'market' || intent.timeInForce === 'IOC';
    const rests = left !== ZERO && !immediate ? left : ZERO;
    // External: `l2Book` names at most 20 prices a side. An order that takes them all and wants more may meet others behind them.
    const unread = left !== ZERO && takes.length === contra.length && contra.length >= L2_LEVELS;
    const against = intent.side === 'sell' ? 'floor' : 'ceil';
    const filled = takes.reduce((sum, t) => add(sum, t.qty), ZERO);
    const gross = takes.reduce((sum, t) => add(sum, mul(t.price, t.qty, against)), ZERO);
    const fill: VenueOrderPreview['fill'] =
      waits || unread
        ? { known: false }
        : { known: true, value: { amount: filled, averagePrice: filled === ZERO ? null : div(gross, filled, against) } };
    const role: 'maker' | 'taker' = takes.length > 0 || immediate ? 'taker' : 'maker';

    const { makerFeeBps: maker, takerFeeBps: taker } = marketFeeRates(accountFeeRates(obj(fees, 'userFees'))[m.kind], m.feeTerms);
    const feeInBase = !perp && intent.side === 'buy';
    const feeAsset = perp ? PERP_COLLATERAL_ASSET : feeInBase ? m.base : m.quote;
    const basisOf = (qty: Amount, price: Amount) => (feeInBase ? qty : mul(price, qty, 'ceil'));
    const bps = parseAmount(String(BPS_PER_X));
    const feeOn = (basis: Amount, rateBps: Amount) => div(mul(basis, rateBps, 'ceil'), bps, 'ceil');
    const line = (takerRate: MaybeKnown<Amount>, makerRate: MaybeKnown<Amount>): MaybeKnown<VenueAssetAmount> => {
      let total = ZERO;
      // An order that never rests may still meet, inside its worst price, more than the levels the book shows: that part is
      // charged as a taker too, at the worst price, so the fee is never given below what the whole order can cost.
      const unseen = immediate && left !== ZERO ? [{ qty: left, price: intent.price }] : [];
      for (const t of [...takes, ...unseen]) {
        if (!takerRate.known) return { known: false };
        total = add(total, feeOn(basisOf(t.qty, t.price), takerRate.value));
      }
      if (rests !== ZERO) {
        if (!makerRate.known) return { known: false };
        total = add(total, feeOn(basisOf(rests, intent.price), makerRate.value));
      }
      return { known: true, value: { asset: feeAsset, amount: total } };
    };
    // External: No builder fee on a spot buy: "builder codes do not apply to the buying side of spot trades" (Hyperliquid's
    // builder-codes page, read 9 Nov 2026; project-state #1888).
    const builderRate: MaybeKnown<Amount> = { known: true, value: intent.builderFee && !feeInBase ? intent.builderFee.feeBps : ZERO };

    const venueFee = line(taker, maker);
    const builderFee = line(builderRate, builderRate);
    let lock: VenueAssetAmount;
    let perpetual: VenueOrderPreview['perpetual'] = null;
    if (perp) {
      const data = obj(assetData, 'activeAssetData');
      if (!data.leverage) throw refusal(venueId, 'leverage_not_set', `${m.symbol}: the venue reports no leverage for this account`);
      const lev = obj(data.leverage, 'leverage');
      const leverageX = int(lev.value, 'leverage value');
      const opening = intent.reduceOnly
        ? ZERO
        : sub(intent.amount, min(intent.amount, heldAgainst({ state: held, openOrders: resting }, m.coin, intent.side)));
      const initialMargin = opening === ZERO ? ZERO : div(mul(intent.price, opening, 'ceil'), parseAmount(String(leverageX)), 'ceil');
      lock = { asset: PERP_COLLATERAL_ASSET, amount: initialMargin };
      perpetual = {
        leverageBps: leverageX * BPS_PER_X,
        marginMode: lev.type === 'isolated' ? 'isolated' : 'cross',
        initialMargin: { known: true, value: initialMargin },
        liquidationPrice:
          !venueRefuses && venueFee.known && builderFee.known
            ? await this.liquidationAfter(account, m, {
                intent,
                state: obj(held, 'clearinghouseState'),
                isolatedX: lev.type === 'isolated' ? leverageX : null,
                cost: takes.reduce((sum, t) => add(sum, mul(t.price, t.qty, 'ceil')), mul(intent.price, left, 'ceil')),
                fees: add(venueFee.value.amount, builderFee.value.amount),
              })
            : { known: false },
      };
    } else {
      lock =
        intent.side === 'buy'
          ? { asset: m.quote, amount: mul(intent.price, intent.amount, 'ceil') }
          : { asset: m.base, amount: intent.amount };
    }
    return this.asOf({
      symbol: m.symbol,
      kind: m.kind,
      lock,
      role,
      venueFee,
      builderFee,
      rates: { makerFeeBps: maker, takerFeeBps: taker },
      perpetual,
      refusal: venueRefuses,
      ...(waits ? { atTrigger: { holds: { known: false } as const } } : {}),
      fill,
    });
  }

  async prepare(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent, landBy?: Date): Promise<PreparedVenueAction> {
    this.checkAccount(account);
    if (landBy && !(landBy.getTime() > this.clock().getTime()))
      throw refusal(this.venue.id, 'venue_rejected', 'an action must expire after it is prepared');
    assertSignerMaySign(account, signer, intent);
    if (signer.role === 'agent') {
      const now = this.clock().getTime();
      const among = (agents: readonly UserVenueAgent[]) =>
        agents.some((a) => a.address === signer.address.toLowerCase() && (a.validUntil === null || a.validUntil.getTime() > now));
      // One that was approved a moment ago can be missing from the list that was read right after it, and that list is kept for long.
      const live = among((await this.agents(account)).value) || among((await this.agents(account, true)).value);
      if (!live)
        throw refusal(
          this.venue.id,
          'signer_not_authorised',
          `${signer.address.toLowerCase()} is not an approved, unexpired agent on this account`,
        );
    }
    const placing =
      intent.kind === 'place_order' ? [intent] : intent.kind === 'place_orders' && Array.isArray(intent.orders) ? intent.orders : [];
    for (const order of placing) {
      if (!order?.builderFee) continue;
      const cap = BUILDER_FEE_CAP_BPS[(await this.market(order.symbol)).kind];
      if (compare(order.builderFee.feeBps, cap) > 0) {
        throw refusal(this.venue.id, 'builder_fee_above_cap', `the builder fee is above the venue's cap on this market kind`);
      }
      const approved = (await this.builderFeeApproval(account, order.builderFee.builder)).value;
      if (compare(approved, order.builderFee.feeBps) < 0) {
        throw refusal(this.venue.id, 'builder_fee_not_approved', 'this account has approved less for the builder than the order carries');
      }
    }
    const nonce = await this.nonceSource.next(signer.address, this.clock().getTime());
    if (!/^\d+$/.test(nonce)) throw new Error(`nonce source returned ${nonce}, not a millisecond nonce`);
    const built = await this.build({ account, intent, nonce, signedExpiryMs: landBy?.getTime() });
    await this.askLock({ action: built.action, owner: account.owner, nonce });
    const fee =
      intent.kind === 'place_order'
        ? intent.builderFee
        : intent.kind === 'place_orders'
          ? togetherBuilderFee(this.venue.id, intent.orders)
          : null;
    return {
      venueId: this.venue.id,
      account,
      signer,
      intent,
      nonce,
      venueClientOrderId:
        intent.kind === 'place_order' || intent.kind === 'cancel_order'
          ? venueClientOrderId(this.venue.id, intent.clientOrderKey)
          : intent.kind === 'replace_order'
            ? venueClientOrderId(this.venue.id, intent.order.clientOrderKey)
            : intent.kind === 'amend_order'
              ? intent.venueClientOrderId
              : intent.kind === 'place_orders'
                ? entryIdOf(this.venue.id, intent.orders)
                : null,
      typedData: built.typedData,
      digest: typedDataDigest(built.typedData),
      builderFee: fee ? builderFeeOnOrder(fee) : null,
      preparedAt: this.clock(),
      expiresAtMs: built.expiresAfter ?? Number(nonce) + NONCE_WINDOW_MS,
      ...(built.expiresAfter === undefined ? {} : { signedExpiryMs: built.expiresAfter }),
    };
  }

  private async build(of: Pick<PreparedVenueAction, 'account' | 'intent' | 'nonce' | 'signedExpiryMs'>): Promise<BuiltAction> {
    const built = await this.buildOwn(of);
    assertSignedFor(this.network.signing, built.typedData);
    try {
      await assertSigningAgrees({ ...built, nonce: of.nonce });
    } catch (error) {
      if (error instanceof SigningCrossCheckError) throw refusal(this.venue.id, 'signature_mismatch', error.message);
      throw error;
    }
    return built;
  }

  private async buildOwn({
    account,
    intent,
    nonce,
    signedExpiryMs,
  }: Pick<PreparedVenueAction, 'account' | 'intent' | 'nonce' | 'signedExpiryMs'>): Promise<BuiltAction> {
    const venueId = this.venue.id;
    const vault = account.subAccount ? account.subAccount.toLowerCase() : null;
    const signatureChainId = `0x${this.chainId.toString(16)}`;
    const l1 = (action: Record<string, MsgpackValue>): BuiltAction => ({
      action,
      vaultAddress: vault,
      typedData: l1TypedData(
        actionHash(action, vault, BigInt(nonce), signedExpiryMs === undefined ? null : BigInt(signedExpiryMs)),
        this.network.signing,
      ),
      ...(signedExpiryMs === undefined ? {} : { expiresAfter: signedExpiryMs }),
    });
    const userSigned = (
      primaryType: UserSignedPrimaryType,
      type: string,
      fields: Record<string, string | boolean | number>,
      nonceField: 'time' | 'nonce',
    ): BuiltAction => {
      const signed = Object.fromEntries(Object.entries(fields).map(([name, v]) => [name, typeof v === 'number' ? BigInt(v) : v]));
      const action: Record<string, MsgpackValue> = {
        type,
        signatureChainId,
        hyperliquidChain: this.network.signing.chain,
        ...fields,
        [nonceField]: Number(nonce),
      };
      const typedData = userSignedTypedData(
        primaryType,
        USER_SIGNED_TYPES[primaryType],
        { hyperliquidChain: this.network.signing.chain, ...signed, [nonceField]: BigInt(nonce) },
        signatureChainId,
        this.network.signing,
      );
      return { action, typedData, vaultAddress: null };
    };

    if (!isBuiltIntent(intent)) throw refusal(venueId, 'not_offered', NOT_OFFERED[intent.kind]);
    switch (intent.kind) {
      case 'place_order': {
        const m = await this.market(intent.symbol);
        if (intent.trigger?.trail) return l1(trailWire(this.venue, m, intent, intent.trigger.trail));
        const order = this.orderWire(m, intent);
        const action: Record<string, MsgpackValue> = { type: 'order', orders: [order], grouping: 'na' };
        if (intent.builderFee) action.builder = builderWire(venueId, intent.builderFee);
        return l1(action);
      }
      case 'place_orders': {
        const orders = Array.isArray(intent.orders) ? intent.orders : [];
        if (orders.length < 2) throw refusal(venueId, 'venue_rejected', 'orders signed together are at least two');
        if (orders.length > HL_ORDERS_PER_ACTION)
          throw refusal(venueId, 'not_offered', `this venue takes at most ${HL_ORDERS_PER_ACTION} orders in one signed action`);
        if (new Set(orders.map((o) => o?.clientOrderKey)).size !== orders.length)
          throw refusal(venueId, 'venue_rejected', 'each order signed together has its own client order key');
        const group = entryWithExitsOf(orders);
        const wire: MsgpackValue[] = [];
        for (const order of orders) {
          if (order?.kind !== 'place_order') throw refusal(venueId, 'venue_rejected', 'only orders are signed together');
          if (!group && order.trigger) throw refusal(venueId, 'not_offered', 'a trigger order is signed on its own');
          wire.push(this.orderWire(await this.market(order.symbol), group ? { ...order, parentClientOrderKey: null } : order));
        }
        const problem = group && entryWithExitsProblem(group);
        if (problem) throw refusal(venueId, 'not_offered', problem);
        // External: `normalTpsl` ties the orders after the first to it as its exits (Python SDK, examples/basic_tpsl.py): the entry first,
        // then each exit, reduce-only, the size of the entry ("TP/SL opened from the order form have a fixed size equal to the order").
        const action: Record<string, MsgpackValue> = { type: 'order', orders: wire, grouping: group ? 'normalTpsl' : 'na' };
        const fee = togetherBuilderFee(venueId, orders);
        if (fee) action.builder = builderWire(venueId, fee);
        return l1(action);
      }
      case 'cancel_order': {
        const m = await this.market(intent.symbol);
        return l1({ type: 'cancelByCloid', cancels: [{ asset: m.asset, cloid: venueClientOrderId(venueId, intent.clientOrderKey) }] });
      }
      case 'cancel_orders': {
        // External: Hyperliquid's own `cancelByCloid`, one entry per order, each named by the client id the venue holds: an order
        // this page or this stack did not place is cancelled too. An order placed on its own site often has no client id, and
        // `cancel` takes it by the venue's number (`o`). The venue answers each in the order sent.
        const orders = Array.isArray(intent.orders) ? intent.orders : [];
        if (orders.length < 1) throw refusal(venueId, 'venue_rejected', 'a batch cancel names at least one order');
        if (orders.length > HL_CANCELS_PER_ACTION)
          throw refusal(venueId, 'not_offered', `this venue cancels at most ${HL_CANCELS_PER_ACTION} orders in one signed action`);
        const named = orders.map((o) => ({
          symbol: o?.symbol,
          id: typeof o?.venueClientOrderId === 'string' ? o.venueClientOrderId.toLowerCase() : '',
        }));
        const ids = named.map((n) => n.id);
        const byNumber = ids.every((id) => numberOfOrder(id) !== null);
        if (!byNumber && ids.some((id) => !/^0x[0-9a-f]{32}$/.test(id)))
          throw refusal(
            venueId,
            'venue_rejected',
            "the orders in a batch cancel are named all by the venue's client id (0x and 32 hex digits), or all by its own number",
          );
        if (new Set(ids).size !== ids.length) throw refusal(venueId, 'venue_rejected', 'each order in a batch cancel is named once');
        const cancels: MsgpackValue[] = [];
        for (const n of named) {
          const { asset } = await this.market(n.symbol);
          cancels.push(byNumber ? { a: asset, o: numberOfOrder(n.id) } : { asset, cloid: n.id });
        }
        return l1({ type: byNumber ? 'cancel' : 'cancelByCloid', cancels });
      }
      case 'schedule_cancel': {
        // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#schedule-cancel-dead-mans-switch
        const timeoutSec = intent.timeoutSec;
        if (!Number.isSafeInteger(timeoutSec) || timeoutSec < 0)
          throw refusal(venueId, 'venue_rejected', 'a scheduled cancel names its timeout in whole seconds');
        if (intent.time === null) {
          if (timeoutSec !== 0) throw refusal(venueId, 'venue_rejected', 'removing a scheduled cancel has timeout 0');
          return l1({ type: 'scheduleCancel' });
        }
        const at = typeof intent.time === 'string' ? Date.parse(intent.time) : Number.NaN;
        if (!Number.isSafeInteger(at) || at <= 0) throw refusal(venueId, 'venue_rejected', 'a scheduled cancel names its time');
        const lead = at - Number(nonce);
        if (lead < HL_SCHEDULED_CANCEL.minLeadMs)
          throw refusal(
            venueId,
            'venue_rejected',
            `a scheduled cancel must be at least ${HL_SCHEDULED_CANCEL.minLeadMs / 1000} seconds ahead; this one is ${Math.max(0, Math.floor(lead / 1000))}`,
          );
        return l1({ type: 'scheduleCancel', time: at });
      }
      case 'replace_order': {
        // External: Hyperliquid's own `modify`: the venue cancels the resting order and places the replacement in one signed
        // action, so no moment passes with neither resting (a stop's position unprotected), as a cancel then a place
        // would leave. The `a` flag (place even when the cancel failed) is never set: a replacement whose original is
        // no longer resting is not placed (exchange endpoint, "Modify an order").
        const r = intent.order;
        if (r?.kind !== 'place_order') throw refusal(venueId, 'venue_rejected', 'a replacement is an order');
        if (r.symbol !== intent.symbol)
          throw refusal(venueId, 'venue_rejected', 'the replacement is on the market of the order it replaces');
        if (venueClientOrderId(venueId, r.clientOrderKey) === intent.venueClientOrderId)
          throw refusal(venueId, 'venue_rejected', 'the replacement has a client id of its own');
        if (r.type !== 'limit') throw refusal(venueId, 'not_offered', 'a replacement rests on the book: a limit order');
        if (r.trigger || r.parentClientOrderKey) throw refusal(venueId, 'not_offered', 'a trigger order is not placed as a replacement');
        if (r.builderFee) throw refusal(venueId, 'not_offered', 'a replacement carries no builder fee on this venue');
        const m = await this.market(r.symbol);
        return l1({ type: 'modify', oid: intent.venueClientOrderId, order: this.orderWire(m, r) });
      }
      case 'amend_order': {
        const m = await this.market(intent.symbol);
        const resting = (await this.orderByClientId(account, intent.venueClientOrderId)).value;
        if (resting === null || resting.status !== 'open' || resting.symbol !== intent.symbol)
          throw refusal(venueId, 'unknown_order', `no open order with client id ${intent.venueClientOrderId} on ${intent.symbol}`);
        if (resting.trigger) throw refusal(venueId, 'not_offered', triggerChangeRule(resting.trigger.role));
        const order: PlaceUserOrderIntent = {
          kind: 'place_order',
          symbol: intent.symbol,
          side: resting.side,
          type: 'limit',
          amount: intent.amount,
          price: intent.price,
          timeInForce: resting.timeInForce,
          reduceOnly: resting.reduceOnly,
          clientOrderKey: 'amend:unused',
          builderFee: null,
        };
        return l1({ type: 'modify', oid: intent.venueClientOrderId, order: { ...this.orderWire(m, order), c: intent.venueClientOrderId } });
      }
      case 'update_leverage': {
        const m = await this.market(intent.symbol);
        if (m.kind !== 'perpetual') throw refusal(venueId, 'not_offered', `${m.symbol} is spot: leverage is not offered`);
        if (!Number.isSafeInteger(intent.leverageBps) || intent.leverageBps % BPS_PER_X !== 0 || intent.leverageBps < BPS_PER_X) {
          throw refusal(venueId, 'not_offered', 'this venue takes whole leverage only (a multiple of 10000 bps, at least 1x)');
        }
        const leverage = intent.leverageBps / BPS_PER_X;
        if (m.maxLeverage !== null && leverage > m.maxLeverage)
          throw refusal(venueId, 'leverage_above_cap', `${m.symbol} offers at most ${m.maxLeverage}x`);
        if (intent.marginMode === 'cross' && m.onlyIsolated)
          throw refusal(venueId, 'not_offered', `${m.symbol} offers isolated margin only`);
        return l1({ type: 'updateLeverage', asset: m.asset, isCross: intent.marginMode === 'cross', leverage });
      }
      case 'update_isolated_margin': {
        // isBuy is true: "this parameter won't have any effect until hedge mode is introduced", and ntli is signed millionths
        // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin
        const m = await this.market(intent.symbol);
        if (m.kind !== 'perpetual') throw refusal(venueId, 'not_offered', `${m.symbol} is spot: it has no position margin`);
        const remove = intent.direction === 'remove';
        if (intent.direction !== 'add' && !remove) throw refusal(venueId, 'venue_rejected', 'a margin change adds or takes out');
        const ntli = usdIntOf(intent.amount, remove);
        if (ntli === null)
          throw refusal(
            venueId,
            'venue_rejected',
            `a margin change is a positive amount of at most ${USD_INT_DECIMALS} decimal places, got ${toWire(intent.amount)}`,
          );
        const now = (await this.isolatedMargin(account, intent.symbol)).value;
        if (remove && compare(intent.amount, now.removable) > 0)
          throw refusal(
            venueId,
            'venue_rejected',
            `taking out ${toWire(intent.amount)} would leave ${toWire(sub(now.margin, intent.amount))} margin, below the ${toWire(now.minimumMargin)} the venue keeps on this position; at most ${toWire(now.removable)} can be taken out`,
          );
        return l1({ type: 'updateIsolatedMargin', asset: m.asset, isBuy: true, ntli });
      }
      case 'withdraw': {
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', 'a withdrawal from a sub-account is not offered: move the funds to the main account first');
        if (intent.asset !== PERP_COLLATERAL_ASSET) {
          const mode = intent.asset === PERP_QUOTE ? await this.reportedMode(account) : null;
          if (mode !== 'unified' && mode !== 'portfolio_margin')
            throw refusal(
              venueId,
              'not_offered',
              "only the perpetual account's USDC can be withdrawn here; move spot funds to the perpetual account first",
            );
        }
        if (compare(intent.amount, ZERO) <= 0) throw refusal(venueId, 'venue_rejected', 'a withdrawal must be positive');
        const problem = sizeProblem(intent.amount, WITHDRAW_DECIMALS);
        if (problem) throw refusal(venueId, 'venue_rejected', `withdrawal: ${problem}`);
        if (intent.route !== undefined) {
          const { chainId } = intent.route;
          const to = this.network.circle.chains.find((c) => c.chainId === chainId);
          if (to === undefined) throw refusal(venueId, 'not_offered', `network ${intent.route.chainId} is not one this venue withdraws to`);
          if (compare(intent.amount, intent.route.networkFee) <= 0)
            throw refusal(venueId, 'venue_rejected', `the network fee of ${toWire(intent.route.networkFee)} would take all of it`);
          return userSigned(
            'HyperliquidTransaction:SendToEvmWithData',
            'sendToEvmWithData',
            {
              token: PERP_QUOTE,
              amount: toWire(intent.amount),
              // External: a unified or portfolio-margin account sends from its one balance, named "spot"; the venue refuses "" from it.
              sourceDex: intent.asset === PERP_COLLATERAL_ASSET ? '' : 'spot',
              destinationRecipient: intent.destination.toLowerCase(),
              addressEncoding: 'hex',
              destinationChainId: to.domain,
              gasLimit: FAST_WITHDRAWAL_GAS,
              data: '0x',
            },
            'nonce',
          );
        }
        return userSigned(
          'HyperliquidTransaction:Withdraw',
          'withdraw3',
          { destination: intent.destination.toLowerCase(), amount: toWire(intent.amount) },
          'time',
        );
      }
      case 'usd_send': {
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', 'a send from a sub-account is not offered: move the funds to the main account first');
        if (intent.asset !== PERP_COLLATERAL_ASSET) throw refusal(venueId, 'not_offered', "only the perpetual account's USDC is sent here");
        if (compare(intent.amount, ZERO) <= 0) throw refusal(venueId, 'venue_rejected', 'a send must be positive');
        const problem = sizeProblem(intent.amount, WITHDRAW_DECIMALS);
        if (problem) throw refusal(venueId, 'venue_rejected', `send: ${problem}`);
        return userSigned(
          'HyperliquidTransaction:UsdSend',
          'usdSend',
          { destination: intent.destination.toLowerCase(), amount: toWire(intent.amount) },
          'time',
        );
      }
      case 'spot_perps_transfer': {
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', 'a move between spot and perps on a sub-account is not offered by this adapter yet');
        if (intent.asset !== PERP_QUOTE) throw refusal(venueId, 'venue_rejected', `only ${PERP_QUOTE} moves between spot and perps`);
        if (compare(intent.amount, ZERO) <= 0) throw refusal(venueId, 'venue_rejected', 'a move must be positive');
        const problem = sizeProblem(intent.amount, WITHDRAW_DECIMALS);
        if (problem) throw refusal(venueId, 'venue_rejected', `move: ${problem}`);
        const { mode } = (await this.accountMode(account)).value;
        if (mode !== 'standard')
          throw refusal(
            venueId,
            'venue_rejected',
            mode === null
              ? 'the account mode is not known, so a move between spot and perps is refused'
              : `the account is in ${mode} mode, which holds one balance for each asset: there is nothing to move between spot and perps`,
          );
        return userSigned(
          'HyperliquidTransaction:UsdClassTransfer',
          'usdClassTransfer',
          { amount: toWire(intent.amount), toPerp: intent.direction === 'spot_to_perps' },
          'nonce',
        );
      }
      case 'market_margin_transfer': {
        // External: The venue's `sendAsset` (J-derivatives-27 #7): the DEX's collateral between this account's main perps ("") and
        // a HIP-3 DEX's own margin, to the account itself, signed by the owner's wallet. "Only the collateral token can be
        // transferred to or from a perp DEX" (Hyperliquid's exchange endpoint, Send Asset, read 7 Dec 2026).
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', 'a market margin account is funded from the main account only');
        const m = await this.market(intent.symbol);
        const rule = marginAccountOf(m);
        const collateral = m.dex?.collateral ?? null;
        if (!rule.known || m.dex === null || collateral === null)
          throw refusal(venueId, 'not_offered', `${m.symbol} has no margin account of its own on this venue: it uses the main account`);
        if (intent.asset !== collateral.name)
          throw refusal(venueId, 'venue_rejected', `${rule.value.name} takes ${collateral.name} only, as its deployer set it`);
        if (intent.direction !== 'into_market' && intent.direction !== 'out_of_market')
          throw refusal(venueId, 'venue_rejected', 'a market margin move goes into the market or out of it');
        if (compare(intent.amount, ZERO) <= 0) throw refusal(venueId, 'venue_rejected', 'a margin transfer must be positive');
        const problem = sizeProblem(intent.amount, collateral.weiDecimals);
        if (problem) throw refusal(venueId, 'venue_rejected', `margin transfer: ${problem}`);
        const into = intent.direction === 'into_market';
        return userSigned(
          'HyperliquidTransaction:SendAsset',
          'sendAsset',
          {
            destination: account.owner.toLowerCase(),
            sourceDex: into ? '' : m.dex.name,
            destinationDex: into ? m.dex.name : '',
            token: collateral.wire,
            amount: toWire(intent.amount),
            fromSubAccount: '',
          },
          'nonce',
        );
      }
      case 'set_account_mode': {
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', "changing a sub-account's mode is not offered by this adapter yet");
        const abstraction = Object.hasOwn(MODE_ABSTRACTION, intent.mode) ? MODE_ABSTRACTION[intent.mode] : undefined;
        if (abstraction === undefined)
          throw refusal(venueId, 'venue_rejected', `account mode "${String(intent.mode)}" is not one the venue sets`);
        return userSigned(
          'HyperliquidTransaction:UserSetAbstraction',
          'userSetAbstraction',
          { user: account.owner.toLowerCase(), abstraction },
          'nonce',
        );
      }
      case 'approve_builder_fee': {
        const f = bpsToTenths(intent.maxFeeBps);
        if (f === null || f < 0)
          throw refusal(venueId, 'not_offered', 'the builder fee approval must be a whole number of tenths of a basis point');
        return userSigned(
          'HyperliquidTransaction:ApproveBuilderFee',
          'approveBuilderFee',
          { maxFeeRate: bpsToPercentString(intent.maxFeeBps), builder: intent.builder.toLowerCase() },
          'nonce',
        );
      }
      case 'claim_rewards':
        return l1(CLAIM_REWARDS_ACTION);
      case 'set_referrer':
        if ((await this.referral(account)).value.referredBy)
          throw refusal(venueId, 'venue_rejected', 'this account has named who brought it there, and that stands for good');
        return l1(setReferrerAction(intent.code));
      case 'approve_agent': {
        const name = intent.agentName;
        if (name.trim() === '') throw refusal(venueId, 'venue_rejected', 'an agent needs a name, so it can be listed and replaced');
        if (EXPIRY_IN_NAME.test(name)) throw refusal(venueId, 'venue_rejected', 'an agent name cannot end in "valid_until <ms>"');
        const longest = intent.validUntil === null ? AGENT_NAME_MAX_LENGTH : AGENT_NAME_WITH_EXPIRY_MAX_LENGTH;
        if (name.length > longest)
          throw refusal(
            venueId,
            'venue_rejected',
            `an agent name is at most ${longest} characters on this venue${intent.validUntil === null ? '' : ' with an expiry'}: "${name}" has ${name.length}`,
          );
        let wireName = name;
        if (intent.validUntil !== null) {
          const until = intent.validUntil.getTime();
          const at = Number(nonce);
          if (!Number.isSafeInteger(until) || until <= at)
            throw refusal(venueId, 'venue_rejected', 'an agent expiry must be ahead of the approval');
          if (until - at > AGENT_EXPIRY_MAX_MS)
            throw refusal(venueId, 'not_offered', 'an agent expiry is at most 180 days ahead on this venue');
          wireName = `${name} valid_until ${until}`;
        }
        return userSigned(
          'HyperliquidTransaction:ApproveAgent',
          'approveAgent',
          { agentAddress: intent.agentAddress.toLowerCase(), agentName: wireName },
          'nonce',
        );
      }
      case 'revoke_agent': {
        if (account.subAccount !== null)
          throw refusal(venueId, 'not_offered', 'revoking an agent on a sub-account is not offered by this adapter yet');
        const address = intent.agentAddress.toLowerCase();
        const listed = (await this.agents(account)).value.find((a) => a.address === address);
        if (!listed) throw refusal(venueId, 'venue_rejected', `${address} is not an agent on this account: there is nothing to revoke`);
        const name = listed.name.replace(EXPIRY_IN_NAME, '');
        return userSigned(
          'HyperliquidTransaction:ApproveAgent',
          'approveAgent',
          {
            // One without a name can only be replaced.
            agentAddress: name === '' ? keylessStandIn(address, nonce) : NO_ACCOUNT,
            agentName: name,
          },
          'nonce',
        );
      }
      case 'create_sub_account': {
        const name = typeof intent.name === 'string' ? intent.name : '';
        if (name.trim() === '') throw refusal(venueId, 'venue_rejected', 'a sub-account needs a name, so it can be listed');
        if (name.length > SUB_ACCOUNT_NAME_MAX_LENGTH)
          throw refusal(
            venueId,
            'venue_rejected',
            `a sub-account name is at most ${SUB_ACCOUNT_NAME_MAX_LENGTH} characters on this venue: "${name}" has ${name.length}`,
          );
        return l1(createSubAccountAction(name));
      }
      case 'sub_account_transfer': {
        if (intent.asset !== PERP_COLLATERAL_ASSET)
          throw refusal(venueId, 'not_offered', "only the perpetual account's USDC moves between the main account and a sub-account here");
        const sub = typeof intent.subAccount === 'string' ? intent.subAccount.toLowerCase() : '';
        if (!/^0x[0-9a-f]{40}$/.test(sub))
          throw refusal(venueId, 'venue_rejected', "a transfer names the sub-account by the venue's address for it");
        const usd = usdIntOf(intent.amount, false);
        if (usd === null)
          throw refusal(
            venueId,
            'venue_rejected',
            `a transfer is a positive amount of at most ${USD_INT_DECIMALS} decimal places, got ${toWire(intent.amount)}`,
          );
        return l1(subAccountTransferAction({ subAccountUser: sub, isDeposit: intent.direction === 'into_sub_account', usd }));
      }
    }
  }

  private orderWire(m: HlMarket, intent: PlaceUserOrderIntent): Record<string, MsgpackValue> {
    const venueId = this.venue.id;
    if (intent.type === 'market' && intent.timeInForce === 'ALO')
      throw refusal(venueId, 'not_offered', 'a market order cannot be post-only');
    if (intent.parentClientOrderKey)
      throw refusal(venueId, 'not_offered', 'an order attached to an entry is not offered on this venue yet');
    const sizeIssue = sizeProblem(intent.amount, m.szDecimals);
    if (sizeIssue) throw refusal(venueId, 'venue_rejected', `${m.symbol}: ${sizeIssue}`);
    const priceIssue = priceProblem(intent.price, m.szDecimals, m.kind);
    if (priceIssue) throw refusal(venueId, 'venue_rejected', `${m.symbol}: ${priceIssue}`);
    if (m.kind !== 'perpetual' && intent.reduceOnly && !intent.trigger)
      throw refusal(venueId, 'not_offered', 'reduce-only is for perpetuals');
    return {
      a: m.asset,
      b: intent.side === 'buy',
      p: toWire(intent.price),
      s: toWire(intent.amount),
      r: intent.reduceOnly,
      t: intent.trigger
        ? { trigger: triggerWire(this.venue, m, { ...intent, trigger: intent.trigger }) }
        : { limit: { tif: intent.type === 'market' ? 'Ioc' : TIF_WIRE[intent.timeInForce] } },
      c: venueClientOrderId(venueId, intent.clientOrderKey),
    };
  }

  async submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> {
    const venueId = this.venue.id;
    assertSignatureMatches(prepared, signature);
    this.checkAccount(prepared.account);
    assertSignerMaySign(prepared.account, prepared.signer, prepared.intent);
    if (prepared.intent.kind === 'revoke_agent') {
      const ended = prepared.intent.agentAddress.toLowerCase();
      const agents = await this.agents(prepared.account, true);
      // It is over already: this very revoke landed before, or the person ended it at the exchange.
      if (!agents.value.some((a) => a.address === ended)) {
        const typed = prepared.typedData;
        const by = isApproveAgentTypedData(typed) ? String(typed.message.agentAddress).toLowerCase() : null;
        if (
          !isApproveAgentTypedData(typed) ||
          (by !== NO_ACCOUNT && by !== keylessStandIn(ended, prepared.nonce)) ||
          String(typed.message.nonce) !== prepared.nonce ||
          typedDataDigest(typed).toLowerCase() !== prepared.digest.toLowerCase() ||
          (await recoverTypedDataSigner(typed, signature.signature)) !== prepared.signer.address.toLowerCase()
        ) {
          throw refusal(venueId, 'signature_mismatch', 'the prepared revoke does not match the approval that replaced the agent');
        }
        return { definite: true, accepted: true, venueRef: null, order: null, asOf: agents.asOf };
      }
    }
    const built = await this.build(prepared);
    const digest = typedDataDigest(built.typedData);
    if (digest.toLowerCase() !== prepared.digest.toLowerCase()) {
      throw refusal(venueId, 'signature_mismatch', 'the prepared action does not match its own digest');
    }
    const recovered = await recoverTypedDataSigner(built.typedData, signature.signature);
    if (recovered !== prepared.signer.address.toLowerCase()) {
      throw refusal(
        venueId,
        'signature_mismatch',
        `the signature was made by ${recovered ?? 'no valid key'}, not ${prepared.signer.address.toLowerCase()}`,
      );
    }
    const body = JSON.stringify({
      action: built.action,
      nonce: Number(prepared.nonce),
      signature: splitSignature(signature.signature),
      vaultAddress: built.vaultAddress,
      expiresAfter: built.expiresAfter ?? null,
    });
    if (prepared.intent.kind === 'withdraw') {
      this.withdrawalDestinations.set(prepared.nonce, prepared.intent.destination.toLowerCase());
      if (prepared.intent.route) this.fastWithdrawalChains.set(prepared.nonce, prepared.intent.route.chainId);
    }
    if (prepared.intent.kind === 'sub_account_transfer') {
      const { subAccount, direction, asset, amount } = prepared.intent;
      this.subAccountMoves.set(prepared.nonce, { subAccount: subAccount.toLowerCase(), direction, asset, amount });
    }

    const other = prepared.intent.kind === 'sub_account_transfer' ? prepared.intent.subAccount : null;
    const accounts = [prepared.account.owner, prepared.account.subAccount, built.vaultAddress, other].filter(
      (a): a is string => typeof a === 'string' && a !== '',
    );
    const batch = [built.action.orders, built.action.cancels].reduce<number>((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
    this.spendSent(String(built.action.type), 1 + Math.floor(batch / 40), this.user(prepared.account));
    const counted = await this.takeFromLock({ action: built.action, owner: prepared.account.owner, nonce: prepared.nonce });
    if (counted === 'maybe_sent') return { definite: false, reason: 'already_submitted' };
    const before = this.standsNow(this.user(prepared.account));
    const isTold = this.goesOut(before.user, built.action);
    const approval = this.approvalOf(prepared);
    const outcome = await this.sendAndRead(prepared, { body, accounts, type: String(built.action.type), isTold });
    if (outcome.definite && outcome.accepted) approval();
    try {
      const press = this.quietPress(prepared, outcome);
      if (press !== null) this.afterQuietPress(before, press);
    } catch (error) {
      // It is sent and answered, whatever we make of it: then everything is read again.
      this.warn(`venue order: what it left as it was isn't known: ${messageOf(error)}`);
    }
    await this.giveBackRefused(prepared.intent, counted, outcome);
    return outcome;
  }

  /** What an accepted permission leaves, so that nobody who has just arrived waits for two lists to hear what they signed a second ago. */
  private approvalOf({ intent, account }: PreparedVenueAction): () => void {
    const user = account.owner.toLowerCase();
    if (intent.kind === 'approve_builder_fee') {
      const tenths = bpsToTenths(intent.maxFeeBps);
      const fee = this.beforeApproval({ type: 'maxBuilderFee', user, builder: intent.builder.toLowerCase() });
      return () => void (tenths !== null && fee.is(tenths));
    }
    if (intent.kind !== 'approve_agent' || intent.validUntil === null) return () => {};
    const agents = this.beforeApproval({ type: 'extraAgents', user });
    const { said } = agents;
    if (!Array.isArray(said)) return () => {};
    const nameOf = (row: Json) => (isObj(row) && typeof row.name === 'string' ? row.name.replace(EXPIRY_IN_NAME, '') : null);
    const added = { address: intent.agentAddress.toLowerCase(), name: intent.agentName, validUntil: intent.validUntil.getTime() };
    // A name is held by one key: the newer one takes it.
    return () => agents.is([...said.filter((row) => nameOf(row) !== intent.agentName), added]);
  }

  /** What this one changed, if it traded nothing and the exchange said so. Null: what the account has must be read again. */
  private quietPress({ intent, account, venueClientOrderId }: PreparedVenueAction, outcome: VenueSubmitOutcome): QuietPress | null {
    if (!outcome.definite || !outcome.accepted || venueClientOrderId === null) return null;
    const name = venueClientOrderId.toLowerCase();
    if (intent.kind === 'cancel_order') return outcome.order?.status === 'canceled' ? { gone: [name] } : null;
    if (intent.kind !== 'place_order' || outcome.order?.status !== 'open') return null;
    const added = waitingRow(this.lastSaid(orderAsked(this.user(account), name)));
    return added === null ? null : { added };
  }

  private async sendAndRead(
    prepared: PreparedVenueAction,
    {
      body,
      accounts,
      type,
      isTold,
    }: { readonly body: string; readonly accounts: readonly string[]; readonly type: string; readonly isTold: boolean },
  ): Promise<VenueSubmitOutcome> {
    const venueId = this.venue.id;
    const sent = await this.post(body, accounts, type, { isTold });
    if (sent.kind === 'unknown') return { definite: false, reason: sent.reason };
    const asOf = this.clock();
    if (prepared.intent.kind === 'cancel_orders') {
      const cloids = prepared.intent.orders.map((o) => o.venueClientOrderId.toLowerCase());
      const answered = await cancelsOutcome(venueId, sent.json, {
        cloids,
        asOf,
        gone: (cloid, text) =>
          cancelAnswer({
            venueId,
            read: async (fresh) => (await this.orderByClientId(prepared.account, cloid, { fresh })).value,
            line: { kind: 'error', text },
            asOf,
          }),
      });
      return inTraderWords(answered, prepared.intent);
    }
    if (prepared.intent.kind === 'place_orders') {
      const { orders } = prepared.intent;
      const cloids = orders.map((o) => venueClientOrderId(venueId, o.clientOrderKey));
      const entry = entryWithExitsOf(orders)?.entry;
      const answered = await ordersOutcome(venueId, sent.json, {
        cloids,
        entryFirst: entry !== undefined,
        asOf,
        placed: (cloid, line, at) => this.placed(prepared.account, cloid, { line, ...(at === 0 && entry ? { intent: entry } : {}) }),
      });
      return inTraderWords(answered, prepared.intent);
    }
    let line: StatusLine;
    try {
      const answer = obj(sent.json, 'exchange answer');
      if (answer.status === 'err') line = { kind: 'error', text: str(answer.response, 'error text') };
      else if (answer.status === 'ok') line = statusLine(answer.response ?? null);
      else return { definite: false, reason: 'venue_error_after_send' };
    } catch {
      return { definite: false, reason: 'venue_error_after_send' };
    }
    return inTraderWords(await this.outcomeOf(prepared, line, asOf), prepared.intent);
  }

  private async priceNow(m: HlMarket): Promise<Amount | null> {
    const mids = obj(await this.info({ type: 'allMids', ...(m.dex ? { dex: m.dex.name } : {}) }), 'allMids');
    const mid = mids[m.coin];
    return mid === undefined ? null : amt(mid, 'mid price');
  }

  private async movesOf(signed: WhatIsSigned): Promise<readonly RealMoneyMove[]> {
    return await realMoneyMoves(signed, {
      market: (asset) => this.marketByNumber(asset),
      priceNow: (m) => this.priceNow(m),
    });
  }

  private async askLock(signed: WhatIsSigned): Promise<void> {
    const { lock } = this;
    if (lock === null) return;
    try {
      for (const move of await this.movesOf(signed)) await lock.check(move);
    } catch (error) {
      if (lockRefused(error)) throw refusal(this.venue.id, 'real_money_locked', error.message);
      throw error;
    }
  }

  /**
   * Counts what goes out now, before it does. What this try counted comes back, so that only it can be given back. `maybe_sent`: the lock
   * says no, and an earlier try of the same order was counted, so "nothing was sent" would be a guess.
   */
  private async takeFromLock(signed: WhatIsSigned): Promise<readonly RealMoneyMove[] | 'maybe_sent'> {
    const { lock } = this;
    if (lock === null) return [];
    const moves = await this.movesOf(signed);
    const taken: RealMoneyMove[] = [];
    try {
      for (const move of moves) if (await lock.take(move)) taken.push(move);
      return taken;
    } catch (error) {
      await this.giveBack(taken);
      if (!lockRefused(error)) throw error;
      const mine = new Set(taken.map((move) => move.key));
      for (const move of moves) {
        const before = mine.has(move.key) ? false : await lock.counted(move).catch(() => true);
        if (before) return 'maybe_sent';
      }
      throw refusal(this.venue.id, 'real_money_locked', error.message);
    }
  }

  /** Only what the exchange definitely refused frees its room again. A lost answer stays counted. */
  private async giveBackRefused(intent: VenueIntent, taken: readonly RealMoneyMove[], outcome: VenueSubmitOutcome): Promise<void> {
    if (!outcome.definite) return;
    if (!outcome.accepted) return await this.giveBack(taken);
    const { legs } = outcome;
    if (intent.kind !== 'place_orders' || legs === undefined) return;
    const refused = new Set(
      intent.orders.filter((_, i) => legs[i]?.accepted === false).map((order) => venueClientOrderId(this.venue.id, order.clientOrderKey)),
    );
    await this.giveBack(taken.filter((move) => refused.has(move.key)));
  }

  /** What can't be given back stays counted: the day's room is then smaller than it could be, and the answer to the person stays true. */
  private async giveBack(moves: readonly RealMoneyMove[]): Promise<void> {
    for (const move of moves)
      await this.lock
        ?.giveBack(move)
        .catch((error: unknown) => this.warn(`real money: a refused order stays counted: ${messageOf(error)}`));
  }

  private async outcomeOf(prepared: PreparedVenueAction, line: StatusLine, asOf: Date): Promise<VenueSubmitOutcome> {
    const venueId = this.venue.id;
    const intent = prepared.intent;
    if (intent.kind === 'cancel_order') {
      if (line.kind === 'accepted' || GONE_ORDER.test(line.text))
        return cancelAnswer({
          venueId,
          read: async (fresh) => (await this.orderByClientId(prepared.account, prepared.venueClientOrderId!, { fresh })).value,
          line,
          asOf,
          gapMs: this.readBackGapMs,
        });
      return classifyVenueError(venueId, line.text, asOf);
    }
    if (line.kind === 'error') return classifyVenueError(venueId, line.text, asOf);
    if (intent.kind === 'set_account_mode') {
      for (let n = 0; n <= MODE_READ_BACKS; n++) {
        if (n > 0 && this.readBackGapMs > 0) await new Promise((r) => setTimeout(r, this.readBackGapMs));
        let mode: VenueAccountMode | null;
        try {
          mode = await this.reportedMode(prepared.account, { fresh: true });
        } catch {
          return { definite: false, reason: 'venue_error_after_send' };
        }
        if (mode === intent.mode) return { definite: true, accepted: true, venueRef: null, order: null, asOf: this.clock() };
      }
      return { definite: false, reason: 'venue_error_after_send' };
    }
    if (intent.kind === 'replace_order' || intent.kind === 'amend_order') {
      let order: UserVenueOrder | null = null;
      const changedId = prepared.venueClientOrderId;
      const lagging = (one: UserVenueOrder | null): boolean =>
        one === null ||
        (intent.kind === 'amend_order' && (one.price !== intent.price || (!one.reduceOnly && one.amount !== intent.amount)));
      if (changedId !== null) {
        for (let n = 0; n <= PLACE_READ_BACKS; n++) {
          if (n > 0 && this.readBackGapMs > 0) await nextReadBack(this.readBackGapMs, n - 1);
          try {
            order = (await this.orderByClientId(prepared.account, changedId, { fresh: true })).value;
          } catch {
            order = null;
          }
          if (!lagging(order)) break;
        }
        if (lagging(order)) order = null;
      }
      const venueRef = order?.venueOrderId ?? null;
      if (intent.kind === 'amend_order') return { definite: true, accepted: true, venueRef, order, asOf };
      return {
        definite: true,
        accepted: true,
        venueRef,
        order,
        legs: [
          { definite: true, accepted: true, venueRef: null, order: null, asOf },
          { definite: true, accepted: true, venueRef, order, asOf },
        ],
        asOf,
      };
    }
    // The venue knows a stop that follows the price by its own number only.
    const cloid = intent.kind === 'place_order' && intent.trigger?.trail ? line.venueRef : prepared.venueClientOrderId;
    const order = intent.kind === 'place_order' && cloid !== null ? await this.placed(prepared.account, cloid, { line, intent }) : null;
    return { definite: true, accepted: true, venueRef: line.venueRef, order, asOf };
  }

  private async placed(
    account: UserVenueAccount,
    cloid: string,
    of: { readonly line: StatusLine; readonly intent?: PlaceUserOrderIntent },
  ): Promise<UserVenueOrder | null> {
    const { line, intent } = of;
    if (line.kind === 'accepted' && line.traded && line.venueRef !== null) this.noteTraded(line.venueRef, line.traded);
    if (intent !== undefined) {
      const fast = fullFillFromReply(intent, line);
      if (fast !== null) {
        // The exchange took it. A market that is gone a moment later doesn't make that a refusal.
        const m = await this.market(intent.symbol).catch(() => null);
        if (m !== null) return synthesizedFullFill({ intent, cloid, lockedAsset: m.quote, ...fast });
      }
    }
    return placedOrder({
      read: async (fresh) => (await this.orderByClientId(account, cloid, { fresh })).value,
      line,
      gapMs: this.readBackGapMs,
    });
  }

  private async post(
    body: string,
    accounts: readonly string[],
    actionType: string,
    { isTold }: { readonly isTold: boolean },
  ): Promise<{ kind: 'json'; json: Json } | { kind: 'unknown'; reason: 'timeout' | 'connection_lost' | 'venue_error_after_send' }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          signal: controller.signal,
        });
      } catch (error) {
        return {
          kind: 'unknown',
          reason: controller.signal.aborted || (error as Error).name === 'AbortError' ? 'timeout' : 'connection_lost',
        };
      }
      let text: string;
      try {
        text = await res.text();
      } catch (error) {
        return {
          kind: 'unknown',
          reason: controller.signal.aborted || (error as Error).name === 'AbortError' ? 'timeout' : 'connection_lost',
        };
      }
      if (!res.ok) return { kind: 'unknown', reason: 'venue_error_after_send' };
      try {
        return { kind: 'json', json: JSON.parse(text) as Json };
      } catch {
        return { kind: 'unknown', reason: 'venue_error_after_send' };
      }
    } finally {
      clearTimeout(timer);
      this.forgetReads(accounts, actionType, { isTold });
    }
  }
}

/** Hyperliquid's test network, which is what everything but the start of the real one opens. */
export class HyperliquidTestnetUserVenue extends HyperliquidUserVenue {
  constructor(options: HyperliquidOptions) {
    super(options, { network: HL_TESTNET });
  }
}
