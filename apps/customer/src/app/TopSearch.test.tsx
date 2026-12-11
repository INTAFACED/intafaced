// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../features/session/session';
import { TopSearch } from './TopSearch';
import { setDefaultPoller } from '../data/poll';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
let helpCap: number | null = null;

const input = () => host.querySelector<HTMLInputElement>('input[name="global-search"]')!;
const panel = () => host.querySelector('.tb-search-panel');
const rowTexts = () => Array.from(host.querySelectorAll('[role="option"]')).map((row) => row.textContent);
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function mount(helpCap?: number | null) {
  await act(async () => {
    root.render(<SessionProvider>{helpCap === undefined ? <TopSearch /> : <TopSearch helpCap={helpCap} />}</SessionProvider>);
  });
}

beforeEach(() => {
  helpCap = null;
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
      : String(url).includes('searchKb')
        ? new Response(
            JSON.stringify({
              result: { data: [{ id: 'kb-account-access', titleKey: 'support.kb.account_access.title', bodyKey: 'b', version: 1 }] },
            }),
            { status: 200 },
          )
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
  setDefaultPoller(null);
});

describe('header search: where a page lives and the Help group', () => {
  it('shows each page with the place it lives, and a parked room says it opens to its blockers', async () => {
    await mount();
    await type('earn');
    expect(rowTexts().some((text) => text?.includes('Money > '))).toBe(true);
    await type('chain');
    expect(rowTexts().find((text) => text?.includes('More > '))).toContain('Opens to its blockers');
  });



  it('J-home-ia-02 #5: a search only a Help article matches lists the article and never says it found nothing', async () => {
    vi.useFakeTimers();
    await mount(3);
    await type('zzqx nothing here');
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(rowTexts()).toEqual(['Sign-in and account access', 'Open Help']);
    expect(host.textContent).not.toContain('No results for');
  });












  it('closes its results when keyboard focus moves on past the search, and keeps them while focus stays inside', async () => {
    const next = document.createElement('button');
    document.body.append(next);
    await mount();
    await act(async () => input().focus());
    expect(panel()).not.toBeNull();
    const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
    list.tabIndex = -1;
    await act(async () => list.focus());
    expect(panel()).not.toBeNull();
    await act(async () => next.focus());
    expect(panel()).toBeNull();
    next.remove();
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
    await vi.waitFor(() => expect(rowTexts()).toEqual(expect.arrayContaining(['BTC-PERP', 'BTC-USDC'])));
    expect(rowTexts().map((text) => text?.trim())).toEqual(['BTCBitcoin', 'BTC-USDC', 'BTC-PERP', 'Open Help']);
    const perp = Array.from(host.querySelectorAll<HTMLElement>('[role="option"]')).find((row) => row.textContent === 'BTC-PERP')!;
    await act(async () => perp.click());
    expect(window.location.pathname).toBe('/trade/futures/BTC-PERP');
  });
});
