import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';

export type ActivityLimit =
  { state: 'loading' } | { state: 'ready'; count: number } | { state: 'unset' } | { state: 'failed'; retry: () => void };

export function useRecentActivityLimit(): ActivityLimit {
  const { api } = useSession();
  const config = useResource((signal) => api.call(OPS_HOME_CONFIG, undefined, { signal }), 'home-config');
  const resource = config.resource;
  if (resource.status === 'loading') return { state: 'loading' };
  if (resource.status === 'failed') return { state: 'failed', retry: config.reload };
  const count = resource.data.recentActivityLimit;
  return count === null ? { state: 'unset' } : { state: 'ready', count };
}
