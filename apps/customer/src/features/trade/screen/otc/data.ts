import type { DeskStatus, RoomApi } from '../rooms/api';
import { ROOM_INTERVALS, usePrivateRead, usePublicRead } from '../rooms/read';
import type { Loadable } from '../rooms/ui';

export const useDeskStatus = (api: RoomApi): Loadable<DeskStatus> =>
  usePrivateRead<DeskStatus>('otc-desk-status', (signal) => api.deskStatus(signal), ROOM_INTERVALS.deskStatus);

export interface PairOption {
  symbol: string;
  base: string;
  quote: string;
  lot: string | null;
}

export function usePairs(api: RoomApi): Loadable<PairOption[]> {
  return usePublicRead<PairOption[]>(
    'otc-pairs',
    async (signal) => {
      const result = await api.markets(signal);
      if (!result.ok) return result;
      const seen = new Set<string>();
      const pairs: PairOption[] = [];
      for (const m of result.data) {
        if (!m.spot || m.paper || !m.orderable || seen.has(m.symbol)) continue;
        seen.add(m.symbol);
        pairs.push({ symbol: m.symbol, base: m.base, quote: m.quote, lot: m.precision.amount });
      }
      return { ok: true, data: pairs };
    },
    ROOM_INTERVALS.markets,
  );
}
