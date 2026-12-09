import { describe, expect, it } from 'vitest';
import { findRoom } from '../../../app/navigation';
import { isHiddenPath } from '../../../app/feature-registry';
import { allServices, TILES, visibleSections } from './tiles';

const allLive = { hidden: () => false };

describe('More tiles (UI-SPEC 5.11, IA-SPEC 1.4)', () => {
  it('every tile opens a real screen: not hidden, not an alias (no redirect), and only the Web3 tiles leave the shell', () => {
    const shown = visibleSections().flatMap((group) => group.tiles);
    expect(shown.length).toBe(TILES.length);
    for (const tile of shown) {
      // A tile may ask its room for a part (`/trade/futures?open=account`): the room is its address's path.
      const path = tile.href.split('?')[0] ?? '';
      const room = findRoom(path);
      expect(room, tile.href).toBeDefined();
      expect(room?.alias, `${tile.href} redirects`).toBeUndefined();
      expect(room?.area, tile.href).not.toBe('public');
      expect(room?.area === 'web3', tile.href).toBe(['chain', 'dex', 'protocol'].includes(tile.id));
      expect(isHiddenPath(path), tile.href).toBe(false);
    }
  });
});

describe('All services (generated from the route table)', () => {
  const listed = () => new Set(allServices(allLive).flatMap((group) => group.rooms.map((room) => room.path)));

  it('puts the Web3 rooms under Web3, every tile of the curated list somewhere in the index, and nothing twice', () => {
    const groups = allServices(allLive);
    expect(groups.find((group) => group.id === 'Web3')!.rooms.map((room) => room.path)).toEqual(['/dex', '/wallet', '/chain', '/protocol']);
    const paths = groups.flatMap((group) => group.rooms.map((room) => room.path));
    expect(new Set(paths).size).toBe(paths.length);
    for (const tile of TILES) {
      const path = tile.href.split('?')[0] ?? '';
      if (!/[:*]/.test(findRoom(path)?.path ?? '')) expect(paths, tile.href).toContain(path);
    }
  });
});
