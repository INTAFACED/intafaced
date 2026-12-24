import type { VenueOrderStatus } from './account.js';
import { venueSymbolBody } from './market.js';
import { VENUE_ORDER_ORIGINS, orderOriginOf, type AsOf, type UserVenueOrderRecord, type VenueOrderOrigin } from './user-venue.js';

export const HISTORY_STATES: readonly VenueOrderStatus[] = ['open', 'partially_filled', 'filled', 'canceled', 'rejected'];
export const HISTORY_PAGE_SIZES: readonly number[] = [20, 50, 100];
export const VENUE_ORDER_LABEL_RE = /^[A-Za-z0-9._:-]{1,36}$/;

export interface VenueHistoryQuery {
  readonly side: 'buy' | 'sell' | null;
  readonly status: VenueOrderStatus | null;
  readonly symbol: string | null;
  readonly origin: VenueOrderOrigin | null;
  readonly label: string | null;
  readonly from: Date | null;
  readonly to: Date | null;
  readonly limit: number;
  readonly before: string | null;
}

export interface VenueHistoryPage {
  readonly venueId: string;
  readonly account?: string;
  readonly venueName?: string;
  readonly orders: readonly UserVenueOrderRecord[];
  readonly next: string | null;
  readonly asOf: Date;
}

export class VenueHistoryQueryError extends Error {
  constructor(
    message: string,
    readonly code: 'trade.invalid_filter' | 'trade.invalid_cursor' | 'trade.order_label_invalid',
  ) {
    super(message);
    this.name = 'VenueHistoryQueryError';
  }
}

const refuse = (words: string): never => {
  throw new VenueHistoryQueryError(words, 'trade.invalid_filter');
};

function time(raw: string | undefined, name: string): Date | null {
  if (raw === undefined || raw === '') return null;
  const at = new Date(raw);
  if (!/^\d{4}-\d\d-\d\dT/.test(raw) || Number.isNaN(at.getTime())) refuse(`${name} “${raw}” isn’t a time we can read`);
  return at;
}

export function parseHistoryQuery(raw: Record<string, string | undefined>): VenueHistoryQuery {
  const side: VenueHistoryQuery['side'] =
    raw.side === undefined || raw.side === ''
      ? null
      : raw.side === 'buy' || raw.side === 'sell'
        ? raw.side
        : refuse(`side “${raw.side}” isn’t a choice we know: buy or sell`);
  const status: VenueOrderStatus | null =
    raw.status === undefined || raw.status === ''
      ? null
      : (HISTORY_STATES.find((s) => s === raw.status) ??
        refuse(`state “${raw.status}” isn’t a choice we know: ${HISTORY_STATES.join(', ')}`));
  const symbol = raw.symbol === undefined || raw.symbol === '' ? null : raw.symbol;
  if (symbol !== null && !/^[A-Za-z0-9]{1,20}-[A-Za-z0-9]{1,20}$/.test(venueSymbolBody(symbol)))
    refuse(`market “${symbol}” isn’t one we know`);
  const origin: VenueOrderOrigin | null =
    raw.origin === undefined || raw.origin === ''
      ? null
      : (VENUE_ORDER_ORIGINS.find((o) => o === raw.origin) ??
        refuse(`origin “${raw.origin}” isn’t a choice we know: ${VENUE_ORDER_ORIGINS.join(', ')}`));
  const label = raw.label === undefined || raw.label === '' ? null : raw.label;
  if (label !== null && !VENUE_ORDER_LABEL_RE.test(label))
    throw new VenueHistoryQueryError('A label is up to 36 letters, digits and . _ : - with no spaces.', 'trade.order_label_invalid');
  const from = time(raw.from, 'from');
  const to = time(raw.to, 'to');
  if (from && to && from.getTime() >= to.getTime()) refuse('the start of the dates must come before their end');
  let limit = HISTORY_PAGE_SIZES[0]!;
  if (raw.limit !== undefined && raw.limit !== '') {
    const n = /^\d{1,4}$/.test(raw.limit) ? Number(raw.limit) : NaN;
    if (!HISTORY_PAGE_SIZES.includes(n)) refuse(`a page holds ${HISTORY_PAGE_SIZES.join(', ')} orders, not “${raw.limit}”`);
    limit = n;
  }
  const before = raw.before === undefined || raw.before === '' ? null : raw.before.toLowerCase();
  return {
    side,
    status,
    symbol,
    origin,
    label,
    from,
    to,
    limit,
    before,
  };
}

export function historyPage(read: AsOf<readonly UserVenueOrderRecord[]>, q: VenueHistoryQuery, venueName?: string): VenueHistoryPage {
  const matching = read.value.filter(
    ({ order, placedAt }) =>
      (q.side === null || order.side === q.side) &&
      (q.status === null || order.status === q.status) &&
      (q.symbol === null || order.symbol === q.symbol) &&
      (q.origin === null || orderOriginOf(order) === q.origin) &&
      (q.label === null || (order.label ?? null) === q.label) &&
      (q.from === null || placedAt.getTime() >= q.from.getTime()) &&
      (q.to === null || placedAt.getTime() < q.to.getTime()),
  );
  let start = 0;
  if (q.before !== null) {
    const at = matching.findIndex((r) => r.order.venueClientOrderId === q.before);
    if (at < 0) throw new VenueHistoryQueryError('that page marker names no order in this history', 'trade.invalid_cursor');
    start = at + 1;
  }
  const orders = matching.slice(start, start + q.limit);
  const last = orders[orders.length - 1];
  const more = start + q.limit < matching.length;
  const next = more && last?.order.venueClientOrderId ? last.order.venueClientOrderId : null;
  const { venueId, account, asOf } = read;
  return { venueId, ...(account === undefined ? {} : { account }), ...(venueName ? { venueName } : {}), orders, next, asOf };
}
