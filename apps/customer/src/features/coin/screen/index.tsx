// volt-room: /coin/:asset
import { useMemo, useState } from 'react';
import { useWhenSet } from '../../../shared/outside';
import { MonitorTemplate, RoomBar, Skeleton } from '@intafaced/ui/lit/templates';
import type { RoomState } from '@intafaced/ui/lit/templates';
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
  KitState,
  LinkButton,
  navigate,
  PAR_ASSETS,
  refusalCopy,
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
import { QuotePicker } from './QuotePicker';
import { useTickerStates } from './use-ticker-states';
import { KeyStats, holdingOf } from './KeyStats';
import { PriceCard } from './PriceCard';
import { RecentActivity } from './RecentActivity';
import { YourCoin } from './YourCoin';
import { RecurringBuyButton } from '../../../screens/trade/copybots/RecurringBuy';
import './coin-room.css';

const ASSET = /^[A-Z0-9]{2,12}$/;
const READY: RoomState = { kind: 'ready' };

/**
 * Coin page (UI-SPEC 5.5), `/coin/:asset`, on the kit's monitor template: the coin bar (the room's own bar), price and
 * chart with range pills, the Simple Buy card (Pro: a "Trade" button to the desk), key stats, what you hold, About, and
 * your recent trades in this coin.
 */
export default function CoinScreen({ params }: ScreenProps) {
  const asset = (params.asset ?? '').trim().toUpperCase();
  // The one market catalogue (intafaced issue 13383): with the venue door on, the venue's spot markets and perpetuals at
  // the venue's own prices, as Markets and the desk list them; with it off, our own book's markets, as before.
  const catalogue = useMarketCatalogue();
  const markets = everyMarket(catalogue);
  const portfolio = usePortfolio();

  const listed = markets.status === 'ready' && markets.data.some((m) => m.base === asset || m.quote === asset);
  const held = portfolio.status === 'ready' && portfolio.data.holdings.some((h) => h.asset === asset);
  const settled = markets.status === 'ready' || markets.status === 'empty';
  // Unknown asset in the address: back to the markets list (UI-SPEC 5.5). A coin the person holds is known even with no
  // market, so the portfolio is waited for first.
  const unknown = !ASSET.test(asset) || (settled && !listed && portfolio.status !== 'loading' && !held);
  useWhenSet(unknown ? '/trade' : null, (to) => navigate(to, true));

  if (unknown) return null;
  if (markets.status === 'error' || markets.status === 'refused')
    return (
      <Frame asset={asset}>
        <section data-testid="coin-problem">
          <MarketsProblem markets={markets} />
        </section>
      </Frame>
    );
  if (!settled || (markets.status === 'empty' && portfolio.status === 'loading')) return <PageSkeleton asset={asset} />;
  return (
    <div data-testid="if-coin" className="coin-room" data-lit-empty="inline">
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
    </div>
  );
}

/** The room with only its title and one part: the markets could not be read. */
function Frame({ asset, children }: { asset: string; children: React.ReactNode }) {
  const copy = coinCopy.useCopy();
  const name = coinName(asset, copy) ?? asset;
  return (
    <div data-testid="if-coin" className="coin-room" data-lit-empty="inline">
      <MonitorTemplate title={copy.t('{name} price', { name })} state={READY} figures={[]} chart={children} />
    </div>
  );
}

function MarketsProblem({ markets }: { markets: Loadable<MarketRow[]> }) {
  const { t } = coinCopy.useCopy();
  if (markets.status === 'error')
    return <KitState kind="error" title={t('Couldn’t load the price')} onRetry={markets.retry} retryLabel={t('Try again')} />;
  if (markets.status === 'refused') {
    const words = refusalCopy(markets.code);
    return <KitState kind="refused" title={words.title} body={words.body} code={words.reference} action={words.action} />;
  }
  return null;
}

/** The page's final shape while the markets load: the bar, the title, and the template's own placeholders. */
function PageSkeleton({ asset }: { asset: string }) {
  const copy = coinCopy.useCopy();
  const name = coinName(asset, copy) ?? asset;
  return (
    <div aria-busy="true" data-testid="coin-loading">
      <div data-testid="if-coin" className="coin-room" data-lit-empty="inline">
        <MonitorTemplate
          title={copy.t('{name} price', { name })}
          bar={
            <RoomBar marks={{ 'data-testid': 'coin-bar' }}>
              <Skeleton shape="text" count={1} />
            </RoomBar>
          }
          state={{ kind: 'loading' }}
          figures={[]}
          chart={null}
          panels={null}
          related={null}
        />
      </div>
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
  /** True while the venue door is on here: its prices, its candles, and its desks for a Trade button. */
  venue: boolean;
  portfolio: Loadable<PortfolioSummary>;
}) {
  const copy = coinCopy.useCopy();
  const { t } = copy;
  const { layoutMode } = usePreferences();
  const { userId } = useSession();
  const favorites = useFavorites(userId);
  const name = coinName(asset, copy);

  // The coin's markets: a coin that is a dollar itself (USDT, USDC) has none; other coins price against USDT, then USDC,
  // and where the venue lists no spot market for the coin that can be priced, on its perpetual (intafaced issue 13383).
  const stable = PAR_ASSETS.has(asset);
  const coin = useMemo(() => coinMarkets(asset, stable, spot, perpetuals), [asset, stable, spot, perpetuals]);
  const quotes = coin.spot.map((m) => m.quote);
  const [chosen, setChosen] = useState<string | null>(null);
  // Which of the coin's markets can be priced: a listed market with no open book answers "no market" on its ticker, and
  // the venue's read lists no price for it. The page prices against the first quote that can be; with none, on the
  // perpetual; with neither, it keeps the "no market" card and still offers the quotes.
  const symbols = [...coin.spot, ...(coin.perpetual ? [coin.perpetual] : [])].map((m) => m.symbol);
  const venueStates = useVenueTickerStates(symbols);
  const ownStates: Readonly<Record<string, Loadable<TickerRow>>> = useTickerStates(venueStates ? [] : symbols);
  const { market, priced, quote } = pickMarket(coin, venueStates ?? ownStates, chosen);
  const perpetual = market !== null && market === coin.perpetual;
  const pair = market ? (perpetual ? market.symbol : `${market.base}/${market.quote}`) : null;
  const tradeHref = market
    ? perpetual
      ? isHiddenPath('/trade/futures')
        ? null
        : `/trade/futures/${encodeURIComponent(market.symbol)}`
      : coinHref(asset, 'pro', market.symbol)
    : null;
  // Simple shows the Buy card on our own book's spot market; a perpetual, or any market while the venue door is on, is
  // traded on its desk, so the page offers the Trade button there in both modes.
  const buyCard = market !== null && layoutMode !== 'pro' && !perpetual && !venue;

  const holding = holdingOf(portfolio, asset);
  const holds = holding !== null && holding !== 'unknown' && (dec(holding.total) ?? 0n) > 0n ? holding : null;
  const hasAbout = aboutFor(asset) !== null;

  return (
    <MonitorTemplate
      title={t('{name} price', { name: name ?? asset })}
      mode={layoutMode === 'pro' ? 'pro' : 'simple'}
      bar={
        <CoinBar
          asset={asset}
          name={name}
          hasAbout={hasAbout}
          star={market ? { on: favorites.isFavorite(market.symbol), toggle: () => favorites.toggle(market.symbol) } : null}
        />
      }
      roomAction={
        pair ? (
          <span className="lt-hint" data-testid="pair">
            {pair}
          </span>
        ) : undefined
      }
      state={READY}
      figures={[]}
      chart={
        stable ? (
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
            />
          </ChartScope>
        ) : (
          <section data-testid="coin-nomarket" className="lt-stack">
            {!stable && !priced.length && quotes.length > 1 && quote ? (
              <QuotePicker quotes={quotes} quote={quote} onQuote={setChosen} />
            ) : null}
            <KitState
              kind="empty"
              title={
                quote && quotes.length > 1 ? t('No pair market title', { pair: `${asset}/${quote}` }) : t('No market title', { asset })
              }
              body={t('No market body')}
              action={{ label: t('Go to Markets'), href: '/trade' }}
            />
          </section>
        )
      }
      panels={
        <div className="lt-stack">
          {holds ? <YourCoin asset={asset} holding={holds} /> : null}
          <AboutSection asset={asset} name={name ?? asset} />
          <RecentActivity asset={asset} />
        </div>
      }
      related={
        <div className="lt-stack">
          {buyCard ? <BuyCard key={asset} initialAsset={asset} compact lockAsset /> : null}
          {market && !buyCard && tradeHref && pair ? (
            <LinkButton href={tradeHref} tone="primary" data-testid="trade-button">
              {t('Trade {pair}', { pair })}
            </LinkButton>
          ) : null}
          {/* A recurring buy of a basket, this coin first, on the person's own venue account (J-copy-bots-otc-16). */}
          {!stable ? <RecurringBuyButton asset={asset} /> : null}
          {market || !holds ? (
            <KeyStats asset={asset} symbol={market?.symbol ?? null} tickSize={market?.tickSize ?? null} portfolio={portfolio} />
          ) : null}
        </div>
      }
    />
  );
}

/** The price card's chart reads the venue's candles while the venue door is on, our own book's otherwise. */
function ChartScope({ venue, children }: { venue: boolean; children: React.ReactNode }) {
  return venue ? <VenueChartScope>{children}</VenueChartScope> : <>{children}</>;
}

/** USDT and USDC: counted at one dollar, with no chart, no range pills and no buy card (UI-SPEC 5.5). */
function DollarCard({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  return (
    <section aria-label={t('{name} price', { name: asset })}>
      <p className="lt-figure" data-testid="dollar-price">
        <span>{t('Dollar price')}</span> <span className="lt-hint">{t('Counted at 1 USD')}</span>
      </p>
    </section>
  );
}
