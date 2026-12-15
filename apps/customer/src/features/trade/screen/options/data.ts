import { useMemo } from 'react';
import type { Order } from '../../trade-api';
import type { OptionQuote, OptionsPolicy, ListedMarket, PaperOptionPosition, PaperOptionsAccount } from '../rooms/api';
import { ROOM_INTERVALS, usePrivateRead, usePublicRead, useRoomApi } from '../rooms/read';
import type { Loadable } from '../rooms/ui';
import { PAPER_ACCOUNT_KEY, PAPER_POSITIONS_KEY, useClosedOrders, useOpenOrders } from '../desk/data';

export function useOptionsPolicy(): Loadable<OptionsPolicy> {
  const api = useRoomApi();
  return usePublicRead('options-policy', (signal) => api.optionsPolicy(signal), ROOM_INTERVALS.policy);
}

export function useOptionMarkets(enabled = true): Loadable<ListedMarket[]> {
  const api = useRoomApi();
  return usePublicRead(
    'options-markets',
    async (signal) => {
      const result = await api.markets(signal);
      return result.ok ? { ok: true, data: result.data.filter((market) => market.option) } : result;
    },
    ROOM_INTERVALS.markets,
    enabled,
  );
}

export function useOptionQuotes(underlying: string): ReadonlyMap<string, OptionQuote> {
  const api = useRoomApi();
  const read = usePrivateRead(
    `options-quotes:${underlying}`,
    (signal) => api.optionsCatalogue(underlying, signal),
    ROOM_INTERVALS.deskStatus,
  );
  return useMemo(() => new Map(read.status === 'ready' ? read.data.rows.map((row) => [row.symbol, row]) : []), [read]);
}

function onlyOptions(load: Loadable<Order[]>, symbols: ReadonlySet<string>): Loadable<Order[]> {
  return load.status === 'ready' ? { ...load, data: load.data.filter((order) => symbols.has(order.symbol)) } : load;
}

export function useOptionOrders(
  symbols: ReadonlySet<string>,
  historyShown: boolean,
): { open: Loadable<Order[]>; closed: Loadable<Order[]> } {
  const open = useOpenOrders();
  const closed = useClosedOrders(historyShown);
  return useMemo(() => ({ open: onlyOptions(open, symbols), closed: onlyOptions(closed, symbols) }), [open, closed, symbols]);
}

export function usePaperOptionsAccount(enabled = true): Loadable<PaperOptionsAccount> {
  const api = useRoomApi();
  return usePrivateRead(PAPER_ACCOUNT_KEY, (signal) => api.paperOptionsAccount(signal), ROOM_INTERVALS.deskStatus, enabled);
}

export function usePaperOptionPositions(enabled = true): Loadable<PaperOptionPosition[]> {
  const api = useRoomApi();
  return usePrivateRead(PAPER_POSITIONS_KEY, (signal) => api.paperOptionsPositions(signal), ROOM_INTERVALS.deskStatus, enabled);
}
