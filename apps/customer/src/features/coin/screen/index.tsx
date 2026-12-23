import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { BackBesideSearch, Col, Grid, Icon, Key, Skel, useAppProduct } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { useWhenSet } from '../../../shared/outside';
import type { ScreenProps } from '../../../app/screen-types';
import { AboutSection } from './AboutSection';
import { AlsoMoving } from './AlsoMoving';
import { CoinActivity } from './CoinActivity';
import { useCoinAccount } from './coin-account';
import { CoinDetails, holdingOf } from './CoinDetails';
import { coinCopy, coinName } from './copy';
import {
  normalizePair,
  dec,
  everyMarket,
  isHiddenPath,
  marketName,
  navigate,
  PAR_ASSETS,
  useMarketCatalogue,
  usePortfolio,
  VisitorCoinFacts,
  type Loadable,
  type MarketRow,
  type PortfolioSummary,
  type TickerRow,
} from './deps';
import { coinMarkets, heldEverywhere, pickMarket } from './coin-math';
import { CoinPrices, useVenueTickerStates, VenueChartScope } from './coin-prices';
import { Empty, Problem } from './parts';
import { QuotePicker } from './QuotePicker';
import { useTickerStates } from './use-ticker-states';
import { CoinHead, PriceCard } from './PriceCard';
import { YourPosition } from './YourCoin';
import { CoinDesk, DeskWaiting } from './CoinDesk';

const ASSET = /^k?[A-Z0-9]{1,12}$/;

export default function CoinScreen({ params }: ScreenProps) {
  const typed = (params.asset ?? '').trim().toUpperCase();
  const catalogue = useMarketCatalogue();
  const markets = everyMarket(catalogue);
  const asset = (markets.status === 'ready' && markets.data.find((m) => m.base.toUpperCase() === typed)?.base) || typed;
  const portfolio = usePortfolio();
  const wide = useAppProduct() === 'desktop';
  const copy = coinCopy.useCopy();
  const name = coinName(asset, copy);

  const listed = markets.status === 'ready' && markets.data.some((m) => m.base === asset || m.quote === asset);
  const held = portfolio.status === 'ready' && portfolio.data.holdings.some((h) => h.asset === asset);
  const settled = markets.status === 'ready' || markets.status === 'empty';
  const unknown = !ASSET.test(asset) || (settled && !listed && portfolio.status !== 'loading' && !held);
  useWhenSet(unknown ? '/trade' : null, (to) => navigate(to, true));

  if (unknown) return null;
  if (wide && (markets.status === 'error' || markets.status === 'refused'))
    return (
      <Room asset={asset} wide>
        <DeskWaiting asset={asset} name={name}>
          <MarketsProblem markets={markets} />
        </DeskWaiting>
      </Room>
    );
  if (wide && (!settled || (markets.status === 'empty' && portfolio.status === 'loading')))
    return (
      <div aria-busy="true" data-testid="coin-loading">
        <Room asset={asset} wide>
          <DeskWaiting asset={asset} name={name} />
        </Room>
      </div>
    );
  if (markets.status === 'error' || markets.status === 'refused')
    return (
      <Room asset={asset}>
        <Col span={8}>
          <section className="app-panel app-heropanel app-heropanel--open" data-testid="coin-markets-failed">
            <div className="app-balance">
              <HeadOnly asset={asset} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <MarketsProblem markets={markets} />
            </div>
          </section>
        </Col>
      </Room>
    );
  if (!settled || (markets.status === 'empty' && portfolio.status === 'loading')) return <PageSkeleton asset={asset} />;
  return (
    <Room asset={asset} wide={wide}>
      <CoinPrices venue={catalogue.source === 'venue' ? catalogue.tickers : null}>
        <CoinPage key={asset} asset={asset} catalogue={catalogue} portfolio={portfolio} />
      </CoinPrices>
    </Room>
  );
}

function Room({ asset, wide = false, children }: { asset: string; wide?: boolean; children: ReactNode }) {
  const copy = coinCopy.useCopy();
  const name = coinName(asset, copy) ?? asset;
  return (
    <div data-testid="if-coin">
      <BackBesideSearch />
      <AppScope label={copy.t('{name} price', { name })}>{wide ? children : <Grid>{children}</Grid>}</AppScope>
    </div>
  );
}

function HeadOnly({ asset }: { asset: string }) {
  const copy = coinCopy.useCopy();
  return <CoinHead asset={asset} name={coinName(asset, copy)} market={null} />;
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
        <Col span={8}>
          <section className="app-panel app-heropanel app-heropanel--open" data-region="chart">
            <div className="app-balance">
              <HeadOnly asset={asset} />
              <Skel rows={1} label={t('Last trade price')} />
            </div>
            <div className="app-chartwrap">
              <Skel rows={3} label={t('Loading the chart')} />
            </div>
          </section>
        </Col>
      </Room>
    </div>
  );
}

function CoinPage({
  asset,
  catalogue,
  portfolio,
}: {
  asset: string;
  catalogue: ReturnType<typeof useMarketCatalogue>;
  portfolio: Loadable<PortfolioSummary>;
}) {
  const copy = coinCopy.useCopy();
  const { t } = copy;
  const name = coinName(asset, copy);
  const account = useCoinAccount(asset);
  const [details, setDetails] = useState(() => new URLSearchParams(window.location.search).get('open') === 'repeat-buy');
  const wide = useAppProduct() === 'desktop';

  const spot = useMemo(() => (catalogue.markets.status === 'ready' ? catalogue.markets.data : []), [catalogue.markets]);
  const perpetuals = useMemo(() => (catalogue.perpetuals.status === 'ready' ? catalogue.perpetuals.data : []), [catalogue.perpetuals]);
  const venue = catalogue.source === 'venue';
  const stable = PAR_ASSETS.has(asset);
  const coin = useMemo(() => coinMarkets(asset, stable, spot, perpetuals), [asset, stable, spot, perpetuals]);
  const quotes = coin.spot.map((m) => m.quote);
  const [chosen, setChosen] = useState(() => new URLSearchParams(window.location.search).get('quote'));
  const symbols = [...coin.spot, ...(coin.perpetual ? [coin.perpetual] : [])].map((m) => m.symbol);
  const venueStates = useVenueTickerStates(symbols);
  const ownStates: Readonly<Record<string, Loadable<TickerRow>>> = useTickerStates(venueStates ? [] : symbols);
  const { market, priced, quote } = pickMarket(coin, venueStates ?? ownStates, chosen);
  const perpetual = market !== null && market === coin.perpetual;
  const deskHref = market
    ? perpetual
      ? isHiddenPath('/trade/futures')
        ? null
        : `/trade/futures/${encodeURIComponent(market.symbol)}`
      : `/trade/spot/${normalizePair(market.symbol)}`
    : null;

  const holding = holdingOf(portfolio, asset);
  const ledgerHolds = holding !== null && holding !== 'unknown' && (dec(holding.total) ?? 0n) > 0n ? holding : null;
  const marketState = market ? (venueStates ?? ownStates)[market.symbol] : undefined;
  const dollarPrice =
    market && !perpetual && PAR_ASSETS.has(market.quote) && marketState?.status === 'ready' ? (marketState.data.last ?? null) : null;
  const holds = heldEverywhere(asset, ledgerHolds, account?.status === 'ready' ? account.data.held : null, dollarPrice);
  const perpSet = useMemo(() => new Set(perpetuals.map((m) => m.symbol)), [perpetuals]);
  const allMarkets = useMemo(() => [...spot, ...perpetuals], [spot, perpetuals]);

  const keys = market ? (
    <>
      {perpetual || (venue && (market.quote !== 'USDC' || market.limitOnly)) || isHiddenPath('/trade/buy') ? null : (
        <Key variant={wide ? 'grey' : 'lime'} href={`/trade/buy?asset=${encodeURIComponent(asset)}`} data-testid="buy-button">
          <Icon name="trade" small />
          {t('Buy or sell')}
        </Key>
      )}
      {deskHref && !isHiddenPath(deskHref) ? (
        <Key variant="grey" href={deskHref} data-testid="trade-button">
          <Icon name="desk" small />
          {t('Trade on the desk')}
        </Key>
      ) : null}
    </>
  ) : null;
  const marketWords = market ? (
    <span data-testid="pair">
      {t(perpetual ? '{market}, perpetual' : '{market}, spot', {
        market: marketName(perpetual ? market.symbol : `${market.base}/${market.quote}`),
      })}
    </span>
  ) : null;

  const detailsSheet = details ? (
    <CoinDetails
      asset={asset}
      name={name ?? asset}
      symbol={market?.symbol ?? null}
      portfolio={portfolio}
      quotePicker={!perpetual && priced.length > 1 && quote ? <QuotePicker quotes={priced} quote={quote} onQuote={setChosen} /> : null}
      onClose={() => setDetails(false)}
    />
  ) : null;

  if (wide)
    return (
      <CoinDesk
        asset={asset}
        name={name}
        stable={stable}
        market={market}
        perpetual={perpetual}
        quote={quote}
        quotes={priced}
        onQuote={setChosen}
        marketWords={marketWords}
        keys={keys}
        account={account}
        holds={holds}
        onLedger={ledgerHolds !== null}
        holdsRead={
          portfolio.status === 'loading' ? 'reading' : portfolio.status === 'ready' || portfolio.status === 'empty' ? 'known' : 'unread'
        }
        perpSymbol={coin.perpetual?.symbol ?? null}
        tickers={catalogue.tickers}
        states={venueStates ?? ownStates}
        markets={allMarkets}
        venue={venue}
        onDetails={() => setDetails(true)}
        details={detailsSheet}
      />
    );

  return (
    <>
      <Col span={8} stack="col">
        {stable ? (
          <DollarCard asset={asset} name={name} />
        ) : market ? (
          <ChartScope venue={venue} asset={asset} name={name}>
            <PriceCard
              key={market.symbol}
              asset={asset}
              name={name}
              market={marketWords}
              symbol={market.symbol}
              quote={perpetual ? market.quote : (quote ?? market.quote)}
              tickSize={market.tickSize}
              perpetual={perpetual}
              keys={keys}
            />
          </ChartScope>
        ) : (
          <section data-testid="coin-nomarket" className="app-panel app-heropanel">
            <div className="app-balance">
              <CoinHead asset={asset} name={name} market={null} />
            </div>
            {!stable && !priced.length && quotes.length > 1 && quote ? (
              <div className="app-panel__tools" style={{ gridColumn: '1 / -1' }}>
                <QuotePicker quotes={quotes} quote={quote} onQuote={setChosen} />
              </div>
            ) : null}
            <div style={{ gridColumn: '1 / -1' }}>
              <Empty
                name={
                  quote && quotes.length > 1 ? t('No pair market title', { pair: `${asset}/${quote}` }) : t('No market title', { asset })
                }
                sub={t('No market body')}
                action={{ label: t('Go to Markets'), href: '/trade' }}
              />
            </div>
          </section>
        )}
        {account ? <CoinActivity asset={asset} name={name ?? asset} account={account} own={!venue} /> : null}
      </Col>
      <div className="app-c4 app-stack app-stack--col coin-side">
        {account ? <YourPosition asset={asset} account={account} holding={holds} /> : null}
        <AboutSection asset={asset} name={name ?? asset} onDetails={() => setDetails(true)} />
        {!account && venue && market ? (
          <Suspense fallback={<Skel rows={4} label={t('Reading the markets')} />}>
            <VisitorCoinFacts market={market} />
          </Suspense>
        ) : null}
        <AlsoMoving asset={asset} markets={allMarkets} perpetuals={perpSet} tickers={catalogue.tickers} venue={venue} />
      </div>
      {detailsSheet}
    </>
  );
}

function ChartScope({ venue, asset, name, children }: { venue: boolean; asset: string; name: string | null; children: ReactNode }) {
  return venue ? (
    <VenueChartScope head={<CoinHead asset={asset} name={name} market={null} />}>{children}</VenueChartScope>
  ) : (
    <>{children}</>
  );
}

function DollarCard({ asset, name }: { asset: string; name: string | null }) {
  const { t } = coinCopy.useCopy();
  return (
    <section className="app-panel app-heropanel" aria-label={t('{name} price', { name: name ?? asset })}>
      <div className="app-balance">
        <CoinHead asset={asset} name={name} market={null} />
        <p className="app-hero app-num" data-testid="dollar-price">
          <span>{t('Dollar price')}</span> <span className="app-label app-t2">{t('Counted at 1 USD')}</span>
        </p>
      </div>
    </section>
  );
}
