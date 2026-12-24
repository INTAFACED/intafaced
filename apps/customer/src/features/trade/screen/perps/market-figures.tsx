import { useMemo, useRef, useState, type ReactNode } from 'react';
import { fmtAmount } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { useTradingAddress, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { usePublicStep } from '../../venue/public-reads';
import { useAccountBalancePollMs, useAccountPollMs, useVenueRead } from '../../venue/shared-read';
import { useInView } from '../../../../shared/in-view';
import { displayAmount } from '../../../../shared/money';
import { deskMarketsCopy } from './markets-copy';
import { dailyFigures, heldMarkets, tickedPrice, wayOf } from './markets-logic';
import type { DeskKind } from './layouts';

const DAILY_MS = 300_000;
const WEEKS_52 = 365;

export const shownValue = (value: string | null) => fmtAmount(value, { places: 2, compact: true });

export function TickPrice({ value }: { value: string | null }) {
  const [tick, setTick] = useState({ value, before: value, count: 0 });
  if (tick.value !== value) setTick({ value, before: tick.value, count: tick.count + 1 });
  const { same, moved, way } = tickedPrice(displayAmount(value), displayAmount(tick.before), wayOf(tick.before, value));
  return (
    <span data-slot="price" className="lt-num" dir="ltr">
      {same}
      {moved === '' ? null : (
        <span className="pdm-tick" data-way={way ?? undefined} data-beat={tick.count % 2}>
          {moved}
        </span>
      )}
    </span>
  );
}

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

export function useHeldMarkets(kind: DeskKind | null, listing: readonly VenueMarket[]): readonly string[] {
  const venue = useVenueApi();
  const address = useTradingAddress();
  const owner = usePublicStep() === null ? address : null;
  const perps = owner !== null && kind !== 'spot';
  const spot = owner !== null && kind === 'spot';
  const pollMs = useAccountPollMs(owner);
  const balancePollMs = useAccountBalancePollMs(owner);
  const positions = useVenueRead(
    (signal) => (perps ? venue.positions(owner, signal) : Promise.resolve(null)),
    perps ? `p:${owner}:true` : null,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const balances = useVenueRead(
    (signal) => (spot ? venue.balances(owner, signal) : Promise.resolve(null)),
    spot ? `b:${owner}` : null,
    balancePollMs,
    undefined,
    VENUE_POLL_MS,
  );
  return useMemo(
    () => heldMarkets(listing, { positions: positions.data?.value ?? null, balances: balances.data?.value ?? null }),
    [listing, positions.data, balances.data],
  );
}
