import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { ChevronDown } from 'lucide-react';
import { useResizeObserver, useWhenSet } from '../../../../shared/outside';
import { Button, InfoTip, Menu } from '@intafaced/ui/lit';
import {
  direction,
  fmtAmount,
  fmtPct,
  fmtPrice,
  fmtUsd,
  UNKNOWN,
  useVenueDays,
  useAtVenueMark,
  useVenueMark,
  useVenueTickers,
  useVenueYear,
  venuePrices,
} from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { usePublicState } from '../../venue/public-figures';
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
const SPOT_TABS: readonly Tab[] = TABS.filter((one) => one !== 'Contract');

export function DeskAsset({ market, toTicket }: { market: VenueMarket; toTicket: ChartLayers['toTicket'] }) {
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
  const ticker = useAtVenueMark(tickers.status === 'ready' ? tickers.data[symbol] : undefined);
  const venue = useVenueApi();
  const best = useVenueRead((signal) => venue.bestPrices(symbol, signal), `best:${symbol}`, VENUE_POLL_MS);
  const quote = best.failure ? null : (best.data?.value ?? null);
  const days = useVenueDays([symbol]);
  const day = days.status === 'ready' ? days.data[symbol] : undefined;
  const yearRead = useVenueYear(symbol);
  const year = yearRead.status === 'ready' ? yearRead.data : [];
  const mark = useVenueMark(symbol, market.mark.known ? market.mark.value : null);
  const price = (value: string | null) => fmtPrice(value, market.tickSize);
  const inBaseAsset = (value: string | null | undefined) =>
    value ? t('In base', { amount: fmtAmount(value, { compact: true, places: 2 }), base: market.baseAsset }) : UNKNOWN;
  const step = stepAt(market.tickSize, market.priceSignificantFigures, mark);
  const change = ticker?.changePct24h ?? null;
  const span = spanOf(year);
  const moves = largestMoves(year);
  const told = usePublicState(symbol);
  const funding = hourlyFunding(market) ?? told?.funding1h ?? null;
  const optionsToday = useOptionsToday(market.baseAsset);
  return (
    <div className="rd pd-own">
      <div className="scan-body">
        <h2 className="scan-name">{assetName(market.baseAsset, names) ?? market.baseAsset}</h2>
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
        <DetailTabs tabs={tabs} tab={tab} onTab={setTab} label={t('Asset detail', { symbol })} />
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

const MORE_ROOM_PX = 104;
const TAB_GAP_PX = 16;

function DetailTabs({ tabs, tab, onTab, label }: { tabs: readonly Tab[]; tab: Tab; onTab: (tab: Tab) => void; label: string }) {
  const { t } = assetCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const row = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState<number>(TABS.length);
  useResizeObserver(row, () => {
    const el = row.current;
    if (!el) return;
    const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(el);
    const room = el.clientWidth - parseFloat(paddingInlineStart) - parseFloat(paddingInlineEnd);
    const ends: number[] = [];
    for (const key of el.querySelectorAll<HTMLElement>('[data-detail]'))
      ends.push((ends.at(-1) ?? -TAB_GAP_PX) + TAB_GAP_PX + key.offsetWidth);
    const whole = ends.every((end) => end <= room);
    setFits(whole ? TABS.length : ends.filter((end) => end <= room - MORE_ROOM_PX - TAB_GAP_PX).length);
  });
  const past = desktop ? tabs.slice(fits) : [];
  const away = past.includes(tab);
  return (
    <div
      ref={row}
      className={desktop ? 'scan-tabs' : 'scan-tabs lt-scroll-row'}
      role="group"
      aria-label={label}
      data-has-more={past.length > 0 ? '' : undefined}
    >
      {tabs.map((one) => (
        <Button
          key={one}
          tone="bare"
          className={one === tab ? 'scan-tab is-active' : 'scan-tab'}
          aria-pressed={one === tab}
          data-detail={one}
          data-past-room={past.includes(one) ? '' : undefined}
          onClick={() => onTab(one)}
        >
          {t(one)}
        </Button>
      ))}
      {past.length > 0 ? (
        <Menu
          tone="bare"
          align="end"
          className={away ? 'scan-tab scan-tab-more is-active' : 'scan-tab scan-tab-more'}
          testId="perps-asset-more"
          label={
            <>
              {away ? t(tab) : t('More detail')}
              <ChevronDown aria-hidden="true" size={12} />
            </>
          }
          items={past.map((one) => ({ key: one, label: t(one), chosen: one === tab, onSelect: () => onTab(one) }))}
        />
      ) : null}
    </div>
  );
}

function Range({
  title,
  range,
  missing,
  price,
  year = false,
}: {
  title: string;
  range: PriceRange | null;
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

function useOptionsToday(asset: string): string | 'none' | null {
  const api = useApi();
  const { resource } = useResource((signal) => api.call(TRADE_OPTIONS_DAY_VOLUME, { asset }, { signal }), `options-volume:${asset}`);
  if (resource.status !== 'ready') return null;
  return resource.data.status === 'known' ? resource.data.volume : 'none';
}

function ageOf(publishedAt: string, now: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(publishedAt)) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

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
