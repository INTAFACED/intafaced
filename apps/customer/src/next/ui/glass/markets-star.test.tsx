// @vitest-environment happy-dom
/** The star of a market: it changes at the press, and what the page says of it afterwards is true. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCHLISTS_NAMESPACE, type WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import { cell } from '../../live/cell.ts';
import { createLists, type ListsRecord } from '../../live/lists.ts';
import type { Answer } from '../../live/store.ts';
import type { MarketId, Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { MarketsRoom } from './markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./stage.tsx', async (real) => ({ ...(await real<object>()), Dock: () => null }));
vi.mock('./pool.tsx', () => ({ Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: 1 });
const asset = (symbol: string, name: string): Asset =>
  partial<Asset>({ id: symbol, symbol, name, group: 'crypto', main: `${symbol}-PERP`, markets: [`${symbol}-PERP`] });
const ASSETS = [asset('BTC', 'Bitcoin'), asset('ETH', 'Ethereum'), asset('SOL', 'Solana')];

/** The page on the real lists. Our service answers a write only when the test says so, one after the other. */
async function page(user: string | null) {
  const state = {
    version: 1,
    value: [
      { id: 'main', name: 'Main', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['BTC-PERP'] }] },
    ] as WatchlistsValue,
  };
  const asked: ((says: 'saved' | 'refused' | 'no answer') => void)[] = [];
  const api = {
    call: async (record: { path: string }, input: { value: WatchlistsValue }) => {
      if (record.path === 'preferences.get') return { ok: true, data: { namespace: WATCHLISTS_NAMESPACE, ...state } };
      const says = await new Promise((answer) => asked.push(answer));
      if (says === 'no answer') return { ok: false, reason: 'uncertain', message: 'cut' };
      if (says === 'refused') return { ok: false, reason: 'error', status: 403, message: 'no' };
      Object.assign(state, { version: state.version + 1, value: input.value });
      return { ok: true, data: { namespace: WATCHLISTS_NAMESPACE, ...state, outcome: 'stored' } };
    },
  };
  const here = known<readonly MarketId[]>(['BTC-PERP']);
  const seen: Answer<ListsRecord> = { value: { ...state }, at: 1 };
  const { lists, watchlist } = createLists({
    api: () => api as never,
    userId: { read: () => user, watch: () => () => undefined },
    here: { read: here.read, watch: here.watch, set: (value) => here.set({ is: 'known', value, at: 1 }) },
    read: () => ({ read: () => seen, watch: () => () => undefined }),
    again: () => undefined,
  });
  const rows = Object.fromEntries(ASSETS.map((a) => [a.id, partial<Figures>({ day: '0.01', times: '1', volume: '1000', counts: true })]));
  const plug = partial<Plug>({
    markets: known([]),
    quotes: known({}),
    quote: () => cell({ is: 'loading' }) as never,
    holdings: known([]),
    positions: known([]),
    watchlist,
    daily: partial<MarketsPart>({ assets: known(ASSETS), board: known({ rows, groups: [] }), moved: () => cell({ is: 'loading' }), lists }),
  });
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>
        <MarketsRoom {...({ trail: [], back() {}, shut() {} } as never)} />
      </HouseIs.Provider>,
    ),
  );
  const star = () => box.querySelector<HTMLButtonElement>('.m-star[aria-label$=" ETH"]')!;
  return {
    press: () => act(async () => star().click()),
    answer: (says: 'saved' | 'refused' | 'no answer') => act(async () => asked.shift()!(says)),
    follows: () => star().getAttribute('aria-pressed') === 'true',
    said: () => box.querySelector('[role=status]')!.textContent,
    end: () => act(async () => root.unmount()),
  };
}

beforeEach(() => vi.stubGlobal('BroadcastChannel', undefined));
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('the star of a market', () => {
  // Catches: "You follow Ethereum" said of a star that was never saved and went back by itself (#19374); the lists' own tests see the refusal, and
  // only the page shows that nobody passed it on.
  it.each([
    ['refused', 'Ethereum: That wasn’t saved, so nothing changed. Try again.'],
    ['no answer', 'Ethereum: No answer came, so it may be saved. Look at the list before you try again.'],
  ] as const)('goes back and says why: %s', async (how, words) => {
    const p = await page('u1');
    await p.press();
    expect([p.follows(), p.said()]).toEqual([true, '']);
    await p.answer(how);
    expect([p.follows(), p.said()]).toEqual([false, words]);
    // and the next try begins without the words of the last one
    await p.press();
    expect([p.follows(), p.said()]).toEqual([true, '']);
    await p.answer('saved');
    expect([p.follows(), p.said()]).toEqual([true, 'You follow Ethereum']);
    await p.end();
  });

  // Catches: the late answer to the first of two presses speaking for the star as it stands after the second (#19374).
  it.each(['saved', 'refused', 'no answer'] as const)(
    'stands as the last of two presses left it, when the first is %s late',
    async (how) => {
      const p = await page('u1');
      await p.press();
      await p.press();
      expect([p.follows(), p.said()]).toEqual([false, '']);
      await p.answer(how);
      expect([p.follows(), p.said()]).toEqual([false, '']);
      await p.answer('saved');
      expect([p.follows(), p.said()]).toEqual([false, 'You no longer follow Ethereum']);
      await p.end();
    },
  );

  // Catches: a visitor, whose list this browser keeps, waiting for an answer that no service gives (#19374).
  it('is kept in this browser for a visitor', async () => {
    const p = await page(null);
    await p.press();
    expect([p.follows(), p.said()]).toEqual([true, 'You follow Ethereum']);
    await p.end();
  });
});
