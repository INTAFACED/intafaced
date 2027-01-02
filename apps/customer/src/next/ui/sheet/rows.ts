/** What stands on the sheet: one line for each thing, and what each of them says at any moment. It reads the plug and draws nothing. */
import { useEffect, useEffectEvent, useReducer, useRef } from 'react';
import { alsoNow, sortsOf } from '../../base/also.ts';
import { onTheWay } from '../../base/rest.ts';
import { ideasMoved, type IdeaStopped } from '../../base/ideas-moved.ts';
import { add, toPixel } from '../../base/dec.ts';
import { coinIn, entry, guarding, movesOf, resting, withWaits, type Coin, type CoinThere, type IfMoved } from '../../base/if-moved.ts';
import { countedIn, hasApart, inCents, totalOf } from '../../base/total.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Place } from '../../plug/money.ts';
import type { Dec, Holding, Known, Market, MarketId, Order, Plug, Position, Quote, WhatIf } from '../../plug.ts';
import { useKept, useOn } from '../columns/kept.ts';
import { held } from './figures.ts';

export interface Row {
  id: string;
  market: MarketId | null;
}

export interface Own extends Pick<Holding, 'asset' | 'name' | 'amount' | 'value'> {
  /** What it is worth as it is written (`inCents`). */
  cents: Dec | null;
  day: Dec | null;
  bought: Holding['bought'] | undefined;
}
/** One unpriced piece leaves the sum unknown, even beside a fully priced piece of the same coin. */
export const sumKnown = (a: Dec | null, b: Dec | null | undefined): Dec | null => (a === null || b == null ? null : add(a, b));
function ownOf(all: readonly Holding[]): Map<string, Own> {
  const out = new Map<string, Own>();
  for (const h of all) {
    if (h.asset === 'USDC') continue;
    const o = out.get(h.asset);
    out.set(h.asset, {
      asset: h.asset,
      name: o?.name ?? h.name,
      amount: o ? add(o.amount, h.amount) : h.amount,
      value: o ? sumKnown(o.value, h.value) : h.value,
      cents: o ? sumKnown(o.cents, inCents(h)) : inCents(h),
      day: o ? sumKnown(o.day, h.day) : (h.day ?? null),
      bought: o ? undefined : h.bought,
    });
  }
  return out;
}
/** Everything of now that the rows need, read once for a whole round of drawing. */
export interface Now {
  quotes: Readonly<Record<MarketId, Quote>>;
  positions: ReadonlyMap<MarketId, Position>;
  /** How sure that is: without an answer the list above is empty too, and nobody may call that "no trade". */
  positionsRead: Known<unknown>['is'];
  /** One for each thing in each place, with what is on its way there in it. */
  holdings: ReadonlyMap<string, Holding>;
  /** The same as they were read: what is on its way to a place stands beside what lies there. */
  each: readonly Holding[];
  /** What they own of each thing, wherever it lies. */
  coins: ReadonlyMap<string, Own>;
  places: ReadonlyMap<string, Place>;
  orders: readonly Order[];
  /** What a move of the prices does something to, each coin with the stops and the orders that wait on it. */
  lying: readonly Coin[];
  markets: ReadonlyMap<MarketId, Market>;
  all: number;
  /** `all` has another wallet of theirs in it, whose trades and coins stand in no row here: what prices would make of all of it isn't known. */
  apart: boolean;
}
function inPlaces(holdings: readonly Holding[]): ReadonlyMap<string, Holding> {
  const by = new Map<string, Holding>();
  for (const h of holdings) {
    const key = `${h.asset}|${h.where}`,
      was = by.get(key);
    by.set(
      key,
      was
        ? {
            ...(was.onItsWay ? h : was),
            amount: add(was.amount, h.amount),
            value: sumKnown(was.value, h.value),
            cents: sumKnown(inCents(was), inCents(h)) ?? undefined,
          }
        : h,
    );
  }
  return by;
}
export function readNow(plug: Plug): Now {
  const { account, holdings: own } = plug.seen ?? plug,
    holdings = countedIn(held(own.read()) ?? []),
    a = held(account.read()),
    quotes = held(plug.quotes.read()) ?? {},
    orders = held(plug.orders.read()) ?? [],
    markets = new Map((held(plug.markets.read()) ?? []).map((m) => [m.id, m])),
    positions = plug.positions.read();
  return {
    quotes,
    positions: new Map((held(positions) ?? []).map((p) => [p.market, p])),
    positionsRead: positions.is,
    holdings: inPlaces(holdings),
    each: holdings,
    coins: ownOf(holdings),
    places: new Map((held(plug.money?.places.read()) ?? []).map((p) => [p.where, p])),
    orders,
    lying: withWaits(
      holdings,
      resting(orders),
      guarding(held(plug.owned?.read())),
      (id) => coinIn(markets.get(id)),
      (id) => quotes[id]?.mark ?? null,
    ),
    markets,
    all: toPixel((a && totalOf(a)) ?? '0'),
    apart: hasApart(a),
  };
}

export const markOf = (n: Now, r: Row): number | null => {
  const q = r.market ? n.quotes[r.market] : undefined;
  return q ? toPixel(q.mark) : null;
};

/** One coin, company or metal, with all its markets. */
type One = Pick<Asset, 'symbol' | 'markets'>;
/** The whole account when every price moves by the same share. The engine works out the trades, with their stops and targets. */
export interface If {
  move: number;
  change: number;
  /** Of that, in the open trades. */ trades: number;
  /** Of that, in what their ideas hold. */ byIdeas: number;
  ends: WhatIf['positions'];
  /** Where a waiting order opens a trade on the way. */ opened: NonNullable<WhatIf['opened']>;
  /** The coins of which something is sold or bought on the way. */ own: readonly CoinThere[];
  /** Of what their ideas hold: closed at its stop on the way. */ stopped: readonly IdeaStopped[];
  /** It can't be ruled out that some of them are closed by force. */ unsure: boolean;
  /** Where some are: all of it when the exchange keeps what was left behind them too. Null: not known. */ worst?: number | null;
}
/**
 * Whether the trades and every coin are there to be counted. What "if every price moves" makes is a sum over all of them: with the trading account
 * still being read it would be a nought, or the coins alone (#17643, #17612). What stood at the last visit isn't enough, because it has no trades.
 * What their ideas hold is in the total too, so without it the sum would be calmer than the truth.
 */
export type Counted = 'all' | 'reading' | 'unread';
export function countedOf(plug: Plug): Counted {
  const own = accountCounted(plug);
  if (own !== 'all') return own;
  const also = alsoNow(plug.also?.read());
  if (also.ideasRead !== 'all') return also.ideasRead;
  const quotes = plug.quotes.read();
  if (ideasMoved(also, '0', (id) => held(quotes)?.[id]?.mark).change !== null) return 'all';
  return quotes.is === 'loading' ? 'reading' : 'unread';
}
function accountCounted(plug: Plug): Counted {
  const is = [plug.account, plug.positions, plug.holdings].map((one) => one.read().is);
  const gaps = plug.money?.gaps.read();
  if (is.includes('loading') || gaps?.is === 'loading') return 'reading';
  if (is.some((state) => state !== 'known') || (gaps && gaps.is !== 'known')) return 'unread';
  return gaps?.value.some((one) => one.id === 'trading') ? 'unread' : 'all';
}
/** What stands where a move of everything can't be counted. Trades of a moment ago stand beside it, so "can't be read" would be wrong then. */
export const uncountedWords = (plug: Plug): string =>
  countedOf(plug) === 'reading'
    ? 'Loading positions…'
    : accountCounted(plug) === 'all'
      ? `What your ${sortsOf(alsoNow(plug.also?.read()).ideas.map(({ run }) => run)) || 'ideas'} hold can’t be read right now, so this isn’t known.`
      : 'value' in plug.positions.read()
        ? 'Waiting for the newest figures. It comes back by itself.'
        : 'Your trades can’t be read right now, so this isn’t known.';
/** What a move does to everything in the total. `byIdeas`: what the trades of their ideas make of it, which is in `change` too. Null: not known. */
export interface Projected extends IfMoved {
  readonly byIdeas: Dec | null;
  readonly stopped: readonly IdeaStopped[];
}
/** Use the exchange's exact figures for the account, before converting to pixels for the line. `only`: the price of nothing else moves. */
export const projectAll = (plug: Plug, n: Now, move: Dec | number, only?: One) => projector(plug, n, only)(move);
/** The same for many moves: the trades, the coins and the waiting orders are looked through once. */
function projector(plug: Plug, n: Now, only?: One) {
  const opening = [...new Set(n.orders.flatMap((o) => (entry(o) ? [o.market] : [])))].flatMap((market) => {
    // One for a coin opens no trade: it stands with the coins (`lying`).
    const none = n.positions.has(market) || n.markets.get(market)?.kind === 'spot' || (only && !only.markets.includes(market));
    return none ? [] : [{ market, mark: n.quotes[market]?.mark ?? null }];
  });
  const at = movesOf(
    plug.whatIf,
    [...n.positions.values()].filter((p) => !only || only.markets.includes(p.market)),
    n.lying.filter((c) => !only || c.asset === only.symbol),
    opening,
  );
  const also = alsoNow(plug.also?.read());
  return (move: Dec | number): Projected => {
    const by = typeof move === 'string' ? move : move.toFixed(12);
    const x = at(by);
    const ideas = ideasMoved(
      also,
      by,
      (id) => n.quotes[id]?.mark,
      (id) => !only || only.markets.includes(id),
    );
    return {
      ...x,
      byIdeas: ideas.change,
      stopped: ideas.stopped,
      change: sumKnown(x.change, ideas.change),
      ...(x.worst === undefined ? {} : { worst: sumKnown(x.worst, ideas.change) }),
    };
  };
}
/** Whether a move of this one thing alone would change what they have: a trade in it, what they own of it, or a buy that fills on the way. */
export const touches = (plug: Plug, n: Now, only: One, move: number): boolean => {
  if ([...n.positions.keys()].some((id) => only.markets.includes(id))) return true;
  if (n.lying.some((c) => c.asset === only.symbol && c.amount !== undefined && toPixel(c.amount) > 0)) return true;
  const x = projectAll(plug, n, move, only);
  return x.own.length + x.opened.length > 0 || x.byIdeas === null || toPixel(x.byIdeas) !== 0;
};
export const ifAll = (plug: Plug, n: Now, move: number, only?: One): If => ifAt(move, projectAll(plug, n, move, only));
/** The same at each of these moves. */
export function ifEach(plug: Plug, n: Now, moves: readonly number[], only?: One): If[] {
  const at = projector(plug, n, only);
  return moves.map((move) => ifAt(move, at(move)));
}
function ifAt(move: number, x: ReturnType<typeof projectAll>): If {
  const trades = toPixel(x.trades ?? '0');
  return {
    move,
    change: toPixel(x.change ?? x.coins),
    trades,
    byIdeas: toPixel(x.byIdeas ?? '0'),
    ends: x.ends,
    opened: x.opened,
    own: x.own,
    stopped: x.stopped,
    unsure: x.unsure,
    ...(x.worst === undefined ? {} : { worst: x.worst === null ? null : toPixel(x.worst) }),
  };
}

/** What a move of every price is made of, as it was said last. A new read that says the same is no other one. */
const madeOf = (plug: Plug): readonly unknown[] =>
  [plug.account, plug.positions, (plug.seen ?? plug).holdings, plug.orders, plug.owned, plug.quotes, plug.markets, plug.also].flatMap(
    (one) => {
      const now = one?.read();
      return [now?.is, now && 'value' in now ? now.value : null];
    },
  );
const coming = (plug: Plug): boolean => [plug.orders, plug.owned, plug.quotes, plug.markets].some((one) => one?.read().is === 'loading');
/** So long the line waits for orders, stops and prices that are still being read. Then it stands with what is there. */
const COMING_MS = 400,
  AGAIN_MS = 40;
/**
 * The line of "if every price moves". Some fifty moves of the whole account are the dearest sum on Home. It is made for the first time once nothing that it
 * rests on is still being read, and drawn with the page. After that it is made again only when the account says something else, after the frame, once for
 * all that changed until then. `by`: when to look whether it does. `now`: somebody points at it, so it waits for nothing. Null: it is still to come, or
 * not `on`.
 */
export function useAhead<T>(
  { plug, only, on, now, quiet = false }: { plug: Plug; only: One | undefined; on: boolean; now: boolean; quiet?: boolean },
  by: readonly unknown[],
  make: (n: Now) => T,
): T | null {
  const kept = useRef<{ plug: Plug; only: One | undefined; of: readonly unknown[]; is: T } | null>(null),
    stop = useRef<(() => void) | null>(null),
    [, drawn] = useReducer((n: number) => n + 1, 0);
  const work = (): void => {
    kept.current = { plug, only, of: madeOf(plug), is: make(readNow(plug)) };
  };
  // A line of another account, or of another coin, is none.
  if (kept.current && (!on || kept.current.plug !== plug || kept.current.only !== only)) kept.current = null;
  // On the way from the desk the page comes first, and the line right after its first picture.
  if (on && !kept.current && (now || (!quiet && !coming(plug) && !onTheWay()))) work();
  const finish = useEffectEvent((): void => {
    stop.current = null;
    if (!on || quiet || !stale()) return;
    work();
    drawn();
  });
  const stale = (): boolean => {
    const was = kept.current?.of;
    return !was || madeOf(plug).some((one, i) => !Object.is(one, was[i]));
  };
  const waits = useEffectEvent((): boolean => on && coming(plug));
  // Coming back to a page runs its effects anew, and that alone is no reason to look.
  const cause = useKept([plug, only, on, quiet, ...by], () => ({})),
    looked = useRef<object | null>(null);
  useOn([cause], () => {
    if (looked.current === cause) return;
    looked.current = cause;
    if (!on || quiet || stop.current || !stale()) return;
    const until = performance.now() + COMING_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      if (waits() && performance.now() < until) timer = setTimeout(look, AGAIN_MS);
      else finish();
    };
    // The frame first: what the page says is on the glass before this begins.
    const frame = requestAnimationFrame(() => (timer = setTimeout(look, 0)));
    stop.current = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  useEffect(
    () => () => {
      if (!stop.current) return;
      stop.current();
      stop.current = looked.current = null;
    },
    [],
  );
  return kept.current?.is ?? null;
}
