import { useApi } from '../session';
import { useResource, type Resource } from '../../shared/resource';
import { miningHealth, type MiningHealth } from './mining-journey';

type Status = { resource: Resource<MiningHealth>; reload: () => void };
export type MiningTab = 'Overview' | 'Workers' | 'Rewards' | 'Status';
export function useMiningHealth(): Status {
  const api = useApi();
  return useResource((signal) => api.plain('mining', '/health', miningHealth, { signal }), 'mining-health');
}
