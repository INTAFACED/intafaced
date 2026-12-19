// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rooms } from '../../app/navigation';
import { savePreferences } from '../../shared/preferences';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, openBox, openMenu, setQuery } from './ui';

const reads = { drawn: 0, pages: 0 };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const coin = (c: string, name: string) => ({
  coin: c,
  name,
  perp: `${c}-PERP`,
  spot: `${c}-USDC`,
  last: '60000',
  get change() {
    reads.drawn += 1;
    return '0.025';
  },
  volume: '5000000',
});

describe('what one key costs in the box', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    const w = getWorld();
    w.ready = true;
    w.coins = [coin('BTC', 'Bitcoin'), coin('BCH', 'Bitcoin Cash'), coin('ETH', 'Ethereum')];
    w.positions = [
      {
        symbol: 'BTC-PERP',
        coin: 'BTC',
        side: 'long',
        size: '0.1',
        entryPrice: '59000',
        markPrice: '60000',
        unrealisedPnl: '100',
        margin: '600',
        leverageBps: 10000,
      },
    ];
    w.orders = [];
    w.cash = { spot: '2500', futures: '1500' };
    setMine({ recent: [], words: [], watched: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    act(() => openBox());
  });
  afterEach(() => {
    act(() => savePreferences({ hideBalances: false }));
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const type = (text: string) => act(() => setQuery(text));
  const doc = () => host.ownerDocument;
  const rows = () => [...doc().querySelectorAll<HTMLElement>('#bx-list .bx-row:not(.bx-pricecard)')];

  // Catches: every page being searched on one or two letters, which list no page
  it('searches the pages only from the third letter', () => {
    const mining = rooms.find((r) => r.title === 'Mining')!;
    const own = Object.getOwnPropertyDescriptor(mining, 'description')!;
    Object.defineProperty(mining, 'description', { configurable: true, enumerable: true, get: () => ((reads.pages += 1), own.value) });
    try {
      reads.pages = 0;
      type('b');
      type('bi');
      expect(reads.pages).toBe(0);
      type('min');
      expect(reads.pages).toBeGreaterThan(0);
      expect(rows().some((r) => r.textContent?.includes('Mining'))).toBe(true);
    } finally {
      Object.defineProperty(mining, 'description', own);
    }
  });

  // Catches: the card and every row being drawn again on a letter that changes neither
  it('draws the price card and the rows that stay only once', () => {
    reads.drawn = 0;
    type('bit');
    expect(reads.drawn).toBeGreaterThan(0);
    const stays = rows().filter((r) => r.textContent?.includes('Bitcoin Cash'));
    expect(stays.length).toBeGreaterThan(0);
    reads.drawn = 0;
    type('bitc');
    expect(rows()).toContain(stays[0]);
    expect(reads.drawn).toBe(0);
  });

  // Catches: a row that is kept showing amounts after they were hidden
  it('hides a kept row’s amount at once', () => {
    type('bitc');
    const position = () => rows().find((r) => r.textContent?.includes('long'))!;
    const before = position();
    expect(before.textContent).not.toContain('••••');
    act(() => savePreferences({ hideBalances: true }));
    expect(position()).toBe(before);
    expect(before.textContent).toContain('••••');
  });

  // Catches: the space under the list, or beside a row without dots, no longer following what is shown
  it('marks the list that has a foot and the rows that have no dots', () => {
    const agrees = () => {
      const body = doc().querySelector('#bx-list')!;
      expect(body.hasAttribute('data-foot')).toBe(doc().querySelector('.bx-foot') !== null);
      for (const r of rows()) expect(r.hasAttribute('data-bare')).toBe(r.querySelector('[data-bx="dots"]') === null);
    };
    agrees();
    type('b');
    expect(rows().some((r) => !r.hasAttribute('data-bare'))).toBe(true);
    agrees();
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    agrees();
    const css = readFileSync(`${process.cwd()}/src/proto/box/box.css`, 'utf8');
    expect(css).not.toContain(':has(.bx-foot)');
    expect(css).not.toContain("[data-bx='dots'])) >");
  });
});
