import { describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../app/beta-volt';
import betaScreens from '../../../app/beta-screens.json';
import { findRoom, rooms } from '../../../app/navigation';
import { features, isHiddenPath } from '../../../app/feature-registry';
import { moreCopy } from './copy';
import { allServices, SECTIONS, sectionId, TILES, visibleSections } from './tiles';

const allLive = { hidden: () => false };

describe('More tiles (UI-SPEC 5.11, IA-SPEC 1.4)', () => {
  // Catches: copying a default Spot menu link on beta opens a local fixture pair instead of resolving the venue listing.
  it('links to the venue picker on beta even without the menu click handler', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    vi.resetModules();
    try {
      const beta = await import('./tiles');
      const spot = beta
        .visibleSections()
        .flatMap((group) => group.tiles)
        .find((tile) => tile.id === 'spot');
      expect(spot?.href).toBe('/trade/spot');
      expect(isHiddenPath('/trade/spot')).toBe(false);
      expect(TILES.find((tile) => tile.id === 'spot')?.href).toBe('/trade/spot/BTC-USDT');
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  // Catches: Repeat buy dropping out of the beta's More, or its tile pointing at a room the beta hides, so a trader finds no recurring buy again.
  it('offers Repeat buy under Your trading, opening the repeat buy form on a coin page the beta shows (#15209)', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    try {
      const trading = visibleSections().find((group) => group.section === 'Your trading');
      const tile = trading?.tiles.find((candidate) => candidate.id === 'repeat-buy');
      expect(tile && moreCopy.t(tile.title)).toBe('Repeat buy');
      expect(tile?.href).toBe('/coin/BTC?open=repeat-buy');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws the sections in IA-SPEC order, with the spec tiles', () => {
    const groups = visibleSections(allLive);
    expect(groups.map((group) => group.section)).toEqual([
      'Your trading',
      'Learn and build',
      'Markets and assets',
      'Money and pay',
      'Rewards',
      'Web3',
      'Help',
      'Account',
    ]);
    expect(groups.map((group) => group.tiles.map((tile) => tile.id))).toEqual([
      [
        'markets',
        'spot',
        'buy',
        'convert',
        'repeat-buy',
        'futures',
        'trading-account',
        'activity',
        'trade-history',
        'pnl',
        'orders',
        'positions',
        'journal',
        'risk',
      ],
      ['academy', 'agents', 'quant', 'blueprint'],
      ['market', 'launch', 'token', 'mining'],
      ['bank', 'spaces', 'p2p'],
      ['promotions', 'campaigns'],
      ['dex', 'chain', 'protocol', 'predict'],
      ['help'],
      ['overview', 'account', 'security', 'verification', 'display', 'notifications'],
    ]);
  });

  it('lists the rooms that used to be hidden, each opening its own page', () => {
    const hrefs = Object.fromEntries(TILES.map((tile) => [tile.id, tile.href]));
    expect(hrefs).toMatchObject({
      bank: '/bank',
      p2p: '/p2p',
      academy: '/academy',
      overview: '/money?at=trading',
      agents: '/agents',
      quant: '/quant',
      launch: '/launch',
      market: '/market',
      predict: '/predict',
      mining: '/mining',
      token: '/token',
      blueprint: '/blueprint',
      campaigns: '/campaigns',
      promotions: '/uc/promotion',
      chain: '/chain',
      dex: '/dex',
      protocol: '/protocol',
    });
  });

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
    // The Developers page links the business developer room (SectionsPart.tsx).
    const linkedBy: Record<string, string> = { '/pay/developer': '/developers' };
    const reachable = (path: string): boolean => {
      if (linkedBy[path]) return reachable(linkedBy[path]);
      if (linked.includes(path) || linked.some((room) => path.startsWith(`${room}/`))) return true;
      const room = rooms.find((candidate) => candidate.path === path);
      return room?.alias ? reachable(room.alias.split('?')[0] ?? room.alias) : room?.hidden === true;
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
