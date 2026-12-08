import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { CHART_TEMPLATES_NAMESPACE } from '@intafaced/contracts/chart-templates-preferences';
import { DESK_LAYOUTS_NAMESPACE } from '@intafaced/contracts/desk-layouts-preferences';
import { DESK_SETTINGS_NAMESPACE } from '@intafaced/contracts/desk-settings-preferences';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { ACCOUNT_DISPLAY_NAMESPACE, IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import { NOTIFY_ALERTS, NOTIFY_LIST } from '@intafaced/contracts/notify-notify-procedures';
import { NOTIFY_UNREAD_COUNT } from '@intafaced/contracts/notify-procedures';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { UI_VIEW_NAMESPACE } from '@intafaced/contracts/ui-view-preferences';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import type { ApiClient } from '../shared/api';
import { primeUrl, type PrimeRead } from '../shared/api-address';

/** The desk's addresses (way-in.ts DESK_PATH, and /trade/perps, which forwards there). */
export const DESK_PATH_LIST = ['/trade/futures', '/trade/perps'];
const DESK_PATHS: ReadonlySet<string> = new Set(DESK_PATH_LIST);

/**
 * The reads the futures desk makes as it opens, signed in: measured on the desk bench's phone
 * (tooling/bench/desk-phone-bench.mjs), each waited for the one before it, about seven round trips one after another
 * (the profiles, the venue door, the desk's settings and layouts, the venue's markets, then the market's prices and
 * the chart's reads). Sent together the moment the page has its session, the desk finds each answer arrived (shared/api.ts,
 * early reads). The address is the one each part sends, input for input; a read the desk no longer makes only ages out.
 */
const DESK_READS: readonly PrimeRead[] = [
  // The shell's, on every signed-in page: the wallet, the inbox's badge, the verification level and the view.
  { record: PROTOCOL_EMBEDDED_WALLET_STATUS },
  { record: NOTIFY_LIST, input: { limit: 10, unreadOnly: true } },
  { record: NOTIFY_UNREAD_COUNT },
  { record: NOTIFY_INBOX_POLICY },
  { record: IDENTITY_KYC_STATUS, input: { limit: 1 } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: UI_VIEW_NAMESPACE } },
  { record: IDENTITY_PREFERENCES_GET, input: { namespace: ACCOUNT_DISPLAY_NAMESPACE } },
  // The desk's.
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

/** The market's own reads, once the venue's list names the market the desk opens on. */
const marketReads = (symbol: string): readonly PrimeRead[] => [
  { path: '/venue/best-prices', query: { symbol } },
  { path: '/venue/book', query: { symbol, depth: 10 } },
  { path: '/venue/trades', query: { symbol, limit: 30 } },
  { path: '/venue/candles', query: { symbol, interval: '5m', limit: 240 } },
];

/**
 * The market the desk opens on when the address names none, as DeskContracts.tsx picks it: the one the address names
 * when the venue lists it, else the venue's first perpetual. A desk layout that links another market reads that one
 * itself; these four reads then only age out.
 */
export function openingMarket(listing: unknown, requested: string | null): string | null {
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

const MARKETS: PrimeRead = { path: '/venue/markets' };

/** Set by the boot script once it has sent these reads itself (app/boot.ts deskReadsScript). */
export const BOOT_READS_GLOBAL = '__ifcBootReads';
/** Stands in for the market's name in `bootReadUrls().market`, sent as `URLSearchParams` writes it. */
export const SYMBOL_SLOT = 'IFCSYMBOLSLOT';

/** The same reads as addresses, for the boot script: the desk's, the venue's markets, then the market's own. */
export function bootReadUrls(): { reads: string[]; markets: string; market: string[] } {
  return { reads: DESK_READS.map(primeUrl), markets: primeUrl(MARKETS), market: marketReads(SYMBOL_SLOT).map(primeUrl) };
}

let sent = false;

/**
 * Sends the desk's opening reads once per page, when the page opened on the desk and has a session. Nothing else on
 * the page changes: each answer waits for the one part that asks for it (shared/api.ts `prime`).
 */
export function primeOpeningReads(api: ApiClient, where: { pathname: string; search: string } = location): void {
  if (sent || !DESK_PATHS.has(where.pathname)) return;
  sent = true;
  // The boot script sent them already, with this same session.
  if ((globalThis as Record<string, unknown>)[BOOT_READS_GLOBAL] === true) return;
  // The venue's markets go first: the market's own reads wait on its answer, and a browser holding six connections to a
  // server sends the rest in turn (measured on the desk bench's phone, sent last it answered 760 ms after it left).
  const requested = new URLSearchParams(where.search).get('symbol');
  void api
    .prime(MARKETS)
    .then((answer) => answer?.clone().json())
    .then((body: unknown) => {
      const symbol = openingMarket(body, requested);
      if (symbol) for (const read of marketReads(symbol)) void api.prime(read);
    })
    .catch(() => undefined);
  for (const read of DESK_READS) void api.prime(read);
}

/** Tests only: lets the next call send again. */
export function resetOpeningReadsForTest(): void {
  sent = false;
}
