import { useRef, useState, type ReactNode } from 'react';
import { fmtAmount } from '../../../../data';
import { useVenueApi } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { useInView } from '../../../../shared/in-view';
import { displayAmount } from '../../../../shared/money';
import { deskMarketsCopy } from './markets-copy';
import { dailyFigures } from './markets-logic';

const DAILY_MS = 300_000;
const WEEKS_52 = 365;

export const shownValue = (value: string | null) => fmtAmount(value, { places: 2, compact: true });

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
