import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { CaptureLog, bookLevelsFromCapture, type CaptureRecord, type VenueConnection } from '@intafaced/connect-data-lake';

export type DepthSide = ReadonlyMap<string, Amount>;

export interface DepthBook {
  readonly marketId: string;
  readonly sequence: number;
  readonly bids: DepthSide;
  readonly asks: DepthSide;
}

export type WireLevel = readonly [price: string, quantity: string];

export interface DepthSnapshot {
  readonly type: 'snapshot';
  readonly marketId: string;
  readonly sequence: number;
  readonly bids: readonly WireLevel[];
  readonly asks: readonly WireLevel[];
}

export interface DepthDelta {
  readonly type: 'delta';
  readonly marketId: string;
  readonly fromSequence: number;
  readonly sequence: number;
  readonly bids: readonly WireLevel[];
  readonly asks: readonly WireLevel[];
}

export type DepthMessage = DepthSnapshot | DepthDelta;

export function emptyBook(marketId: string): DepthBook {
  return { marketId, sequence: -1, bids: new Map(), asks: new Map() };
}

function priceKey(wirePrice: string): string {
  return formatAmount(parseAmount(wirePrice));
}

export type InvalidQtyRefusal = {
  readonly ok: false;
  readonly reason: 'invalid-qty';
  readonly expected: number;
  readonly got: number;
};

type LevelQty<L> = L extends readonly [unknown, infer Q] ? Q : never;

type SideQty<Side> = Side extends readonly (infer L)[] ? LevelQty<L> : never;

type SnapshotQty<S> = S extends { readonly bids: infer B; readonly asks: infer A } ? SideQty<B> | SideQty<A> : never;

type NonZeroDecimalDigit = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

type HasNonZeroDecimalDigit<S extends string> = S extends `${string}${NonZeroDecimalDigit}${string}` ? true : false;

type NegativeLiteralQty<Q> = string extends Q ? false : Q extends `-${infer Rest}` ? HasNonZeroDecimalDigit<Rest> : false;

type SnapshotHasNegativeQty<S> = true extends NegativeLiteralQty<SnapshotQty<S>> ? true : false;

export type SnapshotBookResult<S extends DepthSnapshot> = SnapshotHasNegativeQty<S> extends true ? InvalidQtyRefusal : DepthBook;

function sideFromWire(levels: readonly WireLevel[]): Map<string, Amount> | null {
  const side = new Map<string, Amount>();
  for (const [price, qty] of levels) {
    const amount = parseAmount(qty);
    const key = priceKey(price);
    if (amount > 0n) side.set(key, amount);
    else if (amount === 0n) side.delete(key);
    else return null;
  }
  return side;
}

function invalidQtyRefusal(sequence: number): InvalidQtyRefusal {
  return { ok: false, reason: 'invalid-qty', expected: sequence, got: sequence };
}

function isInvalidQtyRefusal(err: unknown): err is InvalidQtyRefusal {
  if (typeof err !== 'object' || err === null) return false;
  const refusal = err as Partial<InvalidQtyRefusal>;
  return refusal.ok === false && refusal.reason === 'invalid-qty';
}

export function bookFromSnapshot<const S extends DepthSnapshot>(snapshot: S): SnapshotBookResult<S>;
export function bookFromSnapshot(snapshot: DepthSnapshot): DepthBook {
  const bids = sideFromWire(snapshot.bids);
  const asks = sideFromWire(snapshot.asks);
  if (bids === null || asks === null) {
    throw invalidQtyRefusal(snapshot.sequence);
  }
  return {
    marketId: snapshot.marketId,
    sequence: snapshot.sequence,
    bids,
    asks,
  };
}

export type ApplyResult =
  | { readonly ok: true; readonly book: DepthBook }
  | { readonly ok: false; readonly reason: 'gap'; readonly expected: number; readonly got: number }
  | { readonly ok: false; readonly reason: 'stale'; readonly expected: number; readonly got: number }
  | { readonly ok: false; readonly reason: 'wrong-market'; readonly expected: string; readonly got: string }
  | InvalidQtyRefusal;

function applySide(current: DepthSide, levels: readonly WireLevel[]): Map<string, Amount> {
  const next = new Map(current);
  for (const [price, qty] of levels) {
    const amount = parseAmount(qty);
    const key = priceKey(price);
    if (amount === 0n) next.delete(key);
    else if (amount > 0n) next.set(key, amount);
  }
  return next;
}

export function applyDelta(book: DepthBook, delta: DepthDelta): ApplyResult {
  if (delta.marketId !== book.marketId) {
    return { ok: false, reason: 'wrong-market', expected: book.marketId, got: delta.marketId };
  }

  if (delta.sequence <= book.sequence) {
    return { ok: false, reason: 'stale', expected: book.sequence + 1, got: delta.sequence };
  }

  if (delta.fromSequence !== book.sequence) {
    return { ok: false, reason: 'gap', expected: book.sequence, got: delta.fromSequence };
  }

  if (hasNegativeQty(delta.bids) || hasNegativeQty(delta.asks)) {
    return { ok: false, reason: 'invalid-qty', expected: book.sequence, got: delta.sequence };
  }

  return {
    ok: true,
    book: {
      marketId: book.marketId,
      sequence: delta.sequence,
      bids: applySide(book.bids, delta.bids),
      asks: applySide(book.asks, delta.asks),
    },
  };
}

function hasNegativeQty(levels: readonly WireLevel[]): boolean {
  for (const [, qty] of levels) {
    if (parseAmount(qty) < 0n) return true;
  }
  return false;
}

function diffSide(prev: DepthSide, next: DepthSide): WireLevel[] {
  const out: WireLevel[] = [];

  for (const [price, qty] of next) {
    if (prev.get(price) !== qty) out.push([price, formatAmount(qty)]);
  }
  for (const price of prev.keys()) {
    if (!next.has(price)) out.push([price, '0']);
  }

  return out;
}

export function diffDepth(prev: DepthBook, next: DepthBook): DepthDelta {
  return {
    type: 'delta',
    marketId: next.marketId,
    fromSequence: prev.sequence,
    sequence: next.sequence,
    bids: diffSide(prev.bids, next.bids),
    asks: diffSide(prev.asks, next.asks),
  };
}

export interface BookTop {
  readonly bestBid: Amount | null;
  readonly bestAsk: Amount | null;
  readonly bestBidQty: Amount | null;
  readonly bestAskQty: Amount | null;
  readonly spread: Amount | null;
}

export function bookTop(book: DepthBook): BookTop {
  let bestBid: Amount | null = null;
  let bestAsk: Amount | null = null;
  let bestBidQty: Amount | null = null;
  let bestAskQty: Amount | null = null;

  for (const [price, qty] of book.bids) {
    const p = parseAmount(price);
    if (bestBid === null || p > bestBid) {
      bestBid = p;
      bestBidQty = qty;
    }
  }
  for (const [price, qty] of book.asks) {
    const p = parseAmount(price);
    if (bestAsk === null || p < bestAsk) {
      bestAsk = p;
      bestAskQty = qty;
    }
  }

  return {
    bestBid,
    bestAsk,
    bestBidQty,
    bestAskQty,
    spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
  };
}

export interface LadderRow {
  readonly price: Amount;
  readonly quantity: Amount;
  readonly cumulative: Amount;
}

export function ladder(book: DepthBook, side: 'bids' | 'asks', limit = 20): LadderRow[] {
  const entries = [...book[side].entries()].map(([price, quantity]) => ({ price: parseAmount(price), quantity }));

  entries.sort((a, b) =>
    side === 'bids' ? (b.price > a.price ? 1 : b.price < a.price ? -1 : 0) : a.price > b.price ? 1 : a.price < b.price ? -1 : 0,
  );

  const rows: LadderRow[] = [];
  let cumulative = 0n;
  for (const entry of entries.slice(0, limit)) {
    cumulative += entry.quantity;
    rows.push({ price: entry.price, quantity: entry.quantity, cumulative });
  }
  return rows;
}

export interface VenueDepthSnapshotIngest {
  readonly venueId: string;
  readonly marketId: string;
  readonly connection: VenueConnection;
  readonly snapshot?: DepthSnapshot | null;
}

export interface VenueDepthIngestResult {
  readonly record: CaptureRecord;
  readonly book: DepthBook | null;
}

export function ingestVenueDepthSnapshot(lake: CaptureLog, input: VenueDepthSnapshotIngest): VenueDepthIngestResult {
  const snapshot = input.snapshot ?? null;
  const record = lake.captureBook({
    venueId: input.venueId,
    marketId: snapshot?.marketId ?? input.marketId,
    connection: input.connection,
    snapshot: snapshot ? { sequence: snapshot.sequence, bids: snapshot.bids, asks: snapshot.asks } : null,
  });
  if (bookLevelsFromCapture(record) === null || snapshot === null) {
    return { record, book: null };
  }
  try {
    return { record, book: bookFromSnapshot(snapshot) };
  } catch (err) {
    if (isInvalidQtyRefusal(err)) return { record, book: null };
    throw err;
  }
}

export interface VenueDepthDeltaIngest {
  readonly venueId: string;
  readonly marketId: string;
  readonly connection: VenueConnection;
  readonly book?: DepthBook | null;
  readonly delta?: DepthDelta | null;
}

export type VenueDeltaIngestResult =
  | { readonly record: CaptureRecord; readonly apply: ApplyResult }
  | { readonly record: CaptureRecord; readonly apply: { readonly ok: false; readonly reason: 'absent' } };

export function ingestVenueDepthDelta(lake: CaptureLog, input: VenueDepthDeltaIngest): VenueDeltaIngestResult {
  const book = input.book ?? null;
  const delta = input.delta ?? null;
  if (input.connection !== 'connected' || book === null || delta === null) {
    const record = lake.captureBook({
      venueId: input.venueId,
      marketId: delta?.marketId ?? book?.marketId ?? input.marketId,
      connection: input.connection === 'connected' ? 'connected' : input.connection,
      snapshot: null,
    });
    return { record, apply: { ok: false, reason: 'absent' } };
  }
  const apply = applyDelta(book, delta);
  const record = lake.captureBook({
    venueId: input.venueId,
    marketId: book.marketId,
    connection: 'connected',
    snapshot: {
      sequence: apply.ok ? apply.book.sequence : book.sequence,
      bids: apply.ok
        ? [...apply.book.bids.entries()].map(([price, qty]) => [price, formatAmount(qty)] as const)
        : [...book.bids.entries()].map(([price, qty]) => [price, formatAmount(qty)] as const),
      asks: apply.ok
        ? [...apply.book.asks.entries()].map(([price, qty]) => [price, formatAmount(qty)] as const)
        : [...book.asks.entries()].map(([price, qty]) => [price, formatAmount(qty)] as const),
    },
  });
  return { record, apply };
}
