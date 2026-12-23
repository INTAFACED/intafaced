import { Coin, PaneRow, Row, Rows } from '@intafaced/ui/app';
import { coinHref } from '../../../../app/navigation';
import { marketName, num, useFormMarkets, type MarketRow } from '../../../../data';
import { useVenueTickers } from '../../../../data/venue-market-states';
import { CostLadder, FactsPane, HourTable, PublicBook, useMarketFacts } from './VisitorMarket';
import { visitorCopy } from './visitor-copy';

/** On a coin's desktop page, in place of what an account would show: the public book, what a buy costs, the hours and the facts. */
export function VisitorCoinPanes({ market }: { market: MarketRow }) {
  return (
    <>
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1.2fr)">
        <PublicBook market={market} />
        <CostLadder market={market} side="buy" />
      </PaneRow>
      <PaneRow cols="minmax(0, 1.5fr) minmax(0, 1fr)">
        <HourTable market={market} />
        <FactsPane market={market} />
      </PaneRow>
    </>
  );
}

/** The same facts on the phone. */
export function VisitorCoinFacts({ market }: { market: MarketRow }) {
  const { t } = visitorCopy.useCopy();
  const facts = useMarketFacts(market);
  const title = t('Known', { pair: marketName(market.symbol) });
  return (
    <section className="app-panel" aria-label={title} data-testid="visitor-facts">
      <div className="app-panel__head">
        <h2 className="app-head">{title}</h2>
      </div>
      <dl className="app-lines">
        {facts.map((fact) => (
          <div key={fact.key}>
            <dt>{fact.label}</dt>
            <dd className="app-num">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Above the phone's Buy and Convert cards: the price of the coin in the card, before an amount is typed. */
export function VisitorPrice({ base }: { base: string | null }) {
  const { t } = visitorCopy.useCopy();
  const { markets, venue } = useFormMarkets();
  const tickers = useVenueTickers();
  const market = venue && markets.status === 'ready' ? markets.data.find((m) => m.base === base) : undefined;
  if (!market) return null;
  const row = tickers.status === 'ready' ? tickers.data.value[market.symbol] : undefined;
  return (
    <section className="app-panel" data-testid="visitor-price">
      <Rows label={t('Market now')}>
        <li>
          <Row
            href={coinHref(market.base)}
            lead={<Coin asset={market.base} />}
            name={marketName(market.symbol)}
            sub={t('Last price')}
            value={num.marketPrice(market, row?.last ?? row?.mark)}
            note={num.percent(row?.changePct)}
            noteTrend={num.trend(row?.changePct)}
            chevron
          />
        </li>
      </Rows>
    </section>
  );
}
