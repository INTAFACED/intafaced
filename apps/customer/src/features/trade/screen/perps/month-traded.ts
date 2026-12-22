import { useMemo, useRef } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useVenueRead } from '../../venue/shared-read';
import type { VenueFill, VenueMarket } from '../../venue-api';
import { useVenueApi } from '../../venue/VenueKit';
import { settledInOf } from '../futures/history-reads';
import { dayResults, monthBy, monthStart, utcMonth } from './day-results';
import { closedByDay } from './how-traded';

const MONTH_POLL_MS = 60_000;

export interface MonthAsked {
  readonly owner: string;
  readonly asset: string | null;
  readonly perps: readonly VenueMarket[];
  readonly month: string;
}

export function useMonthTraded({ owner, asset, perps, month }: MonthAsked) {
  const venue = useVenueApi();
  const desktop = useAppProduct() === 'desktop';
  const since = monthStart(desktop ? monthBy(month, -1) : month);
  const key = `perps-day-results:${owner}:${asset}:${month}`;
  const ended = useRef(new Map<string, { asOf: string; fills: readonly VenueFill[] }>());
  const read = useVenueRead(
    async (signal) => {
      if (asset === null) return null;
      const kept = ended.current.get(key);
      if (kept) return { ok: true, data: kept };
      const fills = await venue.fills(owner, since, signal);
      if (!fills.ok) return fills;
      const now = Date.parse(fills.data.asOf);
      const data = { asOf: fills.data.asOf, fills: fills.data.value };
      if (utcMonth(now) > month) ended.current.set(key, data);
      return { ok: true, data };
    },
    key,
    MONTH_POLL_MS,
  );
  const days = useMemo(
    () => (read.data && asset !== null ? dayResults(read.data.fills, month, asset, Date.parse(read.data.asOf)) : []),
    [read.data, month, asset],
  );
  const closed = useMemo(
    () => (desktop && read.data && asset !== null ? closedByDay(read.data.fills, settledInOf(perps)) : null),
    [desktop, read.data, asset, perps],
  );
  return { read, days, closed };
}
