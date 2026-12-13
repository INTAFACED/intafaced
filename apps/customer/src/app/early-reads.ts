import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { CHART_TEMPLATES_NAMESPACE } from '@intafaced/contracts/chart-templates-preferences';
import { DESK_LAYOUTS_NAMESPACE } from '@intafaced/contracts/desk-layouts-preferences';
import { DESK_SETTINGS_NAMESPACE } from '@intafaced/contracts/desk-settings-preferences';
import { IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import type { ApiClient } from '../shared/api';
import { DESK_PATHS } from './desk-paths';

const DESK_READS: readonly Parameters<ApiClient['prime']>[0][] = [
  { record: BANK_BUSINESS_LIST, input: { limit: 50 } },
  { path: '/venue/status' },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: DESK_SETTINGS_NAMESPACE } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: DESK_LAYOUTS_NAMESPACE } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: CHART_TEMPLATES_NAMESPACE } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: WATCHLISTS_NAMESPACE } },
  { record: NOTIFY_ALERTS, input: { limit: 100 } },
  { path: '/charts/owner-values' },
  { path: '/venue/chart-markets' },
  { path: '/venue/tickers' },
  { path: '/venue/market-states' },
  { path: '/time' },
];

const marketReads = (symbol: string): readonly Parameters<ApiClient['prime']>[0][] => [
  { path: '/venue/best-prices', query: { symbol } },
  { path: '/venue/book', query: { symbol, depth: 10 } },
  { path: '/venue/trades', query: { symbol, limit: 30 } },
  { path: '/venue/candles', query: { symbol, interval: '5m', limit: 240 } },
];

function openingMarket(listing: unknown, requested: string | null): string | null {
  const rows = Array.isArray(listing)
    ? listing
    : Array.isArray((listing as { value?: unknown } | null)?.value)
      ? (listing as { value: unknown[] }).value
      : [];
  const perps = rows.filter(
    (m): m is { symbol: string; kind: string } =>
      typeof m === 'object' &&
      m !== null &&
      (m as { kind?: unknown }).kind === 'perpetual' &&
      typeof (m as { symbol?: unknown }).symbol === 'string',
  );
  return perps.find((m) => m.symbol === requested)?.symbol ?? perps[0]?.symbol ?? null;
}

let sent = false;

export function primeOpeningReads(api: ApiClient, where: { pathname: string; search: string } = location): void {
  if (sent || !DESK_PATHS.has(where.pathname)) return;
  sent = true;
  const requested = new URLSearchParams(where.search).get('symbol');
  void api
    .prime({ path: '/venue/markets' })
    .then((answer) => answer?.clone().json())
    .then((body: unknown) => {
      const symbol = openingMarket(body, requested);
      if (symbol) for (const read of marketReads(symbol)) void api.prime(read);
    })
    .catch(() => undefined);
  for (const read of DESK_READS) void api.prime(read);
}
