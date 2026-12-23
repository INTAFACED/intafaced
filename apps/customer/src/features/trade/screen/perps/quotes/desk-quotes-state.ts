import type { MarketDataFrame } from '@intafaced/contracts/desk-api-streams.generated';
import { dec, ratio, roundScaled, str, sub, times, toFixedString } from '../../../../../data/decimal';
import type { DeskQuotes } from './desk-quotes-adapter';

interface FreshStamp {
  value: number;
  snapshotAt: number;
  dropped: boolean;
}

interface LiveQuote {
  readonly bid: string | null;
  readonly bidSize: string | null;
  readonly ask: string | null;
  readonly askSize: string | null;
  readonly quoteAt: number | null;
  readonly quoteSeen?: FreshStamp;
  readonly last: string | null;
  readonly lastAt: number | null;
  readonly lastSeen?: FreshStamp;
  readonly live: boolean;
}
export type LiveQuotes = Readonly<Record<string, LiveQuote>>;
export type LiveAction = { readonly kind: 'frame'; readonly frame: MarketDataFrame } | { readonly kind: 'down'; readonly symbol: string };

const NONE: LiveQuote = { bid: null, bidSize: null, ask: null, askSize: null, quoteAt: null, last: null, lastAt: null, live: false };

const latestOf = (at: number | null, seen: FreshStamp | undefined): number | null => {
  if (at === null) return seen ? seen.value : null;
  return seen ? Math.max(at, seen.value) : at;
};

export function liveReducer(state: LiveQuotes, action: LiveAction): LiveQuotes {
  if (action.kind === 'down') {
    const had = state[action.symbol];
    return had && had.live ? { ...state, [action.symbol]: { ...had, live: false } } : state;
  }
  const f = action.frame;
  const had = state[f.symbol] ?? NONE;
  if (f.kind === 'quote') {
    if (had.live && had.bid === f.bid && had.bidSize === f.bidSize && had.ask === f.ask && had.askSize === f.askSize) {
      if (had.quoteSeen) {
        if (f.time > had.quoteSeen.value) had.quoteSeen.value = f.time;
        // Only allocate a new state object if a newer polled snapshot had overtaken us and this frame restores live freshness.
        if (had.quoteSeen.dropped && f.time >= had.quoteSeen.snapshotAt) {
          return {
            ...state,
            [f.symbol]: {
              ...had,
              quoteAt: f.time,
              quoteSeen: { value: f.time, snapshotAt: had.quoteSeen.snapshotAt, dropped: false },
            },
          };
        }
      }
      return state;
    }
    return {
      ...state,
      [f.symbol]: {
        ...had,
        bid: f.bid,
        bidSize: f.bidSize,
        ask: f.ask,
        askSize: f.askSize,
        quoteAt: f.time,
        quoteSeen: { value: Math.max(f.time, had.quoteSeen?.value ?? -Infinity), snapshotAt: -Infinity, dropped: false },
        live: true,
      },
    };
  }
  if (f.kind === 'trade') {
    const prevLastAt = latestOf(had.lastAt, had.lastSeen);
    if (prevLastAt !== null && f.time < prevLastAt) return state;
    if (had.live && had.last === f.price) {
      if (had.lastSeen) {
        if (f.time > had.lastSeen.value) had.lastSeen.value = f.time;
        if (had.lastSeen.dropped && f.time >= had.lastSeen.snapshotAt) {
          return {
            ...state,
            [f.symbol]: {
              ...had,
              lastAt: f.time,
              lastSeen: { value: f.time, snapshotAt: had.lastSeen.snapshotAt, dropped: false },
            },
          };
        }
      }
      return state;
    }
    return {
      ...state,
      [f.symbol]: {
        ...had,
        last: f.price,
        lastAt: f.time,
        lastSeen: { value: Math.max(f.time, had.lastSeen?.value ?? -Infinity), snapshotAt: -Infinity, dropped: false },
        live: true,
      },
    };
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
  readonly live: boolean;
}

export function quoteRows(symbols: readonly string[], snapshot: DeskQuotes | null, live: LiveQuotes): QuoteRow[] {
  const bySymbol = new Map((snapshot?.quotes ?? []).map((q) => [q.symbol, q]));
  return symbols.map((symbol) => {
    const q = bySymbol.get(symbol);
    const l = live[symbol] ?? NONE;
    const at = q ? Date.parse(q.asOf) : -Infinity;
    const quoteAt = latestOf(l.quoteAt, l.quoteSeen);
    const lastAt = latestOf(l.lastAt, l.lastSeen);
    const book = quoteAt !== null && quoteAt >= at;
    const print = lastAt !== null && lastAt >= at;
    if (l.quoteSeen) {
      l.quoteSeen.snapshotAt = at;
      l.quoteSeen.dropped = !book;
    }
    if (l.lastSeen) {
      l.lastSeen.snapshotAt = at;
      l.lastSeen.dropped = !print;
    }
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

function dayMove(row: Pick<QuoteRow, 'last' | 'price24hAgo'>): { readonly change: string; readonly ratio: string } | null {
  const last = dec(row.last);
  const prev = dec(row.price24hAgo);
  if (last === null || prev === null) return null;
  const change = sub(last, prev);
  const move = ratio(change, prev);
  if (move === null) return null;
  return { change: str(change), ratio: str(move) };
}

export function changePct(row: QuoteRow): string | null {
  const move = dayMove(row);
  const ratioScaled = dec(move?.ratio);
  if (ratioScaled === null || HUNDRED === null) return null;
  const pct = roundScaled(times(ratioScaled, HUNDRED), 2);
  return `${pct >= 0n ? '+' : ''}${toFixedString(pct, 2)}%`;
}
