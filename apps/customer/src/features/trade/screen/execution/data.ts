import { useMemo } from 'react';
import { z } from 'zod';
import { EXECUTION_SPINE } from '@intafaced/contracts/execution-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { useDataEnv, useTicker } from '../../../../data';
import type { Decimal, Loadable } from '../../../../data/types';
import { createTradeApi } from '../../trade-api';
import { useSession } from '../rooms/ui';
import { deskListingSchema, toDeskMarket, type DeskMarket } from '../desk/market';
import { ROOM_INTERVALS, usePrivateRead, usePublicRead, useRoomApi } from '../rooms/read';
import type { AlgoListPage, AlgoParent, AlgoPolicy, AlgoProgress, AlgoResult } from '../rooms/api';
import { compareDecimals } from '../rooms/math';
import { useStoredIds } from './parts';

export type Spine = ProcedureOutput<typeof EXECUTION_SPINE>;

export interface ExecMarket extends DeskMarket {
  taker: Decimal | null;
  maker: Decimal | null;
}

const SPINE_INTERVAL_MS = 300_000;

export function useExecMarkets(): Loadable<ExecMarket[]> {
  const { api } = useSession();
  return usePublicRead<ExecMarket[]>(
    'exec-markets',
    async (signal) => {
      const result = await api.rest('/markets', z.array(deskListingSchema), { query: { limit: 500 }, signal });
      if (!result.ok) return result;
      const rows = result.data
        .filter((m) => m.spot && !m.paper)
        .map((m) => ({ ...toDeskMarket(m), taker: m.taker, maker: m.maker }))
        .sort((a, b) => Number(b.open) - Number(a.open));
      return { ok: true, data: rows };
    },
    ROOM_INTERVALS.markets,
  );
}

export function useAlgoPolicy(): Loadable<AlgoPolicy> {
  const room = useRoomApi();
  return usePrivateRead('exec-policy', (signal) => room.algoPolicy(signal), ROOM_INTERVALS.policy);
}

export function useSpine(): Loadable<Spine> {
  const { api } = useSession();
  return usePrivateRead('exec-spine', (signal) => api.call(EXECUTION_SPINE, undefined, { signal }), SPINE_INTERVAL_MS);
}

export type ParentRead =
  | { id: string; ok: true; parent: AlgoParent; progress: AlgoProgress | null; result: AlgoResult | null }
  | { id: string; ok: false; code: string | null };

async function readParent(room: ReturnType<typeof useRoomApi>, id: string, signal: AbortSignal): Promise<ParentRead> {
  const [parent, progress] = await Promise.all([room.algoGet(id, signal), room.algoProgress(id, signal)]);
  if (!parent.ok) return { id, ok: false, code: parent.code ?? null };
  const filled = progress.ok && compareDecimals(progress.data.filledQty, '0') === 1;
  const result = filled ? await room.algoResult(id, signal) : null;
  return { id, ok: true, parent: parent.data, progress: progress.ok ? progress.data : null, result: result?.ok ? result.data : null };
}

export function useAlgoIds(userId: string | null): { ids: string[]; list: Loadable<AlgoListPage> } {
  const room = useRoomApi();
  const stored = useStoredIds('algo', userId);
  const listed = usePrivateRead('exec-algo-list', (signal) => room.algoList(signal), ROOM_INTERVALS.progress);
  const fromService = listed.status === 'ready' ? listed.data.rows.map((r) => r.id) : [];
  const key = [...stored, '|', ...fromService].join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => [...fromService, ...stored.filter((id) => !fromService.includes(id))], [key]);
  return { ids, list: listed };
}

export function useParents(ids: readonly string[]): Loadable<ParentRead[]> {
  const room = useRoomApi();
  const key = ids.join(',');
  return usePrivateRead<ParentRead[]>(
    `exec-parents:${key}`,
    async (signal) => ({ ok: true, data: await Promise.all(ids.map((id) => readParent(room, id, signal))) }),
    ROOM_INTERVALS.progress,
    ids.length > 0,
  );
}

export function useRefreshParents(ids: readonly string[]): () => void {
  const env = useDataEnv();
  return () => {
    if (env.userId) env.poller.refresh(`exec-parents:${ids.join(',')}:${env.userId}`);
  };
}

export function useLast(symbol: string): Decimal | null {
  const ticker = useTicker(symbol);
  return ticker.status === 'ready' ? ticker.data.last : null;
}

export function useTradeApi() {
  const { api } = useSession();
  return useMemo(() => createTradeApi(api), [api]);
}
