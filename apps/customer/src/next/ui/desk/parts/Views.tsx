import type { ComponentType, ReactNode } from 'react';
import type { Market } from '../../../plug';
import { Shell, useShell, useMarket, State, useFeed, usePlug, val } from '../core';
import type { BoxProps } from '../parts';
import { later } from '../../columns/later.tsx';
import { BookBox, Trades } from './Book';
import { Head } from '../look';
import { Wallet, Watch } from './Markets';
import { Ticket } from './Ticket';
import { Ledger } from './Ledger';
import { AfterLine } from '../after';
import { Onward } from '../recorded/Onward';

const Activity = later<{ funding?: boolean }>(() => import('./History').then((m) => m.Activity));
const FeesSummary = later(() => import('./History').then((m) => m.FeesSummary));
const FundingSummary = later(() => import('./History').then((m) => m.FundingSummary));

/** What a box draws when the market it needs isn't there. */
function Missing() {
  const p = usePlug(),
    markets = useFeed(p.markets),
    // The name in an address can take the prices too before it is understood (`asked.ts`): until then nobody knows that it isn't there.
    prices = useFeed(p.quotes),
    looking = val(markets) && prices.is === 'loading';
  return (
    <div className="pending">
      <State of={looking ? prices : markets} />
      {val(markets) && !looking && 'Market unavailable'}
    </div>
  );
}
/** Use the box's market and link even when two boxes disagree about the active market. */
function Linked({ market, show, children }: Pick<BoxProps, 'market' | 'show'> & { children: ReactNode }) {
  const shell = useShell();
  return (
    <Shell.Provider value={{ ...shell, market, go: (page, id) => (page === 'desk' && id ? show(id) : shell.go(page, id)) }}>
      {children}
    </Shell.Provider>
  );
}
function linked<S = unknown>(Panel: ComponentType<{ m: Market; w: number; h: number; chosen: S; choose(next: S): void }>) {
  return function OfMarket({ market, show, w, h, chosen, choose }: BoxProps<S>) {
    const m = useMarket(market);
    if (!m) return <Missing />;
    return (
      <Linked market={market} show={show}>
        <Panel key={market} m={m} w={w} h={h} chosen={chosen} choose={choose} />
      </Linked>
    );
  };
}
/** The watchlist, the positions and the orders are of every market: the one in front is only marked in them, so they stand without it too. */
function ofAll(Panel: ComponentType) {
  return function OfAll({ market, show }: BoxProps) {
    const listed = val(useFeed(usePlug().markets));
    if (!listed) return <Missing />;
    return (
      <Linked market={market} show={show}>
        <Panel />
      </Linked>
    );
  };
}
export const book = linked(({ m }) => <BookBox m={m} />);
export const trades = linked(Trades);
export const ticket = linked(Ticket);
export const watchlist = ofAll(Watch);
export const account = Wallet;
export const positions = ofAll(() => <Ledger type="Positions" />);
export const orders = ofAll(() => <Ledger type="Open orders" />);
export const history = () => (
  <section className="panel ledger">
    <Head name="History">
      <i className="grow" />
      <FeesSummary />
    </Head>
    <AfterLine kind="history" />
    <Activity />
    <Onward again />
  </section>
);
export const funding = () => (
  <section className="panel ledger">
    <Head name="Funding">
      <i className="grow" />
      <FundingSummary />
    </Head>
    <AfterLine kind="funding" />
    <Activity funding />
  </section>
);
