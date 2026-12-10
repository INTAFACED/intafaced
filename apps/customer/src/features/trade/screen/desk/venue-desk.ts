import { VENUE_SPOT_OTHER_ORDER_TYPES } from '@intafaced/contracts/spot-order-types';
import { venueBound } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { priceStepOf } from '../perps/price-step';
import {
  canonicalDecimal,
  draftId,
  keys,
  onStep,
  type KeptSignature,
  type OrderIntent,
  type VenueBalance,
  type VenueBestPrices,
  type VenueMarket,
  type VenuePreview,
  type VenueSelfTradeMode,
  type VenueTimeInForce,
} from '../../venue-api';
import { transferCalldata } from '../../../protocol';
import { toTokenUnits } from '../../../protocol';

// The venue spot desk's own rules (J-cex-spot-01 #4, #6–#10, #12), apart from the screen so each is tested on its own.
// Every figure is a decimal string or a scaled bigint, never a number.

export type VenueSide = 'buy' | 'sell';
export type VenueOrderType = 'limit' | 'market';

/** A wallet address as the desk names it: its first six and last four characters ("0x1234…abcd"). */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * A market order's worst price from the venue's best prices and the owner's protection `bps` (never a default): a buy
 * pays at most the best ask plus `bps`, a sell at least the best bid less `bps`, on the venue's price rule rounded toward
 * the market (`venueBound`, the one svc-trade bounds with). Null with no price.
 */
export function slippageLimit(side: VenueSide, best: VenueBestPrices | null, bps: string, tick: string): string | null {
  const reference = side === 'buy' ? best?.ask : best?.bid;
  if (!reference) return null;
  const price = parseAmount(reference);
  const step = parseAmount(tick);
  const ratio = parseAmount(bps);
  const one = parseAmount('10000');
  if (price <= 0n || step <= 0n || ratio < 0n) return null;
  // Scaled bigint times a scaled ratio: divide by the scale of `one` to stay in the same units.
  const moved = side === 'buy' ? (price * (one + ratio)) / one : (price * (one - ratio)) / one;
  if (moved <= 0n) return null;
  const limit = venueBound(side, { moved: formatAmount(moved), reference: formatAmount(price), tick });
  return parseAmount(limit) > 0n ? limit : null;
}

/** What the ticket holds for one side. `tif` is a limit's time in force (good till cancelled when absent). */
export interface TicketFields {
  side: VenueSide;
  type: VenueOrderType;
  price: string;
  amount: string;
  tif?: VenueTimeInForce;
}

/**
 * Every time in force the desk names (J-cex-spot-03 #4 to #7), in the order it lists them. The ones the venue offers on
 * the market (`VenueMarket.timeInForce`) can be picked; the rest are listed disabled with "not offered by this venue".
 */
export const TIME_IN_FORCE_NAMES = ['GTC', 'IOC', 'FOK', 'ALO', 'GTD'] as const;
export type TimeInForceName = (typeof TIME_IN_FORCE_NAMES)[number];

/** The venue's own offer of `name` on `market`: the time in force it takes, or null when it offers none by that name. */
export function offeredTif(market: Pick<VenueMarket, 'timeInForce'>, name: TimeInForceName): VenueTimeInForce | null {
  return (market.timeInForce as readonly string[]).includes(name) ? (name as VenueTimeInForce) : null;
}

/**
 * A time in force on the venue spot desk: the venue's own, or good-till-date, which the venue does not offer and our
 * engine runs instead (J-cex-spot-03 #7, by the owner's choice): the order rests on the venue good
 * till cancelled, and our engine cancels it at the expiry under the person's agent permission.
 */
export type DeskTif = VenueTimeInForce | 'GTD';

/** What the desk lets the person pick for `name`: the venue's own offer, else good-till-date run by our engine, else null. */
export function deskTif(market: Pick<VenueMarket, 'timeInForce'>, name: TimeInForceName): DeskTif | null {
  return offeredTif(market, name) ?? (name === 'GTD' ? 'GTD' : null);
}

/** The venue's own time in force for a desk choice: a good-till-date order rests on the venue good till cancelled. */
export const venueTifOf = (tif: DeskTif): VenueTimeInForce => (tif === 'GTD' ? 'GTC' : tif);

/** A good-till-date order's client id for our engine, from the ticket's held order key: one id per drafted order. */
export function gtdClientId(orderKey: string): string {
  const tail = orderKey.replace(/[^A-Za-z0-9_-]+/g, '-').slice(-56);
  return `gtd-${tail}`.replace(/-+/g, '-');
}

/** Order types the desk names beside limit and market; a type the venue does not list is shown disabled. */
export const OTHER_ORDER_TYPES = VENUE_SPOT_OTHER_ORDER_TYPES;

/** Every self-trade mode the desk names (J-cex-spot-03 #8); only the venue's own published rule can be picked. */
export const SELF_TRADE_MODES: readonly VenueSelfTradeMode[] = ['cancel_resting', 'cancel_new', 'cancel_both'];

/** The venue's own self-trade rule on `market`, or null where it publishes none. */
export function venueSelfTrade(market: Pick<VenueMarket, 'selfTrade'>): VenueSelfTradeMode | null {
  return market.selfTrade?.known ? market.selfTrade.value : null;
}

/**
 * The amount a typed value buys or sells at `price` (a limit's price, or a market order's worst price): rounded down to
 * the market's lot, so what the venue locks for a buy (amount × price) never passes the value. Null when it sizes nothing.
 */
export function amountForValue(value: string, price: string | null, lot: string): string | null {
  if (!price || !isDecimal(value) || !isDecimal(price) || !isDecimal(lot)) return null;
  const v = parseAmount(value.trim());
  const p = parseAmount(price.trim());
  const step = parseAmount(lot.trim());
  if (v <= 0n || p <= 0n || step <= 0n) return null;
  const one = parseAmount('1');
  // value / price in scaled units, then down to a whole number of lots.
  const raw = (v * one) / p;
  const lots = raw / step;
  return lots > 0n ? formatAmount(lots * step) : null;
}

/** The value an amount comes to at `price`, for the field the person did not type. */
export function valueOf(amount: string, price: string | null): string | null {
  if (!price || !isDecimal(amount) || !isDecimal(price)) return null;
  const a = parseAmount(amount.trim());
  const p = parseAmount(price.trim());
  if (a <= 0n || p <= 0n) return null;
  return formatAmount((a * p) / parseAmount('1'));
}

/** A client tag: 1 to 32 letters, digits, spaces, dots, dashes or underscores. Blank is no tag. */
const TAG_PATTERN = /^[A-Za-z0-9 ._-]{1,32}$/;
export function tagProblem(tag: string): boolean {
  return tag.trim() !== '' && !TAG_PATTERN.test(tag.trim());
}

/**
 * The person's own client order id (cex-spot-order-entry-023; J-cex-spot-02 #5): 1 to 32 letters, digits or dashes. Blank
 * is none, and the desk mints one per reviewed draft. Unlike a tag it is part of the order's key: the same id is the same
 * order, so a retry under it is never a second order and a changed order under it is refused (`idempotency.conflict`).
 */
const OWN_CLIENT_ID_PATTERN = /^[A-Za-z0-9-]{1,32}$/;
export function ownClientIdProblem(id: string): boolean {
  return id.trim() !== '' && !OWN_CLIENT_ID_PATTERN.test(id.trim());
}

/**
 * Why no new order is taken on this market, whatever is typed (J-cex-spot-02 #8, J-cex-spot-14 #4), or null: the venue
 * reports it delisted or halted, or our listing delisted it or stopped routing to it, or routes only closing orders (a
 * spot order never closes). Our listing is read first, as svc-trade admits an order; cancel-only and a closed session
 * keep their own words on the ticket.
 */
export type NewOrdersStopped = 'delisted_here' | 'routing_stopped' | 'close_only' | 'delisted' | 'halted';
export function newOrdersStopped(market: Pick<VenueMarket, 'status' | 'listing'>): NewOrdersStopped | null {
  if (market.listing?.routing === 'stop') return 'routing_stopped';
  if (market.listing?.delisted) return 'delisted_here';
  if (market.listing?.routing === 'close_only') return 'close_only';
  if (market.status === 'delisted') return 'delisted';
  if (market.status === 'halted') return 'halted';
  return null;
}

/** Why the ticket is not an order yet, or null when it is one the venue can be asked about. */
export type TicketProblem = 'amount' | 'price' | 'amount_step' | 'price_step' | 'below_min' | 'no_book' | 'no_cap';

/** A rule a spot order is checked against, which the venue may leave unpublished (J-cex-spot-04 #6). */
export type VenueRule = 'min' | 'band' | 'cap';

/** The rules the venue does not publish for this market, in the order the desk names them. */
export function unpublishedRules(market: VenueMarket): VenueRule[] {
  const out: VenueRule[] = [];
  if (market.minOrderNotional == null) out.push('min');
  if (market.priceBandBps == null) out.push('band');
  if (market.maxOpenOrders == null) out.push('cap');
  return out;
}

/** A band in bps as a percent string, exact: "9500" is "95", "250" is "2.5". */
export function bpsAsPercent(bps: string): string {
  return formatAmount(parseAmount(bps) / 100n);
}

/**
 * `capSet` false: the owner's protection is blank, so a market order is refused (`trade.slippage_cap_unset`).
 * Rules the venue itself does not publish (such as Hyperliquid's spot price band) are shown as not published and left
 * to the venue without blocking or defaulting here (J-cex-spot-04 #6).
 */
export function ticketProblem(
  fields: TicketFields,
  market: VenueMarket,
  worst: string | null,
  capSet = true,
  ask: string | null = null,
): TicketProblem | null {
  if (!fields.amount.trim() || !isDecimal(fields.amount)) return 'amount';
  if (!onStep(fields.amount, market.lotSize)) return 'amount_step';
  if (fields.type === 'market') {
    if (!capSet) return 'no_cap';
    if (worst === null) return 'no_book';
    // A market buy is worth what it fills at, the best ask (its worst price when no ask is read: the ask is never above it);
    // a market sell's worst bound may sit far below the book, so its value is left to the venue's reference price.
    if (market.kind === 'spot' && fields.side === 'buy' && market.minOrderNotional != null) {
      const notional = valueOf(fields.amount, valuedAt('buy', worst, ask) ?? worst);
      if (notional !== null && parseAmount(notional) < parseAmount(market.minOrderNotional)) return 'below_min';
    }
    return null;
  }
  if (!fields.price.trim() || !isDecimal(fields.price)) return 'price';
  if (!onStep(fields.price, priceStepOf(market, fields.price))) return 'price_step';
  if (market.kind === 'spot' && market.minOrderNotional != null) {
    const notional = valueOf(fields.amount, valuedAt(fields.side, fields.price, ask) ?? fields.price);
    if (notional !== null && parseAmount(notional) < parseAmount(market.minOrderNotional)) return 'below_min';
  }
  return null;
}

/**
 * The price the venue values an order at for its smallest order: a buy priced above the best ask fills at the
 * ask, and the venue refuses it when it is worth less than the minimum there ("Order must have minimum value of 10"),
 * so a buy is judged at the lesser of its price and the ask. A sell fills at its price or better, so its price stands.
 */
export function valuedAt(side: VenueSide, price: string | null, ask: string | null): string | null {
  if (side !== 'buy' || price === null || ask === null) return price;
  try {
    const at = parseAmount(price.trim());
    const best = parseAmount(ask.trim());
    return best > 0n && best < at ? ask : price;
  } catch {
    return price;
  }
}

function isDecimal(value: string): boolean {
  try {
    parseAmount(value.trim());
    return true;
  } catch {
    return false;
  }
}

/** The ticket as the venue's intent: a limit at its price with its time in force (GTC when none), a market IOC at its worst price (none if `capSet` is false). */
export function intentOf(
  fields: TicketFields,
  market: VenueMarket,
  worst: string | null,
  clientOrderKey: string,
  capSet: boolean,
  ask: string | null = null,
): OrderIntent | null {
  if (ticketProblem(fields, market, worst, capSet, ask) !== null) return null;
  const limit = fields.type === 'limit';
  const tif = limit ? (fields.tif ?? 'GTC') : 'IOC';
  // A post-only buy priced under the best ask can't take, so it goes as immediate-or-cancel.
  const sentTif = tif === 'ALO' && fields.side === 'buy' && ask !== null && isDecimal(ask) && parseAmount(canonicalDecimal(fields.price)) < parseAmount(ask.trim()) ? 'IOC' : tif;
  return {
    kind: 'place_order',
    symbol: market.symbol,
    side: fields.side,
    type: fields.type,
    amount: canonicalDecimal(fields.amount),
    price: canonicalDecimal(limit ? fields.price : worst!),
    timeInForce: sentTif,
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
  };
}

/** The part of a ticket that names one order: the same order reviewed again keeps its client id. */
export function draftSignature(fields: TicketFields): string {
  const tidy = (v: string) => (isDecimal(v) ? canonicalDecimal(v) : v.trim());
  const limit = fields.type === 'limit';
  return [fields.side, fields.type, limit ? tidy(fields.price) : '', tidy(fields.amount), limit ? (fields.tif ?? 'GTC') : ''].join('|');
}

/** The order key (and a market order's worst price) held until the order changes or gets a definite answer. */
export class HeldDraft {
  private held: { signature: string; key: string; worst: string | null } | null = null;
  private counter = 0;

  constructor(
    private readonly owner: string,
    private readonly symbol: string,
    private readonly now: () => number = Date.now,
  ) {}

  keyFor(fields: TicketFields): string {
    return this.hold(fields, null).key;
  }

  /**
   * The key for this order and the worst price held with it (a limit's is unused). With the person's own client id
   * (`ownClientId`, valid per OWN_CLIENT_ID_PATTERN) the key is that id's, whatever the order: the door, not the desk,
   * answers whether it is the same order (a replay) or a changed one (refused).
   */
  hold(fields: TicketFields, worst: string | null, ownClientId = ''): { key: string; worst: string | null } {
    const own = ownClientId.trim();
    const signature = own ? `${draftSignature(fields)}|own:${own}` : draftSignature(fields);
    if (this.held?.signature !== signature) {
      const draft = own ? `own-${own}` : draftId(this.now(), this.counter++);
      this.held = { signature, key: keys.order(this.owner, this.symbol, draft), worst };
    } else if (this.held.worst === null && worst !== null) {
      // Nothing was built under the key without a worst price (no intent with no book), so the first one is held.
      this.held = { ...this.held, worst };
    }
    return { key: this.held.key, worst: this.held.worst };
  }

  /** The venue answered this order definitely, or the door refused it before preparing anything: the next order is a new one. */
  settle(key: string) {
    if (this.held?.key === key) this.held = null;
  }
}

/** The door refused the held worst price as past the protection before preparing anything: the next try mints a new key. */
export function refusedAtHeldWorst(result: { kind: string; code?: string | undefined }): boolean {
  return result.kind === 'refused' && result.code === 'trade.venue.price_outside_protection';
}

/** The deposit route `/venue/status` names (B2's chain-transfer watcher). */
export interface DepositRoute {
  chainId: number;
  token: string;
  tokenDecimals: number;
  address: string;
  asset: string;
}

/** One row of the supported asset list (svc-bank `assets.list`), as far as the venue desk reads it. */
export interface ListedAsset {
  assetId: string;
  precision: number;
  state: string;
  allowedActions: readonly string[];
}

/**
 * The places the venue desk's Deposit or Withdraw allows for `asset` (J-wallet-01 #5): the supported asset list's own row
 * and precision, the same rows Assets lists. Refused while the list is unread, for an asset it does not list, and for one
 * not active or not open to the action. `'gated'`: the list is a bank read this person may not make (a person cleared for
 * trading alone, who may still move their own USDC between their wallet and their venue account): the desk keeps the
 * bound it had before the list, `unlisted` places, and names no list figure.
 */
export type ListedPlaces = { ok: true; places: number; from: 'list' | 'venue' } | { ok: false; why: 'unread' | 'unlisted' | 'closed' };
export function listedPlaces(
  rows: readonly ListedAsset[] | 'gated' | null,
  asset: string,
  action: 'deposit' | 'withdraw',
  unlisted: number,
): ListedPlaces {
  if (rows === 'gated') return { ok: true, places: unlisted, from: 'venue' };
  if (rows === null) return { ok: false, why: 'unread' };
  const row = rows.find((r) => r.assetId === asset);
  if (!row) return { ok: false, why: 'unlisted' };
  if (row.state !== 'active' || !row.allowedActions.includes(action)) return { ok: false, why: 'closed' };
  return { ok: true, places: row.precision, from: 'list' };
}

/** The places the venue withdrawal allowed before the list, and still allows where the list is not this person's to read. */
export const WITHDRAW_UNLISTED_PLACES = 18;

/** The places a deposit of `route` may carry: the list's precision, and never more than the token itself carries. */
export const depositPlaces = (route: DepositRoute, places: number): number => Math.min(places, route.tokenDecimals);

/**
 * The person's ERC-20 `transfer` to the venue's deposit address; null unless the amount is positive within `places` (the
 * asset list's precision) and the token's decimals.
 */
export function depositTransfer(route: DepositRoute, amount: string, places: number): { to: string; data: string; units: bigint } | null {
  if (toTokenUnits(amount, depositPlaces(route, places)) === null) return null;
  const units = toTokenUnits(amount, route.tokenDecimals);
  if (units === null) return null;
  return { to: route.token, data: transferCalldata(route.address, units), units };
}

/** What the withdraw dialog does when its button is pressed: ask for the step-up first, and the wallet only after it. */
export type WithdrawStep = { step: 'refuse'; why: 'amount' } | { step: 'step_up' } | { step: 'sign'; stepUpApprovalId: string | null };

/** `places`: the asset list's precision for the asset (listedPlaces); an amount finer than it is refused before the step-up. */
export function withdrawStep(amount: string, approval: { id: string | null } | null, places: number): WithdrawStep {
  if (toTokenUnits(amount, places) === null) return { step: 'refuse', why: 'amount' };
  if (approval === null) return { step: 'step_up' };
  return { step: 'sign', stepUpApprovalId: approval.id };
}

/**
 * Whether the venue's preview of one order moved between Review and Confirm (J-cex-spot-02 #7): any figure the review
 * showed (the lock, the role, either fee, what fills now). A moved preview is shown and asked again; nothing is sent.
 */
export function previewMoved(reviewed: VenuePreview, now: VenuePreview): boolean {
  return JSON.stringify(reviewed) !== JSON.stringify(now);
}

/**
 * What an order locks that the venue account does not have free (J-cex-spot-02 #6), from the venue's own figures: the
 * preview's lock against the free balance of the asset it locks. Null when it is covered.
 */
export function lockShortfall(
  preview: Pick<VenuePreview, 'lock'>,
  balances: readonly Pick<VenueBalance, 'asset' | 'free'>[],
): { asset: string; lock: string; free: string } | null {
  const free = balances.find((b) => b.asset === preview.lock.asset)?.free ?? '0';
  return parseAmount(preview.lock.amount) > parseAmount(free) ? { asset: preview.lock.asset, lock: preview.lock.amount, free } : null;
}

/** An order the venue gave no definite answer to: its client id, its business key and the intent sent under it. */
export interface PendingOrder {
  clientOrderId: string;
  key: string;
  intent: OrderIntent;
  /**
   * The signed bytes sent under the key, when this tab signed it: "Send the same order again" re-sends them, so a lost
   * answer never asks the wallet a second time, even after a reload. A signed order, never a key.
   */
  signature?: KeptSignature;
}

/**
 * This browser tab's orders with no definite answer yet, per owner (sessionStorage, so a reload keeps them; J-cex-spot-02
 * #4): while one is listed, the desk sends no new order. Storage may be blocked; the page then keeps them in memory.
 */
export function pendingOrders(owner: string) {
  const name = `if.venue.pending.${owner}`;
  let memory: PendingOrder[] = [];
  const read = (): PendingOrder[] => {
    try {
      const raw = sessionStorage.getItem(name);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as PendingOrder[]) : [];
    } catch {
      return memory;
    }
  };
  const write = (next: PendingOrder[]) => {
    memory = next;
    try {
      sessionStorage.setItem(name, JSON.stringify(next));
    } catch {
      /* blocked storage: the page keeps them */
    }
  };
  return {
    list: read,
    add(order: PendingOrder) {
      write([...read().filter((p) => p.clientOrderId !== order.clientOrderId), order]);
    },
    remove(clientOrderId: string) {
      write(read().filter((p) => p.clientOrderId !== clientOrderId));
    },
  };
}
