import { useMemo } from 'react';
import { useTradingAddress, useVenueAccount } from '../features/trade';
import { formatAmount, parseAmount } from '../shared/money';
import { usePreferences } from '../shared/preferences';
import type { CommandValues } from '../shared/command-values';
import type { OwnAccount } from './search-answers';

const FUTURES_CASH = 'USDC-PERP';

export interface OwnFigures extends OwnAccount {
  ready: string | null;
  owner: string | null;
}

export function useOwnAccount(values: CommandValues, asked: boolean): OwnFigures {
  const { hideBalances } = usePreferences();
  const made = useTradingAddress();
  const owner = asked ? (values.trader ?? made ?? values.wallet?.toLowerCase() ?? null) : null;
  const read = useVenueAccount(owner, { positions: true });
  const positions = read.positions.data?.value ?? null;
  const orders = read.openOrders.data?.value ?? null;
  const balances = read.balances.data?.value ?? null;
  return useMemo(
    () => ({
      owner,
      connected: owner !== null,
      hidden: hideBalances,
      positions: positions && positions.filter((position) => parseAmount(position.size) > 0n),
      orders,
      spotFree: balances && ((coin: string) => balances.find((row) => row.asset === coin)?.free ?? formatAmount(0n)),
      ready: balances?.find((row) => row.asset === FUTURES_CASH)?.free ?? null,
    }),
    [owner, hideBalances, positions, orders, balances],
  );
}
