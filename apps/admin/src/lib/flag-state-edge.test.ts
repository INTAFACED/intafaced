import { describe, expect, it } from 'vitest';
import { EDGE_PERIMETER_MODULES } from './flag-state';

const EDGE_ROUTES_URL = new URL('../../../../services/svc-edge/src/routes.ts', import.meta.url).href;
const { UPSTREAMS } = (await import(EDGE_ROUTES_URL)) as { UPSTREAMS: readonly { module: string }[] };

describe('EDGE_PERIMETER_MODULES matches svc-edge UPSTREAMS', () => {
  it('names exactly the modules the edge routes to', () => {
    const edge = new Set(UPSTREAMS.map((u) => u.module));
    expect(edge.size).toBeGreaterThan(10);
    expect([...EDGE_PERIMETER_MODULES].sort()).toEqual([...edge].sort());
  });
});
