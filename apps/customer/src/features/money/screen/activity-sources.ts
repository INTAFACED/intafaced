import { formatUnits } from 'viem';
import { isVenueOrderStatus, type VenueOrderStatus } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { ActivityItem } from '../../../data/activity';
import { marketName } from '../../../data/market-name';
import { collateralPar } from './standing';
import type { LineType } from './activity-filter';
import { withdrawalLate } from '@intafaced/contracts/protocol-venue-account';

export type SourceKind = 'wallet' | 'venue' | 'partner';
export type LineKind =
  | 'trade'
  | 'convert'
  | 'deposit'
  | 'withdrawal'
  | 'transfer_in'
  | 'transfer_out'
  | 'space_move'
  | 'fee'
  | 'funding'
  | 'payment'
  | 'earn'
  | 'order_hold'
  | 'order_cancelled'
  | 'other';

export type { LineType } from './activity-filter';

const TYPE_OF: Record<LineKind, LineType> = {
  trade: 'trade',
  convert: 'convert',
  deposit: 'deposit',
  withdrawal: 'withdrawal',
  transfer_in: 'transfer',
  transfer_out: 'transfer',
  space_move: 'transfer',
  fee: 'other',
  funding: 'other',
  payment: 'transfer',
  earn: 'other',
  order_hold: 'trade',
  order_cancelled: 'trade',
  other: 'other',
};

export const typeOf = (kind: LineKind): LineType => TYPE_OF[kind];
export type LineState = 'completed' | 'confirming' | 'not_credited' | 'failed' | 'set_aside' | 'cancelled' | 'pending';

export interface VenueFillLeg {
  fillId: string;
  amount: string;
  quoteAmount: string;
  fee: { asset: string; amount: string; rebate: boolean } | null;
}

export interface VenueFillRecord {
  fillId: string;
  at: string;
  market: string;
  side: 'buy' | 'sell';
  price: string;
  size: string;
  venueFee: string;
  builderFee: string;
  feeAsset: string;
  realisedPnl: string | null;
  positionBefore?: string;
}

export interface SourceLine {
  id: string;
  source: SourceKind;
  sourceName: string;
  kind: LineKind;
  direction: 'in' | 'out';
  asset: string;
  amount: string;
  baseUnits?: true;
  at: string;
  ref: string;
  state: LineState;
  detail:
    | {
        kind: 'trade';
        side: 'buy' | 'sell';
        order: string | null;
        convert: { from: string; to: string } | null;
        quote: { asset: string; amount: string };
        fee: { asset: string; amount: string; rebate: boolean } | null;
        fills?: readonly VenueFillLeg[];
        records: readonly VenueFillRecord[];
      }
    | {
        kind: 'order';
        side: 'buy' | 'sell';
        base: string;
        quote: string;
        orderAmount: string;
        price: string;
        order: string | null;
        status: 'open' | 'cancelled';
        type: string | null;
      }
    | { kind: 'funding'; market: string; side: 'long' | 'short'; size: string; payments: number }
    | { kind: 'confirming'; confirmations: number; required: number }
    | {
        kind: 'withdrawal';
        destination: string | null;
        txHash: string | null;
        fee: { known: true; value: string } | { known: false };
        networkFee: { known: true; value: string } | { known: false };
        network?: string;
        /** Why it is still under way: the venue hasn't answered, or it takes much longer than usual. */
        slow?: 'unanswered' | 'late';
      }
    | { kind: 'space'; name: string }
    | { kind: 'sent_to'; address: string }
    | null;
  entry?: { id: string; noted: boolean; note?: string };
  counterparty?: string;
  /** The network's own coin, such as ETH. It has a line of its own, also in a transaction that moved a token. */
  native?: true;
}

export interface IndexedTx {
  hash: string;
  timestamp: number;
  from: string;
  to: string | null;
  status: 'success' | 'failed';
  transfers: readonly {
    token: { address: string; symbol: string | null; decimals: number | null };
    from: string;
    to: string;
    amount: string;
    direction: 'in' | 'out' | 'self';
  }[];
  native: readonly { from: string; to: string; amount: string; direction: 'in' | 'out' | 'self' }[];
}

const shortAddress = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

/** `coin`: what the network calls its own coin. */
export function walletLines(rows: readonly IndexedTx[], network: string, coin: { symbol: string; decimals: number | null }): SourceLine[] {
  const out: SourceLine[] = [];
  for (const row of rows) {
    const add = (
      id: string,
      moved: { from: string; to: string; amount: string; direction: 'in' | 'out' | 'self' },
      asset: string,
      decimals: number | null,
      native?: true,
    ) => {
      if (moved.direction === 'self') return;
      const incoming = moved.direction === 'in';
      out.push({
        id: `wallet:${row.hash.toLowerCase()}:${id}`,
        source: 'wallet',
        sourceName: network,
        kind: incoming ? 'transfer_in' : 'transfer_out',
        direction: incoming ? 'in' : 'out',
        asset,
        amount: decimals === null ? moved.amount : trimZeros(formatUnits(BigInt(moved.amount), decimals)),
        ...(decimals === null ? { baseUnits: true as const } : {}),
        at: new Date(row.timestamp * 1000).toISOString(),
        ref: row.hash.toLowerCase(),
        state: row.status === 'success' ? 'completed' : 'failed',
        detail: null,
        counterparty: (incoming ? moved.from : moved.to).toLowerCase(),
        ...(native ? { native } : {}),
      });
    };
    row.transfers.forEach((transfer, index) =>
      add(String(index), transfer, transfer.token.symbol ?? shortAddress(transfer.token.address), transfer.token.decimals),
    );
    row.native.forEach((move, index) => add(`native:${index}`, move, coin.symbol, coin.decimals, true));
  }
  return out;
}

/** Whether the venue's deposit or withdrawal in the same transaction already is this wallet line, so one move isn't listed twice. */
export const sameMove = (line: SourceLine, venue: Pick<SourceLine, 'asset'>): boolean => !line.native || line.asset === venue.asset;

export const isHeld = (order: Pick<VenueOrderRead, 'locked'>): boolean => parseAmount(order.locked) > 0n;

export interface VenueFillRead {
  fillId: string;
  venueClientOrderId?: string | null;
  symbol: string;
  side: 'buy' | 'sell';
  price: string;
  amount: string;
  venueFee: string;
  builderFee: string;
  feeAsset: string;
  realisedPnl?: string | null;
  filledAt: string;
  positionBefore?: string;
}

function fillRecord(fill: VenueFillRead): VenueFillRecord {
  return {
    fillId: fill.fillId,
    at: fill.filledAt,
    market: fill.symbol,
    side: fill.side,
    price: fill.price,
    size: fill.amount,
    venueFee: fill.venueFee,
    builderFee: fill.builderFee,
    feeAsset: fill.feeAsset,
    realisedPnl: fill.realisedPnl ?? null,
    ...(fill.positionBefore === undefined ? {} : { positionBefore: fill.positionBefore }),
  };
}

export interface VenueDepositRead {
  depositRef: string;
  txHash: string;
  asset: string;
  amount: string;
  status: 'confirming' | 'credited' | 'not_credited';
  confirmations: number;
  required: number;
  seenAt: string;
}

const SCALE = 10n ** 18n;

function product(a: string, b: string): string {
  const raw = parseAmount(a) * parseAmount(b);
  return formatAmount((raw + SCALE - 1n) / SCALE);
}

function trimZeros(decimal: string): string {
  return decimal.includes('.') ? decimal.replace(/0+$/, '').replace(/\.$/, '') : decimal;
}

function sides(symbol: string, feeAsset: string): { base: string; quote: string } {
  const [base, quote] = marketName(symbol).split('-');
  if (!base) return { base: symbol, quote: feeAsset };
  return { base, quote: !quote || quote === 'PERP' ? feeAsset : quote };
}

/** External: Hyperliquid names its perpetual collateral `USDC-PERP`; the money in it is USDC. */
export const coinOf = (asset: string): string => collateralPar(asset) ?? asset;

function orderValue(holdIsBase: boolean, price: string, size: string): string {
  return holdIsBase ? size : product(price, size);
}

export interface VenueConversionRead {
  venueClientOrderId: string | null;
  from: string;
  to: string;
}

export interface VenueOrderHistoryRead {
  order: VenueOrderRead & {
    venueOrderId?: string | null;
    venueClientOrderId: string | null;
    filled: string;
  };
  placedAt: string;
}

export interface VenueLinesOptions {
  includeOrders?: boolean;
}

function singleFillLine(fill: VenueFillRead, venue: string, converts: ReadonlyMap<string, VenueConversionRead>): SourceLine {
  const { base, quote } = sides(fill.symbol, fill.feeAsset);
  const fee = parseAmount(fill.venueFee) + parseAmount(fill.builderFee);
  const order = fill.venueClientOrderId ?? null;
  const conversion = order ? converts.get(order.toLowerCase()) : undefined;
  return {
    id: `venue:fill:${fill.fillId}`,
    source: 'venue',
    sourceName: venue,
    kind: conversion ? 'convert' : 'trade',
    direction: fill.side === 'buy' ? 'in' : 'out',
    asset: base,
    amount: fill.amount,
    at: fill.filledAt,
    ref: fill.fillId,
    state: 'completed',
    detail: {
      kind: 'trade',
      side: fill.side,
      order,
      convert: conversion ? { from: conversion.from, to: conversion.to } : null,
      quote: { asset: quote, amount: product(fill.price, fill.amount) },
      fee: fee === 0n ? null : { asset: fill.feeAsset, amount: formatAmount(fee < 0n ? -fee : fee), rebate: fee < 0n },
      records: [fillRecord(fill)],
    },
  };
}

function fillLeg(fill: VenueFillRead): VenueFillLeg {
  const fee = parseAmount(fill.venueFee) + parseAmount(fill.builderFee);
  return {
    fillId: fill.fillId,
    amount: fill.amount,
    quoteAmount: product(fill.price, fill.amount),
    fee: fee === 0n ? null : { asset: fill.feeAsset, amount: formatAmount(fee < 0n ? -fee : fee), rebate: fee < 0n },
  };
}

const signedUnits = (value: string): bigint => (value.startsWith('-') ? -parseAmount(value.slice(1)) : parseAmount(value));
const signedText = (value: bigint): string => (value < 0n ? `-${formatAmount(-value)}` : formatAmount(value));
const isPerp = (symbol: string): boolean => /-PERP$/i.test(symbol);

export type PerpTurn = 'opened' | 'added' | 'reduced' | 'closed' | 'turned';

interface PerpMove {
  side: 'long' | 'short';
  turn: PerpTurn;
}

function perpTurn(records: readonly VenueFillRecord[]): { move: PerpMove | null; unbroken: boolean } {
  const unknown = { move: null, unbroken: false };
  const first = records[0];
  if (!first) return unknown;
  const step = first.side === 'buy' ? 1n : -1n;
  const fills: { at: number; prior: bigint; change: bigint }[] = [];
  for (const fill of records) {
    if (fill.market !== first.market || fill.side !== first.side || fill.positionBefore === undefined) return unknown;
    fills.push({ at: Date.parse(fill.at), prior: signedUnits(fill.positionBefore), change: step * parseAmount(fill.size) });
  }
  fills.sort((a, b) => a.at - b.at || (step * a.prior < step * b.prior ? -1 : 1));
  const before = fills[0]!.prior;
  let after = before;
  let unbroken = true;
  for (const fill of fills) {
    if (fill.prior !== after) unbroken = false;
    after += fill.change;
  }
  return { move: moveBetween(before, after), unbroken };
}

function moveBetween(before: bigint, after: bigint): PerpMove | null {
  const side = (value: bigint) => (value > 0n ? ('long' as const) : ('short' as const));
  const size = (value: bigint) => (value < 0n ? -value : value);
  if (before === 0n) return after === 0n ? null : { side: side(after), turn: 'opened' };
  if (after === 0n) return { side: side(before), turn: 'closed' };
  if (before > 0n !== after > 0n) return { side: side(after), turn: 'turned' };
  return { side: side(before), turn: size(after) > size(before) ? 'added' : 'reduced' };
}

const closesPosition = (move: PerpMove | null) => move !== null && move.turn !== 'opened' && move.turn !== 'added';

const reportsResult = (result: string | null): boolean => result !== null && signedUnits(result) !== 0n;

export const recordCloses = (record: VenueFillRecord): boolean => {
  if (!isPerp(record.market)) return false;
  return record.positionBefore === undefined ? reportsResult(record.realisedPnl) : closesPosition(perpTurn([record]).move);
};

export const isClosingPerpFill = (fill: VenueFillRead): boolean => recordCloses(fillRecord(fill));

export interface PerpFill {
  market: string;
  move: PerpMove | null;
  closing: boolean;
  result: string | null;
  shown: { amount: string; asset: string; up: boolean } | null;
}

export function perpFillOf(line: SourceLine): PerpFill | null {
  const detail = line.detail;
  if (detail?.kind !== 'trade' || detail.convert || detail.records.length === 0) return null;
  if (!detail.records.every((r) => isPerp(r.market))) return null;
  const { move, unbroken } = perpTurn(detail.records);
  const results = detail.records.filter(recordCloses).map((r) => r.realisedPnl);
  const closing = results.length > 0;
  const known = results.every((value) => value !== null);
  const result = results.reduce((sum, value) => sum + signedUnits(value ?? '0'), 0n);
  const feeAsset = detail.records[0]!.feeAsset;
  const oneFeeAsset = detail.records.every((r) => r.feeAsset === feeAsset);
  const fee = detail.records.reduce((sum, r) => sum + signedUnits(r.venueFee) + signedUnits(r.builderFee), 0n);
  const abs = (v: bigint) => formatAmount(v < 0n ? -v : v);
  const shown =
    closing && known
      ? { amount: abs(result), asset: detail.quote.asset, up: result > 0n }
      : closing
        ? null
        : oneFeeAsset
          ? { amount: abs(fee), asset: feeAsset, up: fee < 0n }
          : null;
  return {
    market: marketName(detail.records[0]!.market),
    move: unbroken ? move : null,
    closing,
    result: closing && known ? signedText(result) : null,
    shown,
  };
}

function withPositions(fills: readonly VenueFillRead[]): VenueFillRead[] {
  const held = new Map<string, bigint>();
  const before = new Map<string, string>();
  const oldestFirst = fills
    .filter((fill) => isPerp(fill.symbol))
    .sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt) || a.fillId.localeCompare(b.fillId));
  for (const fill of oldestFirst) {
    const at = fill.positionBefore === undefined ? held.get(fill.symbol) : signedUnits(fill.positionBefore);
    if (at === undefined) continue;
    before.set(fill.fillId, signedText(at));
    held.set(fill.symbol, fill.side === 'buy' ? at + parseAmount(fill.amount) : at - parseAmount(fill.amount));
  }
  return fills.map((fill) => (before.has(fill.fillId) ? { ...fill, positionBefore: before.get(fill.fillId) } : fill));
}

export interface VenueFundingRead {
  paymentId: string;
  symbol: string;
  side: 'long' | 'short';
  size: string;
  amount: string;
  asset: string;
  periodAt: string;
}

export function fundingLines(payments: readonly VenueFundingRead[], venue: string): SourceLine[] {
  const days = new Map<string, VenueFundingRead[]>();
  for (const payment of payments) {
    const key = `${payment.symbol}:${payment.asset}:${payment.periodAt.slice(0, 10)}`;
    days.set(key, [...(days.get(key) ?? []), payment]);
  }
  return [...days].flatMap(([key, rows]) => {
    const total = rows.reduce((sum, row) => sum + signedUnits(row.amount), 0n);
    const last = rows.reduce((a, b) => (Date.parse(b.periodAt) > Date.parse(a.periodAt) ? b : a));
    if (total === 0n) return [];
    return [
      {
        id: `venue:funding:${key}`,
        source: 'venue' as const,
        sourceName: venue,
        kind: 'funding' as const,
        direction: total > 0n ? ('in' as const) : ('out' as const),
        asset: coinOf(last.asset),
        amount: formatAmount(total < 0n ? -total : total),
        at: last.periodAt,
        ref: last.paymentId,
        state: 'completed' as const,
        detail: { kind: 'funding' as const, market: last.symbol, side: last.side, size: last.size, payments: rows.length },
      },
    ];
  });
}

export function venueLines(
  venueFills: readonly VenueFillRead[],
  deposits: readonly VenueDepositRead[],
  venue: string,
  conversions: readonly VenueConversionRead[] = [],
  orders: readonly VenueOrderHistoryRead[] = [],
  options: VenueLinesOptions = {},
): SourceLine[] {
  const fills = withPositions(venueFills);
  const converts = new Map(conversions.flatMap((c) => (c.venueClientOrderId ? [[c.venueClientOrderId.toLowerCase(), c] as const] : [])));
  const out: SourceLine[] = [];
  const filledOrderIds = new Set<string>();
  if (options.includeOrders) {
    const byOrder = new Map<string, VenueFillRead[]>();
    const ungrouped: VenueFillRead[] = [];
    for (const fill of fills) {
      const order = fill.venueClientOrderId ?? null;
      if (!order) {
        ungrouped.push(fill);
        continue;
      }
      const key = order.toLowerCase();
      filledOrderIds.add(key);
      const list = byOrder.get(key);
      if (list) list.push(fill);
      else byOrder.set(key, [fill]);
    }
    for (const fill of ungrouped) out.push(singleFillLine(fill, venue, converts));
    for (const group of byOrder.values()) {
      if (group.length === 1) {
        out.push(singleFillLine(group[0]!, venue, converts));
        continue;
      }
      const sorted = [...group].sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt) || b.fillId.localeCompare(a.fillId));
      const newest = sorted[0]!;
      const order = newest.venueClientOrderId!;
      const { base, quote } = sides(newest.symbol, newest.feeAsset);
      const conversion = converts.get(order.toLowerCase());
      const amountUnits = sorted.reduce((sum, f) => sum + parseAmount(f.amount), 0n);
      const legs = sorted.map(fillLeg);
      const quoteUnits = legs.reduce((sum, leg) => sum + parseAmount(leg.quoteAmount), 0n);
      const sameFeeAsset = sorted.every((f) => f.feeAsset === newest.feeAsset);
      const feeUnits = sameFeeAsset ? sorted.reduce((sum, f) => sum + parseAmount(f.venueFee) + parseAmount(f.builderFee), 0n) : 0n;
      out.push({
        id: `venue:order:${order}`,
        source: 'venue',
        sourceName: venue,
        kind: conversion ? 'convert' : 'trade',
        direction: newest.side === 'buy' ? 'in' : 'out',
        asset: base,
        amount: formatAmount(amountUnits),
        at: newest.filledAt,
        ref: order,
        state: 'completed',
        detail: {
          kind: 'trade',
          side: newest.side,
          order,
          convert: conversion ? { from: conversion.from, to: conversion.to } : null,
          quote: { asset: quote, amount: formatAmount(quoteUnits) },
          fee:
            sameFeeAsset && feeUnits !== 0n
              ? { asset: newest.feeAsset, amount: formatAmount(feeUnits < 0n ? -feeUnits : feeUnits), rebate: feeUnits < 0n }
              : null,
          fills: legs,
          records: sorted.map(fillRecord),
        },
      });
    }
    const seenOrders = new Set<string>();
    for (const { order, placedAt } of orders) {
      const ref = order.venueClientOrderId ?? order.venueOrderId ?? null;
      if (!ref) continue;
      const key = ref.toLowerCase();
      if (seenOrders.has(key) || filledOrderIds.has(key) || parseAmount(order.filled) > 0n) continue;
      seenOrders.add(key);
      if (order.reduceOnly) continue;
      const lockedAsset = coinOf(order.lockedAsset);
      const { base, quote } = sides(order.symbol, lockedAsset);
      const buy = order.side === 'buy';
      const holdAsset = lockedAsset || (buy ? quote : base);
      if (order.status === 'open') {
        if (!isHeld(order)) continue;
        out.push({
          id: `venue:order-open:${ref}`,
          source: 'venue',
          sourceName: venue,
          kind: 'order_hold',
          direction: 'out',
          asset: holdAsset,
          amount: order.locked,
          at: placedAt,
          ref,
          state: 'set_aside',
          detail: {
            kind: 'order',
            side: order.side,
            base,
            quote,
            orderAmount: order.amount,
            price: order.price,
            order: order.venueClientOrderId,
            status: 'open',
            type: order.type ?? null,
          },
        });
      } else if (order.status === 'canceled') {
        out.push({
          id: `venue:order-cancelled:${ref}`,
          source: 'venue',
          sourceName: venue,
          kind: 'order_cancelled',
          direction: 'in',
          asset: holdAsset,
          amount: orderValue(holdAsset === base, order.price, order.amount),
          at: placedAt,
          ref,
          state: 'cancelled',
          detail: {
            kind: 'order',
            side: order.side,
            base,
            quote,
            orderAmount: order.amount,
            price: order.price,
            order: order.venueClientOrderId,
            status: 'cancelled',
            type: order.type ?? null,
          },
        });
      }
    }
  } else {
    for (const fill of fills) out.push(singleFillLine(fill, venue, converts));
  }
  for (const deposit of deposits) {
    out.push({
      id: `venue:deposit:${deposit.depositRef}`,
      source: 'venue',
      sourceName: venue,
      kind: 'deposit',
      direction: 'in',
      asset: coinOf(deposit.asset),
      amount: deposit.amount,
      at: deposit.seenAt,
      ref: deposit.txHash.toLowerCase(),
      state: deposit.status === 'credited' ? 'completed' : deposit.status,
      detail:
        deposit.status === 'confirming' ? { kind: 'confirming', confirmations: deposit.confirmations, required: deposit.required } : null,
    });
  }
  return out;
}

export interface VenueArrivalRead {
  arrivalId: string;
  kind: 'deposit' | 'transfer_in';
  asset: string;
  amount: string;
  arrivedAt: string;
}

export function venueTransferLines(arrivals: readonly VenueArrivalRead[], venue: string): SourceLine[] {
  return arrivals
    .filter((arrival) => arrival.kind === 'transfer_in')
    .map((arrival) => ({
      id: `venue:transfer:${arrival.arrivalId}`,
      source: 'venue',
      sourceName: venue,
      kind: 'transfer_in',
      direction: 'in',
      asset: coinOf(arrival.asset),
      amount: arrival.amount,
      at: arrival.arrivedAt,
      ref: arrival.arrivalId,
      state: 'completed',
      detail: null,
    }));
}

export interface VenueWithdrawalRead {
  nonce: string;
  asset: string;
  amount: string;
  destination: string | null;
  status: 'pending' | 'done' | 'failed';
  fee: { known: true; value: string } | { known: false };
  networkFee: { known: true; value: string } | { known: false };
  txHash?: string;
  requestedAt?: string;
  arrivesOn?: { network: string };
  arrivalSeconds?: number | null;
  unanswered?: true;
  askedAt: string;
}

function slowness(w: VenueWithdrawalRead, now: number): 'unanswered' | 'late' | null {
  if (w.status !== 'pending') return null;
  if (w.unanswered) return 'unanswered';
  return withdrawalLate(w.arrivalSeconds, w.askedAt, now) ? 'late' : null;
}

const WITHDRAWAL_STATE = { pending: 'pending', done: 'completed', failed: 'failed' } as const satisfies Record<
  VenueWithdrawalRead['status'],
  LineState
>;

export function venueWithdrawalLines(withdrawals: readonly VenueWithdrawalRead[], venue: string, now = Date.now()): SourceLine[] {
  return withdrawals.map((w) => ({
    id: `venue:withdrawal:${w.nonce}`,
    source: 'venue',
    sourceName: venue,
    kind: 'withdrawal',
    direction: 'out',
    asset: coinOf(w.asset),
    amount: w.amount,
    at: w.requestedAt ?? w.askedAt,
    ref: w.txHash ?? w.nonce,
    state: WITHDRAWAL_STATE[w.status],
    detail: {
      kind: 'withdrawal',
      destination: w.destination,
      txHash: w.txHash ?? null,
      fee: w.fee,
      networkFee: w.networkFee,
      ...(w.arrivesOn ? { network: w.arrivesOn.network } : {}),
      ...(slowness(w, now) ? { slow: slowness(w, now)! } : {}),
    },
  }));
}

const PARTNER_KIND: Partial<Record<ActivityItem['kind'], LineKind>> = {
  deposit: 'deposit',
  withdrawal: 'withdrawal',
  transfer_in: 'transfer_in',
  transfer_out: 'transfer_out',
  space_move: 'space_move',
  fee: 'fee',
  earn: 'earn',
  payment: 'payment',
};

export function partnerLines(items: readonly ActivityItem[]): SourceLine[] {
  return items.flatMap((item) =>
    item.heldAt
      ? [
          {
            id: `partner:${item.id}`,
            source: 'partner' as const,
            sourceName: item.heldAt.label,
            kind: PARTNER_KIND[item.kind] ?? 'other',
            direction: item.direction,
            asset: item.asset,
            amount: item.amount,
            at: item.postedAt,
            ref: item.txId,
            state: 'completed' as const,
            detail: item.address
              ? { kind: 'sent_to' as const, address: item.address }
              : item.spaceName
                ? { kind: 'space' as const, name: item.spaceName }
                : null,
            entry: {
              id: item.id,
              noted: item.privateNote !== undefined || item.reportDescription !== undefined,
              ...(item.privateNote ? { note: item.privateNote } : {}),
            },
          },
        ]
      : [],
  );
}

export function oneList(lines: readonly SourceLine[], sort: 'desc' | 'asc' = 'desc'): SourceLine[] {
  const sign = sort === 'asc' ? 1 : -1;
  return [...lines].sort((a, b) => sign * (Date.parse(a.at) - Date.parse(b.at)) || a.id.localeCompare(b.id));
}

export const WALLET_ACCOUNT = 'source:wallet';
export const VENUE_ACCOUNT = 'source:venue';

export function inAsset(line: SourceLine, asset: string | null): boolean {
  return (
    !asset ||
    line.asset === asset ||
    (line.detail?.kind === 'trade' && line.detail.quote.asset === asset) ||
    (line.detail?.kind === 'order' && (line.detail.base === asset || line.detail.quote === asset))
  );
}

function accountSource(accountId: string): SourceKind {
  return accountId === WALLET_ACCOUNT ? 'wallet' : accountId === VENUE_ACCOUNT ? 'venue' : 'partner';
}

export const partnerAccount = (accountId: string): string | undefined =>
  accountId && accountSource(accountId) === 'partner' ? accountId : undefined;

export interface VenueOrderRead {
  symbol: string;
  side: 'buy' | 'sell';
  price: string;
  amount: string;
  remaining: string;
  status: string;
  locked: string;
  lockedAsset: string;
  reduceOnly: boolean;
  type?: string;
}

export type FillPartKind = 'received' | 'sold' | 'paid' | 'got' | 'perp-buy' | 'perp-sell' | 'fee' | 'rebate' | 'held' | 'released';
export interface FillPart {
  part: FillPartKind;
  up: boolean;
  asset: string;
  amount: string;
  fill: string | null;
  fromHold: boolean;
}

const RESTED: ReadonlySet<VenueOrderStatus> = new Set<VenueOrderStatus>(['open', 'partially_filled', 'canceled']);
const restedOnBook = (status: string): boolean => isVenueOrderStatus(status) && RESTED.has(status);

const locksFullValue = (order: VenueOrderRead): boolean => !order.reduceOnly && !order.symbol.endsWith('-PERP');

export function fillParts(fills: readonly SourceLine[], order: VenueOrderRead | null): FillPart[] {
  const rested = order !== null && restedOnBook(order.status) && locksFullValue(order);
  const orderBuy = order?.side === 'buy';
  const asset =
    coinOf(order?.lockedAsset ?? '') ||
    (fills[0]?.detail?.kind === 'trade' ? (orderBuy ? fills[0].detail.quote.asset : fills[0].asset) : '');
  const holdIsBase = fills[0] ? asset === fills[0].asset : !orderBuy;
  const out: FillPart[] = [];
  for (const line of fills) {
    if (line.detail?.kind !== 'trade') continue;
    const buy = line.detail.side === 'buy';
    const perp = perpFillOf(line);
    const legs: readonly VenueFillLeg[] = line.detail.fills ?? [
      { fillId: line.ref, amount: line.amount, quoteAmount: line.detail.quote.amount, fee: line.detail.fee },
    ];
    for (const leg of legs) {
      if (perp)
        out.push({
          part: buy ? 'perp-buy' : 'perp-sell',
          up: buy,
          asset: perp.market,
          amount: leg.amount,
          fill: leg.fillId,
          fromHold: false,
        });
      else
        out.push(
          {
            part: buy ? 'received' : 'sold',
            up: buy,
            asset: line.asset,
            amount: leg.amount,
            fill: leg.fillId,
            fromHold: rested && !buy && holdIsBase,
          },
          {
            part: buy ? 'paid' : 'got',
            up: !buy,
            asset: line.detail.quote.asset,
            amount: leg.quoteAmount,
            fill: leg.fillId,
            fromHold: rested && buy && !holdIsBase,
          },
        );
      if (leg.fee)
        out.push({
          part: leg.fee.rebate ? 'rebate' : 'fee',
          up: leg.fee.rebate,
          asset: leg.fee.asset,
          amount: leg.fee.amount,
          fill: leg.fillId,
          fromHold: false,
        });
    }
  }
  if (rested && order) {
    out.push({
      part: 'held',
      up: false,
      asset,
      amount: orderValue(holdIsBase, order.price, order.amount),
      fill: null,
      fromHold: false,
    });
    if (order.status === 'canceled' && parseAmount(order.remaining) > 0n)
      out.push({
        part: 'released',
        up: true,
        asset,
        amount: orderValue(holdIsBase, order.price, order.remaining),
        fill: null,
        fromHold: false,
      });
  }
  return out;
}

export function orderLines(lines: readonly SourceLine[], line: SourceLine): SourceLine[] {
  const order = line.detail?.kind === 'trade' ? line.detail.order : null;
  if (line.source !== 'venue' || !order) return [line];
  return lines.filter((l) => l.source === 'venue' && l.detail?.kind === 'trade' && l.detail.order === order);
}
