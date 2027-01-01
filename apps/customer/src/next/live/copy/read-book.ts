/** What Home shows of an account that was only read. The figures are the shared account's (`shared-account.ts`), so the desk says the same. */
import { whatIf } from '../act.ts';
import { lazyLive } from '../store.ts';
import type { Live, Plug, Quote } from '../../plug.ts';
import type { Found } from '../../plug/copy.ts';
import { worthOf } from './line.ts';
import { sharedAccount } from './shared-account.ts';

const still = <T>(value: T, at: number): Live<T> => {
  const known = { is: 'known', value, at } as const;
  return { read: () => known, watch: () => () => {} };
};

export function readBook(plug: Plug, found: Found): Plug {
  const { at } = found;
  const { positions, account, holdings, orders, whatIf: ask, borrowed, read } = sharedAccount(plug, found);
  /** Only for a market that has no price here: the one it had when the account was read. */
  const then = new Map(
    read.rows.map(({ market, mark }): [string, Live<Quote>] => [
      market,
      still(
        {
          mark,
          last: null,
          index: null,
          bid: null,
          ask: null,
          change24h: null,
          high24h: null,
          low24h: null,
          volume24h: null,
          openInterest: null,
          funding: null,
        },
        at,
      ),
    ]),
  );
  const reader: Plug = Object.create(null);
  Object.assign(reader, {
    mode: 'watching',
    markets: plug.markets,
    worth: worthOf(found),
    who: plug.who,
    candles: plug.candles,
    watchlist: still([], at),
    holds: still([], at),
    events: still([], at),
    dangers: still([], at),
    fills: still([], at),
    daily: plug.daily,
    quotes: plug.quotes,
    quote: (id: string) => {
      const all = plug.quotes?.read();
      return (all && 'value' in all && !all.value[id] ? then.get(id) : null) ?? plug.quote(id);
    },
    positions,
    holdings,
    account,
    orders,
    whatIf: ask,
    borrowed,
    // It is about the moment it was read, and says so.
    reading: lazyLive(() =>
      import('../reading/index.ts').then(({ readingOf }) =>
        readingOf({
          at,
          borrowed: !found.address,
          trades: read.rows,
          coins: read.holdings,
          account: read.theirs,
          whatIf: (prices) =>
            whatIf(prices, {
              sums: { equity: read.account.equity, marginUsed: read.account.marginUsed, free: null },
              account: read.theirs,
              rates: read.account,
              theirs: true,
            }),
        }),
      ),
    ),
  });
  return reader;
}
