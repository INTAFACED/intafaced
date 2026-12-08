/**
 * The quotes panel's state: the contract's REST snapshot, and the market-data frames told since, kept apart and put
 * together during render: whichever is newer wins for each figure. A figure with no source stays null and is drawn as a
 * dash, never as zero.
 */
import type { MarketDataFrame } from '@intafaced/contracts/desk-api-streams.generated';
import { dec, ratio, roundScaled, str, sub, times, toFixedString } from '../../../../data/decimal';
import type { DeskQuotes } from './desk-quotes-adapter';

/** What the stream has told about one market. */
export interface LiveQuote {
  readonly bid: string | null;
  readonly bidSize: string | null;
  readonly ask: string | null;
  readonly askSize: string | null;
  /** When the book last moved, epoch ms; null before any book frame. */
  readonly quoteAt: number | null;
  readonly last: string | null;
  readonly lastAt: number | null;
  /** True while the market's stream is up. */
  readonly live: boolean;
}
export type LiveQuotes = Readonly<Record<string, LiveQuote>>;
export type LiveAction = { readonly kind: 'frame'; readonly frame: MarketDataFrame } | { readonly kind: 'down'; readonly symbol: string };

const NONE: LiveQuote = { bid: null, bidSize: null, ask: null, askSize: null, quoteAt: null, last: null, lastAt: null, live: false };

export function liveReducer(state: LiveQuotes, action: LiveAction): LiveQuotes {
  if (action.kind === 'down') {
    const had = state[action.symbol];
    return had ? { ...state, [action.symbol]: { ...had, live: false } } : state;
  }
  const f = action.frame;
  const had = state[f.symbol] ?? NONE;
  if (f.kind === 'quote')
    return {
      ...state,
      [f.symbol]: { ...had, bid: f.bid, bidSize: f.bidSize, ask: f.ask, askSize: f.askSize, quoteAt: f.time, live: true },
    };
  if (f.kind === 'trade') {
    if (had.lastAt !== null && f.time < had.lastAt) return state;
    return { ...state, [f.symbol]: { ...had, last: f.price, lastAt: f.time, live: true } };
  }
  return state;
}

export interface QuoteRow {
  readonly symbol: string;
  readonly last: string | null;
  readonly price24hAgo: string | null;
  readonly bid: string | null;
  readonly bidSize: string | null;
  readonly ask: string | null;
  readonly askSize: string | null;
  readonly halted: boolean | null;
  /** True while the market's stream is up and has told this row something. */
  readonly live: boolean;
}

/** One row per symbol, in order: the snapshot's figures, each replaced by the stream's where the stream's is newer. */
export function quoteRows(symbols: readonly string[], snapshot: DeskQuotes | null, live: LiveQuotes): QuoteRow[] {
  const bySymbol = new Map((snapshot?.quotes ?? []).map((q) => [q.symbol, q]));
  return symbols.map((symbol) => {
    const q = bySymbol.get(symbol);
    const l = live[symbol] ?? NONE;
    const at = q ? Date.parse(q.asOf) : -Infinity;
    const book = l.quoteAt !== null && l.quoteAt >= at;
    const print = l.lastAt !== null && l.lastAt >= at;
    return {
      symbol,
      last: print ? l.last : (q?.last ?? null),
      price24hAgo: q?.price24hAgo ?? null,
      bid: book ? l.bid : (q?.bid ?? null),
      bidSize: book ? l.bidSize : null,
      ask: book ? l.ask : (q?.ask ?? null),
      askSize: book ? l.askSize : null,
      halted: q?.halted ?? null,
      live: l.live,
    };
  });
}

const HUNDRED = dec('100');

/** The move since the price 24 hours ago: the signed difference and the signed ratio, exact; null when either side is missing. */
export function dayMove(row: Pick<QuoteRow, 'last' | 'price24hAgo'>): { readonly change: string; readonly ratio: string } | null {
  const last = dec(row.last);
  const prev = dec(row.price24hAgo);
  if (last === null || prev === null) return null;
  const change = sub(last, prev);
  const move = ratio(change, prev);
  if (move === null) return null;
  return { change: str(change), ratio: str(move) };
}

/** The move since the price 24 hours ago, as a signed percentage with two places; null when either side is missing. */
export function changePct(row: QuoteRow): string | null {
  const move = dayMove(row);
  const ratioScaled = dec(move?.ratio);
  if (ratioScaled === null || HUNDRED === null) return null;
  const pct = roundScaled(times(ratioScaled, HUNDRED), 2);
  return `${pct >= 0n ? '+' : ''}${toFixedString(pct, 2)}%`;
}
