import { useMemo } from 'react';
import { z } from 'zod';
import { useDataEnv, useSource } from './deps';
import type { Loadable } from './deps';
import { ianaZone } from './window';
import { maintenanceOf, type MaintenanceWindowSoon } from '../../../../shared/market-maintenance';
import type { Preferences } from '../../../../shared/preferences';
import { listingStatusSchema } from '@intafaced/contracts/customer-screens-trade-markets-listing-status';
import { dateTimeFormatter } from '@intafaced/i18n/display';

export interface ListingStatus {
  separateFromSpot: boolean;
  sessionOpen: boolean | null;
  opensAt: number | null;
  maintenance?: MaintenanceWindowSoon | null;
}
export type ListingStatusMap = Readonly<Record<string, ListingStatus>>;

type ListingRow = z.infer<typeof listingStatusSchema>;

const STATUS_INTERVAL_MS = 300_000;

export function toStatusMap(rows: readonly ListingRow[]): ListingStatusMap {
  const map: Record<string, ListingStatus> = {};
  for (const row of rows) {
    const change = row.nextSessionChange;
    map[row.symbol] = {
      separateFromSpot: row.degrade?.separateFromSpot === true,
      sessionOpen: row.sessionOpen ?? null,
      opensAt: change && change.open ? change.timestamp : null,
      maintenance: maintenanceOf(row.upcomingMaintenance),
    };
  }
  return map;
}

export function useListingStatus(): ListingStatusMap | null {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.poller.source<ListingStatusMap>(
        'markets-status',
        async (signal) => {
          const result = await env.api.rest('/markets', z.array(listingStatusSchema), { query: { limit: 500 }, signal });
          return result.ok ? { ok: true, data: toStatusMap(result.data) } : result;
        },
        { intervalMs: STATUS_INTERVAL_MS },
      ),
    [env],
  );
  const read: Loadable<ListingStatusMap> = useSource(source);
  return read.status === 'ready' ? read.data : null;
}

export const isSeparateFromSpot = (status: ListingStatusMap | null, symbol: string) => status?.[symbol]?.separateFromSpot === true;

export type RowStatus = { kind: 'open' } | { kind: 'paused' } | { kind: 'closed'; opensAt: number | null };

export function rowStatus(orderable: boolean, status: ListingStatus | undefined): RowStatus {
  if (status && status.sessionOpen === false) return { kind: 'closed', opensAt: status.opensAt };
  if (orderable) return { kind: 'open' };
  return { kind: 'paused' };
}

export const isSessionShut = (status: ListingStatusMap | null, symbol: string) => status?.[symbol]?.sessionOpen === false;

export function opensLabel(at: number, zone: Preferences['timeZone']): string {
  const text = dateTimeFormatter(
    {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: ianaZone(zone),
    },
    'en-US',
  ).format(at);
  return zone === 'device' ? text : `${text} ${zone}`;
}
