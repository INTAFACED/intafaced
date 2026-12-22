import { useVenueRead } from '../../venue/shared-read';
import type { ApiClient } from '../../../../shared/api';
import type { Loadable, TickerRow } from '../../../../data';
import {
  listAlerts,
  listAlertTriggers,
  type AlertCondition,
  type AlertTrigger,
  type OwnMarket,
  type OwnMarketsState,
  type PriceAlert,
} from '../../../notifications';
import { isPrice, midPrice } from './price-step';

const ALERTS_POLL_MS = 30_000;

export const useDeskAlerts = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlerts(api, signal), `desk-alerts:${userId}`, ALERTS_POLL_MS);

const ACTIVITY_LIMIT = 200;

export const useDeskTriggers = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlertTriggers(api, { limit: ACTIVITY_LIMIT }, signal), `desk-alert-triggers:${userId}`, ALERTS_POLL_MS);

export const conditionOf = (row: PriceAlert): AlertCondition => row.condition ?? (row.direction === 'below' ? 'less_than' : 'greater_than');

export type Watched =
  | { kind: 'venue'; symbol: string }
  | { kind: 'ours'; market: OwnMarket }
  | { kind: 'nameless'; why: 'Market name loading' | 'Market name unread' | 'Market gone' };

type Stored = Pick<PriceAlert, 'market' | 'marketId'>;
const isOurs = (alert: Stored) => alert.market?.kind !== 'venue';

export const needsOwnMarkets = (alerts: readonly PriceAlert[] | undefined, log: readonly AlertTrigger[] | undefined): boolean =>
  Boolean(alerts?.some(isOurs) || log?.some((one) => isOwnMarketId(one.marketId)));

export function watchedBy(alert: Stored, own: OwnMarketsState): Watched {
  return alert.market?.kind === 'venue' ? { kind: 'venue', symbol: alert.market.symbol } : ownWatched(alert.marketId, own);
}

function ownWatched(id: string, own: OwnMarketsState): Watched {
  if (own.status === 'loading') return { kind: 'nameless', why: 'Market name loading' };
  if (own.status === 'failed') return { kind: 'nameless', why: 'Market name unread' };
  const market = own.markets.find((row) => row.id === id);
  return market ? { kind: 'ours', market } : { kind: 'nameless', why: 'Market gone' };
}

const isOwnMarketId = (text: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text);

type OwnMark = { kind: 'loading' } | { kind: 'unread' } | { kind: 'unpriced' } | { kind: 'known'; price: string };

export function ownMarkOf(read: Loadable<TickerRow>): OwnMark {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'empty') return { kind: 'unpriced' };
  if (read.status !== 'ready') return { kind: 'unread' };
  const { bid, ask, last } = read.data;
  const price = (bid && ask ? midPrice(bid, ask) : null) ?? (last && isPrice(last) ? last : null);
  return price ? { kind: 'known', price } : { kind: 'unpriced' };
}

export type Firing = {
  key: string;
  watched: Watched;
  condition: AlertCondition;
  targetPrice: string;
  markPrice: string | null;
  firedAt: string;
};

const DAY_MS = 86_400_000;

export function firingsOf(
  alerts: readonly PriceAlert[],
  read: { readonly retentionDays: number; readonly items: readonly AlertTrigger[] } | null,
  own: OwnMarketsState,
): Firing[] {
  const log = read?.items ?? [];
  const logged = new Set(log.map((one) => one.alertId));
  const keptSince = read ? Date.now() - read.retentionDays * DAY_MS : -Infinity;
  return [
    ...log.map((one) => ({
      ...one,
      key: `${one.alertId}:${one.seq ?? 1}`,
      watched: isOwnMarketId(one.marketId) ? ownWatched(one.marketId, own) : ({ kind: 'venue', symbol: one.marketId } as const),
    })),
    ...alerts.flatMap((row) =>
      row.kind === 'price' && row.status === 'fired' && row.firedAt && !logged.has(row.id) && Date.parse(row.firedAt) >= keptSince
        ? [
            {
              key: row.id,
              watched: watchedBy(row, own),
              condition: conditionOf(row),
              targetPrice: row.targetPrice,
              markPrice: null,
              firedAt: row.firedAt,
            },
          ]
        : [],
    ),
  ].sort((a, b) => Date.parse(b.firedAt) - Date.parse(a.firedAt));
}
