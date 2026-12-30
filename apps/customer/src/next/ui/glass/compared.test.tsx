// @vitest-environment happy-dom
/** Whoever compares two coins, opens one, looks at a buy and goes back stands in front of the same comparison. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Known, Market, Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Line } from '../sheet/moment.ts';
import { MarketsRoom } from './markets.tsx';
import { Found, Palette, useCommand } from './palette.tsx';
import { overWhat, useGlassStand } from './way-back.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./stage.tsx', async (real) => ({
  ...(await real<object>()),
  Dock: ({ trail }: { trail: readonly Page[] }) => <output>{trail.map((p) => `${p.k} ${'id' in p ? p.id : ''}`).join(' > ')}</output>,
}));

const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  COINS = [
    ['BTC', 'Bitcoin', '0.01'],
    ['ETH', 'Ethereum', '0.03'],
    ['SOL', 'Solana', '-0.02'],
  ] as const,
  assets = COINS.map(([id, name], i) =>
    partial<Asset>({
      id,
      symbol: id,
      name,
      group: 'crypto',
      main: `${id}-PERP`,
      markets: [`${id}-PERP`],
      future: `${id}-PERP`,
      rank: i,
    } as never),
  ),
  send = vi.fn(),
  empty = cell(known([])),
  plug = partial<Plug>({
    mode: 'test',
    markets: cell(
      known(
        COINS.map(([base, name]) =>
          partial<Market>({ id: `${base}-PERP`, base, name, kind: 'perp', group: 'crypto', priceStep: () => '0.1', sizeStep: '0.001' }),
        ),
      ),
    ),
    positions: empty,
    holdings: empty,
    holds: empty,
    dangers: empty,
    orders: empty,
    watchlist: { ...cell(known([])), set: () => {} },
    who: cell(known({ as: 'person' as const, name: null, blocked: null })),
    quotes: cell(known({})),
    quote: () => cell(),
    book: () => cell(known({ bids: [], asks: [] })),
    account: cell(),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    send,
    daily: partial<MarketsPart>({
      assets: cell(known(assets)),
      asset: (id: string) => cell(known(assets.find((a) => a.id === id || a.main === id) ?? null)) as never,
      find: () => [],
      board: cell(
        known({
          rows: Object.fromEntries(
            COINS.map(([id, , day], i) => [
              id,
              partial<Figures>({
                day,
                week: day,
                month: day,
                quarter: day,
                usual: '0.02',
                times: '1',
                volume: `${9 - i}000`,
                counts: true,
              }),
            ]),
          ),
          groups: [],
        }),
      ) as never,
      moved: () => cell({ is: 'loading' }),
      lists: cell(known([])) as never,
      inbox: cell(known([])) as never,
      alerts: { ...cell(known({ list: [] })), ways: cell(known([])) } as never,
    }),
  });

let box: HTMLElement, root: Root, stand: ReturnType<typeof useGlassStand>;
function Glass() {
  stand = useGlassStand({ room: 'markets' }, false);
  const { trail, set, back, again, room } = stand,
    go = (page: Page): void => set((t) => [overWhat(page, t)]),
    cmd = useCommand({ plug, go, room: () => {}, here: () => null });
  return (
    <HouseIs.Provider
      value={partial<House>({
        plug,
        times: partial<NonNullable<House['times']>>({ line: new Line() }),
        open: (_lane, _at, _id, page) => set(page ? [page] : []),
      })}
    >
      <Palette plug={plug} cmd={cmd} go={go} home={false} again={again} reviewing={false} />
      {room === 'markets' ? <MarketsRoom trail={trail} back={(n) => back(n + 1)} shut={() => back(0)} /> : null}
    </HouseIs.Provider>
  );
}
beforeEach(async () => {
  send.mockClear();
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  history.replaceState(null, '', '/markets');
  vi.useFakeTimers({ toFake: ['Date'] });
  await import('./found.tsx');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<Glass />));
  await act(async () => Found.near());
  await vi.waitFor(() => act(async () => expect(box.querySelector('output')).toBeTruthy()));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(send).not.toHaveBeenCalled();
});

const field = () => box.querySelector<HTMLInputElement>('[role=combobox]')!,
  coin = () => box.querySelector('output')!.textContent,
  answer = () => box.querySelector('.found h4')?.textContent ?? null,
  key = (name: string, more: KeyboardEventInit = {}) =>
    act(
      async () =>
        void (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }),
        ),
    ),
  say = (words: string) =>
    act(async () => {
      field().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), words);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    }),
  press = (words: string) =>
    act(async () => [...box.querySelectorAll<HTMLElement>('.found button')].find((b) => b.textContent!.startsWith(words))!.click()),
  /** What Enter waits for: nothing is taken that stood there for less than a moment. */
  read = () => act(async () => void vi.setSystemTime(Date.now() + 1000)),
  compares = async (words = 'compare btc eth') => {
    await say(words);
    await vi.waitFor(() => act(async () => expect(answer()).toBe('Ethereum did better than Bitcoin in 24 hours')));
    await read();
  },
  comesBack = (words: string, at: string) => {
    expect(field().value).toBe(words);
    expect(answer()).toBe('Ethereum did better than Bitcoin in 24 hours');
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe(words.length);
    expect(coin()).toBe(at);
  };

// Catches: the comparison gone after a look at one of the two, so that it had to be typed again, and Ethereum left standing where Bitcoin was.
it('goes back to the words, the coin and the field, by the keyboard', async () => {
  expect(coin()).toBe('coin BTC');
  await compares();
  await key('Enter');
  expect(coin()).toBe('coin ETH');
  expect(answer()).toBeNull();
  // the form of a buy, and out of it again
  await act(async () => stand.set((t) => [...t, { k: 'swap', id: 'ETH', way: 'buy' }]));
  await act(async () => stand.back(1));
  expect(coin()).toBe('coin ETH');
  expect(answer()).toBeNull();
  await act(async () => stand.back(0));
  comesBack('compare btc eth', 'coin BTC');
});

// Catches: the list jumping to the coin that is marked again, away from where they had scrolled it.
it('leaves the list of markets where it stood', async () => {
  const list = box.querySelector<HTMLElement>('.m-body')!;
  list.scrollTop = 260;
  await compares();
  await key('Enter');
  list.scrollTop = 40;
  await act(async () => stand.back(0));
  expect(coin()).toBe('coin BTC');
  expect(list.scrollTop).toBe(260);
});

// Catches: only the better one of the two could be opened.
it('opens the other one too, by its button and by its key', async () => {
  await compares('btc vs eth');
  await press('Open Bitcoin');
  expect(coin()).toBe('coin BTC');
  await act(async () => stand.back(0));
  comesBack('btc vs eth', 'coin BTC');
  await read();
  await key('Enter', { ctrlKey: true });
  expect(answer()).toBeNull();
  expect(stand.trail).toMatchObject([{ k: 'coin', id: 'BTC' }]);
});

// Catches: a coin that lay open before the comparison closed with it.
it('brings back the coin that lay open before', async () => {
  await act(async () => stand.set([{ k: 'coin', id: 'SOL' }]));
  expect(coin()).toBe('coin SOL');
  await compares();
  await key('Enter');
  expect(coin()).toBe('coin ETH');
  await act(async () => stand.back(0));
  comesBack('compare btc eth', 'coin SOL');
  expect(stand.trail).toEqual([{ k: 'coin', id: 'SOL' }]);
});

// Catches: the browser's own Back losing what the page's Back brings back, and its Forward or a next step Back leaving the line open over another page.
it('does the same for the browser’s Back, and goes away with the next step', async () => {
  const before: unknown = history.state;
  await compares();
  await key('Enter');
  const chosen: unknown = history.state;
  await act(async () => void window.dispatchEvent(new PopStateEvent('popstate', { state: before })));
  comesBack('compare btc eth', 'coin BTC');
  await act(async () => void window.dispatchEvent(new PopStateEvent('popstate', { state: chosen })));
  expect(coin()).toBe('coin ETH');
  expect(answer()).toBeNull();
  expect(field().value).toBe('');
});

// Catches: the comparison coming back over a coin that was bought, or after somebody chose another one by hand.
it('is over once something was sent, or another coin was chosen in the list', async () => {
  await compares();
  await key('Enter');
  await act(async () => stand.set((t) => [...t, { k: 'told', words: 'TEST', good: true }]));
  await act(async () => stand.back(0));
  expect(answer()).toBeNull();
  expect(coin()).toBe('coin ETH');
  await compares();
  await key('Enter');
  await act(async () => stand.set([{ k: 'coin', id: 'SOL' }]));
  await act(async () => stand.back(0));
  expect(answer()).toBeNull();
  expect(coin()).toBe('coin SOL');
});
