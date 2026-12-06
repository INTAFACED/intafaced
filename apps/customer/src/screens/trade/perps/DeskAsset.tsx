import { useMemo, useState } from 'react';
import { localeDateTime } from '@intafaced/i18n/display';
import { useWhenSet } from '../../../shared/outside';
import { Button } from '@intafaced/ui/lit';
import {
  direction,
  fmtAmount,
  fmtPct,
  fmtPrice,
  fmtUsd,
  UNKNOWN,
  useVenueDays,
  useVenueTickers,
  useVenueYear,
  venuePrices,
} from '../../../data';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { TestMark, VENUE_POLL_MS, useVenueApi } from '../../../features/trade/venue/VenueKit';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { assetName, marketsCopy } from '../markets/copy';
import { assetCopy } from './asset-copy';
import { useCoinFacts } from './coin-facts-source';
import { averageSwing, averageVolume, largestMoves, missingOf, rangeOf, spanOf, type Missing, type PriceRange } from './asset-figures';
import { DeskIcon } from './desk-icons';
import { hourlyFunding } from './markets-logic';
import { stepAt } from './price-step';
import { useDeskPlace } from './places';
import { WhosTrading } from './WhosTrading';
import './redesign-panels.css';
import './scanner.css';

const TABS = ['Summary', 'Volatility', 'Contract', 'Whos trading'] as const;
type Tab = (typeof TABS)[number];

/**
 * The market the scanner's panels are on (the redesign's asset panel): its price and change, the venue's best bid and ask
 * under them (the same read as the ticket's), keys that bring the order
 * ticket up on a side, its 24-hour and 52-week ranges and its volume; then how much it moves, its contract, and who is
 * trading it (WhosTrading.tsx), the tab `/trade/analytics/:pair` opens for a perpetual (places.ts).
 */
export function DeskAsset({ test, market, toTicket }: { test: boolean; market: VenueMarket; toTicket: ChartLayers['toTicket'] }) {
  const { t } = assetCopy.useCopy();
  const names = marketsCopy.useCopy();
  const whos = useDeskPlace() === 'whos-trading';
  const [tab, setTab] = useState<Tab>(whos ? 'Whos trading' : 'Summary');
  useWhenSet<Tab>(whos ? 'Whos trading' : null, setTab);
  const { symbol } = market;
  const read = useVenueTickers();
  const tickers = useMemo(() => venuePrices(read), [read]);
  const ticker = tickers.status === 'ready' ? tickers.data[symbol] : undefined;
  const venue = useVenueApi();
  const best = useVenueRead((signal) => venue.bestPrices(symbol, signal), `best:${symbol}`, VENUE_POLL_MS);
  const quote = best.failure ? null : (best.data?.value ?? null);
  const days = useVenueDays([symbol]);
  const day = days.status === 'ready' ? days.data[symbol] : undefined;
  const yearRead = useVenueYear(symbol);
  const year = yearRead.status === 'ready' ? yearRead.data : [];
  const mark = market.mark.known ? market.mark.value : null;
  const price = (value: string | null) => fmtPrice(value, market.tickSize);
  const inBaseAsset = (value: string | null | undefined) =>
    value ? t('In base', { amount: fmtAmount(value, { compact: true, places: 2 }), base: market.baseAsset }) : UNKNOWN;
  const step = stepAt(market.tickSize, market.priceSignificantFigures, mark);
  const change = ticker?.changePct24h ?? null;
  const span = spanOf(year);
  const moves = largestMoves(year);
  const funding = hourlyFunding(market);
  return (
    <div className="rd pd-own">
      <div className="scan-body">
        <h2 className="scan-name">
          {assetName(market.baseAsset, names) ?? market.baseAsset} <TestMark test={test} />
        </h2>
        <div className="scan-price lt-num">{price(mark)}</div>
        <div className="scan-change lt-num" data-sign={direction(change) ?? undefined}>
          {change === null ? (
            t(`Change ${missingOf(tickers.status)}`)
          ) : (
            <>
              <DeskIcon name="triangle" />
              <span>{ticker?.change24h ? `${price(ticker.change24h)} (${fmtPct(change)})` : fmtPct(change)}</span>
            </>
          )}
        </div>
        <div className="scan-quote lt-num" data-testid="perps-asset-quote">
          {t('Bid and ask', { bid: price(quote?.bid ?? null), ask: price(quote?.ask ?? null) })}
        </div>
        <div className="scan-trade-row">
          <Button
            tone="bare"
            className="scan-trade-btn scan-trade-buy"
            aria-label={t('Ticket long', { symbol })}
            onClick={() => toTicket('buy')}
          >
            {t('Long')}
          </Button>
          <Button
            tone="bare"
            className="scan-trade-btn scan-trade-short"
            aria-label={t('Ticket short', { symbol })}
            onClick={() => toTicket('sell')}
          >
            {t('Short')}
          </Button>
        </div>
        <div className="scan-tabs" role="group" aria-label={t('Asset detail', { symbol })}>
          {TABS.map((one) => (
            <Button
              key={one}
              tone="bare"
              className={one === tab ? 'scan-tab is-active' : 'scan-tab'}
              aria-pressed={one === tab}
              onClick={() => setTab(one)}
            >
              {t(one)}
            </Button>
          ))}
        </div>
        {tab === 'Summary' ? (
          <>
            <Range
              title={t('Day')}
              range={rangeOf(day?.low ?? null, day?.high ?? null, mark)}
              missing={missingOf(days.status)}
              price={price}
            />
            <Range title={t('Year')} range={rangeOf(span.low, span.high, mark)} missing={missingOf(yearRead.status)} price={price} year />
            <div className="scan-divider" />
            <Figures
              title={t('Volume')}
              rows={[
                [t('Volume day'), inBaseAsset(ticker?.baseVolume24h)],
                [t('Volume month'), inBaseAsset(averageVolume(year, 30))],
                [t('Volume week'), inBaseAsset(averageVolume(year, 7))],
                [t('Open interest'), inBaseAsset(market.openInterest?.known ? market.openInterest.value.size : null)],
              ]}
            />
            <div className="scan-divider" />
            <CoinAbout asset={market.baseAsset} />
          </>
        ) : tab === 'Volatility' ? (
          <>
            <Figures
              title={t('Daily swing')}
              rows={(
                [
                  ['Week', 7],
                  ['Month', 30],
                  ['Quarter', 90],
                ] as const
              ).map(([word, n]) => [t(word), fmtPct(averageSwing(year, n), { signed: false })])}
            />
            <div className="scan-divider" />
            <Figures
              title={t('Largest day')}
              rows={[
                [t('Rise'), fmtPct(moves.rise)],
                [t('Fall'), fmtPct(moves.fall)],
              ]}
            />
          </>
        ) : tab === 'Whos trading' ? (
          <WhosTrading market={market} />
        ) : (
          <Figures
            title={t('Contract')}
            rows={[
              [t('Funding'), fmtPct(funding, { places: 4 })],
              [
                t('Most leverage'),
                market.maxLeverageBps === null ? UNKNOWN : t('Times', { n: fmtAmount(String(market.maxLeverageBps / 10_000)) }),
              ],
              [t('Tick size'), step === null ? UNKNOWN : fmtAmount(step)],
              [t('Lot size'), fmtAmount(market.lotSize)],
              [t('Least order'), market.minOrderNotional ? `${fmtAmount(market.minOrderNotional)} ${market.quoteAsset}` : UNKNOWN],
            ]}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The coin itself, from a public coin-data source svc-trade reads: its market cap, circulating, total
 * and maximum supply and a short description, with the source named and when it was read. A coin the source doesn't
 * know says so; a figure it doesn't publish shows a dash.
 */
function CoinAbout({ asset }: { asset: string }) {
  const { t } = assetCopy.useCopy();
  const read = useCoinFacts(asset);
  const supply = (value: string | null) =>
    value === null ? UNKNOWN : t('In base', { amount: fmtAmount(value, { compact: true, places: 2 }), base: asset });
  return (
    <section className="scan-section" data-testid="perps-asset-about">
      <h3 className="scan-section-head">{t('About coin', { asset })}</h3>
      {read.status !== 'ready' ? (
        <p className="scan-about-note">{t(`Facts ${missingOf(read.status)}`)}</p>
      ) : read.data.status === 'unknown' ? (
        <p className="scan-about-note">{t('Facts unknown', { source: read.data.source.name })}</p>
      ) : (
        <>
          <Figures
            title={t('Supply')}
            rows={[
              [t('Market cap'), read.data.marketCapUsd === null ? UNKNOWN : fmtUsd(read.data.marketCapUsd, { compact: true })],
              [t('Circulating'), supply(read.data.circulatingSupply)],
              [t('Total supply'), supply(read.data.totalSupply)],
              [t('Max supply'), read.data.maxSupply === null ? t('No max') : supply(read.data.maxSupply)],
            ]}
          />
          {read.data.description === null ? null : (
            <p className="scan-about-note" data-testid="perps-asset-description">
              {read.data.description}
            </p>
          )}
        </>
      )}
      {read.status === 'ready' ? (
        <p className="scan-about-note" data-testid="perps-asset-source">
          <a href={read.data.source.url} target="_blank" rel="noopener noreferrer">
            {t('From source', { source: read.data.source.name })}
          </a>{' '}
          {t('Read at', { at: localeDateTime(read.data.source.readAt) })}
        </p>
      ) : null}
    </section>
  );
}

/** A price range as a bar with the price now marked on it, its lowest and highest under it. */
function Range({
  title,
  range,
  missing,
  price,
  year = false,
}: {
  title: string;
  range: PriceRange | null;
  /** Why the range is missing when it is: a read still out or failed is never called a range the venue doesn't publish. */
  missing: Missing;
  price: (value: string) => string;
  year?: boolean;
}) {
  const { t } = assetCopy.useCopy();
  return (
    <section className={year ? 'scan-section scan-section--52w' : 'scan-section'}>
      <h3 className="scan-section-head">{title}</h3>
      {range === null ? (
        <p className="pds-note">{t(`Range ${missing}`)}</p>
      ) : (
        <>
          <div className="range-bar">
            {range.at === null ? null : <span className="range-marker" style={{ insetInlineStart: `${range.at}%` }} />}
          </div>
          <div className="range-labels lt-num">
            <span>
              <span className="range-k">{t('Low')}</span> {price(range.low)}
            </span>
            <span>
              {price(range.high)} <span className="range-k">{t('High')}</span>
            </span>
          </div>
        </>
      )}
    </section>
  );
}

function Figures({ title, rows }: { title: string; rows: readonly (readonly [string, string])[] }) {
  return (
    <section className="scan-volume">
      <h3 className="scan-section-head">{title}</h3>
      <dl className="volume-grid">
        {rows.map(([label, value]) => (
          <div key={label} className="vol-pair">
            <dt className="vol-label">{label}</dt>
            <dd className="vol-value lt-num">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
