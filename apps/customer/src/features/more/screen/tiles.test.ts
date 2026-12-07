import { describe, expect, it } from 'vitest';
import { findRoom, rooms } from '../../../app/navigation';
import { features, isFeatureLive, isHiddenPath } from '../../../app/feature-registry';
import { allServices, TILES, visibleSections } from './tiles';

const allLive = { hidden: () => false };

describe('More tiles (UI-SPEC 5.11, IA-SPEC 1.4)', () => {
  it('drops only a tile whose screen is hidden, and a section left empty; a blocked registry row stays', () => {
    const groups = visibleSections({ hidden: (path) => path === '/view' || path === '/uc/promotion' || path === '/campaigns' });
    expect(groups.map((group) => group.section)).not.toContain('Rewards');
    expect(groups.map((group) => group.section)).toContain('Help');
    expect(groups.find((group) => group.section === 'Account')!.tiles.map((tile) => tile.id)).toEqual([
      'account',
      'security',
      'verification',
      'notifications',
    ]);
  });

  it('hides no registry row: every address of every row opens from More, from its parent room, by redirect, or is a flow', () => {
    const linked = [...TILES.map((tile) => tile.href), ...allServices().flatMap((group) => group.rooms.map((room) => room.path))];
    const reachable = (path: string): boolean => {
      if (linked.includes(path) || linked.some((room) => path.startsWith(`${room}/`))) return true;
      const room = rooms.find((candidate) => candidate.path === path);
      // An old address redirects to a room that is reachable; a flow page (consent, claim) is opened by a redirect, not a link.
      return room?.alias ? reachable(room.alias) : room?.hidden === true;
    };
    for (const feature of features) {
      // A hidden row is the one status that leaves More; none is hidden today (owner order 2026-10-17: nothing is hidden).
      expect(feature.status, `${feature.id} is hidden, so More leaves it out`).not.toBe('hidden');
      for (const path of feature.paths.filter((candidate) => !/[:*]/.test(candidate))) {
        expect(reachable(path), `${feature.id}: ${path} is not reachable from More`).toBe(true);
      }
    }
  });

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

  it('Help goes to the signed-in help screen, not the public page that says "Sign in"', () => {
    expect(TILES.find((tile) => tile.id === 'help')?.href).toBe('/support');
    expect(isFeatureLive('help-support')).toBe(true);
  });
});

describe('All services (generated from the route table)', () => {
  const listed = () => new Set(allServices(allLive).flatMap((group) => group.rooms.map((room) => room.path)));

  it('has an entry for every non-alias, non-parameter, non-founder room, so a new room needs no edit here', () => {
    const expected = rooms
      .filter(
        (room) =>
          !room.alias &&
          !room.hidden &&
          room.area !== 'team' &&
          !/[:*]/.test(room.path) &&
          (!room.business || room.path === '/pay/merchant' || room.path === '/bank/business'),
      )
      .map((room) => room.path);
    expect([...listed()].sort()).toEqual([...new Set(expected)].sort());
  });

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

  it('leaves out a room whose feature is hidden, and lists the public information pages', () => {
    const groups = allServices({ hidden: (path) => path === '/p2p' });
    expect(groups.flatMap((group) => group.rooms.map((room) => room.path))).not.toContain('/p2p');
    expect(groups.find((group) => group.id === 'Information')!.rooms.map((room) => room.path)).toEqual(
      expect.arrayContaining(['/help', '/notice', '/invite']),
    );
  });
});
