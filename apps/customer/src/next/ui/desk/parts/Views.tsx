import type { ComponentType } from 'react';
import type { Market } from '../../../plug';
import { Shell, useShell, useMarket, State, useFeed, usePlug, val } from '../core';
import type { BoxProps } from '../parts';
import { BookBox, Trades } from './Book';
import { Head } from '../look';
import { Wallet, Watch } from './Markets';
import { Ticket } from './Ticket';
import { Activity } from './History';
import { Ledger } from './Ledger';
import { AfterLine } from '../after';

/** Use the box's market and link even when two boxes disagree about the active market. */
function linked<S = unknown>(Panel: ComponentType<{ m: Market; w: number; h: number; chosen: S; choose(next: S): void }>, stays = false) {
  return function Linked({ market, show, w, h, chosen, choose }: BoxProps<S>) {
    const shell = useShell(),
      m = useMarket(market),
      markets = useFeed(usePlug().markets);
    if (!m)
      return (
        <div className="pending">
          <State of={markets} />
          {val(markets) && 'Market unavailable'}
        </div>
      );
    return (
      <Shell.Provider value={{ ...shell, market, go: (page, id) => (page === 'desk' && id ? show(id) : shell.go(page, id)) }}>
        <Panel key={stays ? undefined : market} m={m} w={w} h={h} chosen={chosen} choose={choose} />
      </Shell.Provider>
    );
  };
}
export const book = linked(({ m }) => <BookBox m={m} />);
export const trades = linked(Trades);
export const ticket = linked(Ticket);
export const watchlist = linked(Watch, true);
export const account = Wallet;
export const positions = linked(() => <Ledger type="Positions" />, true);
export const orders = linked(() => <Ledger type="Open orders" />, true);
export const history = () => (
  <section className="panel ledger">
    <Head name="History" />
    <AfterLine kind="history" />
    <Activity />
  </section>
);
export const funding = () => (
  <section className="panel ledger">
    <Head name="Funding" />
    <AfterLine kind="funding" />
    <Activity funding />
  </section>
);
