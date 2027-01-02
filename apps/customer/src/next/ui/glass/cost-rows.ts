/** What trading and moving money cost, row by row: for Money's own table and for the page with every fee. */
/** Which markets a rate is for: futures come in several rows with one name, each with a rate of its own, so each row says whose it is. */
import type { Market, MarketId } from '../../plug.ts';
import { isZero } from '../../base/dec.ts';
import type { Way } from '../../plug/money.ts';
import { paysNetwork, sumIn } from '../columns/outcome.ts';
import { placeOf } from '../columns/market-place.ts';

const MANY: Readonly<Record<Market['group'], string>> = {
  crypto: 'coins',
  stock: 'shares',
  index: 'indices',
  metal: 'metals',
  commodity: 'raw materials',
  currency: 'currencies',
};
type Row = { readonly name: string; readonly markets: readonly MarketId[] };
export const bareName = (id: MarketId): string => id.replace(/^\w+:|-.*$/g, '');
const groupsOf = (row: Row, by: ReadonlyMap<MarketId, Market>): Set<Market['group'] | undefined> =>
  new Set(row.markets.map((id) => by.get(id)?.group));

/**
 * For each row that shares its name with another: `said`, short, and `all` its markets from A to Z. A kind ("177 coins") is said only where no
 * row of that name holds another of that kind: gold has a rate of its own beside the other metals, so there one of them is named instead.
 * Null: the name alone tells it already.
 */
export function whoseRates(
  rows: readonly Row[],
  by: ReadonlyMap<MarketId, Market>,
): readonly ({ readonly said: string; readonly all: readonly string[] } | null)[] {
  return rows.map((row) => {
    const others = rows.filter((x) => x !== row && x.name === row.name);
    // buying and selling a coin are told apart by their names
    if (!others.length) return null;
    const [group, ...more] = groupsOf(row, by),
      alone = group && !more.length && !others.some((x) => groupsOf(x, by).has(group) || groupsOf(x, by).has(undefined)),
      elsewhere = new Set(others.flatMap((x) => x.markets.map(bareName))),
      /** One name at two rates (a company listed in two places): then its place belongs to it. */
      nameOf = (id: MarketId): string => (elsewhere.has(bareName(id)) ? `${bareName(id)} on ${placeOf(id)}` : bareName(id)),
      known = row.markets.find((id) => by.get(id)?.name) ?? row.markets[0]!,
      rest = row.markets.length - 1;
    return {
      said: !rest ? nameOf(known) : alone ? `${row.markets.length} ${MANY[group]}` : `${nameOf(known)} and ${rest} more`,
      all: row.markets.map(nameOf).sort((a, b) => a.localeCompare(b, 'en')),
    };
  });
}

/** How long it takes: "40 s", "12 min". */
export const secs = (n: number | null): string => (n === null ? '' : n < 90 ? `${n} s` : `${Math.round(n / 60)} min`);
export const END: Record<string, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  outside: 'Outside',
  somebody: 'Somebody',
};
export interface Move {
  readonly id: string;
  /** "Trading to your wallet". */
  readonly name: string;
  /** Only where two ways lie between the same places: then the network tells them apart. */
  readonly network: string | null;
  readonly fee: string;
  /** Its network takes a fee of its own beside that. */
  readonly byNetwork: boolean;
  readonly takes: string | null;
}
/** What each way of moving dollars costs. */
export function movesOf(ways: readonly Way[]): readonly Move[] {
  const all = ways.filter((x) => x.asset === 'USDC' && x.to !== x.from);
  return all.map((x) => ({
    id: x.id,
    name: `${END[x.from]} to ${END[x.to]!.toLowerCase()}`,
    network: (x.network && all.some((y) => y !== x && y.from === x.from && y.to === x.to) && x.network) || null,
    fee: x.fee === null ? 'not known' : !isZero(x.fee) ? sumIn(x.asset, x.fee) : paysNetwork(x) ? 'network’s' : 'free',
    byNetwork: paysNetwork(x),
    takes: x.takes === null ? null : secs(x.takes),
  }));
}
