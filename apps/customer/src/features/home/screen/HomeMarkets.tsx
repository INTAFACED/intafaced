import { OffReference } from '../../../shared/OffReference';
import { drawsSpark, MarketSpark } from '../../../shared/MarketSpark';
import { useState } from 'react';
import { ChipGroup, Coin, Note, Row, Rows, Skel, useAppProduct } from '@intafaced/ui/app';
import { assetName, homeCopy } from './copy';
import { commandCopy } from './command-copy';
import {
  coinHref,
  isHiddenPath,
  marketName,
  marketVenue,
  num,
  sharedNames,
  useSparklines,
  useVenueSparklines,
  venueNote,
  type Loadable,
  type TickerRow,
} from './deps';
import { useLaunchVenue } from './HomeStanding';
import type { Listing, Moving } from './select';
import { AppState, HomePanel, moveText, trendOf } from './app-parts';

type Tickers = Loadable<Record<string, TickerRow>>;
type View = keyof Moving;
const ROWS = 5;
const MARKETS = '/trade';
const NONE: readonly string[] = [];

const symbolText = (item: Listing) => marketName(item.perp ? item.symbol : item.symbol.replace('-', '/'));

export function HomeMarkets({
  source,
  moving,
  signedIn = true,
  tall,
  tickers,
  loading,
  broken,
  retry,
}: {
  source: 'venue' | 'own';
  moving: Moving;
  /** A visitor's coin opens its public page, never the trading desk. */
  signedIn?: boolean;
  tall: boolean;
  tickers: Tickers;
  loading: boolean;
  broken: boolean;
  retry?: () => void;
}) {
  const { t } = commandCopy.useCopy();
  const home = homeCopy.useCopy();
  const [chosen, setChosen] = useState<View | null>(null);
  const desktop = useAppProduct() === 'desktop';
  const view: View = chosen ?? (moving.gainers.length > 0 && !(desktop && tall) ? 'gainers' : 'volume');
  const rows = moving[view].slice(0, tall && desktop ? ROWS + 3 : ROWS);
  const main = useLaunchVenue()?.venue.displayName ?? '';
  const shared = sharedNames(rows.map((item) => item.symbol));
  const symbols = rows.map((item) => item.symbol);
  const own = useSparklines(source === 'own' ? symbols : NONE);
  const venue = useVenueSparklines(source === 'venue' ? symbols : NONE);
  const points = own.status === 'ready' ? own.data : {};
  return (
    <HomePanel
      id="home-markets-title"
      testId="hp-markets"
      title={t('What’s moving')}
      count={t('24 h')}
      action={
        isHiddenPath(MARKETS) ? undefined : (
          <a className="app-link" href={MARKETS}>
            {t('All markets')}
          </a>
        )
      }
    >
      <div className="app-panel__tools">
        <ChipGroup
          label={t('Markets view')}
          options={[
            { id: 'gainers' as const, label: t('Gainers') },
            { id: 'losers' as const, label: t('Losers') },
            { id: 'volume' as const, label: t('Volume') },
          ]}
          chosen={view}
          onChoose={setChosen}
        />
      </div>
      {broken ? (
        <AppState kind="error" title={t('Markets down')} onRetry={retry ?? (() => location.reload())} retryLabel={t('Try again')} />
      ) : loading ? (
        <Skel rows={ROWS} label={t('What’s moving')} />
      ) : rows.length === 0 ? (
        <Note name={view === 'gainers' ? t('No gainers') : view === 'losers' ? t('No losers') : t('No markets yet')} />
      ) : (
        <Rows label={t('What’s moving')}>
          {rows.map((item) => {
            const ticker = tickers.status === 'ready' ? tickers.data[item.symbol] : undefined;
            const trend = trendOf(ticker?.changePct24h);
            const venueRow = venue.status === 'ready' ? venue.data[item.symbol] : undefined;
            const line = source === 'venue' ? venueRow?.closes : points[item.symbol];
            return (
              <li key={item.symbol} data-market={item.symbol}>
                <Row
                  href={
                    item.perp && (signedIn || marketVenue(item.symbol) !== null)
                      ? `/trade/futures/${encodeURIComponent(item.symbol)}`
                      : coinHref(item.base)
                  }
                  lead={<Coin asset={item.base} />}
                  name={symbolText(item)}
                  sub={`${venueNote(item.symbol, shared, main)}${assetName(marketName(item.base), home) ?? (item.perp ? t('Perpetual') : t('Spot'))}`}
                  trailing={
                    drawsSpark(line) ? (
                      <span role="img" aria-label={t('{asset}, last day', { asset: marketName(item.base) })}>
                        <MarketSpark opening={venueRow?.opening} times={venueRow?.times} points={line} trend={trend} />
                      </span>
                    ) : undefined
                  }
                  value={
                    <>
                      <span data-testid="home-market-price">{num.price(ticker?.last)}</span> <OffReference off={ticker?.offReference} />
                    </>
                  }
                  note={moveText(ticker?.changePct24h) ?? '—'}
                  noteTrend={trend}
                />
              </li>
            );
          })}
        </Rows>
      )}
    </HomePanel>
  );
}
