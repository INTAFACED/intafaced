/**
 * A stop that somebody tries on an account they only look at. It is the same account with one more order in it, so what the stop would change is worked
 * out by the same sums as everything else there. It stays on this desk: nothing is sent, nothing is kept, and Home shows the account as it was read.
 */
import type { Order, Plug, Position } from '../../plug.ts';
import { TRIED, type Borrowed, type Found, type Tried } from '../../plug/copy.ts';
import { cell } from '../cell.ts';
import { derive } from '../store.ts';
import { accountFrom, type SharedAccount } from './shared-account.ts';
import type { Known, Live } from '../../plug.ts';

export interface Trying {
  readonly tried: NonNullable<Borrowed['tried']>;
  readonly positions: Live<readonly Position[]>;
  readonly orders: Live<readonly Order[]>;
  readonly whatIf: Plug['whatIf'];
}
export function trying(plug: Plug, found: Found, shared: SharedAccount): Trying {
  const tried = cell<Tried | null>({ is: 'known', value: null, at: found.at });
  let last: { of: Tried; account: SharedAccount } | null = null;
  /** The account as it stands on this desk: with the stop they try, or as it was read. */
  const standing = (of: Tried | null): SharedAccount => {
    const trade = of && found.trades.find((one) => one.market === of.market);
    if (!of || !trade) return shared;
    if (last?.of.market === of.market && last.of.stop === of.stop) return last.account;
    const account = accountFrom(
      plug,
      {
        ...found,
        orders: [
          ...found.orders,
          {
            id: TRIED + of.market,
            market: of.market,
            side: trade.side === 'long' ? 'sell' : 'buy',
            kind: 'stop',
            trigger: of.stop,
            price: null,
            size: trade.size,
            closesOnly: true,
            placed: found.at,
            behind: null,
          },
        ],
      },
      shared.key,
    );
    last = { of, account };
    return account;
  };
  const now = (known: Known<Tried | null>): SharedAccount => standing('value' in known ? known.value : null);
  return {
    tried: { read: tried.read, watch: tried.watch, set: (value) => tried.set({ is: 'known', value, at: Date.now() }) },
    positions: derive((get) => get(now(get(tried)).positions)),
    orders: derive((get) => get(now(get(tried)).orders)),
    whatIf: (prices) => now(tried.read()).whatIf(prices),
  };
}
