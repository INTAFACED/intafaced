import { guestTitle } from './guest-title';
import type { ComponentType } from 'react';
import type { Market } from '../../../plug';
import { useMarket, State, useFeed, usePlug, val } from '../core';
import type { BoxProps } from '../parts';
import { later } from '../../columns/later.tsx';
import { BookBox, Trades } from './Book';
import { Head } from '../look';
import { Wallet, Watch } from './Markets';
import { Ticket } from './Ticket';
import { Ledger } from './Ledger';
import { AfterLine } from '../after';
import { Linked } from './linked';
import { useGuest } from './TakeOver';

// Opening a single chart shouldn't load comparison and stress calculations.
export const exposure = later<BoxProps>(() => import('./PortfolioRisk').then((m) => m.PortfolioRisk));
export const scanner = later<BoxProps<import('./Scanner').ScannerChosen>>(() => import('./Scanner').then((m) => m.Scanner));
export const depth = later<BoxProps>(() => import('./FlowTools').then((m) => m.DepthCurve));
export const flow = later<BoxProps>(() => import('./FlowTools').then((m) => m.TradeFlow));
export const blocks = later<BoxProps>(() => import('./FlowTools').then((m) => m.LargeTrades));
export const profile = later<BoxProps>(() => import('./FlowTools').then((m) => m.VolumeProfile));
export const pulse = later<BoxProps>(() => import('./ContextPanels').then((m) => m.Technicals));
export const turnover = later<BoxProps>(() => import('./ContextPanels').then((m) => m.HourlyVolume));
export const alerts = later<BoxProps>(() => import('./AlertsBox').then((m) => m.AlertsBox));
export const relative = later<BoxProps>(() => import('./ContextPanels').then((m) => m.Performance));
const Activity = later<{ funding?: boolean; rows?: number }>(() => import('./History').then((m) => m.Activity));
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
function linked<S = unknown>(Panel: ComponentType<{ m: Market; seat: string; w: number; h: number; chosen: S; choose(next: S): void }>) {
  return function OfMarket({ id, seat = id, market, show, w, h, chosen, choose }: BoxProps<S>) {
    const m = useMarket(market);
    if (!m) return <Missing />;
    return (
      <Linked market={market} show={show}>
        <Panel key={market} m={m} seat={seat} w={w} h={h} chosen={chosen} choose={choose} />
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
function ActivityPanel({ funding, h }: { funding: boolean; h: number }) {
  const guest = useGuest(),
    kind = funding ? 'funding' : 'history';
  return (
    <section className="panel ledger">
      <Head name={guest ? guestTitle(kind) : funding ? 'Funding' : 'History'}>
        <i className="grow" />
        {!guest && (funding ? <FundingSummary /> : <FeesSummary />)}
      </Head>
      <AfterLine kind={kind} />
      <Activity funding={funding} rows={guest ? Math.min(48, Math.max(12, Math.ceil(h / 20))) : 12} />
    </section>
  );
}
export const history = ({ h }: BoxProps) => <ActivityPanel funding={false} h={h} />;
export const funding = ({ h }: BoxProps) => <ActivityPanel funding h={h} />;
