// @vitest-environment happy-dom
/** The coin at the right follows the group that is chosen in Markets, after the group itself is drawn. TEST figures. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { MarketsRoom } from './markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** What waits for the next picture. The test says when that is drawn. */
const afterPicture: (() => void)[] = [];
vi.mock('../../base/free.ts', async (real) => ({
  ...(await real<object>()),
  afterNextPicture: (go: () => void) => void afterPicture.push(go),
}));
vi.mock('./stage.tsx', async (real) => ({
  ...(await real<object>()),
  Dock: ({ trail }: { trail: readonly Page[] }) => <output>{trail.map((p) => `${p.k} ${'id' in p ? p.id : ''}`).join(' > ')}</output>,
}));
vi.mock('./pool.tsx', () => ({ Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: 1 });
const MARKETS = [
  ['BTC', 'crypto', '4000'],
  ['ETH', 'crypto', '3000'],
  ['NVDA', 'stock', '2000'],
  ['TSLA', 'stock', '1000'],
  ['SP500', 'index', '900'],
] as const;
const plug = partial<Plug>({
  markets: known([]),
  quotes: known({}),
  quote: () => cell({ is: 'loading' }) as never,
  holdings: known([]),
  positions: known([]),
  watchlist: { ...known([]), set: () => undefined },
  daily: partial<MarketsPart>({
    assets: known(
      MARKETS.map(([s, group]) => partial<Asset>({ id: s, symbol: s, name: s, group, main: `${s}-PERP`, markets: [`${s}-PERP`] })),
    ),
    board: known({
      rows: Object.fromEntries(MARKETS.map(([s, , volume]) => [s, partial<Figures>({ day: '0.01', times: '1', volume, counts: true })])),
      groups: [],
    }),
    moved: () => cell({ is: 'loading' }),
    lists: cell({ is: 'loading' }) as never,
  }),
});

let root: Root, box: HTMLElement, put: (trail: readonly Page[]) => void;
const opened: string[] = [];
function Room(): React.JSX.Element {
  const [trail, set] = useState<readonly Page[]>([{ k: 'coin', id: 'BTC' }]);
  put = set;
  const [house] = useState(() =>
    partial<House>({
      plug,
      open: (_lane, _at, _id, page) => {
        if (page?.k === 'coin') opened.push(page.id);
        set(page ? [page] : []);
      },
    }),
  );
  return (
    <HouseIs.Provider value={house}>
      <MarketsRoom trail={trail} back={() => {}} shut={() => {}} />
    </HouseIs.Provider>
  );
}
beforeEach(async () => {
  afterPicture.length = opened.length = 0;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<Room />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const choose = (words: string) =>
  act(async () => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((b) => b.textContent === words)!.click());
const drawn = () => act(async () => afterPicture.splice(0).forEach((go) => go()));
const stands = () => ({
  group: box.querySelector('[role=tab][aria-selected=true]')!.textContent,
  rows: [...box.querySelectorAll('.m-row .m-name')].map((r) => r.textContent),
  dock: box.querySelector('output')!.textContent,
});

// Catches: the chart of the group's first coin built before the chosen group was drawn, so the press was answered only after 80 to 110 ms (#19979).
it('draws the chosen group first, and then opens its first market at the right', async () => {
  await choose('Shares');
  expect(stands()).toEqual({ group: 'Shares', rows: ['NVDA', 'TSLA'], dock: 'coin BTC' });
  await drawn();
  expect(stands()).toEqual({ group: 'Shares', rows: ['NVDA', 'TSLA'], dock: 'coin NVDA' });
  // the one that stands there belongs to all of them, so it stays
  await choose('All');
  await drawn();
  expect(stands()).toMatchObject({ group: 'All', dock: 'coin NVDA' });
  expect(opened).toEqual(['NVDA']);
});

it('opens only the last of two groups chosen one right after the other', async () => {
  await choose('Shares');
  await choose('Indexes');
  await drawn();
  expect(stands()).toEqual({ group: 'Indexes', rows: ['SP500'], dock: 'coin SP500' });
  expect(opened).toEqual(['SP500']);
});

it('opens a coin that is pressed in the list at once, and nothing takes its place', async () => {
  await choose('Shares');
  await act(async () => [...box.querySelectorAll<HTMLElement>('.m-row')].find((r) => r.textContent!.includes('TSLA'))!.click());
  expect(stands().dock).toBe('coin TSLA');
  await drawn();
  expect(stands()).toMatchObject({ group: 'Shares', dock: 'coin TSLA' });
  expect(opened).toEqual(['TSLA']);
});

// The same as for a form that was open before: it is never taken from under a hand, and the group's market opens once it is left.
it('leaves a form that is opened before the coin has followed', async () => {
  await choose('Shares');
  await act(async () => put([{ k: 'coin', id: 'BTC' }, { k: 'trade', id: 'BTC' } as Page]));
  await drawn();
  expect(opened).toEqual([]);
  expect(stands().dock).toBe('coin BTC > trade BTC');
  await act(async () => put([{ k: 'coin', id: 'BTC' }]));
  await drawn();
  expect(stands()).toMatchObject({ group: 'Shares', dock: 'coin NVDA' });
});
