/** The coins that somebody owns of what they trade. When the price of a trade moves they move too, so a sum of the whole account has both. */
import type { Dec, Holding, Known, MarketId, Plug, Position } from '../../plug.ts';
import { cmp } from '../dec.ts';
import { coinIn, guarding, ifMoved, resting, withWaits, type Coin } from '../if-moved.ts';
import { countedIn } from '../total.ts';
import type { Shelf } from './markets.ts';

const val = <T>(k: Known<T> | undefined): T | null => (k && 'value' in k ? k.value : null);

/**
 * What they own, each coin with the stops and the orders that wait on it, as Home counts it. Null: that isn't read. `lies`: only what lies in that
 * place now, without what is on its way there.
 */
export function ownedNow(plug: Plug, names: Shelf, lies?: Holding['where']): readonly Coin[] | null {
  const read = plug.holdings.read(),
    holdings = read.is === 'known' ? read.value : null,
    quotes = val(plug.quotes.read());
  return (
    holdings &&
    withWaits(
      countedIn(holdings).filter((h) => lies === undefined || (h.where === lies && !h.onItsWay)),
      resting(val(plug.orders.read()) ?? []),
      guarding(val(plug.owned?.read())),
      (id) => coinIn(names.by.get(id)),
      (id) => quotes?.[id]?.mark ?? null,
    ).filter((c) => c.asset !== 'USDC')
  );
}

export interface Beside {
  readonly coin: string;
  /** The open trades that go with this coin's price. */
  readonly markets: readonly MarketId[];
  /** What the ones in the trading account make when the price goes that far, "-0.1" is 10% down. Null: they have no price now. */
  readonly makes: (move: Dec) => Dec | null;
  /** Some of it lies outside the trading account, whose worth the picture starts from. */
  readonly elsewhere: boolean;
}
/** `reading`: what they own is on its way. `unknown`: it can't be read, so nobody may say that there is none. */
export type BesideNow = readonly Beside[] | 'reading' | 'unknown';

/** Less than a cent can't change a figure. A coin without a price can. */
const counts = (value: Dec | null): boolean => value === null || cmp(value, '0.01') >= 0;
export function besideOf(plug: Plug, names: Shelf, open: readonly Position[]): BesideNow {
  const held = plug.holdings.read();
  if (held.is !== 'known') return held.is === 'unknown' ? 'unknown' : 'reading';
  const by = new Map<string, MarketId[]>();
  for (const { market } of open) {
    const coin =
      val(plug.daily?.asset(market).read())?.symbol ??
      names.by.get(market)?.base ??
      market
        .split(':')
        .pop()!
        .replace(/-PERP$/, '');
    by.set(coin, [...(by.get(coin) ?? []), market]);
  }
  const inside = ownedNow(plug, names, 'trading') ?? [],
    all = countedIn(held.value);
  return [...by].flatMap(([coin, markets]): Beside[] => {
    // One that isn't owned yet stands here too where a buy of it waits: it fills on the way down.
    const own = inside.filter((c) => c.asset === coin && (counts(c.value) || !!c.waits?.length)),
      elsewhere = all.some((h) => h.asset === coin && (h.where !== 'trading' || h.onItsWay === true) && counts(h.value));
    if (!own.length && !elsewhere) return [];
    const unpriced = own.some((c) => c.value === null);
    return [{ coin, markets, elsewhere, makes: (move) => (unpriced ? null : ifMoved(plug.whatIf, [], own, move).coins) }];
  });
}
/** The coins to name beside a sum of the trades alone. Null: nobody can say whether there are any. */
export const besideNames = (now: BesideNow): readonly string[] | null => (typeof now === 'string' ? null : now.map((b) => b.coin));
