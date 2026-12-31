// @vitest-environment happy-dom
/** The order of the list in Markets, with followed markets in it. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { MarketId, Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { MarketsRoom } from './markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./stage.tsx', async (real) => ({ ...(await real<object>()), Dock: () => null }));
vi.mock('./pool.tsx', () => ({ Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: 1 });
/** Its name, how unusual its day is (not known yet: null), what was traded. */
const FIGURES = [
  ['BTC', '1.1', '4000'],
  ['ETH', '3.2', '3000'],
  ['SOL', '1.9', '2000'],
  ['XRP', '2.5', '1000'],
  ['ADA', null, '900'],
  ['DOT', null, '800'],
] as const;

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

// Catches: the followed ones standing above everything after "Sort by unusual", so that the most unusual market came only below them (#19887).
it('holds a chosen sort for the whole list, and the followed ones keep their star', async () => {
  const plug = partial<Plug>({
    markets: known([]),
    quotes: known({}),
    quote: () => cell({ is: 'loading' }) as never,
    holdings: known([]),
    positions: known([]),
    watchlist: { ...known<readonly MarketId[]>(['SOL-PERP', 'BTC-PERP', 'DOT-PERP']), set: () => undefined },
    daily: partial<MarketsPart>({
      assets: known(
        FIGURES.map(([s]) => partial<Asset>({ id: s, symbol: s, name: s, group: 'crypto', main: `${s}-PERP`, markets: [`${s}-PERP`] })),
      ),
      board: known({
        rows: Object.fromEntries(FIGURES.map(([s, times, volume]) => [s, partial<Figures>({ day: '0.01', times, volume, counts: true })])),
        groups: [],
      }),
      moved: () => cell({ is: 'loading' }),
      lists: cell({ is: 'loading' }) as never,
    }),
  });
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>
        <MarketsRoom trail={[]} back={() => {}} shut={() => {}} />
      </HouseIs.Provider>,
    ),
  );
  const rows = (): string[] =>
    [...box.querySelectorAll('.m-row')].map(
      (r) => `${r.querySelector('.m-name')!.textContent}${r.querySelector('[aria-pressed=true]') ? '*' : ''}`,
    );
  const press = (words: string) =>
    act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent!.trim() === words)!.click());

  // nobody has chosen yet
  expect(rows()).toEqual(['BTC*', 'SOL*', 'DOT*', 'ETH', 'XRP', 'ADA']);
  await press('Sort by unusual');
  expect(rows()).toEqual(['ETH', 'XRP', 'SOL*', 'BTC*', 'ADA', 'DOT*']);
  // the one it began with holds for all of them too, once it is chosen
  await press('Sort by traded');
  expect(rows()).toEqual(['BTC*', 'ETH', 'SOL*', 'XRP', 'ADA', 'DOT*']);
});
