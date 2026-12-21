import { drawsSpark, venueSpark, MarketSpark, marketDirection } from '../../../../shared/MarketSpark';
import { useMemo, useState } from 'react';
import { HistoryChart } from '../../../../shared/HistoryChart';
import { ChipGroup, Coin, Figures, Icon, Key, Ledger, Row, Skel, Tag, useAppProduct } from '@intafaced/ui/app';
import { usePreferences } from '../../../../shared/preferences';
import { dates } from '../../../../data/dates';
import { num } from '../../../../data/figures';
import { useSession } from '../../../session';
import { assetName, marketsCopy } from './copy';
import { direction, isHiddenPath, marketName } from './deps';
import { readsVenueDay, useDayLines, withDayRange, type DayLines } from './day-lines';
import { Pct } from './parts';
import {
  baseName,
  byVolume,
  displayName,
  entryTarget,
  fundingText,
  interestText,
  isPerp,
  leverageText,
  topMovers,
  volumeText,
  type Entry,
  type Mode,
} from './select';

const priced = (entries: readonly Entry[]) => entries.filter((entry) => entry.ticker?.last != null && entry.market.orderable);

export function hasMarketDetails(entries: readonly Entry[], selected: string | null) {
  const open = priced(entries);
  return (!selected || open.some((entry) => entry.market.symbol === selected)) && topMovers(open, 6).length > 1;
}

export function Board({
  entries,
  mode,
  showMovers = true,
  selected,
  onSelect,
}: {
  entries: readonly Entry[];
  mode: Mode;
  showMovers?: boolean;
  selected?: string | null;
  onSelect?: (symbol: string | null) => void;
}) {
  const { t } = marketsCopy.useCopy();
  const signedIn = Boolean(useSession().session);
  const open = useMemo(() => priced(entries), [entries]);
  const top = useMemo(() => {
    const ranked = byVolume(open);
    return mode === 'simple' ? [...ranked.filter((entry) => !isPerp(entry)), ...ranked.filter(isPerp)] : ranked;
  }, [open, mode]);
  const movers = useMemo(() => (showMovers ? topMovers(open, 6) : []), [open, showMovers]);
  const [shown, setShown] = useState<string | null>(null);
  const kept = open.find((entry) => entry.market.symbol === (selected ?? shown));
  const drawn = useMemo(() => {
    const bySymbol = new Map([...(kept ? [kept] : []), ...top.slice(0, 4), ...movers].map((entry) => [entry.market.symbol, entry]));
    return [...bySymbol.values()];
  }, [kept, top, movers]);
  const { lines, days, spotLoading } = useDayLines(drawn);
  const hasDay = (entry: Entry) => readsVenueDay(entry) || (lines[entry.market.symbol]?.length ?? 0) > 1;
  const waitsForSpotDay = spotLoading && top[0] !== undefined && !readsVenueDay(top[0]);
  const picked = kept ?? (waitsForSpotDay ? undefined : (top.find(hasDay) ?? top[0]));
  if (selected && !kept) {
    return (
      <section className="app-gridmore" role="status" data-testid="mkt-unavailable">
        <span>{t('Market unavailable', { pair: selected })}</span>
        <Key variant="grey" onPress={() => onSelect?.(null)}>
          {t('Browse markets')}
        </Key>
      </section>
    );
  }
  if (!selected && picked && picked.market.symbol !== shown) setShown(picked.market.symbol);
  if (top.length === 0) return null;

  return (
    <section aria-label={t('Featured')} className={movers.length > 1 ? 'app-columns' : undefined} data-testid="mkt-board">
      {picked ? (
        <FeaturedMarket
          hero={withDayRange(picked, days)}
          top={top}
          lines={lines}
          day={days[picked.market.symbol]}
          mode={mode}
          signedIn={signedIn}
          onPick={onSelect ?? setShown}
        />
      ) : (
        <Skel rows={5} label={t('Markets')} />
      )}
      {movers.length > 1 ? (
        <section data-testid="mkt-moving" aria-label={t('What’s moving')}>
          <Ledger id="market-movers" title={t('What’s moving')} count={t('Biggest 24h moves')}>
            {movers.map((entry) => {
              const series = lines[entry.market.symbol] ?? [];
              const dir = direction(entry.ticker?.changePct24h);
              return (
                <Row
                  key={entry.market.symbol}
                  testId="mkt-mover"
                  lead={<Coin asset={entry.market.base} />}
                  name={displayName(entry)}
                  sub={<Pct value={entry.ticker?.changePct24h} />}
                  value={num.marketPrice(entry.market, entry.ticker?.last)}
                  note={
                    drawsSpark(series) ? (
                      <span role="img" aria-label={t('{pair}, last 24 hours', { pair: displayName(entry) })}>
                        <MarketSpark
                          {...venueSpark(days[entry.market.symbol])}
                          points={series}
                          trend={dir === 'up' ? 'gain' : dir === 'down' ? 'loss' : 'flat'}
                        />
                      </span>
                    ) : undefined
                  }
                  href={entryTarget(entry, mode, isHiddenPath, signedIn) ?? undefined}
                />
              );
            })}
          </Ledger>
        </section>
      ) : null}
    </section>
  );
}

function FeaturedMarket({
  hero,
  top,
  lines,
  day,
  mode,
  signedIn,
  onPick,
}: {
  hero: Entry;
  top: readonly Entry[];
  lines: DayLines['lines'];
  day: DayLines['days'][string] | undefined;
  mode: Mode;
  signedIn: boolean;
  onPick: (symbol: string) => void;
}) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const desktop = useAppProduct() === 'desktop';
  const { market, ticker, perp } = hero;
  const pair = displayName(hero);
  const base = baseName(hero);
  const target = entryTarget(hero, mode, isHiddenPath, signedIn);
  const details =
    signedIn && !isPerp(hero) && market.venue && !isHiddenPath('/coin/:asset') && (market.quote === 'USDC' || market.quote === 'USDT')
      ? '/coin/' + encodeURIComponent(market.base) + '?quote=' + encodeURIComponent(market.quote)
      : null;
  const identity = (
    <>
      <Coin asset={market.base} large />
      <div className="app-gridlines">
        <div className="app-gridpair">
          <strong>{pair}</strong>
          <Tag>{isPerp(hero) ? (leverageText(perp) ?? t('Perp')) : t('Spot')}</Tag>
        </div>
        <span className="app-label app-t2">{assetName(marketName(market.base), copy) ?? base}</span>
      </div>
      {details && <Icon name="chev" small />}
    </>
  );
  const samples = lines[market.symbol] ?? [];
  const { timeZone } = usePreferences();
  const points = samples.map((value, index) => {
    const row = day?.candles?.[index];
    const start = row?.openAt ?? day?.opensAt?.[index];
    return start
      ? {
          value,
          open: row?.openPrice,
          high: row?.highPrice,
          low: row?.lowPrice,
          volume: row?.baseVolume,
          at: dates.stamp(start, timeZone),
          time: Date.parse(start),
          tick: dates.clock(start, timeZone, { bare: true }),
        }
      : { value, tick: '#' + (index + 1), at: `${index + 1} / ${samples.length}` };
  });
  const chartLabel = t('{pair}, last 24 hours', { pair });
  const stats: Array<[string, string]> = [
    [t('24h high'), num.marketPrice(market, ticker?.high24h)],
    [t('24h low'), num.marketPrice(market, ticker?.low24h)],
    [t('Volume'), volumeText(market, ticker)],
  ];
  if (isPerp(hero))
    stats.push(
      [t('Open interest'), interestText(market, perp)],
      [t('Funding 1h'), fundingText(perp)],
      [t('Max leverage'), leverageText(perp) ?? '—'],
    );

  return (
    <section data-testid="mkt-hero" className="app-marketlead" aria-label={t('{pair} today', { pair })}>
      {top.length > 1 && (
        <ChipGroup
          scroll
          label={t('Show a market')}
          options={pickChips(top, hero).map((entry) => ({ id: entry.market.symbol, label: baseName(entry) }))}
          chosen={hero.market.symbol}
          onChoose={onPick}
        />
      )}
      <div className="app-gridmore">
        {details ? (
          <a className="app-gridasset app-gridlink" href={details}>
            {identity}
          </a>
        ) : (
          <div className="app-gridasset">{identity}</div>
        )}
        {target && (
          <Key variant={signedIn ? 'lime' : 'grey'} href={target}>
            {target.startsWith('/trade/spot/') && mode === 'simple'
              ? t('Buy on desk', { asset: base })
              : mode === 'pro' || isPerp(hero)
                ? t('Trade {pair}', { pair })
                : t('Buy {asset}', { asset: base })}
          </Key>
        )}
      </div>
      <strong className="app-title app-num">{num.marketPrice(market, ticker?.last)}</strong>
      <div>
        <Pct value={ticker?.changePct24h} /> <span className="app-label app-t2">{t('in 24h')}</span>
      </div>
      {points.length > 0 ? (
        <div className="app-history" data-direction={desktop ? direction(ticker?.changePct24h) : undefined}>
          <HistoryChart
            key={market.symbol}
            points={points}
            kind="market"
            baseline={
              marketDirection(
                points,
                direction(ticker?.changePct24h) === 'up' ? 'gain' : direction(ticker?.changePct24h) === 'down' ? 'loss' : 'flat',
                { requireTimed: true, requireOpen: true },
              ).baseline
            }
            asset={base}
            quote={market.quote}
            tickSize={market.tickSize}
            period={day?.candles ? '1h' : undefined}
            interval={3600000}
            label={chartLabel}
          />
        </div>
      ) : (
        <p className="app-t2">{t('No price history for {pair} here.', { pair })}</p>
      )}
      <Figures wrap label={pair} items={stats.map(([label, value]) => ({ label, value }))} />
    </section>
  );
}

function pickChips(top: readonly Entry[], shown: Entry): Entry[] {
  const isShownCoin = (entry: Entry) => entry.market.base === shown.market.base;
  const coins = top.filter((entry, i) => top.findIndex((other) => other.market.base === entry.market.base) === i).slice(0, 4);
  return coins.some(isShownCoin) ? coins.map((entry) => (isShownCoin(entry) ? shown : entry)) : [...coins.slice(0, 3), shown];
}

export function BoardSkeleton() {
  const { t } = marketsCopy.useCopy();
  return (
    <section aria-label={t('Featured')} data-testid="mkt-board" className="app-columns">
      <Skel rows={5} label={t('Markets')} />
      <Skel rows={6} label={t('What’s moving')} />
    </section>
  );
}
