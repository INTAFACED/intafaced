import type { ReactNode } from 'react';
import { Coin, Key, Pane, PaneRow, useAppProduct, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/visitor.css';
import { marketName, num, useFormMarkets, type MarketRow } from '../../../../data';
import { useVenueTickers } from '../../../../data/venue-market-states';
import { AppScope } from '../../../../shared/app-system';
import { CostLadder, FactsPane, FuturesPane, HourTable, MarketStrip, PriceHistory, PublicBook } from './VisitorMarket';
import { visitorCopy } from './visitor-copy';
import { deskCopy } from '../desk/copy';

export function VisitorSpotDesk({ market, signIn, phone }: { market: MarketRow; signIn: string; phone: ReactNode }) {
  const desktop = useAppProduct() === 'desktop';
  return desktop ? <SpotDesk market={market} signIn={signIn} /> : <>{phone}</>;
}

function SpotDesk({ market, signIn }: { market: MarketRow; signIn: string }) {
  const { t } = deskCopy.useCopy();
  const v = visitorCopy.useCopy().t;
  const coin = marketName(market.base);
  const pair = marketName(market.symbol);
  return (
    <div data-testid="if-desk" data-venue="public">
      <AppScope>
        <Workspace
          scroll
          label={t('Spot desk')}
          sideLabel={t('Visitor market title', { coin })}
          side={
            <>
              <Pane title={t('Visitor market title', { coin })} testId="visitor-ticket">
                <div className="vm-gate">
                  <p>{v('Ticket place')}</p>
                  <Key variant="lime" href={signIn}>
                    {t('Visitor market action')}
                  </Key>
                  <a className="app-link" href={`/trade/buy?asset=${encodeURIComponent(market.base)}`}>
                    {v('Price it', { coin })}
                  </a>
                </div>
              </Pane>
              <SpotList chosen={market.symbol} />
            </>
          }
        >
          <Pane
            level={1}
            title={
              <span className="vm-title">
                <Coin asset={market.base} />
                {pair}
              </span>
            }
            sub={t('Spot desk')}
            tools={
              <a className="app-link" href="/trade">
                {v('Spot markets')}
              </a>
            }
          />
          <MarketStrip market={market} />
          <PaneRow cols="minmax(0, 1.65fr) minmax(0, 1fr)">
            <PriceHistory key={market.symbol} market={market} />
            <PublicBook market={market} />
          </PaneRow>
          <PaneRow cols="minmax(0, 1fr) minmax(0, 1.25fr)">
            <CostLadder market={market} side="buy" />
            <FuturesPane base={market.base} />
          </PaneRow>
          <PaneRow cols="minmax(0, 1.5fr) minmax(0, 1fr)">
            <HourTable market={market} />
            <FactsPane market={market} />
          </PaneRow>
        </Workspace>
      </AppScope>
    </div>
  );
}

function SpotList({ chosen }: { chosen: string }) {
  const v = visitorCopy.useCopy().t;
  const { markets } = useFormMarkets();
  const tickers = useVenueTickers();
  const rows = tickers.status === 'ready' ? tickers.data.value : {};
  const list = markets.status === 'ready' ? markets.data : [];
  if (list.length === 0) return null;
  return (
    <Pane flush title={v('Spot markets')} testId="visitor-spot-list">
      <table className="app-table vm-table" aria-label={v('Spot markets')}>
        <thead>
          <tr>
            <th scope="col">{v('Market')}</th>
            <th scope="col">{v('Last price')}</th>
            <th scope="col">{v('Change 24h')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((m) => {
            const row = rows[m.symbol];
            return (
              <tr key={m.symbol} aria-current={m.symbol === chosen || undefined}>
                <th scope="row">
                  <a className="vm-coin" href={`/trade/spot/${m.symbol.replace('/', '-')}`}>
                    <Coin asset={m.base} />
                    <b>{marketName(m.symbol)}</b>
                  </a>
                </th>
                <td className="app-num">{num.marketPrice(m, row?.last ?? row?.mark)}</td>
                <td className="app-num" data-trend={num.trend(row?.changePct)}>
                  {num.percent(row?.changePct)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Pane>
  );
}
