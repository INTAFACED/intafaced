import { z } from 'zod';
import { NOTIFY_STATUS_PAGE_POSTMORTEMS_PUBLISHED } from '@intafaced/contracts/notify-status-page-procedures';
import { marketSchema } from '@intafaced/exchange-contract/schemas';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Fetcher } from '../../data/poll';
import { NOTIFY_STATUS_PAGE_READ } from '@intafaced/contracts/notify-status-page-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { statusChallengeMet, statusChallengeText, type StatusChallenge } from '@intafaced/contracts/status-subscriptions';
import { readStatusFeed, type StatusFeed } from '../../shared/notify-reads';
import { maintenanceOf, upcomingMaintenanceSchema, type MaintenanceWindowSoon } from '../../shared/market-maintenance';
import { venueDoorOff, venueModeOf, type VenueMarketStates } from '../../data/venue-market-states';
import type { Loadable } from '../../data/types';
import { publishedPostmortemSchema, statusLifecycleSchema } from '@intafaced/contracts/customer-public-status';

export type MaintenanceWindow = StatusFeed['maintenance'][number];

export function maintenanceFetcher(api: ApiClient): Fetcher<MaintenanceWindow[]> {
  return async (signal): Promise<ApiResult<MaintenanceWindow[]>> => {
    const result = await readStatusFeed(api, signal);
    return result.ok ? { ok: true, data: result.data.maintenance } : result;
  };
}

export interface MarketMode {
  symbol: string;
  state: string | null;
  reasonCode: string | null;
  observedAt: string | null;
  maintenance?: MaintenanceWindowSoon | null;
}

const statusListingSchema = marketSchema.pick({ symbol: true, spot: true, paper: true }).extend({
  lifecycle: statusLifecycleSchema.nullish(),
  upcomingMaintenance: upcomingMaintenanceSchema,
});

export function marketModesFetcher(api: ApiClient): Fetcher<MarketMode[]> {
  return async (signal): Promise<ApiResult<MarketMode[]>> => {
    const result = await api.rest('/markets', z.array(statusListingSchema), { query: { limit: 500 }, signal });
    if (!result.ok) return result;
    return {
      ok: true,
      data: result.data
        .filter((m) => m.spot && !m.paper)
        .map((m) => ({
          symbol: m.symbol,
          state: m.lifecycle?.state ?? null,
          reasonCode: m.lifecycle?.reasonCode ?? null,
          observedAt: m.lifecycle?.observedAt ?? null,
          maintenance: maintenanceOf(m.upcomingMaintenance),
        })),
    };
  };
}

export function modesFrom(venue: Loadable<VenueMarketStates>, own: Loadable<MarketMode[]>): Loadable<MarketMode[]> {
  if (venueDoorOff(venue)) return own;
  if (venue.status !== 'ready') return venue as Loadable<MarketMode[]>;
  const observedAt = venue.data.asOf;
  return {
    status: 'ready',
    asOf: venue.asOf,
    data: venue.data.value.markets.map((m) => ({
      symbol: m.symbol,
      state: venueModeOf(m),
      reasonCode: null,
      observedAt,
      maintenance: maintenanceOf(m.upcomingMaintenance),
    })),
  };
}

export function modesAsOf(rows: readonly MarketMode[]): string | null {
  let oldest: string | null = null;
  for (const row of rows) {
    if (row.observedAt && !Number.isNaN(Date.parse(row.observedAt)) && (oldest === null || Date.parse(row.observedAt) < Date.parse(oldest)))
      oldest = row.observedAt;
  }
  return oldest === null ? null : new Date(Date.parse(oldest)).toISOString();
}

export type ModeKey =
  'OPEN' | 'POST_ONLY' | 'LIMIT_ONLY' | 'CANCEL_ONLY' | 'REDUCE_ONLY' | 'HALTED' | 'DELISTING' | 'PRELAUNCH' | 'REFUSED';

const KNOWN: ReadonlySet<string> = new Set<ModeKey>([
  'OPEN',
  'POST_ONLY',
  'LIMIT_ONLY',
  'CANCEL_ONLY',
  'REDUCE_ONLY',
  'HALTED',
  'DELISTING',
  'PRELAUNCH',
  'REFUSED',
]);

export function knownMode(state: string | null): ModeKey | null {
  return state !== null && KNOWN.has(state) ? (state as ModeKey) : null;
}

export type StatusPage = ProcedureOutput<typeof NOTIFY_STATUS_PAGE_READ>;

export function statusPageFetcher(api: ApiClient): Fetcher<StatusPage> {
  return (signal) => api.call(NOTIFY_STATUS_PAGE_READ, undefined, { signal });
}

export type PublishedPostmortem = z.infer<typeof publishedPostmortemSchema>;

const POSTMORTEMS_READ_MAX = 200;

export function statusPostmortemsFetcher(api: ApiClient): Fetcher<PublishedPostmortem[]> {
  return (signal) => api.call(NOTIFY_STATUS_PAGE_POSTMORTEMS_PUBLISHED, { limit: POSTMORTEMS_READ_MAX }, { signal });
}

export async function solveStatusChallenge(challenge: StatusChallenge, signal?: AbortSignal): Promise<string> {
  const encoder = new TextEncoder();
  for (let n = 0; ; n += 1) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const nonce = n.toString(36);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(statusChallengeText(challenge.token, nonce))));
    if (statusChallengeMet(digest, challenge.bits)) return nonce;
    if (n % 500 === 499) await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
