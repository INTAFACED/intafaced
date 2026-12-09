import { useMemo, useState, type CSSProperties } from 'react';
import { useWhenSet } from '../../../../shared/outside';
import { Button, InfoTip } from '@intafaced/ui/lit';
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
} from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { TestMark, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { assetName, marketsCopy } from '../markets/copy';
import { assetCopy } from './asset-copy';
import { averageSwing, averageVolume, largestMoves, missingOf, rangeOf, spanOf, type Missing, type PriceRange } from './asset-figures';
import { DeskIcon } from './desk-icons';
import { hourlyFunding } from './markets-logic';
import { stepAt } from './price-step';
import { useDeskPlace } from './places';
import { WhosTrading } from './WhosTrading';
import { TRADE_COIN_FACTS } from '@intafaced/contracts/trade-coin-facts-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { TRADE_OPTIONS_DAY_VOLUME } from '@intafaced/contracts/trade-options-volume-procedures';
import { formatDateTime } from '@intafaced/i18n';
import { useApi } from '../../../session';
import { useResource } from '../../../../shared/resource';
import './redesign-panels.css';
import './scanner.css';

const TABS = ['Summary', 'Volatility', 'Fundamentals', 'Contract', 'Whos trading'] as const;
type Tab = (typeof TABS)[number];
/** A spot pair's tabs: it has no contract (funding, leverage), so no Contract tab. */
const SPOT_TABS: readonly Tab[] = TABS.filter((one) => one !== 'Contract');

/**
 * The market the scanner's panels are on (the redesign's asset panel): its price and change, the venue's best bid and ask
 * under them (the same read as the ticket's), keys that bring the order
 * ticket up on a side, its 24-hour and 52-week ranges and its volume; then how much it moves, its contract, and who is
 * trading it (WhosTrading.tsx); its Fundamentals are the coin's market cap, supply and description from a public coin-data
 * source the panel names (svc-trade `facts.coin`). The tab `/trade/analytics/:pair` opens (places.ts). On a spot desk the
 * keys read Buy and Sell, and a spot pair has no contract: no Contract tab, no open interest (issue 14329).
 */
export function DeskAsset({ test, market, toTicket }: { test: boolean; market: VenueMarket; toTicket: ChartLayers['toTicket'] }) {
  const { t } = assetCopy.useCopy();
  const names = marketsCopy.useCopy();
  const spot = market.kind === 'spot';
  const tabs = spot ? SPOT_TABS : TABS;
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
  const optionsToday = useOptionsToday(market.baseAsset);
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
            aria-label={t(spot ? 'Ticket buy' : 'Ticket long', { symbol })}
            onClick={() => toTicket('buy')}
          >
            {t(spot ? 'Buy' : 'Long')}
          </Button>
          <Button
            tone="bare"
            className="scan-trade-btn scan-trade-short"
            aria-label={t(spot ? 'Ticket sell' : 'Ticket short', { symbol })}
            onClick={() => toTicket('sell')}
          >
            {t(spot ? 'Sell' : 'Short')}
          </Button>
        </div>
        <div className="scan-tabs lt-scroll-row" role="group" aria-label={t('Asset detail', { symbol })}>
          {tabs.map((one) => (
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
                ...(spot
                  ? []
                  : [[t('Open interest'), inBaseAsset(market.openInterest?.known ? market.openInterest.value.size : null)] as const]),
                [t('Options today'), optionsToday === 'none' ? t('Options none') : inBaseAsset(optionsToday)],
              ]}
            />
            <div className="scan-divider" />
            <RecentHeadlines asset={market.baseAsset} name={assetName(market.baseAsset, names)} />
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
        ) : tab === 'Fundamentals' ? (
          <Fundamentals asset={market.baseAsset} />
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
            {range.at === null ? null : (
              <svg className="range-mark" aria-hidden="true">
                <rect className="range-marker" style={{ '--at': `${range.at}%` } as CSSProperties} />
              </svg>
            )}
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

/**
 * The latest headlines naming the coin, newest first (the redesign's Recent headlines): each its age, its words linking
 * to the article on its own site, and the site. No headline naming it, or no feed read, says so; nothing else fills in.
 */
function RecentHeadlines({ asset, name }: { asset: string; name: string | null }) {
  const { t } = assetCopy.useCopy();
  const api = useApi();
  const { resource } = useResource(
    (signal) => api.call(TRADE_HEADLINES, name ? { asset, name } : { asset }, { signal }),
    `headlines:${asset}:${name ?? ''}`,
  );
  const sites = resource.status === 'ready' ? resource.data.sources.map((s) => s.name).join(', ') : '';
  return (
    <section className="scan-volume scan-news" data-testid="perps-asset-headlines">
      <div className="scan-news-head">
        <h3 className="scan-section-head">{t('Recent headlines')}</h3>
        <InfoTip text={t('Headlines tip')} label={t('Headlines tip label')} side="end" data-testid="perps-asset-headlines-tip" />
      </div>
      {resource.status === 'loading' ? (
        <p className="pds-note">{t('Headlines reading')}</p>
      ) : resource.status === 'failed' ? (
        <p className="pds-note">
          {resource.failure.code === 'trade.headlines_source_unset' ? t('Headlines unset') : t('Headlines unavailable')}
        </p>
      ) : resource.data.headlines.length === 0 ? (
        <p className="pds-note">{t('Headlines none', { name: name ?? asset, sites })}</p>
      ) : (
        <ul className="news-list">
          {resource.data.headlines.map((headline) => (
            <li key={headline.url} className="news-row">
              <span className="news-age lt-num">{ageOf(headline.publishedAt, resource.data.readAt)}</span>
              <a className="news-link" href={headline.url} target="_blank" rel="noreferrer noopener">
                <span className="news-title">{headline.title}</span>
                <span className="news-source">{headline.source}</span>
              </a>
              <span className="news-arrow">
                <DeskIcon name="external" size={16} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {resource.status === 'ready' && resource.data.sources.some((s) => s.unread) ? (
        <p className="pds-note">
          {t('Headlines unread', {
            sites: resource.data.sources
              .filter((s) => s.unread)
              .map((s) => s.name)
              .join(', '),
          })}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The coin's option contracts traded in the last 24 hours on the outside options market (the redesign's "Options today"),
 * in the coin. `none`: that market lists no options on it; null: not read (yet, or the source refused), shown as unknown.
 */
function useOptionsToday(asset: string): string | 'none' | null {
  const api = useApi();
  const { resource } = useResource((signal) => api.call(TRADE_OPTIONS_DAY_VOLUME, { asset }, { signal }), `options-volume:${asset}`);
  if (resource.status !== 'ready') return null;
  return resource.data.status === 'known' ? resource.data.volume : 'none';
}

/** A headline's age as the redesign's badge shows it: "48m", "3h", "2d". */
function ageOf(publishedAt: string, now: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(publishedAt)) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * The coin's market cap, supply and description, as the source publishes them, with the source and when it was read.
 * A coin the source doesn't cover, or a source that can't be read, says so: no figure is filled in.
 */
function Fundamentals({ asset }: { asset: string }) {
  const { t } = assetCopy.useCopy();
  const api = useApi();
  const { resource } = useResource((signal) => api.call(TRADE_COIN_FACTS, { asset }, { signal }), `coin-facts:${asset}`);
  if (resource.status === 'loading') return <p className="pds-note">{t('Facts reading')}</p>;
  if (resource.status === 'failed') {
    const code = resource.failure.code;
    return (
      <p className="pds-note" data-testid="perps-asset-facts-refusal">
        {code === 'trade.coin_facts_source_unset' ? t('Facts unset') : t('Facts unavailable')}
      </p>
    );
  }
  const facts = resource.data;
  const read = formatDateTime(facts.readAt);
  const credit = (
    <p className="pds-note scan-facts-source">
      <a href={facts.source.url} target="_blank" rel="noreferrer noopener">
        {t('Facts source', { source: facts.source.name, time: read })}
      </a>
    </p>
  );
  if (facts.status === 'unknown') {
    return (
      <>
        <p className="pds-note" data-testid="perps-asset-facts-unknown">
          {t('Facts unknown', { source: facts.source.name, asset: facts.asset })}
        </p>
        {credit}
      </>
    );
  }
  const supply = (value: string | null) =>
    value ? t('In base', { amount: fmtAmount(value, { compact: true, places: 2 }), base: facts.symbol }) : UNKNOWN;
  return (
    <div data-testid="perps-asset-facts">
      <Figures
        title={t('Market')}
        rows={[
          [t('Market cap'), fmtUsd(facts.marketCap, { compact: true })],
          [t('Circulating'), supply(facts.circulatingSupply)],
          [t('Total supply'), supply(facts.totalSupply)],
          [t('Max supply'), supply(facts.maxSupply)],
        ]}
      />
      <div className="scan-divider" />
      <section className="scan-volume">
        <h3 className="scan-section-head">{t('About coin', { name: facts.name })}</h3>
        <p className="scan-about">{facts.description ?? t('No description', { source: facts.source.name })}</p>
      </section>
      {credit}
    </div>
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
