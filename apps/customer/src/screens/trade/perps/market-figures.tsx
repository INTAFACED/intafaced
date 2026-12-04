import { useRef, useState, type ReactNode } from 'react';
import { fmtAmount } from '../../../data';
import { useVenueApi } from '../../../features/trade/venue/VenueKit';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import { liveBest } from '../../../features/trade/venue/live-reads';
import { useInView } from '../../../shared/in-view';
import { displayAmount } from '../../../shared/money';
import { deskMarketsCopy } from './markets-copy';
import { dailyFigures } from './markets-logic';

/** How often a watchlist row on screen reads its best prices, and its daily candles. */
const BEST_MS = 10_000;
const DAILY_MS = 300_000;
const WEEKS_52 = 365;

/** A figure's value as it is shown: compact, for a traded or open value. */
export const shownValue = (value: string | null) => fmtAmount(value, { places: 2, compact: true });

/**
 * A watchlist figure the venue serves one market at a time. It is read only while its cell is on screen, so a long list
 * reads its visible rows alone, and only once the column is scrolled to. Unread or unpublished, it shows as missing.
 */
function Seen({ children }: { children: ReactNode }) {
  const cell = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useInView(cell, setSeen);
  return (
    <span ref={cell} className="lt-num">
      {seen ? children : '—'}
    </span>
  );
}

type Side = 'bid' | 'ask';
export const BestPrice = (props: { symbol: string; side: Side }) => (
  <Seen>
    <BestPriceRead {...props} />
  </Seen>
);
function BestPriceRead({ symbol, side }: { symbol: string; side: Side }) {
  const venue = useVenueApi();
  const { data, failure } = useVenueRead((signal) => venue.bestPrices(symbol, signal), `best:${symbol}`, BEST_MS, liveBest(symbol));
  return displayAmount(failure ? null : data?.value[side]);
}

type Figure = 'averageVolume' | 'range';
export const DailyFigure = (props: { symbol: string; figure: Figure }) => (
  <Seen>
    <DailyFigureRead {...props} />
  </Seen>
);
function DailyFigureRead({ symbol, figure }: { symbol: string; figure: Figure }) {
  const { t } = deskMarketsCopy.useCopy();
  const venue = useVenueApi();
  const { data } = useVenueRead((signal) => venue.candles(symbol, '1d', WEEKS_52, signal), `venue-year:${symbol}`, DAILY_MS);
  if (!data) return '—';
  const { averageVolume, low, high } = dailyFigures(data.value, data.asOf);
  if (figure === 'averageVolume') return shownValue(averageVolume);
  return low === null ? '—' : t('Low to high', { low: displayAmount(low), high: displayAmount(high) });
}
