import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import {
  CHART_TEMPLATES_NAMESPACE,
  DESK_LAYOUTS_NAMESPACE,
  DESK_SETTINGS_NAMESPACE,
  TICKET_DEFAULTS_NAMESPACE,
  WATCHLISTS_NAMESPACE,
} from '@intafaced/contracts/desk-preference-namespaces';
import { IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import type { SessionController } from '../features/session/session-restore';
import { createApiClient, type ApiClient } from '../shared/api';
import type { Startable } from '../shared/running';
import { keptOpening, type DeskOpening, type OpeningChart } from './desk-opening';
import { DESK_PATHS } from './desk-paths';

const DESK_READS: readonly Parameters<ApiClient['prime']>[0][] = [
  { record: BANK_BUSINESS_LIST, input: { limit: 50 } },
  { path: '/venue/status' },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: DESK_SETTINGS_NAMESPACE } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: TICKET_DEFAULTS_NAMESPACE } },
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

const ARRIVAL_READS: typeof DESK_READS = [{ path: '/venue/status' }];
const GUEST_READS: typeof DESK_READS = [{ path: '/venue/market-states' }, { path: '/venue/tickers' }];

const FIRST_CHART = { interval: '5m', limit: 240 } as const;

function chartsOf(symbol: string, kept: DeskOpening | null): readonly OpeningChart[] {
  if (!kept) return [{ symbol, ...FIRST_CHART }];
  return kept.charts.map((chart) => (chart.symbol === kept.symbol ? { ...chart, symbol } : chart));
}

const candleReads = (path: string, charts: readonly OpeningChart[]): typeof DESK_READS =>
  charts.map(({ symbol, interval, limit }) => ({ path, query: { symbol, interval, limit } }));

const marketReads = (symbol: string, kept: DeskOpening | null): typeof DESK_READS => [
  { path: '/venue/best-prices', query: { symbol } },
  { path: '/venue/book', query: { symbol, depth: 10 } },
  { path: '/venue/trades', query: { symbol, limit: 30 } },
  ...candleReads('/venue/candles', chartsOf(symbol, kept)),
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

type Prime = Pick<ApiClient, 'prime'>;
type Arrival = { userId: string | null; search: string; firstTime: boolean };

export function primeOpeningReads(api: Prime, { userId, search, firstTime }: Arrival): Promise<void> {
  const requested = new URLSearchParams(search).get('symbol');
  const kept = keptOpening(userId);
  const guess = requested ?? kept?.symbol ?? null;
  const ask = (reads: typeof DESK_READS) => reads.forEach((read) => void api.prime(read));
  if (userId === null) {
    if (guess) ask(candleReads('/venue/chart-candles', chartsOf(guess, kept)));
    ask(GUEST_READS);
    return Promise.resolve();
  }
  if (guess) ask(marketReads(guess, kept));
  const marketsRead = api
    .prime({ path: '/venue/markets' })
    .then((answer) => answer?.clone().json())
    .then((body: unknown) => {
      const symbol = openingMarket(body, guess);
      if (symbol && symbol !== guess) ask(marketReads(symbol, kept));
    })
    .catch(() => undefined);
  ask(firstTime ? DESK_READS : ARRIVAL_READS);
  return marketsRead;
}

export function deskArrivals(controller: Pick<SessionController, 'getState' | 'subscribe'>): Startable {
  let at: string | null = null;
  let firstTime = true;
  let unsubscribe = () => {};
  const look = () => {
    const { pathname, search } = location;
    if (!DESK_PATHS.has(pathname)) {
      at = null;
      return;
    }
    const { session, restoring, restoreFailed } = controller.getState();
    const who = session?.userId ?? 'guest';
    if (at === `${who} ${pathname}` || (!session && (restoring || restoreFailed))) return;
    at = `${who} ${pathname}`;
    void primeOpeningReads(createApiClient({ token: () => session?.accessToken }), { userId: session?.userId ?? null, search, firstTime });
    if (session) firstTime = false;
  };
  return {
    start() {
      unsubscribe = controller.subscribe(look);
      window.addEventListener('popstate', look, { capture: true });
      look();
    },
    stop() {
      unsubscribe();
      window.removeEventListener('popstate', look, { capture: true });
    },
  };
}
