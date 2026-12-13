import type { ConvertPairs, createToolApi } from '../../tool-api';
import { useKept } from '../../../../shared/kept';
import { useResource } from '../../../../shared/resource';
import { keyOf } from '../../../../shared/resource-key';

export type PairsState = { status: 'loading' } | { status: 'ready'; data: ConvertPairs } | { status: 'unread' };

export function useConvertPairs(tools: ReturnType<typeof createToolApi>): PairsState {
  const read = useResource(async (signal) => {
    const result = await tools.convertPairs(signal);
    return { ok: true as const, data: result.ok ? ({ status: 'ready', data: result.data } as const) : ({ status: 'unread' } as const) };
  }, keyOf(tools));
  return useKept<PairsState>(read.resource.status === 'ready' ? read.resource.data : null) ?? { status: 'loading' };
}

export type RouteState = { status: 'loading' } | { status: 'direct' } | { status: 'refused'; code: string } | { status: 'unread' };

export function useConvertRoute(tools: ReturnType<typeof createToolApi>, from: string, to: string): RouteState {
  const read = useResource(
    async (signal): Promise<{ ok: true; data: RouteState }> => {
      const result = await tools.convertRoute({ from, to }, signal);
      if (result.ok) return { ok: true, data: { status: 'direct' } };
      if (result.code?.startsWith('trade.')) return { ok: true, data: { status: 'refused', code: result.code } };
      return { ok: true, data: { status: 'unread' } };
    },
    keyOf(tools, from, to),
  );
  return useKept(read.resource.status === 'ready' ? read.resource.data : null) ?? { status: 'loading' };
}
