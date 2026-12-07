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
  type VenueOrderType,
} from '@intafaced/venue-contracts';
import type { ZodType } from 'zod';
import type { ApiResult } from '../../../shared/api';
import { READS_HELD } from './poll';

/**
 * A person's own fills, balances, positions, account mode, margin summary, value history, open orders, orders by client id, order
 * history, leverage, isolated margin, funding payments and fee tier on the venue, read from their own browser.
 *
 * The test network limits each IP by the weight of its reads a minute. Through svc-trade's door, every desk's own-wallet
 * reads left from the box's one IP, and one trading tester spent more than all of it. Where the door names the venue's
 * public read endpoint (`walletReads` on its status: the live test network only), these reads go there straight from
 * this browser, by the wallet's address with no key, so they count against the person's own IP. The answers are parsed
 * by the venue adapter's own code and checked against the door's own reply schemas, so a screen sees the same shapes
 * either way. Anything else (a sub-account, another venue, a recording played back, a door that names none) reads
 * through the door as before.
 */

/** The door's `walletReads`: the venue's public read endpoint and the perp DEXs it is read on. */
export interface WalletReadsTarget {
  readonly venueId: string;
  readonly baseUrl: string;
  readonly perpDexs: readonly string[];
}

/** The reads made from the browser: the ones each open desk polls. */
export type WalletRead =
  | 'fills'
  | 'balances'
  | 'positions'
  | 'accountMode'
  | 'accountSummary'
  | 'accountHistory'
  | 'openOrders'
  | 'orderByClientId'
  | 'orderHistory'
  | 'leverage'
  | 'isolatedMargin'
  | 'fundingPayments'
  | 'feeTier'
  | 'agents'
  | 'departures';

/** An order-history read's filters and page marker, as the door's `/orders/history` takes them (`parseHistoryQuery`). */
export type WalletHistoryQuery = Readonly<Record<string, string | undefined>>;

export interface WalletReader {
  readonly venueId: string;
  /**
   * `arg` is the start time of a fills read (`since`), the client order id of an `orderByClientId` read, the range of an
   * `accountHistory` read, the filters and page marker of an `orderHistory` read, the market of a `leverage` or
   * `isolatedMargin` read, and the start time of a `fundingPayments` read.
   */
  read<T>(read: WalletRead, owner: string, schema: ZodType<T>, arg?: string | WalletHistoryQuery): Promise<ApiResult<T>>;
  /** After the person's own signed action: what this page kept of their reads is read again. */
  forgetOwnReads(): void;
}

/**
 * The person's own order labels for `owner` (J-derivatives-04 #2) and the type each order was placed as, by
 * lower-case venue client order id: the venue knows neither, so they come from the door's record
 * (`trade.venueOrderLabels.list`), which reads nothing at the venue.
 */
export type OwnOrderLabels = (
  owner: string,
) => Promise<ApiResult<{ readonly labels: ReadonlyMap<string, string>; readonly types: ReadonlyMap<string, VenueOrderType> }>>;

/**
 * Built once per target: the adapter keeps the venue's listing (coin names to symbols) for a minute. An order read adds
 * the person's own labels from `labels`, kept until an order shows that was not there when they were read, or the
 * person's own signed action: a label is set only when its order is signed, so a kept list covers every order it saw.
 */
export function walletReader(
  target: WalletReadsTarget,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  labels: OwnOrderLabels = async () => ({ ok: true, data: { labels: new Map(), types: new Map() } }),
): WalletReader {
  const reads = new HyperliquidWalletReads({
    fetch: (input, init) => fetchImpl(input, init),
    perpDexs: target.perpDexs,
    warn: (message) => console.warn(message),
  });
  const keptLabels = new Map<
    string,
    { notes: { labels: ReadonlyMap<string, string>; types: ReadonlyMap<string, VenueOrderType> }; seen: Set<string> }
  >();
  const labelled = async (owner: string, orders: readonly UserVenueOrder[]): Promise<ApiResult<UserVenueOrder[]>> => {
    const ids = orders.flatMap((o) => (o.venueClientOrderId ? [o.venueClientOrderId.toLowerCase()] : []));
    let kept = keptLabels.get(owner);
    if (!kept || ids.some((id) => !kept!.seen.has(id))) {
      const read = await labels(owner);
      if (!read.ok) return read;
      kept = { notes: read.data, seen: new Set(ids) };
      keptLabels.set(owner, kept);
    }
    const notes = kept.notes;
    return { ok: true, data: orders.map((o) => withOwnOrderLabel(o, notes.labels, notes.types)) };
  };
  return {
    venueId: target.venueId,
    forgetOwnReads: () => {
      reads.forgetOwnReads();
      keptLabels.clear();
    },
    async read<T>(read: WalletRead, owner: string, schema: ZodType<T>, arg?: string | WalletHistoryQuery): Promise<ApiResult<T>> {
      const account: UserVenueAccount = { venueId: target.venueId, owner: owner.trim().toLowerCase(), subAccount: null };
      let value: unknown;
      try {
        if (read === 'orderHistory') {
          // The door's own paging, filters and refusals (venue-contracts order-history.ts), over the venue's whole history.
          const query = parseHistoryQuery(typeof arg === 'object' ? arg : {});
          const history = await reads.orderHistory(account);
          const shown = await labelled(
            account.owner,
            history.value.map((r) => r.order),
          );
          if (!shown.ok) return shown;
          const records = history.value.map((r, i) => ({ ...r, order: shown.data[i]! }));
          value = historyPage({ ...history, value: records }, query, reads.venue.displayName);
        } else if (read === 'fills' || read === 'fundingPayments') {
          const from = new Date(typeof arg === 'string' ? arg : '');
          if (Number.isNaN(from.getTime())) return refused('error', 'trade.venue.invalid_since', 'since is required (an ISO time)', 400);
          value = read === 'fills' ? await reads.fills(account, from) : await reads.fundingPayments(account, from);
        } else if (read === 'leverage' || read === 'isolatedMargin') {
          if (typeof arg !== 'string' || arg === '') return refused('error', 'trade.venue_request_invalid', 'symbol is required', 400);
          value = read === 'leverage' ? await reads.leverage(account, arg) : await reads.isolatedMargin(account, arg);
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
          if (!shown.ok) return shown;
          value = { ...open, value: shown.data };
        } else if (read === 'orderByClientId') {
          const one = await reads.orderByClientId(account, typeof arg === 'string' ? arg : '');
          if (one.value === null) value = one;
          else {
            const shown = await labelled(account.owner, [one.value]);
            if (!shown.ok) return shown;
            value = { ...one, value: shown.data[0] };
          }
        } else if (read === 'agents') {
          value = await reads.agents(account);
        } else if (read === 'departures') {
          // The venue's adapter reads no list of sends out yet: refused as the door refuses it, never a guessed list.
          return refused('error', 'trade.venue.not_offered', `${reads.venue.displayName} publishes no list of sends out here`, 422);
        } else if (read === 'feeTier') {
          value = { ...(await reads.feeStatus(account)), test: isTestVenue(reads.venue) };
        } else value = await reads.positions(account);
      } catch (err) {
        // The door answers an unusable filter or page marker 400 in the same words (user-venue-door.ts `orderHistory`).
        if (err instanceof VenueHistoryQueryError) return refused('error', err.code, err.message, 400);
        if (err instanceof VenueReadsHeldError) return refused('unreachable', READS_HELD, '', 429);
        if (err instanceof VenueRefusalError) {
          const down = err.refusal.code === 'venue_down';
          return refused(down ? 'unreachable' : 'error', `trade.venue.${err.refusal.code}`, err.refusal.detail, down ? 503 : 422);
        }
        return refused('error', 'trade.venue.wallet_read_failed', err instanceof Error ? err.message : String(err));
      }
      // The same wire form the door sends (every Amount a decimal string), checked by the door's own reply schema.
      const parsed = schema.safeParse(JSON.parse(JSON.stringify(encodeVenueWire(value))));
      if (!parsed.success) return refused('invalid_response', 'trade.venue.wallet_read_invalid', parsed.error.message);
      return { ok: true, data: parsed.data };
    },
  };
}

function refused(reason: 'unreachable' | 'error' | 'invalid_response', code: string, message: string, status?: number): ApiResult<never> {
  return { ok: false, reason, code, message, ...(status === undefined ? {} : { status }) };
}
