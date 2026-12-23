// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { Loadable } from '../../../../data';
import { TestSessionProvider } from '../../../session';

vi.mock('../../../account', async (original) => ({
  ...(await original<object>()),
  EmailProofNotice: () => null,
  TradingHoldReason: () => null,
}));

const { default: TradeBuyScreen } = await import('../buy/index');
const { default: TradeConvertScreen } = await import('../convert/index');
const { default: TradeDeskScreen } = await import('../desk/index');

const NOW = Date.parse('2026-12-22T00:00:00.000Z');
const OPENS = '2026-11-24T09:00:00.000Z';
const ready = <T,>(data: T): Loadable<T> => ({ status: 'ready', data, asOf: NOW });
const listed = (symbol: string, kind: 'spot' | 'perpetual') => ({
  symbol,
  kind,
  baseAsset: symbol.split(/[/-]/)[0]!,
  quoteAsset: 'USDC',
  tickSize: '0.0001',
  lotSize: '1',
  status: 'trading',
  session: { known: false },
  listing: { opensAt: OPENS, delistsAt: null, routing: 'show', open: true, delisted: false },
});
const quoted = (symbol: string) => ({
  symbol,
  last: '4.5',
  bid: '4.4',
  ask: '4.6',
  high: '5',
  low: '4',
  baseVolume: '1',
  quoteVolume: '4',
  spread: null,
});
const LOADING = { status: 'loading' as const };
const envelope = (value: unknown) => ready({ venueId: 'test', asOf: OPENS, value });
const reads: Record<string, Loadable<unknown>> = {
  'venue-market-states': envelope({
    venue: { id: 'test', displayName: 'TEST venue' },
    test: true,
    markets: [listed('PURR/USDC', 'spot'), listed('BTC-PERP', 'perpetual')],
  }),
  'venue-tickers': envelope({ 'PURR/USDC': quoted('PURR/USDC') }),
  'trade-screens:limits': { status: 'empty' },
  // A coin that hardly trades: its price jumps between the same two trades all day.
  'venue-span:1d:PURR/USDC': envelope(
    Array.from({ length: 288 }, (_, i) => {
      const price = i % 2 ? '4.5795' : '4.5342';
      return {
        openAt: new Date(NOW - (288 - i) * 300_000).toISOString(),
        openPrice: price,
        highPrice: price,
        lowPrice: price,
        closePrice: price,
        baseVolume: '1',
      };
    }),
  ),
};
const poller: Poller = {
  source: ((key: string) => {
    const snapshot = reads[key] ?? LOADING;
    return { subscribe: () => () => undefined, getSnapshot: () => snapshot };
  }) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  setDefaultPoller(poller);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});

const visit = (address: string, page: ReactNode) => {
  window.history.replaceState(null, '', address);
  return act(async () => root.render(<TestSessionProvider value={{ userId: null, session: null }}>{page}</TestSessionProvider>));
};
const signIn = () => [...host.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.getAttribute('href')?.startsWith('/login?redirect='));
const type = (value: string) =>
  act(async () => {
    const box = host.querySelector('[data-entry-role="entry-hero"] input') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('a visitor who has not signed in, where the markets are the venue’s', () => {
  // Catches: Buy on a coin Markets lists as open ending in "No coin matches", because the form read only INTAFACED's own list (intafaced issue 16477).
  it.each([
    ['?asset=PURR', 'Sign in to buy', '≈ 21'],
    ['?asset=PURR&side=sell', 'Sign in to sell', '≈ 22'],
  ])('prices %s from the venue and asks for a sign-in that comes back here', async (search, words, about) => {
    await visit(`/trade/buy${search}`, <TradeBuyScreen search={search} path="/trade/buy" params={{}} />);
    await type('100');
    expect(host.textContent).toContain('PURR');
    expect(host.textContent).toContain(about);
    expect(signIn()?.textContent).toBe(words);
    expect(signIn()?.getAttribute('href')).toBe(`/login?redirect=${encodeURIComponent(`/trade/buy${search}`)}`);
  });

  // Catches: a coin that isn't sold here leaving the visitor with no way on, or being swapped for another coin unasked.
  it('names a coin that isn’t open and offers one that is', async () => {
    await visit('/trade/buy?asset=BTC', <TradeBuyScreen search="?asset=BTC" path="/trade/buy" params={{}} />);
    expect(host.textContent).toContain('BTC isn’t open to buy or sell here');
    const instead = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Buy PURR instead')!;
    await act(async () => instead.click());
    expect(signIn()?.textContent).toBe('Sign in to buy');
  });

  // Catches: Convert telling someone who never signed in that their session ended, over a form for a market they can't use.
  it('estimates a conversion and never says a session ended', async () => {
    await visit('/trade/convert', <TradeConvertScreen search="" path="/trade/convert" params={{}} />);
    await type('100');
    expect(host.textContent).toContain('≈ 21 PURR');
    expect(host.textContent).not.toContain('session ended');
    expect(signIn()?.textContent).toBe('Sign in to convert');
  });

  // Catches: the spot desk's address for an open coin answering "We couldn’t find that market" to a visitor.
  it('says to sign in at the desk of an open coin', async () => {
    await visit('/trade/spot/PURR-USDC', <TradeDeskScreen search="" path="/trade/spot/PURR-USDC" params={{ pair: 'PURR-USDC' }} />);
    expect(host.textContent).toContain('Sign in to trade PURR');
    expect(host.textContent).not.toContain('couldn’t find that market');
  });

  // Catches: a visitor's chart drawing each trade of a coin that hardly trades as a jump over its full height (intafaced issue 16715).
  it('draws the day of a coin that hardly trades as its average, as its own page does', async () => {
    await visit('/trade/buy?asset=PURR', <TradeBuyScreen search="?asset=PURR" path="/trade/buy" params={{}} />);
    const chart = host.querySelector('[data-testid="trade-history"]');
    expect(chart?.textContent).toContain('Average, then last trade');
    expect(chart?.textContent).toContain('5m close');
  });
});
