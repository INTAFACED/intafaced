import { formatUnits } from 'viem';
import { isVenueOrderStatus, type VenueOrderStatus } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { ActivityItem } from '../../../data/activity';
import type { Preferences } from '../../../shared/preferences';
import { ADDRESS_MIN, inRange, type ActivityFilters, type LineType } from './activity-filter';

type Zone = Preferences['timeZone'];

/**
 * ACTIVITY BY SOURCE (J-portfolio-03 #1, the launch model).
 *
 * With svc-trade's user-venue door on, INTAFACED holds none of the person's money, so their history is not a ledger
 * feed: it is what each place that holds their money reports, in one list, each line named with the place it came from.
 * - The wallet: the token transfers the chain's indexer has for the connected address (`explorer.address.txs`).
 * - The venue: the venue's own fills and the deposits it has seen for the account the wallet owns.
 * - The partner: the partner bank's own record of the moves it made (svc-bank `activity.list`, lines with `heldAt`).
 * A bank line with no `heldAt` is a line of our own ledger (the custodial layer) and is not a source here, as Assets reads
 * no ledger either (WhereItSits). Nothing is netted or invented: one line per thing a source reports.
 */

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
  earn: 'other',
  order_hold: 'trade',
  order_cancelled: 'trade',
  other: 'other',
};

export const typeOf = (kind: LineKind): LineType => TYPE_OF[kind];
export type LineState = 'completed' | 'confirming' | 'not_credited' | 'failed' | 'set_aside' | 'cancelled' | 'pending';

/** One individual fill inside a grouped multi-fill venue trade line (J-portfolio-03 #3 #4). */
export interface VenueFillLeg {
  fillId: string;
  amount: string;
  quoteAmount: string;
  fee: { asset: string; amount: string; rebate: boolean } | null;
}

/**
 * One fill as the venue reported it, kept whole for the file a trader hands an accountant: its market, side,
 * price, size, fees and realised result, every figure exactly as sent. `realisedPnl` is null when the venue sent none.
 */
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
}

export interface SourceLine {
  /** Unique across sources: the source's kind and its own reference. */
  id: string;
  source: SourceKind;
  /** The name the source gives itself (the network, the venue, the partner). */
  sourceName: string;
  kind: LineKind;
  direction: 'in' | 'out';
  asset: string;
  /** Unsigned decimal string. */
  amount: string;
  /**
   * Set when `amount` is the chain's base units, not the asset's own unit: a wallet token that did not answer
   * `decimals()`. Such an amount is said as base units (`lineAmount`), never shown as if it were the amount.
   */
  baseUnits?: true;
  /** ISO time the source gives the movement. */
  at: string;
  /** The source's own reference: a transaction hash, a fill id, an order id, a deposit reference, a partner move id. */
  ref: string;
  state: LineState;
  /** What else the line carries, in figures: the other side of a trade, its fee, an order's terms, a deposit's confirmations. */
  detail:
    | {
        kind: 'trade';
        side: 'buy' | 'sell';
        /** The venue's client id of the order the fill belongs to, as the venue reports it (null when it names none). */
        order: string | null;
        /** A fill of a conversion (J-cex-spot-11): what it converted from and to, as the venue's conversion record names. */
        convert: { from: string; to: string } | null;
        quote: { asset: string; amount: string };
        fee: { asset: string; amount: string; rebate: boolean } | null;
        /** Present when multiple fills of one order were grouped into this single row (J-portfolio-03 #3). */
        fills?: readonly VenueFillLeg[];
        /** Every fill behind the row, newest first, as the venue reported it: the export writes one line each. */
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
      }
    | { kind: 'confirming'; confirmations: number; required: number }
    /** A venue withdrawal (J-wallet-08 #2): where it went, the chain transaction that paid it, and the venue's fee and the
     * network fee, each as the venue reports it or not known (never 0). */
    | {
        kind: 'withdrawal';
        destination: string | null;
        txHash: string | null;
        fee: { known: true; value: string } | { known: false };
        networkFee: { known: true; value: string } | { known: false };
      }
    | { kind: 'space'; name: string }
    /** A partner's send out to an outside address: where it went. */
    | { kind: 'sent_to'; address: string }
    | null;
  /**
   * The bank's own line behind a partner line (J-portfolio-03 #6): its id, whose page keeps the person's note, and whether
   * they have written one. Absent on a wallet or venue line, which the bank keeps no line, and so no note, for.
   */
  entry?: { id: string; noted: boolean };
  /** The other party's address of a wallet transfer, as the transfer names it: where it went, or where it came from. */
  counterparty?: string;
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
}

const shortAddress = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

/**
 * The wallet's lines: one per token transfer in or out of the address. A transfer to itself moves nothing and a
 * transaction with no token transfer (a call that only spent gas) is not a movement of what the person holds; both are
 * left out, and the list says the wallet's lines are its token transfers. A token with no decimals published keeps its
 * base units, marked `baseUnits` so they are said as base units, and a token with no symbol shows its address, as the
 * indexer reports them.
 */
export function walletLines(rows: readonly IndexedTx[], network: string): SourceLine[] {
  const out: SourceLine[] = [];
  for (const row of rows) {
    row.transfers.forEach((transfer, index) => {
      if (transfer.direction === 'self') return;
      const decimals = transfer.token.decimals;
      const amount = decimals === null ? transfer.amount : trimZeros(formatUnits(BigInt(transfer.amount), decimals));
      const incoming = transfer.direction === 'in';
      out.push({
        id: `wallet:${row.hash.toLowerCase()}:${index}`,
        source: 'wallet',
        sourceName: network,
        kind: incoming ? 'transfer_in' : 'transfer_out',
        direction: incoming ? 'in' : 'out',
        asset: transfer.token.symbol ?? shortAddress(transfer.token.address),
        amount,
        ...(decimals === null ? { baseUnits: true as const } : {}),
        at: new Date(row.timestamp * 1000).toISOString(),
        ref: row.hash.toLowerCase(),
        state: row.status === 'success' ? 'completed' : 'failed',
        // The other party is the transfer's own (a token transfer's transaction is sent to the token's contract, so the
        // transaction's `to` is not it); no detail line shows it, and the address filter reads it.
        detail: null,
        counterparty: (incoming ? transfer.from : transfer.to).toLowerCase(),
      });
    });
  }
  return out;
}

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
  /** The venue's realised result of the fill; null or absent when it sent none. */
  realisedPnl?: string | null;
  filledAt: string;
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

/** `a × b` of two decimal strings, exact to 18 places (rounded up at the 18th, as a cost is never understated). */
export function product(a: string, b: string): string {
  const raw = parseAmount(a) * parseAmount(b);
  return formatAmount((raw + SCALE - 1n) / SCALE);
}

function trimZeros(decimal: string): string {
  return decimal.includes('.') ? decimal.replace(/0+$/, '').replace(/\.$/, '') : decimal;
}

/** Base and quote of a venue market symbol ("BTC-USDC"); a perpetual ("BTC-PERP") is quoted in the fee asset. */
function sides(symbol: string, feeAsset: string): { base: string; quote: string } {
  const [base, quote] = symbol.split('-');
  if (!base) return { base: symbol, quote: feeAsset };
  return { base, quote: !quote || quote === 'PERP' ? feeAsset : quote };
}

/**
 * What an order sets aside for `size`, in the asset it sets aside: the size itself when the hold is the base (a spot sell),
 * else its value at the limit price (a buy, and any perp order, whose hold is USDC collateral on either side).
 */
function heldFor(holdIsBase: boolean, price: string, size: string): string {
  return holdIsBase ? size : product(price, size);
}

/** A conversion as the venue's convert history records it: the order it placed, and what it converted from and to. */
export interface VenueConversionRead {
  venueClientOrderId: string | null;
  from: string;
  to: string;
}

/** One order from the venue's order history, as Activity reads it for resting and cancelled rows (J-portfolio-03 #3). */
export interface VenueOrderHistoryRead {
  order: VenueOrderRead & {
    venueOrderId?: string | null;
    venueClientOrderId: string | null;
    symbol: string;
    filled: string;
  };
  placedAt: string;
}

export interface VenueLinesOptions {
  /** Group fills by order and include resting (Set aside) and cancelled (nothing spent) orders. */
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

/**
 * The venue's lines: fills (one per fill, or grouped by order when `includeOrders` is true so every line of a traded
 * order shares one row), deposits, and when `includeOrders` is true each unfilled resting order ("Set aside") and
 * cancelled order ("Order cancelled · nothing spent") as one row (J-portfolio-03 #1 #3).
 */
export function venueLines(
  fills: readonly VenueFillRead[],
  deposits: readonly VenueDepositRead[],
  venue: string,
  conversions: readonly VenueConversionRead[] = [],
  orders: readonly VenueOrderHistoryRead[] = [],
  options: VenueLinesOptions = {},
): SourceLine[] {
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
      const { base, quote } = sides(order.symbol, order.lockedAsset || '');
      const buy = order.side === 'buy';
      const holdAsset = order.lockedAsset || (buy ? quote : base);
      if (order.status === 'open') {
        const holdAmount = parseAmount(order.locked) > 0n ? order.locked : heldFor(holdAsset === base, order.price, order.amount);
        out.push({
          id: `venue:order-open:${ref}`,
          source: 'venue',
          sourceName: venue,
          kind: 'order_hold',
          direction: 'out',
          asset: holdAsset,
          amount: holdAmount,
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
          },
        });
      } else if (order.status === 'canceled') {
        const heldAmount = heldFor(holdAsset === base, order.price, order.amount);
        out.push({
          id: `venue:order-cancelled:${ref}`,
          source: 'venue',
          sourceName: venue,
          kind: 'order_cancelled',
          direction: 'in',
          asset: holdAsset,
          amount: heldAmount,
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
      asset: deposit.asset,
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

/** A venue withdrawal as the venue reports it (svc-trade `/venue/withdrawals`), with when the person asked for it. */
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
  askedAt: string;
}

const WITHDRAWAL_STATE = { pending: 'pending', done: 'completed', failed: 'failed' } as const satisfies Record<
  VenueWithdrawalRead['status'],
  LineState
>;

/**
 * The venue's withdrawals out of the account (J-wallet-08 #1 #2): one line each, at the time the venue took it, or
 * when the person asked for it where the venue reports none; its reference is the chain transaction that paid it, or the
 * signed withdrawal's nonce until the venue reports one.
 */
export function venueWithdrawalLines(withdrawals: readonly VenueWithdrawalRead[], venue: string): SourceLine[] {
  return withdrawals.map((w) => ({
    id: `venue:withdrawal:${w.nonce}`,
    source: 'venue',
    sourceName: venue,
    kind: 'withdrawal',
    direction: 'out',
    asset: w.asset,
    amount: w.amount,
    at: w.requestedAt ?? w.askedAt,
    ref: w.txHash ?? w.nonce,
    state: WITHDRAWAL_STATE[w.status],
    detail: { kind: 'withdrawal', destination: w.destination, txHash: w.txHash ?? null, fee: w.fee, networkFee: w.networkFee },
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
};

/** The partner's lines: the bank's lines that carry the partner's own name (`heldAt`); our own ledger's lines are not. */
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
            entry: { id: item.id, noted: item.privateNote !== undefined || item.reportDescription !== undefined },
          },
        ]
      : [],
  );
}

/** Every source's lines in one list, newest first (or oldest first); a tie keeps a stable order by id. */
export function oneList(lines: readonly SourceLine[], sort: 'desc' | 'asc' = 'desc'): SourceLine[] {
  const sign = sort === 'asc' ? 1 : -1;
  return [...lines].sort((a, b) => sign * (Date.parse(a.at) - Date.parse(b.at)) || a.id.localeCompare(b.id));
}

/** An account filter value naming one source's account on the launch model: the wallet or the venue account. */
export const WALLET_ACCOUNT = 'source:wallet';
export const VENUE_ACCOUNT = 'source:venue';

/**
 * The filters, each answered from what the line's own source reports (J-portfolio-03 #2 on the launch model):
 * - words, direction, dates (in the viewer's clock, as the bank's list reads them), the coin and a note (the person's own,
 *   which the bank keeps on its line behind a partner line);
 * - the type, one of the six #1 files every line under;
 * - the account: the wallet, the venue account, or one of the person's accounts at the partner (`main` or a named
 *   account), which the bank answers itself (SourceActivity asks it with `accountId`), so only partner lines stay;
 * - the year: the UTC calendar year the source gives the movement;
 * - a withdrawal address: part of the address a line went out to, ignoring case, from the bank's minimum length; only a
 *   wallet transfer names one.
 * `words` is the row's own text, so what is searched is what is read.
 */
export function keepLine(line: SourceLine, f: ActivityFilters, zone: Zone, asset: string | null, words: string): boolean {
  if (
    asset &&
    line.asset !== asset &&
    !(line.detail?.kind === 'trade' && line.detail.quote.asset === asset) &&
    !(line.detail?.kind === 'order' && (line.detail.base === asset || line.detail.quote === asset))
  )
    return false;
  if (f.dir !== 'all' && line.direction !== f.dir) return false;
  if (!inRange(line.at, f, zone)) return false;
  if (f.hasNote && !line.entry?.noted) return false;
  if (f.type && typeOf(line.kind) !== f.type) return false;
  if (f.accountId && line.source !== accountSource(f.accountId)) return false;
  if (line.source === 'partner' && /^\d{4}$/.test(f.year) && new Date(line.at).getUTCFullYear() !== Number(f.year)) return false;
  const address = f.address.trim().toLowerCase();
  if (address.length >= ADDRESS_MIN && !(line.direction === 'out' && line.counterparty?.includes(address))) return false;
  const needle = f.q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [words, line.asset, line.amount, line.ref, line.sourceName, line.detail?.kind === 'space' ? line.detail.name : '']
    .join(' ')
    .toLowerCase();
  return needle.split(/\s+/).every((word) => hay.includes(word));
}

/** The source whose lines an account filter keeps: the wallet, the venue, or else an account at the partner. */
function accountSource(accountId: string): SourceKind {
  return accountId === WALLET_ACCOUNT ? 'wallet' : accountId === VENUE_ACCOUNT ? 'venue' : 'partner';
}

/** The account the bank is asked for: one of the person's accounts at the partner, never the wallet or the venue's. */
export const partnerAccount = (accountId: string): string | undefined =>
  accountId && accountSource(accountId) === 'partner' ? accountId : undefined;

/** The venue's own record of one order, as its by-client-id read answers it. */
export interface VenueOrderRead {
  side: 'buy' | 'sell';
  price: string;
  amount: string;
  remaining: string;
  status: string;
  locked: string;
  lockedAsset: string;
}

export type FillPartKind = 'received' | 'sold' | 'paid' | 'got' | 'fee' | 'rebate' | 'held' | 'released';
export interface FillPart {
  part: FillPartKind;
  up: boolean;
  asset: string;
  amount: string;
  /** The venue's fill reference of a fill's leg; null on the order's hold and release. */
  fill: string | null;
  /** A fill's leg in the held asset of an order the venue kept on its book: spent from that hold, not on top of it. */
  fromHold: boolean;
}

/** An order the venue kept on its book: it held funds for it until it filled or was cancelled. Spelled as the venue spells them. */
const RESTED: ReadonlySet<VenueOrderStatus> = new Set<VenueOrderStatus>(['open', 'partially_filled', 'canceled']);
const restedOnBook = (status: string): boolean => isVenueOrderStatus(status) && RESTED.has(status);

/**
 * The parts of one venue order, as one group (J-portfolio-03 #4 on the launch model): each of its fills' legs and fees,
 * and, for an order the venue kept on its book, what it held for the order and what it released when the order was
 * cancelled, every figure from the venue's own fill and order records. A buy holds its quote at the limit price for the
 * whole amount and a sell its base, as the venue locks them; the fills spend that hold, so a rested order's fill leg in
 * the held asset is marked as spent from it. An order the venue never kept (filled at once, or not read) lists its fills'
 * two legs alone. `fills` are the order's own venue trade lines.
 */
export function fillParts(fills: readonly SourceLine[], order: VenueOrderRead | null): FillPart[] {
  const rested = order !== null && restedOnBook(order.status);
  const orderBuy = order?.side === 'buy';
  const asset = order?.lockedAsset || (fills[0]?.detail?.kind === 'trade' ? (orderBuy ? fills[0].detail.quote.asset : fills[0].asset) : '');
  // A spot sell holds its base; a buy, and any perp order (USDC collateral on either side), holds the quote.
  const holdIsBase = fills[0] ? asset === fills[0].asset : !orderBuy;
  const out: FillPart[] = [];
  for (const line of fills) {
    if (line.detail?.kind !== 'trade') continue;
    const buy = line.detail.side === 'buy';
    const legs: readonly VenueFillLeg[] = line.detail.fills ?? [
      { fillId: line.ref, amount: line.amount, quoteAmount: line.detail.quote.amount, fee: line.detail.fee },
    ];
    // Both legs of every fill. On a rested order the leg in the held asset (a spot sell's base, else the quote a buy pays) is
    // spent from the hold listed below, and says so.
    for (const leg of legs) {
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
      amount: heldFor(holdIsBase, order.price, order.amount),
      fill: null,
      fromHold: false,
    });
    if (order.status === 'canceled' && parseAmount(order.remaining) > 0n)
      out.push({
        part: 'released',
        up: true,
        asset,
        amount: heldFor(holdIsBase, order.price, order.remaining),
        fill: null,
        fromHold: false,
      });
  }
  return out;
}

/** The venue trade lines of `line`'s order (the venue's client order id), `line` included; a line of no order is alone. */
export function orderLines(lines: readonly SourceLine[], line: SourceLine): SourceLine[] {
  const order = line.detail?.kind === 'trade' ? line.detail.order : null;
  if (line.source !== 'venue' || !order) return [line];
  return lines.filter((l) => l.source === 'venue' && l.detail?.kind === 'trade' && l.detail.order === order);
}
