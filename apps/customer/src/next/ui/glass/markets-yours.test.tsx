// @vitest-environment happy-dom
/** "Yours" in Markets: what stands there while the person's own list is on its way, can't be read, or is empty. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Holding, Known, MarketId, Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { MarketsRoom } from './markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./stage.tsx', async (real) => ({ ...(await real<object>()), Dock: () => null }));
vi.mock('./pool.tsx', () => ({ Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const partial = <T,>(some: Partial<T>): T => some as T;
const is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const known = <T,>(value: T) => cell<T>(is(value));
const ASSETS = ['BTC', 'ETH', 'SOL'].map((s) =>
  partial<Asset>({ id: s, symbol: s, name: s, group: 'crypto', main: `${s}-PERP`, markets: [`${s}-PERP`] }),
);
const NONE = 'Nothing here yet';
const UNREAD: Known<readonly MarketId[]> = { is: 'unknown', why: 'preferences.get failed' };

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});
async function page(first: Known<readonly MarketId[]>, owns: readonly string[] = []) {
  const watchlist = cell(first),
    open = vi.fn();
  const rows = Object.fromEntries(ASSETS.map((a) => [a.id, partial<Figures>({ day: '0.01', times: '1', volume: '1000', counts: true })]));
  const plug = partial<Plug>({
    markets: known([]),
    quotes: known({}),
    quote: () => cell({ is: 'loading' }) as never,
    holdings: known(owns.map((asset) => partial<Holding>({ asset }))),
    positions: known([]),
    watchlist: { ...watchlist, set: () => undefined },
    daily: partial<MarketsPart>({
      assets: known(ASSETS),
      board: known({ rows, groups: [] }),
      moved: () => cell({ is: 'loading' }),
      lists: cell({ is: 'loading' }) as never,
    }),
  });
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open })}>
        <MarketsRoom trail={[]} back={() => {}} shut={() => {}} />
      </HouseIs.Provider>,
    ),
  );
  const tab = () => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((x) => x.textContent === 'Yours');
  return {
    tab,
    open,
    yours: () => act(async () => tab()!.click()),
    list: (next: Known<readonly MarketId[]>) => act(async () => watchlist.set(next)),
    says: () => box.querySelector('.m-body')!.textContent!,
    top: () => box.querySelector('.w-head')!.textContent!,
    rows: () => box.querySelectorAll('.m-row').length,
  };
}

// Catches: somebody who follows ten markets was told that they follow none, because their list couldn't be read (#19625).
it.each([
  ['on its way', { is: 'loading' } as const, 'Reading your list…'],
  ['not to be read', UNREAD, 'Your list can’t be read right now.'],
])('says so while the list is %s', async (_, state, words) => {
  const p = await page(state);
  await p.yours();
  expect(p.says()).toBe(words);
  expect(p.top()).toContain(words);
  expect(p.top()).not.toContain('No day here');
});

// Catches: the coins they own standing under "Yours" as if they were all of it, with the followed ones left out without a word (#19625).
it('says that the followed ones are missing beside the coins they own', async () => {
  const p = await page(UNREAD, ['ETH']);
  await p.yours();
  expect(p.rows()).toBe(1);
  expect(p.says()).toContain('Your list can’t be read right now.');
  await p.list(is(['SOL-PERP']));
  expect(p.rows()).toBe(2);
  expect(p.says()).not.toContain('Your list');
});

it('says that nothing is there only once the list is read and empty', async () => {
  const p = await page({ is: 'loading' });
  await p.yours();
  expect(p.says()).not.toContain(NONE);
  await p.list(is([]));
  expect(p.says()).toContain(NONE);
  // the group that is shown keeps its name above the list
  expect(p.tab()).toBeTruthy();
  await p.list(is(['GONE-PERP']));
  expect(p.says()).toBe('None of your markets are available here.');
});

// Catches: "Yours" chosen before its list was there, and the market of another group still standing at the right, ready to be traded.
it('opens the first of them at the right once the list is there', async () => {
  const p = await page({ is: 'loading' });
  await p.yours();
  expect(p.open).not.toHaveBeenCalled();
  await p.list(is(['SOL-PERP']));
  // right after the picture in which the list itself is drawn (#19979)
  await vi.waitFor(() => expect(p.open).toHaveBeenCalledWith('home', 0, '', { k: 'coin', id: 'SOL' }));
});
