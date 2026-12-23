import { useMemo } from 'react';
import type { VenueFill, VenueMarket, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { POSITION_REFRESH_MS, tradingAccounts } from '../../home';
import { usePolled } from '../../protocol';
import { useSession } from '../../session';
import { useTradingAddress, venueApi } from '../../trade';
import { PERP_WINDOW_DAYS, perpBook, type PerpBook } from './pnl-perps';

type PerpKnown = { status: 'none' } | { status: 'ready'; data: PerpBook; asOf: string };
export type PerpRead = PerpKnown | { status: 'loading' } | { status: 'failed'; message: string };

const DAY_MS = 86_400_000;
const HISTORY_REFRESH_MS = 60_000;
const windowStart = () => new Date(Date.now() - PERP_WINDOW_DAYS * DAY_MS).toISOString();
const unread = () => authoredRefusal('error', { key: 'loadFailed' });

type Api = ReturnType<typeof useSession>['api'];

/** The accounts whose perpetuals count, the same ones as on Home: the wallet in use, else every trading account the person has saved. */
async function perpAccounts(api: Api, userId: string | null, inUse: string | null, signal: AbortSignal): Promise<ApiResult<string[]>> {
  if (inUse) return { ok: true, data: [inUse] };
  if (!userId) return { ok: true, data: [] };
  const saved = await tradingAccounts(api, signal);
  if (!saved.ok) return saved;
  const { owners, ownUnread } = saved.data;
  return owners.length === 0 && ownUnread ? unread() : { ok: true, data: owners };
}

interface Trades {
  readonly fills: readonly VenueFill[];
  readonly markets: ApiResult<{ value: VenueMarket[] }>;
}

/**
 * One person's perpetuals, asked for again and again. The open positions are read every time. The trades behind them are read
 * once a minute, and as soon as a position changed: a result that left Unrealised is in the trades by then. They are read once
 * more after that, for a venue that lists a trade a moment after it changed the position.
 */
export function perpReader(api: Api, userId: string | null, inUse: string | null) {
  const venue = venueApi(api);
  const since = windowStart();
  let accounts: string[] | null = null;
  let last: (Trades & { held: string; settled: boolean; readAt: number }) | null = null;

  async function readPositions(owners: readonly string[], signal: AbortSignal) {
    const positions: VenuePosition[] = [];
    let asOf = '';
    for (const read of await Promise.all(owners.map((owner) => venue.positions(owner, signal)))) {
      if (!read.ok) return read;
      positions.push(...read.data.value);
      if (asOf === '' || read.data.asOf < asOf) asOf = read.data.asOf;
    }
    return { ok: true as const, data: { positions, asOf } };
  }
  async function readTrades(owners: readonly string[], signal: AbortSignal) {
    const [markets, reads] = await Promise.all([
      venue.markets(signal),
      Promise.all(owners.map((owner) => venue.fills(owner, since, signal))),
    ]);
    const fills: VenueFill[] = [];
    for (const read of reads) {
      if (!read.ok) return read;
      fills.push(...read.data.value);
    }
    return { ok: true as const, data: { fills, markets } };
  }

  return async (signal: AbortSignal): Promise<ApiResult<PerpKnown>> => {
    if (accounts === null) {
      const read = await perpAccounts(api, userId, inUse, signal);
      if (!read.ok) return read;
      accounts = read.data;
    }
    const owners = accounts;
    if (owners.length === 0) return { ok: true, data: { status: 'none' } };
    const due = last === null || !last.settled || Date.now() - last.readAt >= HISTORY_REFRESH_MS;
    const [now, early] = await Promise.all([readPositions(owners, signal), due ? readTrades(owners, signal) : null]);
    if (!now.ok) return now;
    const { positions, asOf } = now.data;
    const held = JSON.stringify(positions.map((p) => [p.symbol, p.side, p.size, p.entryPrice]).sort());
    const changed = last !== null && last.held !== held;
    const perpsOf = ({ markets }: Trades) =>
      new Set([...(markets.ok ? markets.data.value.filter((m) => m.kind === 'perpetual') : []), ...positions].map((m) => m.symbol));
    const read = early ?? (changed ? await readTrades(owners, signal) : null);
    if (read?.ok) {
      const { fills, markets } = read.data;
      const perps = perpsOf(read.data);
      // Without the venue's list, a trade in a market with no open position can't be told apart from a coin trade.
      if (markets.ok || fills.every((fill) => perps.has(fill.symbol)))
        last = { fills, markets, held, settled: !changed, readAt: Date.now() };
      else if (last === null || changed) return markets;
    } else if (read && (last === null || changed)) return read;
    if (last === null) return unread();
    return { ok: true, data: { status: 'ready', data: perpBook(positions, last.fills, perpsOf(last)), asOf } };
  };
}

/** Follows the venue at Home's pace while the page is on screen. A read that fails keeps the last figures, with the time they were read. */
export function useVenuePerps(): PerpRead {
  const owner = useTradingAddress();
  const { api, userId } = useSession();
  const read = useMemo(() => perpReader(api, userId, owner), [api, userId, owner]);
  const { data, failure } = usePolled<PerpKnown>(
    (signal) => read(signal).catch(unread),
    `pnl-perps:${userId}:${owner ?? ''}`,
    POSITION_REFRESH_MS,
    'foreground',
  );
  if (!owner && !userId) return { status: 'none' };
  if (data) return data;
  return failure ? { status: 'failed', message: failure.message } : { status: 'loading' };
}

type FundingKnown = { status: 'none' } | { status: 'ready'; payments: readonly { amount: string; asset: string }[] };
export type FundingRead = FundingKnown | { status: 'loading' } | { status: 'failed' };

export function useVenueFunding(): FundingRead {
  const owner = useTradingAddress();
  const { api, userId } = useSession();
  const since = useMemo(windowStart, []);
  const readFunding = async (signal: AbortSignal): Promise<ApiResult<FundingKnown>> => {
    const accounts = await perpAccounts(api, userId, owner, signal);
    if (!accounts.ok) return accounts;
    if (accounts.data.length === 0) return { ok: true, data: { status: 'none' } };
    const venue = venueApi(api);
    const payments: { amount: string; asset: string }[] = [];
    for (const read of await Promise.all(accounts.data.map((address) => venue.fundingPayments(address, since, signal)))) {
      if (!read.ok) return read;
      payments.push(...read.data.value);
    }
    return { ok: true, data: { status: 'ready', payments } };
  };
  const { data, failure } = usePolled<FundingKnown>(
    (signal) => readFunding(signal).catch(unread),
    `pnl-funding:${userId}:${owner ?? ''}`,
    HISTORY_REFRESH_MS,
    'foreground',
  );
  if (!owner && !userId) return { status: 'none' };
  return data ?? { status: failure ? 'failed' : 'loading' };
}
