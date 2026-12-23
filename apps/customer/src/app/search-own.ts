import { useMemo } from 'react';
import { useOwnExits, useTradingAddress, useVenueAccount } from '../features/trade';
import { formatAmount, parseAmount } from '../shared/money';
import { usePreferences } from '../shared/preferences';
import type { CommandValues } from '../shared/command-values';
import type { OwnAccount } from './search-answers';

const FUTURES_CASH = 'USDC-PERP';

export interface OwnFigures extends OwnAccount {
  ready: string | null;
}

export function useSearchOwner(values: CommandValues): string | null {
  const made = useTradingAddress();
  return values.trader ?? made ?? values.wallet?.toLowerCase() ?? null;
}

/** `stops`: the sentence is about a stop, so it matters which of them were placed here. */
export function useOwnAccount(values: CommandValues, asked: boolean, stops = false): OwnFigures {
  const { hideBalances } = usePreferences();
  const known = useSearchOwner(values);
  const owner = asked ? known : null;
  const read = useVenueAccount(owner, { positions: true });
  const exits = useOwnExits(stops ? owner : null);
  const positions = read.positions.data?.value ?? null;
  const orders = read.openOrders.data?.value ?? null;
  const balances = read.balances.data?.value ?? null;
  return useMemo(
    () => ({
      connected: owner !== null,
      owner: owner?.toLowerCase() ?? null,
      hidden: hideBalances,
      positions: positions && positions.filter((position) => parseAmount(position.size) > 0n),
      orders,
      exits,
      spotFree: balances && ((coin: string) => balances.find((row) => row.asset === coin)?.free ?? formatAmount(0n)),
      ready: balances?.find((row) => row.asset === FUTURES_CASH)?.free ?? null,
    }),
    [owner, hideBalances, positions, orders, exits, balances],
  );
}
