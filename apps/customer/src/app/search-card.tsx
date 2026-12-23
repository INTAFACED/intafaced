import { ChipGroup, Coin } from '@intafaced/ui/app';
import { useMemo } from 'react';
import { dates } from '../data/dates';
import { num } from '../data/figures';
import { UNKNOWN } from '../data/format';
import { useVenueYear, type VenueDay } from '../data/venue-day';
import { defineCopy } from '../shared/i18n';
import { usePreferences } from '../shared/preferences';
import { useSinceClose } from '../shared/since-close';
import { CARD_RANGES, cardChart, changeAcross, lastDailyClose, pastDay, pointsOf, yearPart, type CardRange } from './search-chart';
import type { MarketView } from './search-markets';

const cardCopy = defineCopy('customer.finder-card', {
  Range: 'Range',
  '1D': '1D',
  '1W': '1W',
  '1M': '1M',
  '1Y': '1Y',
  'Name 1D': 'Past day',
  'Name 1W': 'Past week',
  'Name 1M': 'Past month',
  'Name 1Y': 'Past year',
  'Over 1D': 'past day',
  'Over 1W': 'past week',
  'Over 1M': 'past month',
  'Over 1Y': 'past year',
  'Over days': { one: 'past {count} day', other: 'past {count} days' },
  'Last close': 'Last UTC close {price}',
  'Reading prices': 'Reading prices',
  'No history': 'No price history here',
});

export function CardRanges({ range, onChoose }: { range: CardRange; onChoose: (range: CardRange) => void }) {
  const { t } = cardCopy.useCopy();
  return (
    <ChipGroup
      label={t('Range')}
      chosen={range}
      onChoose={onChoose}
      options={CARD_RANGES.map((id) => ({ id, label: t(id), name: t(`Name ${id}`) }))}
    />
  );
}

interface CardProps {
  market: MarketView;
  logo: boolean;
  day: VenueDay | undefined;
  dayRead: boolean;
  range: CardRange;
  id: string;
}

export function CoinCard(props: CardProps) {
  const year = useVenueYear(props.market.symbol);
  return <Card {...props} year={year.status === 'ready' ? year.data : undefined} yearRead={year.status !== 'loading'} />;
}

const trendClass = (trend: 'gain' | 'loss' | 'flat') => (trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : '');

function Card({
  market,
  logo,
  day,
  dayRead,
  range,
  id,
  year,
  yearRead,
}: CardProps & { year: VenueDay['candles'] | undefined; yearRead: boolean }) {
  const { t } = cardCopy.useCopy();
  const { timeZone } = usePreferences();
  const close = lastDailyClose(year, Date.now());
  const chart = useMemo(() => {
    const points = pointsOf(range, day?.candles, year);
    return points ? cardChart(points, range === '1D' ? close : null) : null;
  }, [range, day, year, close]);
  const part = range === '1D' ? null : yearPart(range, year);
  const price = market.last ?? day?.candles.at(-1)?.closePrice ?? null;
  const since = useSinceClose()(part ? null : market.close?.at);
  const change = part ? changeAcross(part.candles) : since ? market.change : (market.change ?? changeAcross(pastDay(day?.candles) ?? []));
  const trend = num.trend(change);
  const over = since
    ? since.short
    : part && !part.whole && part.candles.length
      ? t('Over days', { count: part.candles.length })
      : t(`Over ${range}`);
  const read = range === '1D' ? dayRead : yearRead;
  return (
    <>
      <span className="finder-card__facts">
        <span className="finder-card__title">
          {logo && <Coin asset={market.symbol} />}
          <span className="app-row__name">{market.coinName}</span>
          <span className="app-row__sub">{market.name}</span>
        </span>
        <span className="app-row__value app-num" data-money>
          {price ? num.priceIn(price, market.quote) : UNKNOWN}
        </span>
        <span className="finder-card__move" id={id}>
          <span className={`app-row__note app-num${trendClass(trend)}`}>{change === null ? UNKNOWN : num.move(change)}</span> {over}
        </span>
        <span className="finder-card__small">{close === null ? null : t('Last close', { price: num.price(close) })}</span>
      </span>
      <span className="finder-chart" aria-hidden="true" data-range={range}>
        {chart ? (
          <>
            <span className="finder-chart__plot">
              {chart.prices.map((line) => (
                <span key={line.text} className="finder-chart__line" style={{ insetBlockStart: `${line.y}%` }} />
              ))}
              {chart.level === null ? null : (
                <span className="finder-chart__line finder-chart__line--close" style={{ insetBlockStart: `${chart.level}%` }} />
              )}
              <svg className={`app-spark app-spark--${trend}`} viewBox="0 0 1000 100" preserveAspectRatio="none">
                <path className="finder-chart__area" d={chart.area} />
                <path d={chart.line} strokeLinejoin="round" />
              </svg>
            </span>
            <span className="finder-chart__prices">
              {chart.prices.map((line) => (
                <span key={line.text} className="app-num" style={{ insetBlockStart: `${line.y}%` }}>
                  {line.text}
                </span>
              ))}
            </span>
            <span className="finder-chart__times">
              {chart.times.map((label) => (
                <span key={label.at} className="app-num" style={{ insetInlineStart: `${label.x * 100}%` }}>
                  {range === '1D' ? dates.clock(label.at, timeZone, { bare: true }) : dates.day(label.at, timeZone)}
                </span>
              ))}
            </span>
          </>
        ) : (
          <span className="finder-chart__none">{t(read ? 'No history' : 'Reading prices')}</span>
        )}
      </span>
    </>
  );
}
