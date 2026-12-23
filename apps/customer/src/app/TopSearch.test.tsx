// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../features/session/session';
import { TopSearch, useHeldSearch } from './TopSearch';
import { Shell } from './Shell';
import { setDefaultPoller } from '../data/poll';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
let helpCap: number | null = null;
let published: unknown[] | null = null;
const PUBLISHED = [
  ['kb-beta-guide', 'What you can do on the beta', 'Prices, balances and orders there are for trying things out.'],
  ['kb-withdraw', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account back to your own wallet.'],
  ['kb-liquidation-price', 'How your liquidation price is set', 'It is where your margin runs too low to keep the position open.'],
  ['kb-funding', 'When funding is paid', 'Longs and shorts pay each other a small amount.'],
  ['kb-order-fees', 'What you pay on each order', 'Each order pays the fee of the venue, and fees differ by side.'],
].map(([id, title, body]) => ({
  id,
  titleKey: 'support.kb.stored.title',
  bodyKey: 'support.kb.stored.body',
  title,
  body,
  language: 'en',
  version: 2,
}));

const dialogRoot = () => document.body.querySelector<HTMLElement>('.finder-portal') ?? host;
const input = () => document.body.querySelector<HTMLInputElement>('input[name="global-search"]')!;
const panel = () => document.body.querySelector('.tb-search-panel');
const rowNames = () => Array.from(document.body.querySelectorAll('[role="option"] .app-row__name')).map((name) => name.textContent);
const rowTexts = () => Array.from(document.body.querySelectorAll('[role="option"]')).map((row) => row.textContent);
async function openBox() {
  if (!document.body.querySelector('input[name="global-search"]'))
    await act(async () => host.querySelector<HTMLButtonElement>('button.tb-search')!.click());
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(document.body.querySelector('input[name="global-search"]')).not.toBeNull();
    },
    { timeout: 10_000 },
  );
  await act(async () => input().focus());
}
async function type(value: string) {
  await openBox();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(key: string, target: EventTarget = document.body) {
  await act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
}
const venueDoorOff = () =>
  new Response(JSON.stringify({ intafacedCode: 'trade.user_venue_off', code: 'trade.user_venue_off', message: 'venue door off' }), {
    status: 422,
  });

function Search({ helpCap }: { helpCap?: number | null }) {
  return <TopSearch held={useHeldSearch()} helpCap={helpCap} />;
}
async function mount(helpCap?: number | null) {
  await act(async () => {
    root.render(
      <SessionProvider>
        <Search helpCap={helpCap} />
      </SessionProvider>,
    );
  });
}

beforeAll(async () => {
  await import('./Finder');
});

beforeEach(() => {
  helpCap = null;
  published = null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset().mockImplementation(async (url: string) =>
    String(url).includes('home.config')
      ? new Response(
          JSON.stringify({ result: { data: { workListCap: null, workListOrder: null, searchResultCap: helpCap, revision: 0 } } }),
          {
            status: 200,
          },
        )
      : String(url).includes('kbPopular') && published
        ? new Response(JSON.stringify({ result: { data: published } }), { status: 200 })
        : new Response('{}', { status: 503 }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setDefaultPoller(null);
});

describe('header search: where a page lives and the Help group', () => {
  it('shows each page with the place it lives, and a parked room says it opens to its blockers', async () => {
    await mount();
    await type('spaces');
    expect(rowTexts().some((text) => text?.includes('Money > '))).toBe(true);
    await type('wallet');
    expect(rowTexts().find((text) => text?.includes('More > '))).toContain('Opens to its blockers');
  });

  // Catches: “No results” for a question our published help answers, because its article is stored on the server or doesn't hold the whole sentence.
  it.each([
    [
      'the published list',
      PUBLISHED,
      [
        ['liquidation', 'How your liquidation price is set'],
        ['how do I withdraw money', 'Withdraw to your wallet'],
        ['fees', 'What you pay on each order'],
        ['what is funding', 'When funding is paid'],
      ],
    ],
    [
      'the articles in the app when the list can’t be read',
      null,
      [
        ['how do I withdraw money', 'Deposits and withdrawals'],
        ['i cannot sign in', 'Sign-in and account access'],
      ],
    ],
  ] as const)('J-home-ia-02 #5: answers a question from %s, and never says it found nothing', async (_, list, questions) => {
    published = list && [...list];
    await mount(3);
    for (const [question, title] of questions) {
      await type(question);
      await vi.waitFor(async () => {
        await act(async () => undefined);
        expect(rowNames()).toEqual(expect.arrayContaining([title, 'Open Help']));
      });
      expect(dialogRoot().textContent).not.toContain('No results for');
    }
  });

  // Catches: an address, a key or a recovery phrase leaving the browser, or staying in its recent searches, whether it is pasted or typed by hand with a pause after every letter.
  it.each([
    ['an address', `0x${'1a2b3c4d5e'.repeat(4)}`],
    ['a key', '9f3c7a51d2e84b06'.repeat(4)],
    ['a phrase', 'abandon ability able about above absent absorb abstract absurd abuse access accident'],
  ])('sends no part of %s, pasted or typed by hand', async (_, secret) => {
    published = PUBLISHED;
    vi.useFakeTimers();
    await mount(3);
    const settle = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await type(secret);
    await settle(2_000);
    await press('Enter', input());
    if (!input()) await openBox();
    for (let end = 1; end <= secret.length; end += 1) {
      await type(secret.slice(0, end));
      await settle(700);
    }
    await press('Enter', input());
    await settle(2_000);
    const sent = fetcher.mock.calls.map(([url, init]) => `${decodeURIComponent(String(url))} ${String(init?.body ?? '')}`);
    const parts = secret.includes(' ') ? secret.split(' ') : [secret.slice(0, 4)];
    expect(sent.filter((request) => parts.some((part) => request.includes(part)))).toEqual([]);
    expect(sent.filter((request) => request.includes('searchKb'))).toEqual([]);
    expect(JSON.stringify({ ...localStorage })).not.toContain(secret.slice(0, 20));
  });

  // Catches: a shortcut opening an unreachable Finder behind the native Buy or Convert dialog.
  it('leaves search shortcuts to an open dialog, then restores them on close', async () => {
    await mount();
    const dialog = document.createElement('dialog');
    host.append(dialog);
    const shortcut = async (target: HTMLElement) => {
      await act(
        async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })),
      );
    };
    dialog.showModal();
    await shortcut(dialog);
    expect(input()).toBeNull();
    await press('/', dialog);
    expect(input()).toBeNull();
    dialog.close();
    await shortcut(document.body);
    await vi.waitFor(() => expect(input()).not.toBeNull());
  });

  it('counts a submitted search that found nothing once, with no words or session in the call, and only a chosen Open Help leaves the page', async () => {
    fetcher.mockImplementation(async (url: string) =>
      String(url).includes('/venue/market-states')
        ? venueDoorOff()
        : String(url).includes('/api/v1/markets')
          ? new Response(JSON.stringify([]), { status: 200 })
          : String(url).includes('home.config')
            ? new Response(
                JSON.stringify({ result: { data: { workListCap: null, workListOrder: null, searchResultCap: null, revision: 0 } } }),
                {
                  status: 200,
                },
              )
            : new Response('{}', { status: 503 }),
    );
    await mount();
    await type('zzqx nothing here');
    expect(dialogRoot().textContent).toContain('No results for "zzqx nothing here"');
    const before = window.location.pathname;
    await press('Enter', input());
    expect(window.location.pathname, 'Enter on "No results" stays on the page (intafaced#16664)').toBe(before);
    await press('ArrowDown', input());
    await press('Enter', input());
    expect(window.location.pathname).toBe('/support');
    await openBox();
    await type('zzqx nothing');
    await type('zzqx nothing here');
    expect(panel()).not.toBeNull();
    expect(dialogRoot().textContent).toContain('No results for "zzqx nothing here"');
    await press('Enter', input());
    const misses = fetcher.mock.calls.filter(([url]) => String(url).includes('navMetrics.searchMiss'));
    expect(misses).toHaveLength(1);
    const [url, init] = misses[0] as [string, RequestInit];
    expect(url).not.toContain('zzqx');
    expect(String(init.body ?? '')).not.toContain('zzqx');
    expect(JSON.parse(String(init.body))).toEqual({ kind: 'search_miss' });
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  });

  it('counts a miss once "No results" has stood for a moment, without Enter, and not the words passed while typing', async () => {
    fetcher.mockImplementation(async (url: string) =>
      String(url).includes('/venue/market-states')
        ? venueDoorOff()
        : String(url).includes('/api/v1/markets')
          ? new Response(JSON.stringify([]), { status: 200 })
          : String(url).includes('home.config')
            ? new Response(
                JSON.stringify({ result: { data: { workListCap: null, workListOrder: null, searchResultCap: null, revision: 0 } } }),
                { status: 200 },
              )
            : new Response('{}', { status: 503 }),
    );
    const misses = () => fetcher.mock.calls.filter(([url]) => String(url).includes('navMetrics.searchMiss'));
    await mount();
    await type('zzqx');
    await type('zzqx nothing');
    expect(misses()).toHaveLength(0);
    await act(async () => {
      await vi.waitFor(() => expect(misses()).toHaveLength(1), { timeout: 3_000 });
    });
    await press('Enter', input());
    expect(misses()).toHaveLength(1);
  });

  it('counts a one-letter search that found nothing, which Help is not asked about', async () => {
    fetcher.mockImplementation(async (url: string) =>
      String(url).includes('/venue/market-states')
        ? venueDoorOff()
        : String(url).includes('/api/v1/markets')
          ? new Response(JSON.stringify([]), { status: 200 })
          : new Response('{}', { status: 503 }),
    );
    await mount();
    await type('ζ');
    expect(dialogRoot().textContent).toContain('No results for "ζ"');
    await press('Enter', input());
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes('navMetrics.searchMiss'))).toHaveLength(1);
  });

  it('counts nothing while a group failed to answer, since it may have found something', async () => {
    fetcher.mockImplementation(async (url: string) =>
      String(url).includes('/venue/market-states')
        ? venueDoorOff()
        : String(url).includes('/api/v1/markets')
          ? new Response(JSON.stringify([]), { status: 200 })
          : new Response('{}', { status: 503 }),
    );
    await mount();
    await type('zzqx nothing here');
    expect(dialogRoot().textContent).toContain('Help articles did not load.');
    await press('Enter', input());
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes('navMetrics.searchMiss'))).toHaveLength(0);
  });
});

describe('header search: the window crosses from the laptop bar to the phone bar (intafaced issue 15369)', () => {
  // Catches: the laptop bar and the phone bar each holding their own search, so a tablet turned mid-search loses the typed words and results; types, lint and the one-bar tests above all pass.
  it('keeps the words, the open results and the focus when the other bar draws the box, so a row can still be pressed', async () => {
    const wide = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', (query: string) =>
      query === '(min-width: 1024px)' ? wide : Object.assign(new EventTarget(), { matches: false }),
    );
    const cross = (matches: boolean) =>
      act(async () => {
        wide.matches = matches;
        wide.dispatchEvent(new Event('change'));
      });
    await act(async () =>
      root.render(
        <SessionProvider>
          <Shell path="/home">room</Shell>
        </SessionProvider>,
      ),
    );
    await openBox();
    await type('convert');
    const laptopBox = input();
    for (const matches of [false, true]) {
      await cross(matches);
      expect(host.querySelector('button.tb-search')?.closest('header')?.className).toBe(matches ? 'app-topbar-l' : 'app-topbar-p');
      expect(input().closest('.finder-portal')?.parentElement).toBe(document.body);
      expect(input().value).toBe('convert');
      expect(document.activeElement).toBe(input());
      expect(rowTexts().some((text) => text?.includes('Trade > Convert'))).toBe(true);
    }
    expect(input(), 'the laptop bar drew a new box').not.toBe(laptopBox);
    const row = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find((el) =>
      el.textContent?.includes('Trade > Convert'),
    )!;
    await act(async () => row.click());
    expect(window.location.pathname).toBe('/trade/convert');
    expect(panel()).toBeNull();
  });
});

describe('header search: the venue markets (intafaced issue 12318)', () => {
  const venueMarket = (symbol: string, kind: 'spot' | 'perpetual') => ({
    symbol,
    kind,
    baseAsset: 'BTC',
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.001',
    status: 'trading',
    session: { known: false },
    listing: { opensAt: '2026-11-24T09:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
  });

  it('finds the venue perpetual and its spot market, and the perpetual opens the futures desk', async () => {
    const answer = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url: string) =>
      String(url).includes('venue/market-states')
        ? new Response(
            JSON.stringify({
              venueId: 'test',
              asOf: '2026-12-01T00:00:00.000Z',
              value: {
                venue: { id: 'test', displayName: 'TEST venue' },
                markets: [venueMarket('BTC-USDC', 'spot'), venueMarket('BTC-PERP', 'perpetual')],
                test: true,
              },
            }),
            { status: 200 },
          )
        : answer(url),
    );
    await mount();
    await type('btc');
    await vi.waitFor(() => expect(rowNames()).toEqual(expect.arrayContaining(['BTC-PERP', 'Open Help'])));
    expect(rowNames(), 'the coin itself, what to do with it, its other market, its page').toEqual([
      'Bitcoin',
      'Tell me when Bitcoin reaches…',
      'Bitcoin on Pro Desk',
      'BTC-PERP',
      'Bitcoin',
      'Open Help',
    ]);
    expect(document.body.querySelector('[role="option"]')?.getAttribute('data-market')).toBe('BTC-USDC');
    const perp = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (row) => row.querySelector('.app-row__name')?.textContent === 'BTC-PERP',
    )!;
    await act(async () => perp.click());
    expect(window.location.pathname).toBe('/trade/futures/BTC-PERP');
  });

  // Catches: a venue market's row showing the venue's dex code ("xyz:GOLD"), a "+" move without its triangle, or the own book's day line, which venue markets never have, so the row goes blank; the types allow all three.
  it("a venue market's row reads as drawn: its coin's plain name, the venue's own day line, and the move with its triangle (intafaced#15401)", async () => {
    const answer = fetcher.getMockImplementation()!;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const candle = (hour: number, close: string) => ({
      openAt: `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`,
      openPrice: close,
      highPrice: close,
      lowPrice: close,
      closePrice: close,
      baseVolume: '1',
    });
    fetcher.mockImplementation(async (url: string) => {
      const at = String(url);
      if (at.includes('venue/market-states'))
        return json({
          venueId: 'test',
          asOf: '2026-12-01T00:00:00.000Z',
          value: {
            venue: { id: 'test', displayName: 'TEST venue' },
            markets: [{ ...venueMarket('xyz:GOLD-PERP', 'perpetual'), baseAsset: 'xyz:GOLD' }],
            test: true,
          },
        });
      if (at.includes('venue/tickers'))
        return json({
          venueId: 'test',
          asOf: '2026-12-01T00:00:00.000Z',
          test: true,
          value: {
            'xyz:GOLD-PERP': {
              symbol: 'xyz:GOLD-PERP',
              last: '4012.8',
              high: null,
              low: null,
              baseVolume: null,
              quoteVolume: null,
              bid: null,
              ask: null,
              spread: null,
              changePct: '-0.0084',
            },
          },
        });
      if (at.includes('venue/chart-candles'))
        return json({
          venueId: 'test',
          asOf: '2026-12-01T03:00:00.000Z',
          test: true,
          depth: 24,
          value: [candle(1, '4040'), candle(2, '4030'), candle(3, '4012.8')],
        });
      return answer(url);
    });
    await mount();
    await type('gold');
    const row = () =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (one) => one.getAttribute('data-market') === 'xyz:GOLD-PERP',
      );
    await vi.waitFor(() => expect(row()?.querySelector('.app-row__note')?.textContent).toBe('▼ 0.84%'));
    expect(row()!.querySelector('.app-row__value')?.textContent).toBe('4,012.80 USDC');
    expect(row()!.querySelector('.app-row__name')?.textContent).toBe('GOLD');
    expect(row()!.querySelector('.app-row__sub')?.textContent).toBe('GOLD-PERP');
    expect(row()!.textContent).not.toContain('xyz:');
    await vi.waitFor(() => expect(row()!.querySelector('svg.app-spark')).not.toBeNull());
  });
});
