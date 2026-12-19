import { useUrlParam } from '../hooks';

export type CatalogMode = 'live' | 'test';

export function useCatalogMode(): [CatalogMode, (mode: CatalogMode) => void] {
  const [value, set] = useUrlParam('mode', 'live');
  return [value === 'test' ? 'test' : 'live', set];
}

export const inMode = (path: string, mode: CatalogMode) => (mode === 'test' ? `${path}?mode=test` : path);
