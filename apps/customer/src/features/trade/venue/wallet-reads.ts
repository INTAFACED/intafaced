import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import {
  USER_VENUE_HISTORY_RANGES,
  VenueHistoryQueryError,
  VenueReadsHeldError,
  VenueRefusalError,
  encodeVenueWire,
  historyPage,
  isTestVenue,
  parseHistoryQuery,
  withOwnOrderLabel,
  type UserVenueAccount,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type VenueOrderType,
} from '@intafaced/venue-contracts';
import type { ZodType } from 'zod';
import type { ApiResult } from '../../../shared/api';
import { readFast } from '../../../shared/read-fast';
import { accountMoved } from './account-moves';
import { READS_HELD } from './poll';

export interface WalletReadsTarget {
  readonly venueId: string;
  readonly baseUrl: string;
  readonly perpDexs: readonly string[];
  readonly live?: boolean;
}

export type WalletRead =
  | 'fills'
  | 'balances'
  | 'positions'
  | 'accountMode'
  | 'accountSummary'
  | 'accountHistory'
  | 'openOrders'
  /** Somebody else's: without our own labels, which our server is asked for by address. */
  | 'theirOpenOrders'
  | 'ordersOverTime'
  | 'orderByClientId'
  | 'orderHistory'
  | 'leverage'
  | 'openingRoom'
  | 'isolatedMargin'
  | 'fundingPayments'
  | 'feeTier'
  | 'referral'
  | 'agents'
  | 'arrivals'
  | 'deposits'
  | 'departures'
  | 'ownMoves'
  | 'loan'
  | 'lending';

export type WalletHistoryQuery = Readonly<Record<string, string | undefined>>;

export interface WalletReader {
  readonly venueId: string;
  read<T>(read: WalletRead, owner: string, schema: ZodType<T>, arg?: string | WalletHistoryQuery, fresh?: boolean): Promise<ApiResult<T>>;
  forgetOwnReads(actionType?: 'order'): void;
}

export type OwnOrderLabels = (
  owner: string,
) => Promise<ApiResult<{ readonly labels: ReadonlyMap<string, string>; readonly types: ReadonlyMap<string, VenueOrderType> }>>;

export function walletReader(
  target: WalletReadsTarget,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  labels: OwnOrderLabels = async () => ({ ok: true, data: { labels: new Map(), types: new Map() } }),
): WalletReader {
  const reads = new HyperliquidWalletReads({
    fetch: (input, init) => fetchImpl(input, init),
    perpDexs: target.perpDexs,
    warn: (message) => console.warn(message),
    ...(target.live
      ? {
          accountStream: {
            onMoved: ({ user, what }) => accountMoved(user, what),
          },
        }
      : {}),
  });
  type LabelNotes = { readonly labels: ReadonlyMap<string, string>; readonly types: ReadonlyMap<string, VenueOrderType> };
  const EMPTY_LABELS: ReadonlyMap<string, string> = new Map();
  const EMPTY_TYPES: ReadonlyMap<string, VenueOrderType> = new Map();
  let labelsGen = 0;
  const keptLabels = new Map<string, { notes: LabelNotes; seen: Set<string> }>();
  /** Last successfully fetched labels/types per owner, kept across forgetOwnReads so a subsequent svc-trade outage preserves known metadata. */
  const knownNotes = new Map<string, LabelNotes>();
  const pendingLabels = new Map<string, Promise<ApiResult<LabelNotes>>>();
  const keptHistory = new Map<string, { at: number; venueId: string; asOf: Date; value: readonly UserVenueOrderRecord[] }>();
  const HISTORY_PAGE_CACHE_MS = 5_000;
  const labelled = async (
    owner: string,
    orders: readonly UserVenueOrder[],
  ): Promise<{ readonly orders: UserVenueOrder[]; readonly degraded: boolean }> => {
    const ids = orders.flatMap((o) => (o.venueClientOrderId ? [o.venueClientOrderId.toLowerCase()] : []));
    if (ids.length === 0) return { orders: orders.map((o) => withOwnOrderLabel(o, EMPTY_LABELS, EMPTY_TYPES)), degraded: false };
    let kept = keptLabels.get(owner);
    if (!kept || ids.some((id) => !kept!.seen.has(id))) {
      const gen = labelsGen;
      let inflight = pendingLabels.get(owner);
      if (!inflight) {
        inflight = labels(owner).finally(() => {
          if (pendingLabels.get(owner) === inflight) pendingLabels.delete(owner);
        });
        pendingLabels.set(owner, inflight);
      }
      const read = await inflight.catch(() => null);
      if (!read || !read.ok) {
        const fallback = kept?.notes ?? knownNotes.get(owner);
        return {
          orders: orders.map((o) => withOwnOrderLabel(o, fallback?.labels ?? EMPTY_LABELS, fallback?.types ?? EMPTY_TYPES)),
          degraded: true,
        };
      }
      if (labelsGen === gen) {
        knownNotes.set(owner, read.data);
        const current = keptLabels.get(owner);
        if (current && current.notes === read.data) {
          for (const id of ids) current.seen.add(id);
          kept = current;
        } else {
          kept = { notes: read.data, seen: new Set(ids) };
          keptLabels.set(owner, kept);
        }
      } else {
        kept = { notes: read.data, seen: new Set(ids) };
      }
    }
    const notes = kept.notes;
    return { orders: orders.map((o) => withOwnOrderLabel(o, notes.labels, notes.types)), degraded: false };
  };
  return {
    venueId: target.venueId,
    forgetOwnReads: (actionType) => {
      reads.forgetOwnReads(actionType);
      labelsGen += 1;
      keptLabels.clear();
      pendingLabels.clear();
      keptHistory.clear();
    },
    async read<T>(
      read: WalletRead,
      owner: string,
      schema: ZodType<T>,
      arg?: string | WalletHistoryQuery,
      fresh?: boolean,
    ): Promise<ApiResult<T>> {
      // A loan is read only at our practice exchange, which has no reader here. At the real one nobody borrows through us.
      if (read === 'loan') return refused('error', 'trade.venue.not_offered', '', 422);
      const account: UserVenueAccount = { venueId: target.venueId, owner: owner.trim().toLowerCase(), subAccount: null };
      let value: unknown;
      try {
        if (read === 'orderHistory') {
          const query = parseHistoryQuery(typeof arg === 'object' ? arg : {});
          const cached = query.before !== null ? keptHistory.get(account.owner) : undefined;
          if (cached && Date.now() - cached.at < HISTORY_PAGE_CACHE_MS) {
            value = historyPage(cached, query, reads.venue.displayName);
          } else {
            const histGen = labelsGen;
            const history = await reads.orderHistory(account);
            const shown = await labelled(
              account.owner,
              history.value.map((r) => r.order),
            );
            const records = history.value.map((r, i) => ({ ...r, order: shown.orders[i]! }));
            const enriched = { ...history, value: records };
            if (!shown.degraded && labelsGen === histGen) keptHistory.set(account.owner, { at: Date.now(), ...enriched });
            value = historyPage(enriched, query, reads.venue.displayName);
          }
        } else if (read === 'fills' || read === 'fundingPayments') {
          const from = new Date(typeof arg === 'string' ? arg : '');
          if (Number.isNaN(from.getTime())) return refused('error', 'trade.venue.invalid_since', 'since is required (an ISO time)', 400);
          value = read === 'fills' ? await reads.fills(account, from) : await reads.fundingPayments(account, from);
        } else if (read === 'leverage' || read === 'openingRoom' || read === 'isolatedMargin') {
          if (typeof arg !== 'string' || arg === '') return refused('error', 'trade.venue_request_invalid', 'symbol is required', 400);
          value = read === 'leverage' ? await reads.leverage(account, arg, { fresh: fresh === true }) : await reads[read](account, arg);
        } else if (read === 'balances') value = await reads.balances(account);
        else if (read === 'accountMode') value = await reads.accountMode(account);
        else if (read === 'accountSummary') value = await reads.accountSummary(account);
        else if (read === 'accountHistory') {
          const range = USER_VENUE_HISTORY_RANGES.find((r) => r === arg);
          if (!range) return refused('error', 'trade.venue_request_invalid', 'range is day, week, month or all', 400);
          value = await reads.accountHistory(account, range);
        } else if (read === 'openOrders') {
          const open = await reads.openOrders(account);
          const shown = await labelled(account.owner, open.value);
          value = { ...open, value: shown.orders };
        } else if (read === 'theirOpenOrders') value = await reads.openOrders(account);
        else if (read === 'ordersOverTime') value = await reads.ordersOverTime(account);
        else if (read === 'orderByClientId') {
          const one = await reads.orderByClientId(account, typeof arg === 'string' ? arg : '');
          if (one.value === null) value = one;
          else {
            const shown = await labelled(account.owner, [one.value]);
            value = { ...one, value: shown.orders[0] };
          }
        } else if (read === 'agents') {
          value = await reads.agents(account);
        } else if (read === 'arrivals' || read === 'deposits') {
          value = await reads[read](account);
        } else if (read === 'departures') {
          value = await reads.departures(account);
        } else if (read === 'ownMoves') {
          value = await reads.ownMoves(account);
        } else if (read === 'lending') {
          value = await reads.lentAndOwed(account);
        } else if (read === 'referral') value = await reads.referral(account);
        else if (read === 'feeTier') {
          value = { ...(await reads.feeStatus(account)), test: isTestVenue(reads.venue) };
        } else value = await reads.positions(account);
      } catch (err) {
        if (err instanceof VenueHistoryQueryError) return refused('error', err.code, err.message, 400);
        if (err instanceof VenueReadsHeldError) return refused('unreachable', READS_HELD, '', 429);
        if (err instanceof VenueRefusalError) {
          const down = err.refusal.code === 'venue_down';
          return refused(down ? 'unreachable' : 'error', `trade.venue.${err.refusal.code}`, err.refusal.detail, down ? 503 : 422);
        }
        return refused('error', 'trade.venue.wallet_read_failed', err instanceof Error ? err.message : String(err));
      }
      const wire = encodeVenueWire(value);
      const fast = readFast(schema, wire);
      if (fast.success) return { ok: true, data: fast.data };
      const parsed = schema.safeParse(JSON.parse(JSON.stringify(wire)));
      if (!parsed.success) return refused('invalid_response', 'trade.venue.wallet_read_invalid', parsed.error.message);
      return { ok: true, data: parsed.data };
    },
  };
}

function refused(reason: 'unreachable' | 'error' | 'invalid_response', code: string, message: string, status?: number): ApiResult<never> {
  return { ok: false, reason, code, message, ...(status === undefined ? {} : { status }) };
}
