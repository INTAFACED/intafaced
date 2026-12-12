import { useMemo } from 'react';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createPostQuantumApi } from './post-quantum-api';

export function usePqStatus() {
  const transport = useApi();
  const pq = useMemo(() => createPostQuantumApi(transport), [transport]);
  return useResource((signal) => pq.status(signal), 'wallet-home:pq').resource;
}
