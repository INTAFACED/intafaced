import { useMemo } from 'react';
import { sumOf, dec, decOrNull } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import { VENUE_DOOR_OFF } from '../../../data/venue-market-states';
import { useResource } from '../../../shared/resource';
import { createVenueAccountApi } from '../../protocol';
import { useSession } from '../../session';
import { useTradingAddress, useVenueApi, useVenueMode } from '../../trade';
import type { TradingMove, ValuePoint, VenueRange } from './pnl-result';

export interface TradingHistory {
  readonly value: readonly ValuePoint[] | null;
  readonly pnl: readonly ValuePoint[];
  readonly dollarsUsd: Decimal | null;
  readonly deposits: readonly TradingMove[] | null;
  readonly withdrawals: readonly TradingMove[] | null;
}

export type TradingRead =
  { status: 'none' } | { status: 'loading' } | { status: 'failed'; retry: () => void } | { status: 'ready'; data: TradingHistory };

export function useVenueIsTest(): boolean {
  const venue = useVenueMode();
  return venue.mode === 'on' && venue.status.available && venue.status.test;
}

const DOLLAR = /^(USDC|USDT|USD)(-PERP)?$/;

export function useTradingHistory(range: VenueRange): TradingRead {
  const owner = useTradingAddress();
  const { api } = useSession();
  const venue = useVenueApi();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const { resource, reload } = useResource<TradingHistory | null>(
    async (signal) => {
      if (!owner) return { ok: true, data: null };
      const [history, balances, deposits, withdrawals] = await Promise.all([
        venue.accountHistory(owner, range, signal),
        venue.balances(owner, signal),
        account.deposits(owner, signal),
        account.withdrawals(owner, signal),
      ]);
      if (!history.ok) return history.code === VENUE_DOOR_OFF ? { ok: true, data: null } : history;
      const { accountValue, pnl, asset } = history.data.value;
      if (!pnl.known) return { ok: false, reason: 'not_supported', code: 'venue.history_unknown', message: '' };
      return {
        ok: true,
        data: {
          value: accountValue.known ? accountValue.value : null,
          pnl: pnl.value,
          dollarsUsd: balances.ok
            ? decOrNull(sumOf(balances.data.value.filter((b) => DOLLAR.test(b.asset) && b.asset !== asset).map((b) => dec(b.total) ?? 0n)))
            : null,
          deposits: deposits.ok
            ? deposits.data.value
                .filter((d) => d.status === 'credited' && DOLLAR.test(d.asset))
                .map((d) => ({ amount: d.amount, at: d.seenAt }))
            : null,
          withdrawals: withdrawals.ok
            ? withdrawals.data.value.filter((w) => DOLLAR.test(w.asset)).map((w) => ({ amount: w.amount, at: w.askedAt }))
            : null,
        },
      };
    },
    `pnl-trading-history:${owner ?? ''}:${range}`,
  );
  if (!owner) return { status: 'none' };
  if (resource.status === 'loading') return { status: 'loading' };
  if (resource.status === 'failed') return { status: 'failed', retry: reload };
  return resource.data === null ? { status: 'none' } : { status: 'ready', data: resource.data };
}
