import { useCallback, useMemo, useRef, useState } from 'react';
import type { ApiResult } from '../../../../shared/api';
import { useEventListener, useInterval, useWhenSet } from '../../../../shared/outside';
import type { DeskStatus, OtcMakers, RfqBoard, RfqQuote, RoomApi } from '../rooms/api';
import { ROOM_INTERVALS, usePrivateRead, usePublicRead } from '../rooms/read';
import { roomWords, type Words } from '../rooms/refusals';
import { forgetId, readIds, rememberId } from '../rooms/store';
import type { Loadable } from '../rooms/ui';
import { lifecycleOf, sameQuote, type ReadQuote } from './model';

export function useDeskStatus(api: RoomApi): Loadable<DeskStatus> {
  return usePrivateRead<DeskStatus>('otc-desk-status', (signal) => api.deskStatus(signal), ROOM_INTERVALS.deskStatus);
}

export function useOtcMakers(api: RoomApi): Loadable<OtcMakers> {
  return usePrivateRead<OtcMakers>('otc-makers', (signal) => api.otcMakers(signal), ROOM_INTERVALS.deskStatus);
}

const BOARD_LOOKBACK_MS = 24 * 3_600_000;
const BOARD_LIMIT = 50;

export function useRfqBoard(api: RoomApi): Loadable<RfqBoard> {
  return usePrivateRead<RfqBoard>(
    'otc-rfq-board',
    (signal) => {
      const now = Date.now();
      const window = {
        from: new Date(now - BOARD_LOOKBACK_MS).toISOString(),
        to: new Date(now + 60_000).toISOString(),
        limit: BOARD_LIMIT,
      };
      return api.rfqBoard(window, signal);
    },
    ROOM_INTERVALS.progress,
  );
}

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

export type QuoteEntry =
  | { status: 'loading' }
  | { status: 'ready'; quote: RfqQuote; readAt: number }
  | { status: 'refused'; words: Words }
  | { status: 'error' };

async function readQuote(api: RoomApi, quoteId: string, signal?: AbortSignal): Promise<ApiResult<RfqQuote>> {
  const result = await api.rfqGet(quoteId, signal);
  if (result.ok && !sameQuote(quoteId, result.data))
    return { ok: false, reason: 'invalid_response', message: 'The desk answered with a different quote.' };
  return result;
}

function entryOf(result: ApiResult<RfqQuote>, now: number): QuoteEntry {
  if (result.ok) return { status: 'ready', quote: result.data, readAt: now };
  if (result.reason === 'unreachable' || result.reason === 'aborted') return { status: 'error' };
  return { status: 'refused', words: roomWords(result) };
}

const WATCH_EVERY_MS = ROOM_INTERVALS.quote;

export function useQuoteBook(api: RoomApi, userId: string | null, linkedId: string | null, watched: string | null) {
  const [stored, setStored] = useState<string[]>(() => readIds('rfq', userId));
  const [entries, setEntries] = useState<Record<string, QuoteEntry>>({});
  const requested = useRef(new Set<string>());

  const sync = () => setStored(readIds('rfq', userId));
  useWhenSet(userId ?? '', sync);
  useEventListener(window, 'trade-room-ids-change', sync);

  const ids = useMemo(() => (linkedId && !stored.includes(linkedId) ? [linkedId, ...stored] : stored), [linkedId, stored]);

  const load = useCallback(
    async (id: string): Promise<ApiResult<RfqQuote>> => {
      setEntries((prev) => (prev[id]?.status === 'ready' ? prev : { ...prev, [id]: { status: 'loading' } }));
      const result = await readQuote(api, id);
      setEntries((prev) => ({ ...prev, [id]: entryOf(result, Date.now()) }));
      return result;
    },
    [api],
  );

  useWhenSet(ids, (arrived) => {
    for (const id of arrived) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      void load(id);
    }
  });

  const watchedLife = (() => {
    const entry = watched ? entries[watched] : undefined;
    return entry?.status === 'ready' ? lifecycleOf(entry.quote) : null;
  })();
  useInterval(
    () => {
      if (watched && document.visibilityState === 'visible') void load(watched);
    },
    watched && (watchedLife === 'open' || watchedLife === 'bound') ? WATCH_EVERY_MS : null,
  );

  const open = useCallback(
    async (rawId: string): Promise<{ ok: true } | { ok: false; words: Words }> => {
      const id = rawId.trim();
      const result = await readQuote(api, id);
      if (!result.ok) return { ok: false, words: roomWords(result) };
      requested.current.add(id);
      setEntries((prev) => ({ ...prev, [id]: entryOf(result, Date.now()) }));
      rememberId('rfq', userId, id);
      return { ok: true };
    },
    [api, userId],
  );

  const adopt = useCallback(
    (quote: RfqQuote) => {
      requested.current.add(quote.quoteId);
      setEntries((prev) => ({ ...prev, [quote.quoteId]: { status: 'ready', quote, readAt: Date.now() } }));
      return rememberId('rfq', userId, quote.quoteId);
    },
    [userId],
  );

  const forget = useCallback(
    (id: string) => {
      forgetId('rfq', userId, id);
      requested.current.delete(id);
      setEntries((prev) => {
        const { [id]: _gone, ...rest } = prev;
        return rest;
      });
    },
    [userId],
  );

  const read = useMemo<ReadQuote[]>(
    () =>
      ids.flatMap((id) => {
        const entry = entries[id];
        return entry?.status === 'ready' ? [{ quote: entry.quote, readAt: entry.readAt }] : [];
      }),
    [ids, entries],
  );

  return { ids, entries, read, load, open, adopt, forget };
}
