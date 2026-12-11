import { describe, expect, it } from 'vitest';
import { rooms } from '../../app/navigation';
import { features } from '../../app/feature-registry';
import { MORE_ROUTES } from './more-room-routes';
import { moreRoomRoutesCopy } from './more-room-routes-copy';

describe('More room-set routes (MC-order-01)', () => {

  it('has a navigation row and a registry path for every pattern, hidden from search, never from customers', () => {
    const rows = features.filter((feature) => feature.id === 'more-rooms' || feature.id === 'mining');
    expect(rows.map((row) => [row.id, row.status])).toEqual([
      ['more-rooms', 'blocked'],
      ['mining', 'blocked'],
    ]);
    const registry = { paths: rows.flatMap((row) => row.paths) };
    for (const route of MORE_ROUTES) {
      const row = rooms.find((room) => room.path === route.pattern);
      expect(row, route.pattern).toMatchObject({ area: 'more', door: 'More', hidden: true });
      expect(registry.paths, route.pattern).toContain(route.pattern);
      expect(moreRoomRoutesCopy.t(route.title)).not.toBe('');
    }
  });




});
