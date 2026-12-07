import { describe, expect, it } from 'vitest';
import { findRoom, rooms } from '../../app/navigation';
import { MORE_ROUTES, RESERVED_SEGMENTS, matchMoreRoute } from './more-room-routes';

describe('More room-set routes (MC-order-01)', () => {
  it('opens every section and record of the six rooms through one table', () => {
    for (const route of MORE_ROUTES) {
      const path = route.pattern.replace(/:\w+/g, 'abc-1');
      expect(matchMoreRoute(path)?.route, path).toBe(route);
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
