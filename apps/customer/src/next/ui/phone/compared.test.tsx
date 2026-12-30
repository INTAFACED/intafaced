// @vitest-environment happy-dom
/** On the phone: whoever compares two coins, opens one, looks at a buy and goes back stands in front of the same comparison. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import { NOT_YET } from '../../base/known.ts';
import type { Known, Market, Plug } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { Coin } from '../app/coin.tsx';
import type { Page } from '../columns/trail.ts';
import { backTo, useCompared, type Again } from './compared.ts';
import { findsHere } from './dock.tsx';
import Phone from './index.tsx';
import { useOpens } from './opens.ts';
// The page fetches these only when it is asked: here at the start, beside everything else, and not in the middle of a test.
import './finds.tsx';
import './sheet.tsx';

vi.hoisted(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
// Left out: Home, its line and the glass. The dock, the search, its answer, the sheets and the browser's steps are real.
vi.mock('../columns/times.tsx', async () => {
  const { Line } = await import('../sheet/moment.ts');
  return {
    Times: class {
      line = new Line();
      open() {}
      close() {}
    },
  };
});
vi.mock('./pool.tsx', async (load) => ({ ...(await load<object>()), Pool: () => null }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
/** A page that shows its name and leads to one other. */
const leads = vi.hoisted(() => (name: string, word: string, to: (id: string) => unknown) => {
  return function Leads({ id = '', at }: { id?: string; at: number }) {
    const open = useOpens();
    return (
      <>
        <h2>{`${name} ${id}`.trim()}</h2>
        <button onClick={() => open(to(id) as Page, at)}>{word}</button>
        <button onClick={() => open({ k: 'home' }, at)}>To Home</button>
      </>
    );
  };
});
vi.mock('./coin.tsx', () => ({ CoinSlim: () => null, PhoneCoin: leads('Coin', 'Buy', (id) => ({ k: 'swap', id, way: 'buy' })) }));
vi.mock('./forms.tsx', async (load) => ({
  ...(await load<object>()),
  SwapForm: leads('Buy', 'Review', (id) => ({ k: 'sure', draft: { do: 'open', market: `${id}-PERP` } })),
  TradeForm: leads('Buy', 'Review', (id) => ({ k: 'sure', draft: { do: 'open', market: `${id}-PERP` } })),
}));
vi.mock('./sure.tsx', async (load) => ({
  ...(await load<object>()),
  PhoneSure: leads('Review', 'Sent', () => ({ k: 'told', words: 'Bought.', good: true })),
}));

const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  COINS = [
    ['BTC', 'Bitcoin', '0.01'],
    ['ETH', 'Ethereum', '0.03'],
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
    watchlist: { ...empty, set: () => {} },
    who: cell(known({ as: 'person' as const, name: null, blocked: null })),
    quotes: cell(known({})),
    quote: () => cell(),
    account: NOT_YET,
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    send,
    candles: () => Object.assign(cell<never>(), { older: () => Promise.resolve(false) }),
    daily: partial<MarketsPart>({
      assets: cell(known(assets)),
      asset: (id: string) => cell(known(assets.find((a) => a.id === id || a.main === id) ?? null)) as never,

      find: () => [],
      board: cell(
        known({
          rows: Object.fromEntries(COINS.map(([id, , day]) => [id, partial<Figures>({ day, week: day, month: day, quarter: day })])),
          groups: [],
        }),
      ) as never,
      moved: () => cell({ is: 'loading' }),
      lists: empty as never,
      inbox: empty as never,
      alerts: { ...cell(known({ list: [] })), ways: empty } as never,
    }),
  });

let box: HTMLDivElement, root: Root;
const draw = (scope = 0) => act(async () => root.render(<Phone plug={plug} scope={scope} />)),
  field = () => box.querySelector<HTMLInputElement>('[role=combobox]')!,
  answer = () => box.querySelector('.found .ans b')?.textContent ?? null,
  /** The pages that lie there, the lowest first. */ lies = () =>
    [...box.querySelectorAll<HTMLElement>('.sh.on')].map((x) => x.querySelector('h2')?.textContent),
  top = () => [...box.querySelectorAll<HTMLElement>('.sh.on')].at(-1)!,
  press = (words: string, within: HTMLElement = box) =>
    act(async () =>
      [...within.querySelectorAll('button')].findLast((b) => (b.getAttribute('aria-label') ?? b.textContent)!.includes(words))!.click(),
    ),
  /** The page on top is put away. */ close = () => press('Close this page', top()),
  /** The browser's own Back, as the phone hears it. */
  goBack = async (drawn = false) => {
    const { phone } = history.state as { phone: number },
      state = { phone: phone - 1, first: 'home', room: 'home', over: null },
      e = new PopStateEvent('popstate', { state });
    if (drawn) Object.defineProperty(e, 'hasUAVisualTransition', { value: true });
    history.replaceState(state, '');
    await act(async () => void window.dispatchEvent(e));
  },
  WORDS = 'compare btc eth',
  SAYS = 'Ethereum did better than Bitcoin in 24 hours',
  compares = async () => {
    await act(async () => {
      field().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), WORDS);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(() => act(async () => expect(answer()).toBe(SAYS)));
  },
  comesBack = async (stands: string) => {
    await vi.waitFor(() => act(async () => expect(answer()).toBe(SAYS)));
    expect(field().value).toBe(WORDS);
    // On the button they had pressed, and not in the field: that would bring the keyboard up over it.
    expect(document.activeElement?.textContent).toContain(stands);
    expect(document.activeElement?.tagName).toBe('BUTTON');
  },
  /** The words stand in the field at once wherever they come back, before anything is answered. */
  staysAway = () => {
    expect(answer()).toBeNull();
    expect(field().value).toBe('');
  };

beforeEach(async () => {
  send.mockClear();
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  history.replaceState(null, '', '/home');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await draw();
  await act(async () => findsHere());
  await compares();
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  history.replaceState(null, '');
  vi.restoreAllMocks();
  expect(send).not.toHaveBeenCalled();
});
afterAll(() => vi.unstubAllGlobals());

// Catches: only the better one of the two could be opened, and the comparison had to be typed again for the other.
it('opens either of the two, and each leads back to both', async () => {
  await press('Open Ethereum');
  expect(lies()).toEqual(['Coin ETH']);
  staysAway();
  await close();
  await comesBack('Open Ethereum');
  await press('Open Bitcoin');
  expect(lies()).toEqual(['Coin BTC']);
  await close();
  await comesBack('Open Bitcoin');
});

// Catches: the comparison gone after a look at a buy.
it.each([
  ['its own Close', close],
  ['the browser’s Back', () => goBack()],
  ['a Back that the browser has drawn itself', () => goBack(true)],
  [
    'Escape',
    () => act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))),
  ],
])('goes back from the review and the form to the coin, and from there to the two, by %s', async (_, back) => {
  await press('Open Bitcoin');
  await press('Buy', top());
  await press('Review', top());
  expect(lies()).toEqual(['Coin BTC', 'Buy BTC', 'Review']);
  await back();
  expect(lies()).toEqual(['Coin BTC', 'Buy BTC']);
  await back();
  expect(lies()).toEqual(['Coin BTC']);
  staysAway();
  await back();
  await comesBack('Open Bitcoin');
});

// Catches: words of before over the room somebody walked to, or for whoever signed in after them.
it('forgets the two once somebody walks to a room, or the account is another one', async () => {
  await press('Open Bitcoin');
  await press('To Home', top());
  staysAway();
  await compares();
  await press('Open Ethereum');
  await draw(1);
  await close();
  staysAway();
});

// Catches: "It was bought" put away together with its coin, and an old comparison in its place.
it('leads back only from the coin itself, in the room and the account it was asked in', () => {
  const coin = { id: 1, page: { k: 'coin', id: 'BTC' } as const, asked: { words: WORDS, place: '0:home' } },
    done = { id: 2, page: { k: 'told', words: 'Bought.', good: true } as const },
    form = { id: 3, page: { k: 'swap', id: 'BTC', way: 'buy' } as const };
  expect(backTo([coin], [], '0:home')).toEqual({ sheet: 1, words: WORDS, coin: 'BTC' });
  expect(backTo([coin, form], [], '0:home')).not.toBeNull();
  expect(backTo([coin, form], [coin], '0:home')).toBeNull();
  expect(backTo([coin, done], [], '0:home')).toBeNull();
  expect(backTo([coin], [], '1:home')).toBeNull();
  expect(backTo([coin], [], '0:markets')).toBeNull();
  expect(backTo([{ ...coin, asked: undefined }], [], '0:home')).toBeNull();
});

// Catches: the comparison standing open under a coin that was caught on its way down and put back.
it('closes the two again when the coin is caught and put back, and opens them the next time', async () => {
  const coin = { id: 7, page: { k: 'coin', id: 'BTC' } as const, asked: { words: WORDS, place: '0:home' } },
    at = document.createElement('div'),
    own = createRoot(at);
  let again: Again | null = null;
  function Lies({ live }: { live: readonly (typeof coin)[] }) {
    again = useCompared(live, '0:home', false).again;
    return null;
  }
  const seen: (string | undefined)[] = [];
  for (const live of [[coin], [], [coin], []]) {
    await act(async () => own.render(<Lies live={live} />));
    seen.push((again as Again | null)?.words);
  }
  expect(seen).toEqual([undefined, WORDS, undefined, WORDS]);
  await act(async () => own.unmount());
});

/** A browser that fetches a picture again for every element of the page: each has its picture only after its own `load`. One that is held apart has it. */
const fetchesAgain = () => {
  const loaded = new WeakSet<EventTarget>(),
    has = (img: HTMLImageElement) => !img.isConnected || loaded.has(img),
    drew: string[] = [];
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (this: HTMLImageElement) {
    return has(this);
  });
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(function (this: HTMLImageElement) {
    return has(this) ? 32 : 0;
  });
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(32);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: (of: HTMLImageElement) => void drew.push(of.getAttribute('src')!),
  } as never);
  const arrives = (img: HTMLImageElement) => {
    loaded.add(img);
    return act(async () => void img.dispatchEvent(new Event('load')));
  };
  return { drew, arrives };
};

// Catches: a loaded logo turning into a letter on the way back, while the browser fetches it once more (#20291); only a browser that lets go of the file shows it.
it('keeps the logo that had come when the two come back, also while the browser fetches it again', async () => {
  const { drew, arrives } = fetchesAgain(),
    other = () => box.querySelector<HTMLElement>('[data-other]')!,
    letter = () => other().querySelector('.letters')?.textContent ?? null;
  expect(letter()).toBe('B');
  await arrives(other().querySelector('img')!);
  expect(letter()).toBeNull();
  await press('Open Bitcoin');
  await close();
  await comesBack('Open Bitcoin');
  expect(letter()).toBeNull();
  expect(drew).toEqual(['/coins/btc.svg']);
  await arrives(other().querySelector('img')!);
  expect(other().querySelector('canvas')).toBeNull();
  expect(other().querySelector('img')!.style.opacity).toBe('');
});

// Catches: the coin before standing under the name of the next one (#20291), and nothing at all where a picture doesn't come.
it('never shows the coin before under another name, and a letter where no picture comes', async () => {
  const { drew, arrives } = fetchesAgain(),
    at = document.body.appendChild(document.createElement('div')),
    own = createRoot(at),
    shows = (symbol: string) => act(async () => own.render(<Coin symbol={symbol} />)),
    img = () => at.querySelector('img')!;
  await shows('SOL');
  await arrives(img());
  expect(at.textContent).toBe('');
  const before = img();
  await shows('DOGE');
  expect(img()).not.toBe(before);
  expect([img().getAttribute('src'), img().style.opacity, at.textContent]).toEqual(['/coins/doge.svg', '0', 'D']);
  await act(async () => void img().dispatchEvent(new Event('error')));
  expect(at.textContent).toBe('D');
  // And back: the first one's own picture, not the letter.
  await shows('SOL');
  expect([at.textContent, drew]).toEqual(['', ['/coins/sol.svg']]);
  await act(async () => own.unmount());
  at.remove();
});
