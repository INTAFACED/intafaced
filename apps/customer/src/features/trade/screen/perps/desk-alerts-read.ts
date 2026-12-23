import { reloadVenueReads, useVenueRead } from '../../venue/shared-read';
import type { ApiClient } from '../../../../shared/api';
import { useEventListener } from '../../../../shared/outside';
import { displayAmount } from '../../../../shared/money';
import type { Loadable, TickerRow } from '../../../../data';
import {
  ALERT_FIRED_HERE,
  alertWays,
  listAlerts,
  listAlertTriggers,
  readAlertQuota,
  type AlertCondition,
  type AlertSource,
  type AlertTrigger,
  type OwnMarket,
  type OwnMarketsState,
  type PriceAlert,
  WAITS_CHANGED,
} from '../../../notifications';
import { isPrice, midPrice } from './price-step';

const ALERTS_POLL_MS = 30_000;

const told = new WeakSet<Event>();

/** One read for the bell, the chart and the orders list. Whoever holds it, it reads again when this browser changes an alert or meets one. */
export function useDeskAlertsOf(api: ApiClient, userId: string | null) {
  const page = typeof window === 'undefined' ? null : window;
  const readAgain = (event: Event) => {
    if (userId === null || told.has(event)) return;
    told.add(event);
    reloadVenueReads(`desk-alerts:${userId}`);
  };
  useEventListener(page, WAITS_CHANGED, readAgain);
  useEventListener(page, ALERT_FIRED_HERE, readAgain);
  return useVenueRead((signal) => listAlerts(api, signal), userId === null ? null : `desk-alerts:${userId}`, ALERTS_POLL_MS);
}
export const useDeskAlerts = (api: ApiClient, userId: string) => useDeskAlertsOf(api, userId);

const ACTIVITY_LIMIT = 200;

export const useDeskTriggers = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlertTriggers(api, { limit: ACTIVITY_LIMIT }, signal), `desk-alert-triggers:${userId}`, ALERTS_POLL_MS);

const OPTIONS_POLL_MS = 5 * 60_000;

export const useAlertQuota = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => readAlertQuota(api, signal), `desk-alert-quota:${userId}`, OPTIONS_POLL_MS);

export const useAlertWays = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => alertWays(api, signal), `desk-alert-ways:${userId}`, OPTIONS_POLL_MS);

export type AlertState = 'waiting' | 'paused' | 'fired' | 'ended';
const STATE = { active: 'waiting', stopped: 'paused', fired: 'fired', expired: 'ended', cancelled: null } as const satisfies Record<
  PriceAlert['status'],
  AlertState | null
>;
export const stateOf = (row: Pick<PriceAlert, 'status'>): AlertState | null => STATE[row.status];

const STATE_ORDER: readonly AlertState[] = ['waiting', 'paused', 'fired', 'ended'];
const changedAt = (row: PriceAlert) => Date.parse(row.updatedAt ?? row.createdAt);

export type ListedAlert = { row: PriceAlert; state: AlertState };
export function listedAlerts(rows: readonly PriceAlert[]): ListedAlert[] {
  return rows
    .flatMap((row) => {
      const state = row.kind === 'price' ? stateOf(row) : null;
      return state ? [{ row, state }] : [];
    })
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || changedAt(b.row) - changedAt(a.row));
}

const CHECK_LATE_MS = 2 * 60_000;
const GAP_SHOWN_MS = 7 * 86_400_000;

export type Unwatched = { kind: 'late'; since: string } | { kind: 'gap'; from: string; to: string };
export function unwatchedOf(row: PriceAlert, now: number): Unwatched | null {
  if (row.status !== 'active') return null;
  if (row.checkedAt && now - Date.parse(row.checkedAt) > CHECK_LATE_MS) return { kind: 'late', since: row.checkedAt };
  return row.unwatched && now - Date.parse(row.unwatched.to) < GAP_SHOWN_MS ? { kind: 'gap', ...row.unwatched } : null;
}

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

export type SentWay = 'email' | 'push' | 'sms';
export type FiredPrice = { of: AlertSource | 'unnamed'; price: string };
export type Firing = {
  key: string;
  alertId: string;
  note: string | null;
  sentBy: readonly SentWay[];
  watched: Watched;
  condition: AlertCondition;
  targetPrice: string;
  firedPrice: FiredPrice | null;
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
  const notes = new Map(alerts.map((row) => [row.id, row.message ?? null]));
  const keptSince = read ? Date.now() - read.retentionDays * DAY_MS : -Infinity;
  return [
    ...log.map((one) => ({
      ...one,
      key: `${one.alertId}:${one.seq ?? 1}`,
      note: notes.get(one.alertId) ?? null,
      sentBy: (one.deliveries ?? []).flatMap(({ channel, status }) => (channel === 'inapp' || status !== 'accepted' ? [] : [channel])),
      firedPrice: { of: one.source ?? ('unnamed' as const), price: displayAmount(one.markPrice) },
      watched: isOwnMarketId(one.marketId) ? ownWatched(one.marketId, own) : ({ kind: 'venue', symbol: one.marketId } as const),
    })),
    ...alerts.flatMap((row) =>
      row.kind === 'price' && row.status === 'fired' && row.firedAt && !logged.has(row.id) && Date.parse(row.firedAt) >= keptSince
        ? [
            {
              key: row.id,
              alertId: row.id,
              note: row.message ?? null,
              sentBy: [],
              watched: watchedBy(row, own),
              condition: conditionOf(row),
              targetPrice: row.targetPrice,
              firedPrice: null,
              firedAt: row.firedAt,
            },
          ]
        : [],
    ),
  ].sort((a, b) => Date.parse(b.firedAt) - Date.parse(a.firedAt));
}
