import { useMemo } from 'react';
import type { AsOf, VenueFill, VenueMarket } from '../../venue-api';
import { useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { inDeskFills, newestOf, rangeStart, type HistoryRange } from './history-model';
import { moneyUnit } from './venue-history-logic';

const DAY_MS = 86_400_000;
const FUNDING_WINDOW_MS = 90 * DAY_MS;
const LONG_RANGE_POLL_MS = 60_000;
const MINUTE_MS = 60_000;

export function useHistoryReads({
  owner,
  recent,
  perps,
  range,
}: {
  owner: string;
  recent: AsOf<VenueFill[]> | null;
  perps: readonly VenueMarket[];
  range: HistoryRange;
}) {
  const venue = useVenueApi();
  const near = inDeskFills(range);
  const older = useVenueRead(
    (signal) =>
      near ? Promise.resolve(null) : venue.fills(owner, new Date(rangeStart(range, Date.now()) - 7 * DAY_MS).toISOString(), signal),
    near ? 'history-fills:off' : `history-fills:${owner}:${range}`,
    LONG_RANGE_POLL_MS,
    undefined,
    VENUE_POLL_MS,
    true,
  );
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const funding = useVenueRead(
    (signal) => venue.fundingPayments(owner, since, signal),
    `funding:${owner}`,
    LONG_RANGE_POLL_MS,
    undefined,
    VENUE_POLL_MS,
    true,
  );
  const settledIn = useMemo(() => {
    const units = new Map(
      perps.map((m) => [m.symbol, moneyUnit(m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset)]),
    );
    return (symbol: string) => units.get(symbol) ?? null;
  }, [perps]);
  const fills = useMemo(
    () => (near ? (recent?.value ?? []) : newestOf(older.data?.value, recent?.value)),
    [near, older.data?.value, recent?.value],
  );
  const payments = funding.data?.value ?? null;
  const minute = recent ? Math.ceil(Date.parse(recent.asOf) / MINUTE_MS) * MINUTE_MS : null;
  return { near, older, payments, fundingFailed: payments === null && funding.failure !== null, settledIn, fills, minute };
}
