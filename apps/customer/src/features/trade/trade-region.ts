import { RECURRING_LIST } from '@intafaced/contracts/trade-recurring-procedures';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';

/** Whether the trading service serves this person's region. Every signed-in trade read refuses with the same code. */
export function useTradeRegion(): { readonly blocked: boolean; readonly reason: string | null } {
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal) => (userId ? api.call(RECURRING_LIST, {}, { signal }) : Promise.resolve({ ok: true as const, data: null })),
    `trade-region:${userId ?? 'out'}`,
  );
  const blocked = resource.status === 'failed' && resource.failure.code === 'denied.region_blocked';
  return { blocked, reason: blocked ? resource.failure.message || null : null };
}
