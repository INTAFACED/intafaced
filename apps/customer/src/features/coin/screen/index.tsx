import { useMemo, useState, type ReactNode } from 'react';
import { Col, Grid, Key, Panel, Skel } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { useWhenSet } from '../../../shared/outside';
import type { ScreenProps } from '../../../app/screen-types';
import { AboutSection } from './AboutSection';
import { aboutFor } from './about';
import { CoinBar } from './CoinBar';
import { coinCopy, coinName } from './copy';
import {
  BuyCard,
  coinHref,
  dec,
  everyMarket,
  isHiddenPath,
  navigate,
  PAR_ASSETS,
  useFavorites,
  useMarketCatalogue,
  usePortfolio,
  usePreferences,
  useSession,
  type Loadable,
  type MarketRow,
  type PortfolioSummary,
  type TickerRow,
} from './deps';
import { coinMarkets, pickMarket } from './coin-math';
import { CoinPrices, useVenueTickerStates, VenueChartScope } from './coin-prices';
import { Empty, Problem } from './parts';
import { QuotePicker } from './QuotePicker';
import { useTickerStates } from './use-ticker-states';
import { KeyStats, holdingOf } from './KeyStats';
import { PriceCard } from './PriceCard';
import { RecentActivity } from './RecentActivity';
import { YourCoin } from './YourCoin';
import { RecurringBuyButton } from '../../trade';
import './coin-app.css';

const ASSET = /^[A-Z0-9]{2,12}$/;

export default function CoinScreen({ params }: ScreenProps) {
  const asset = (params.asset ?? '').trim().toUpperCase();
  const catalogue = useMarketCatalogue();
  const markets = everyMarket(catalogue);
  const portfolio = usePortfolio();

  const listed = markets.status === 'ready' && markets.data.some((m) => m.base === asset || m.quote === asset);
  const held = portfolio.status === 'ready' && portfolio.data.holdings.some((h) => h.asset === asset);
  const settled = markets.status === 'ready' || markets.status === 'empty';
  const unknown = !ASSET.test(asset) || (settled && !listed && portfolio.status !== 'loading' && !held);
  useWhenSet(unknown ? '/trade' : null, (to) => navigate(to, true));

  if (unknown) return null;
  if (markets.status === 'error' || markets.status === 'refused')
    return (
      <Room asset={asset}>
        <CoinBar asset={asset} hasAbout={false} star={null} />
        <Col span={8}>
          <Panel>
            <MarketsProblem markets={markets} />
          </Panel>
        </Col>
      </Room>
    );
  if (!settled || (markets.status === 'empty' && portfolio.status === 'loading')) return <PageSkeleton asset={asset} />;
  return (
    <Room asset={asset}>
      <CoinPrices venue={catalogue.source === 'venue' ? catalogue.tickers : null}>
        <CoinPage
          key={asset}
          asset={asset}
          spot={catalogue.markets.status === 'ready' ? catalogue.markets.data : []}
          perpetuals={catalogue.perpetuals.status === 'ready' ? catalogue.perpetuals.data : []}
          venue={catalogue.source === 'venue'}
          portfolio={portfolio}
        />
      </CoinPrices>
    </Room>
  );
}

function Room({ asset, children }: { asset: string; children: ReactNode }) {
  const copy = coinCopy.useCopy();
  const name = coinName(asset, copy) ?? asset;
  return (
    <div data-testid="if-coin" className="coin-room">
      <AppScope label={copy.t('{name} price', { name })}>
        <Grid>{children}</Grid>
      </AppScope>
    </div>
  );
}

function MarketsProblem({ markets }: { markets: Extract<Loadable<MarketRow[]>, { status: 'error' | 'refused' }> }) {
  const { t } = coinCopy.useCopy();
  return <Problem load={markets} title={t('Couldn’t load the price')} testId="coin-problem" />;
}

function PageSkeleton({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  return (
    <div aria-busy="true" data-testid="coin-loading">
      <Room asset={asset}>
        <CoinBar asset={asset} hasAbout={false} star={null} />
        <Col span={8}>
          <section className="app-panel app-heropanel coin-hero" data-region="chart">
            <Skel rows={3} label={t('Loading the chart')} />
          </section>
        </Col>
        <Col span={4}>
          <Panel>
            <Skel rows={3} label={t('Key stats')} />
          </Panel>
        </Col>
      </Room>
    </div>
  );
}

function CoinPage({
  asset,
  spot,
  perpetuals,
  venue,
  portfolio,
}: {
  asset: string;
  spot: MarketRow[];
  perpetuals: MarketRow[];
  venue: boolean;
  portfolio: Loadable<PortfolioSummary>;
}) {
  const copy = coinCopy.useCopy();
  const { t } = copy;
  const { layoutMode } = usePreferences();
  const { userId } = useSession();
  const favorites = useFavorites(userId);
  const name = coinName(asset, copy);

  const stable = PAR_ASSETS.has(asset);
  const coin = useMemo(() => coinMarkets(asset, stable, spot, perpetuals), [asset, stable, spot, perpetuals]);
  const quotes = coin.spot.map((m) => m.quote);
  const [chosen, setChosen] = useState<string | null>(null);
  const symbols = [...coin.spot, ...(coin.perpetual ? [coin.perpetual] : [])].map((m) => m.symbol);
  const venueStates = useVenueTickerStates(symbols);
  const ownStates: Readonly<Record<string, Loadable<TickerRow>>> = useTickerStates(venueStates ? [] : symbols);
  const { market, priced, quote } = pickMarket(coin, venueStates ?? ownStates, chosen);
  const perpetual = market !== null && market === coin.perpetual;
  const pair = market ? (perpetual ? market.symbol : `${market.base}/${market.quote}`) : null;
  const deskHref = market
    ? perpetual
      ? isHiddenPath('/trade/futures')
        ? null
        : `/trade/futures/${encodeURIComponent(market.symbol)}`
      : coinHref(asset, 'pro', market.symbol)
    : null;
  const buyCard = market !== null && layoutMode !== 'pro' && !perpetual && !venue;

  const holding = holdingOf(portfolio, asset);
  const holds = holding !== null && holding !== 'unknown' && (dec(holding.total) ?? 0n) > 0n ? holding : null;
  const hasAbout = aboutFor(asset) !== null;

  const keys =
    market && deskHref && pair ? (
      buyCard ? (
        <Key variant="grey" href={deskHref}>
          {t('Trade on the desk')}
        </Key>
      ) : (
        <Key variant="lime" href={deskHref} data-testid="trade-button">
          {t('Trade {pair}', { pair })}
        </Key>
      )
    ) : null;

  return (
    <>
      <CoinBar
        asset={asset}
        name={name}
        pair={pair}
        hasAbout={hasAbout}
        star={market ? { on: favorites.isFavorite(market.symbol), toggle: () => favorites.toggle(market.symbol) } : null}
      />
      <Col span={8} stack="col">
        {stable ? (
          <DollarCard asset={asset} />
        ) : market ? (
          <ChartScope venue={venue}>
            <PriceCard
              key={market.symbol}
              asset={asset}
              symbol={market.symbol}
              tickSize={market.tickSize}
              quotes={perpetual ? [] : priced}
              quote={perpetual ? market.quote : (quote ?? market.quote)}
              onQuote={setChosen}
              perpetual={perpetual}
              keys={keys}
            />
          </ChartScope>
        ) : (
          <section data-testid="coin-nomarket" className="app-panel coin-hero">
            {!stable && !priced.length && quotes.length > 1 && quote ? (
              <div className="coin-more">
                <QuotePicker quotes={quotes} quote={quote} onQuote={setChosen} />
              </div>
            ) : null}
            <Empty
              name={quote && quotes.length > 1 ? t('No pair market title', { pair: `${asset}/${quote}` }) : t('No market title', { asset })}
              sub={t('No market body')}
              action={{ label: t('Go to Markets'), href: '/trade' }}
            />
          </section>
        )}
        {market || !holds ? (
          <KeyStats asset={asset} symbol={market?.symbol ?? null} tickSize={market?.tickSize ?? null} portfolio={portfolio} />
        ) : null}
        <RecentActivity asset={asset} />
      </Col>
      <Col span={4} stack="col">
        {buyCard ? (
          <div className="coin-buy">
            <BuyCard key={asset} initialAsset={asset} compact lockAsset look="app" />
          </div>
        ) : null}
        {holds ? <YourCoin asset={asset} holding={holds} /> : null}
        <AboutSection asset={asset} name={name ?? asset} />
        {!stable ? (
          <div className="coin-repeat">
            <RecurringBuyButton asset={asset} />
          </div>
        ) : null}
      </Col>
    </>
  );
}

function ChartScope({ venue, children }: { venue: boolean; children: ReactNode }) {
  return venue ? <VenueChartScope>{children}</VenueChartScope> : <>{children}</>;
}

function DollarCard({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  return (
    <section className="app-panel app-heropanel coin-hero" aria-label={t('{name} price', { name: asset })}>
      <div className="app-balance">
        <p className="app-hero app-num" data-testid="dollar-price">
          <span>{t('Dollar price')}</span> <span className="app-label app-t2">{t('Counted at 1 USD')}</span>
        </p>
      </div>
    </section>
  );
}
