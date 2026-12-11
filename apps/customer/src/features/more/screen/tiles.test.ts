import { describe, expect, it } from 'vitest';
import { findRoom, rooms } from '../../../app/navigation';
import { features, isHiddenPath } from '../../../app/feature-registry';
import { allServices, SECTIONS, sectionId, TILES, visibleSections } from './tiles';

const allLive = { hidden: () => false };

describe('More tiles (UI-SPEC 5.11, IA-SPEC 1.4)', () => {




  it('drops only a tile whose screen is hidden, and a section left empty; a blocked registry row stays', () => {
    const groups = visibleSections({ hidden: (path) => path === '/view' || path === '/uc/promotion' || path === '/campaigns' });
    expect(groups.map((group) => group.section)).not.toContain('Rewards');
    expect(groups.map((group) => group.section)).toContain('Help');
    expect(groups.find((group) => group.section === 'Account')!.tiles.map((tile) => tile.id)).toEqual([
      'overview',
      'account',
      'security',
      'verification',
      'notifications',
    ]);
  });

  it('gives every section an id made from its key: no spaces, unique', () => {
    const ids = SECTIONS.map(sectionId);
    for (const id of ids) expect(id).toMatch(/^more-[a-z0-9-]+$/);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sectionId('Learn and build')).toBe('more-learn-and-build');
  });

  it('hides no registry row: every address of every row opens from More, from its parent room, by redirect, or is a flow', () => {
    const linked = [...TILES.map((tile) => tile.href), ...allServices().flatMap((group) => group.rooms.map((room) => room.path))];
    const reachable = (path: string): boolean => {
      if (linked.includes(path) || linked.some((room) => path.startsWith(`${room}/`))) return true;
      const room = rooms.find((candidate) => candidate.path === path);
      return room?.alias ? reachable(room.alias) : room?.hidden === true;
    };
    for (const feature of features) {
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
