import { describe, expect, it } from 'vitest';
import { findRoom, rooms } from '../../app/navigation';
import { features } from '../../app/feature-registry';
import { MORE_ROUTES, RESERVED_SEGMENTS, matchMoreRoute } from './more-room-routes';
import { moreRoomRoutesCopy } from './more-room-routes-copy';

describe('More room-set routes (MC-order-01)', () => {
  it('opens every section and record of the six rooms through one table', () => {
    for (const route of MORE_ROUTES) {
      const path = route.pattern.replace(/:\w+/g, 'abc-1');
      expect(matchMoreRoute(path)?.route, path).toBe(route);
    }
  });

  it('has a navigation row and a registry path for every pattern, hidden from search, never from customers', () => {
    // Mining has its own row, its own switch; the other rooms share one.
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

  it('never takes a section name for an id: /predict/positions is positions, not market "positions"', () => {
    expect(matchMoreRoute('/predict/positions')?.route.kind).toBe('part');
    expect(matchMoreRoute('/market/purchases')?.route.kind).toBe('part');
    expect(matchMoreRoute('/mining/workers')?.route.pattern).toBe('/mining/workers');
    expect(matchMoreRoute('/mining/workers/w-1')).toMatchObject({ route: { pattern: '/mining/workers/:workerId' }, id: 'w-1' });
    // Every reserved segment, under its own room, is a section or no address at all, never a record (J-more-catalogue-01 #3).
    for (const [room, segments] of Object.entries(RESERVED_SEGMENTS)) {
      for (const segment of segments) {
        const hit = matchMoreRoute(`/${room}/${segment}`);
        expect(hit?.route.kind, `/${room}/${segment}`).not.toBe('detail');
        // The app's own room list answers a section that has a row with that row, not with the room's parameter row.
        const row = rooms.find((candidate) => candidate.path === `/${room}/${segment}`);
        if (row) expect(findRoom(row.path)).toBe(row);
      }
    }
  });

  it('opens /predict/settings and /launch/mine as sections, and takes no section name for a record under a deeper record route', () => {
    expect(matchMoreRoute('/predict/settings')?.route).toMatchObject({ kind: 'part', title: 'predictSettings' });
    expect(matchMoreRoute('/launch/mine')?.route).toMatchObject({ kind: 'part', title: 'myLaunches' });
    // /token/governance/:proposalId: a token section's name there is no proposal and no address.
    for (const segment of RESERVED_SEGMENTS.token) expect(matchMoreRoute(`/token/governance/${segment}`), segment).toBeUndefined();
    expect(matchMoreRoute('/token/governance/prop-1')).toMatchObject({ route: { kind: 'detail' }, id: 'prop-1' });
  });

  it('flags a malformed id instead of looking it up', () => {
    for (const bad of ['/market/a%2Fb', '/market/%E0%A4%A', '/market/.hidden', `/market/${'x'.repeat(129)}`, '/predict/%20']) {
      expect(matchMoreRoute(bad), bad).toMatchObject({ invalid: true });
    }
    expect(matchMoreRoute('/market/listing-9')).toMatchObject({ id: 'listing-9' });
    expect(matchMoreRoute('/market/Listing%20')?.invalid).toBe(true);
  });

  it('leaves other paths alone: deeper or unknown paths match nothing, so the "no customer route" panel shows', () => {
    for (const path of [
      '/market/a/b/c',
      '/market',
      '/predict',
      '/mining',
      '/blueprint',
      '/token',
      '/launch',
      '/quant/studio',
      '/academy/x',
    ]) {
      expect(matchMoreRoute(path), path).toBeUndefined();
    }
  });
});
