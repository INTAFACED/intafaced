import { type Amount, add, parseAmount, formatAmount, mul, ZERO } from '@intafaced/ledger-client';
import type { OrderBook } from '@intafaced/exchange-contract';
import { isRoutable, type LiquiditySource } from './source.js';

export interface ConsolidatedLevel {
  readonly price: Amount;
  readonly amount: Amount;
  readonly sources: ReadonlyArray<{ venueId: string; amount: Amount }>;
}

export interface ConsolidatedBook {
  readonly symbol: string;
  readonly bids: readonly ConsolidatedLevel[];
  readonly asks: readonly ConsolidatedLevel[];
  readonly timestamp: Date;
  readonly venues: readonly string[];
  readonly excluded: ReadonlyArray<{ venueId: string; reason: string }>;
}

interface Contribution {
  venueId: string;
  amount: Amount;
}

function mergeSide(books: ReadonlyArray<{ venueId: string; book: OrderBook }>, side: 'bids' | 'asks', depth: number): ConsolidatedLevel[] {
  const byPrice = new Map<string, { price: Amount; contributions: Contribution[] }>();

  for (const { venueId, book } of books) {
    for (const [priceStr, amountStr] of book[side]) {
      const price = parseAmount(priceStr);
      const amount = parseAmount(amountStr);
      if (amount <= 0n || price <= 0n) continue;

      const key = formatAmount(price);
      const entry = byPrice.get(key) ?? { price, contributions: [] };
      entry.contributions.push({ venueId, amount });
      byPrice.set(key, entry);
    }
  }

  const levels = [...byPrice.values()].map(({ price, contributions }) => ({
    price,
    amount: contributions.reduce((sum, c) => add(sum, c.amount), ZERO),
    sources: contributions.sort((a, b) => (a.amount === b.amount ? a.venueId.localeCompare(b.venueId) : a.amount > b.amount ? -1 : 1)),
  }));

  levels.sort((a, b) => (a.price === b.price ? 0 : side === 'bids' ? (a.price > b.price ? -1 : 1) : a.price < b.price ? -1 : 1));

  return levels.slice(0, depth);
}

export const CONSOLIDATED_BOOK_DEPTH_UNSET = 'venue.consolidated_book.depth_unset' as const;

export class ConsolidatedBookRefusedError extends Error {
  readonly code: typeof CONSOLIDATED_BOOK_DEPTH_UNSET;

  constructor(code: typeof CONSOLIDATED_BOOK_DEPTH_UNSET, message: string) {
    super(message);
    this.name = 'ConsolidatedBookRefusedError';
    this.code = code;
  }
}

function publishedBookDepth(depth: number | null | undefined): number | undefined {
  return typeof depth === 'number' && Number.isInteger(depth) && depth >= 1 ? depth : undefined;
}

export async function consolidateBook(
  symbol: string,
  sources: readonly LiquiditySource[],
  options: { depth?: number | null; now?: Date; maxStalenessMs?: number } = {},
): Promise<ConsolidatedBook> {
  const depth = publishedBookDepth(options.depth);
  if (depth === undefined) {
    throw new ConsolidatedBookRefusedError(
      CONSOLIDATED_BOOK_DEPTH_UNSET,
      'consolidated book depth is unset — owner must publish book depth. Never invent 50.',
    );
  }
  const now = options.now ?? new Date();
  const excluded: Array<{ venueId: string; reason: string }> = [];
  const usable: Array<{ venueId: string; book: OrderBook }> = [];

  const results = await Promise.allSettled(
    sources.map(async (source) => {
      if (!isRoutable(source, now, options.maxStalenessMs ?? 5_000)) {
        throw new Error(source.health().healthy ? 'stale' : (source.health().reason ?? 'unhealthy'));
      }
      return { venueId: source.id, book: await source.orderBook(symbol, depth) };
    }),
  );

  for (const [i, result] of results.entries()) {
    const source = sources[i]!;
    if (result.status === 'fulfilled') usable.push(result.value);
    else excluded.push({ venueId: source.id, reason: String(result.reason instanceof Error ? result.reason.message : result.reason) });
  }

  return {
    symbol,
    bids: mergeSide(usable, 'bids', depth),
    asks: mergeSide(usable, 'asks', depth),
    timestamp: now,
    venues: usable.map((u) => u.venueId),
    excluded,
  };
}

export function topOfBook(book: ConsolidatedBook): {
  bid: ConsolidatedLevel | null;
  ask: ConsolidatedLevel | null;
  spread: Amount | null;
} {
  const bid = book.bids[0] ?? null;
  const ask = book.asks[0] ?? null;
  return { bid, ask, spread: bid && ask ? ask.price - bid.price : null };
}

export function isCrossed(book: ConsolidatedBook): boolean {
  const { bid, ask } = topOfBook(book);
  return bid !== null && ask !== null && bid.price >= ask.price;
}

export interface SweepCost {
  readonly filled: Amount;
  readonly cost: Amount;
  readonly averagePrice: Amount;
  readonly levelsConsumed: number;
}

export function sweepCost(book: ConsolidatedBook, side: 'buy' | 'sell', amount: Amount): SweepCost {
  const levels = side === 'buy' ? book.asks : book.bids;
  let remaining = amount;
  let cost = ZERO;
  let filled = ZERO;
  let levelsConsumed = 0;

  for (const level of levels) {
    if (remaining <= 0n) break;
    if (level.price <= 0n || level.amount <= 0n) continue;
    const take = remaining < level.amount ? remaining : level.amount;
    cost = add(cost, mul(level.price, take));
    filled = add(filled, take);
    remaining -= take;
    levelsConsumed++;
  }

  if (filled <= 0n) {
    return {
      filled: ZERO,
      cost,
      levelsConsumed,
      get averagePrice(): Amount {
        throw new Error('empty sweep has no averagePrice — 0 would read as filled-at-zero');
      },
    };
  }

  return {
    filled,
    cost,
    averagePrice: (cost * 10n ** 18n) / filled,
    levelsConsumed,
  };
}
