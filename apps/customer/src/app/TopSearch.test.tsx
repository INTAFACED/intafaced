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
/** The owner's help result limit as svc-ops' `home.config` answers it. */
let helpCap: number | null = null;

const input = () => host.querySelector<HTMLInputElement>('input[name="global-search"]')!;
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
  // Markets and the session refresh are down; Home's owner values leave the help result limit blank; Help answers when asked.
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
  // Each test's reads start fresh: the tab's one scheduler would otherwise keep the last test's venue read.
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
    // The coin is the spot market's; the perpetual is a market, never a coin of its own.
    expect(rowTexts().map((text) => text?.trim())).toEqual(['BTCBitcoin', 'BTC-USDC', 'BTC-PERP', 'Open Help']);
    const perp = Array.from(host.querySelectorAll<HTMLElement>('[role="option"]')).find((row) => row.textContent === 'BTC-PERP')!;
    await act(async () => perp.click());
    expect(window.location.pathname).toBe('/trade/futures/BTC-PERP');
  });
});
