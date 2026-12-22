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

export type VenueSide = 'buy' | 'sell';
export type VenueOrderType = 'limit' | 'market';

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function slippageLimit(side: VenueSide, best: VenueBestPrices | null, bps: string, tick: string): string | null {
  const reference = side === 'buy' ? best?.ask : best?.bid;
  if (!reference) return null;
  const price = parseAmount(reference);
  const step = parseAmount(tick);
  const ratio = parseAmount(bps);
  const one = parseAmount('10000');
  if (price <= 0n || step <= 0n || ratio < 0n) return null;
  const moved = side === 'buy' ? (price * (one + ratio)) / one : (price * (one - ratio)) / one;
  if (moved <= 0n) return null;
  const limit = venueBound(side, { moved: formatAmount(moved), reference: formatAmount(price), tick });
  return parseAmount(limit) > 0n ? limit : null;
}

export interface TicketFields {
  side: VenueSide;
  type: VenueOrderType;
  price: string;
  amount: string;
  tif?: VenueTimeInForce;
  exits?: string;
}

export const TIME_IN_FORCE_NAMES = ['GTC', 'IOC', 'FOK', 'ALO', 'GTD'] as const;
export type TimeInForceName = (typeof TIME_IN_FORCE_NAMES)[number];

export function offeredTif(market: Pick<VenueMarket, 'timeInForce'>, name: TimeInForceName): VenueTimeInForce | null {
  return (market.timeInForce as readonly string[]).includes(name) ? (name as VenueTimeInForce) : null;
}

export type DeskTif = VenueTimeInForce | 'GTD';

export function deskTif(market: Pick<VenueMarket, 'timeInForce'>, name: TimeInForceName): DeskTif | null {
  return offeredTif(market, name) ?? (name === 'GTD' ? 'GTD' : null);
}

export const venueTifOf = (tif: DeskTif): VenueTimeInForce => (tif === 'GTD' ? 'GTC' : tif);

function engineClientId(kind: 'gtd' | 'exits', orderKey: string): string {
  const tail = orderKey.replace(/[^A-Za-z0-9_-]+/g, '-').slice(-56);
  return `${kind}-${tail}`.replace(/-+/g, '-');
}
export const gtdClientId = (orderKey: string): string => engineClientId('gtd', orderKey);
export const exitsClientId = (orderKey: string): string => engineClientId('exits', orderKey);

export const OTHER_ORDER_TYPES = VENUE_SPOT_OTHER_ORDER_TYPES;

export const SELF_TRADE_MODES: readonly VenueSelfTradeMode[] = ['cancel_resting', 'cancel_new', 'cancel_both'];

export function venueSelfTrade(market: Pick<VenueMarket, 'selfTrade'>): VenueSelfTradeMode | null {
  return market.selfTrade?.known ? market.selfTrade.value : null;
}

export function amountForValue(value: string, price: string | null, lot: string): string | null {
  if (!price || !isDecimal(value) || !isDecimal(price) || !isDecimal(lot)) return null;
  const v = parseAmount(value.trim());
  const p = parseAmount(price.trim());
  const step = parseAmount(lot.trim());
  if (v <= 0n || p <= 0n || step <= 0n) return null;
  const one = parseAmount('1');
  const raw = (v * one) / p;
  const lots = raw / step;
  return lots > 0n ? formatAmount(lots * step) : null;
}

export function valueOf(amount: string, price: string | null): string | null {
  if (!price || !isDecimal(amount) || !isDecimal(price)) return null;
  const a = parseAmount(amount.trim());
  const p = parseAmount(price.trim());
  if (a <= 0n || p <= 0n) return null;
  return formatAmount((a * p) / parseAmount('1'));
}

const TAG_PATTERN = /^[A-Za-z0-9 ._-]{1,32}$/;
export function tagProblem(tag: string): boolean {
  return tag.trim() !== '' && !TAG_PATTERN.test(tag.trim());
}

const OWN_CLIENT_ID_PATTERN = /^[A-Za-z0-9-]{1,32}$/;
export function ownClientIdProblem(id: string): boolean {
  return id.trim() !== '' && !OWN_CLIENT_ID_PATTERN.test(id.trim());
}

export type NewOrdersStopped = 'delisted_here' | 'routing_stopped' | 'close_only' | 'delisted' | 'halted';
export function newOrdersStopped(market: Pick<VenueMarket, 'status' | 'listing'>): NewOrdersStopped | null {
  if (market.listing?.routing === 'stop') return 'routing_stopped';
  if (market.listing?.delisted) return 'delisted_here';
  if (market.listing?.routing === 'close_only') return 'close_only';
  if (market.status === 'delisted') return 'delisted';
  if (market.status === 'halted') return 'halted';
  return null;
}

export type TicketProblem = 'amount' | 'price' | 'amount_step' | 'price_step' | 'below_min' | 'no_book' | 'no_cap';

export type VenueRule = 'min' | 'band' | 'cap';

export function unpublishedRules(market: VenueMarket): VenueRule[] {
  const out: VenueRule[] = [];
  if (market.minOrderNotional == null) out.push('min');
  if (market.priceBandBps == null) out.push('band');
  if (market.maxOpenOrders == null) out.push('cap');
  return out;
}

export function bpsAsPercent(bps: string): string {
  return formatAmount(parseAmount(bps) / 100n);
}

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
  return {
    kind: 'place_order',
    symbol: market.symbol,
    side: fields.side,
    type: fields.type,
    amount: canonicalDecimal(fields.amount),
    price: canonicalDecimal(limit ? fields.price : worst!),
    timeInForce: limit ? (fields.tif ?? 'GTC') : 'IOC',
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
  };
}

export function draftSignature(fields: TicketFields): string {
  const tidy = (v: string) => (isDecimal(v) ? canonicalDecimal(v) : v.trim());
  const limit = fields.type === 'limit';
  return [
    fields.side,
    fields.type,
    limit ? tidy(fields.price) : '',
    tidy(fields.amount),
    limit ? (fields.tif ?? 'GTC') : '',
    ...(fields.exits ? [fields.exits] : []),
  ].join('|');
}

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

  hold(fields: TicketFields, worst: string | null, ownClientId = ''): { key: string; worst: string | null } {
    const own = ownClientId.trim();
    const signature = own ? `${draftSignature(fields)}|own:${own}` : draftSignature(fields);
    if (this.held?.signature !== signature) {
      const draft = own ? `own-${own}` : draftId(this.now(), this.counter++);
      this.held = { signature, key: keys.order(this.owner, this.symbol, draft), worst };
    } else if (this.held.worst === null && worst !== null) {
      this.held = { ...this.held, worst };
    }
    return { key: this.held.key, worst: this.held.worst };
  }

  settle(key: string) {
    if (this.held?.key === key) this.held = null;
  }
}

export function refusedAtHeldWorst(result: { kind: string; code?: string | undefined }): boolean {
  return result.kind === 'refused' && result.code === 'trade.venue.price_outside_protection';
}

export interface DepositRoute {
  chainId: number;
  token: string;
  tokenDecimals: number;
  address: string;
  asset: string;
}

export interface ListedAsset {
  assetId: string;
  precision: number;
  state: string;
  allowedActions: readonly string[];
}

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

export const WITHDRAW_UNLISTED_PLACES = 18;

export const depositPlaces = (route: DepositRoute, places: number): number => Math.min(places, route.tokenDecimals);

export function depositTransfer(route: DepositRoute, amount: string, places: number): { to: string; data: string; units: bigint } | null {
  if (toTokenUnits(amount, depositPlaces(route, places)) === null) return null;
  const units = toTokenUnits(amount, route.tokenDecimals);
  if (units === null) return null;
  return { to: route.token, data: transferCalldata(route.address, units), units };
}

export type WithdrawStep = { step: 'refuse'; why: 'amount' } | { step: 'step_up' } | { step: 'sign'; stepUpApprovalId: string };

export function withdrawStep(amount: string, approval: { id: string } | null, places: number): WithdrawStep {
  if (toTokenUnits(amount, places) === null) return { step: 'refuse', why: 'amount' };
  if (approval === null) return { step: 'step_up' };
  return { step: 'sign', stepUpApprovalId: approval.id };
}

export function previewMoved(reviewed: VenuePreview, now: VenuePreview): boolean {
  return JSON.stringify(reviewed) !== JSON.stringify(now);
}

export function lockShortfall(
  preview: Pick<VenuePreview, 'lock'>,
  balances: readonly Pick<VenueBalance, 'asset' | 'free'>[],
): { asset: string; lock: string; free: string } | null {
  const free = balances.find((b) => b.asset === preview.lock.asset)?.free ?? '0';
  return parseAmount(preview.lock.amount) > parseAmount(free) ? { asset: preview.lock.asset, lock: preview.lock.amount, free } : null;
}

export interface PendingOrder {
  clientOrderId: string;
  key: string;
  intent: OrderIntent;
  signature?: KeptSignature;
}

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
    } catch {}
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
