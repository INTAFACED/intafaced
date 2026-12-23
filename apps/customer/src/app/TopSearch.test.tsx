// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../features/session/session';
import { TopSearch, useHeldSearch } from './TopSearch';
import { setDefaultPoller } from '../data/poll';
import { askedNow } from '../shared/asked-now';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
let helpCap: number | null = null;
let published: unknown[] | null = null;
const PUBLISHED = [
  [
    'kb-test-money',
    'When does my test money arrive?',
    'Your beta money arrives by itself. You can withdraw it to your own wallet like any other money.',
  ],
  ['kb-beta-guide', 'What you can do on the beta', 'Prices, balances and orders there are for trying things out.'],
  ['kb-withdraw', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account back to your own wallet.'],
  ['kb-money-mule', 'Passing money on for someone else', 'Nobody honest asks you to take money in and send it on.'],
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

// Catches: a review that was asked for a moment ago coming up over the window, on top of what is typed there now.
it('opening it drops what was asked for before and hasn’t opened yet', async () => {
  await mount();
  const wanted = askedNow();
  await act(async () => undefined);
  expect(wanted()).toBe(true);
  await openBox();
  expect(wanted()).toBe(false);
});

describe('header search: where a page lives and the Help group', () => {
  // Catches: “No results” for a question our published help answers, because its article is stored on the server or doesn't hold the whole sentence.
  it.each([
    [
      'the published list',
      PUBLISHED,
      [
        ['liquidation', 'How your liquidation price is set'],
        ['how do I withdraw money', 'Withdraw to your wallet', 'When does my beta money arrive?'],
        ['how can I withdraw my beta money', 'Withdraw to your wallet', 'When does my beta money arrive?'],
        ['when does my money arrive', 'When does my beta money arrive?'],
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
    for (const [question, title, after] of questions as readonly (readonly [string, string, string?])[]) {
      await type(question);
      await vi.waitFor(async () => {
        await act(async () => undefined);
        expect(rowNames()).toEqual(expect.arrayContaining([title, 'Open Help']));
        if (after) expect(rowNames().indexOf(title)).toBeLessThan(rowNames().indexOf(after));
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
});
