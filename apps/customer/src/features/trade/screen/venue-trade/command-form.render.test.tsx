// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestPolledProvider, TestWalletProvider } from '../../../protocol';
import { TestSessionProvider } from '../../../session';
import type { VenueUp } from '../../venue-api';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { CommandBuy } from './VenueTrade';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = '2026-12-22T10:00:00.000Z';
const OWNER = `0x${'3'.repeat(40)}` as const;
const LOADING = { status: 'loading' as const };
const poller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const STATUS = {
  enabled: true,
  available: true,
  test: true,
  deposit: null,
  venue: { id: 'test-hl', displayName: 'TEST venue' },
} as Partial<VenueUp> as VenueUp;
const PAIRS = {
  venueId: 'test-hl',
  test: true,
  cash: [],
  cashReason: 'TEST: no partner',
  paused: false,
  assets: ['PURR', 'USDC'],
  restricted: [],
  pairs: [
    { symbol: 'PURR-USDC', base: 'PURR', quote: 'USDC', maxPerConvert: null, minOrderNotional: '10', lotSize: '1', tickSize: '0.0001' },
  ],
};

type Ask = { from: string; to: string; amount: string; quoteKey: string };
const world = { price: '4.7' as string | null, bought: '5', refused: false };
const quotes: Ask[] = [];
const rest = vi.fn((path: unknown, _schema: unknown, options?: { body?: unknown }) => {
  if (path === '/venue/status') return Promise.resolve({ ok: true, data: STATUS });
  if (path !== '/venue/convert/quote') return new Promise(() => undefined);
  const ask = options!.body as Ask;
  quotes.push(ask);
  if (world.refused) return Promise.resolve({ ok: false, reason: 'error', code: 'test.refused', message: 'TEST no price' });
  const buying = ask.from === 'USDC';
  return Promise.resolve({
    ok: true,
    data: {
      quoteId: ask.quoteKey,
      venueId: 'test-hl',
      test: true,
      owner: OWNER,
      market: 'PURR-USDC',
      side: buying ? 'buy' : 'sell',
      from: ask.from,
      to: ask.to,
      spend: ask.amount,
      size: buying ? world.bought : ask.amount,
      maxCost: '24',
      bestPrice: { price: world.price ?? '4.7', asOf: START },
      limitPrice: '4.8',
      slippageBps: 100,
      builderFee: { kind: 'none', reason: 'buy' },
      venueFee: { known: true, asset: ask.to, amount: '0' },
      fill: { known: true, amount: buying ? world.bought : ask.amount, averagePrice: world.price ?? '4.7' },
      held: false,
      freshUntil: new Date(Date.now() + 15_000).toISOString(),
      createdAt: START,
      cashLeg: null,
    },
  });
});
const sign = vi.fn();
const run = vi.fn();
const onClose = vi.fn();
const held = (data: unknown) => ({ data, failure: null, reload: () => undefined });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(poller);
  vi.useFakeTimers({ now: new Date(START) });
  Object.assign(world, { price: '4.7', bought: '5', refused: false });
  quotes.length = 0;
  for (const one of [rest, sign, run, onClose]) one.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  setDefaultPoller(null);
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function form(amount: string, over: { side?: 'buy' | 'sell'; inCoin?: boolean } = {}) {
  await act(async () =>
    root.render(
      <TestPolledProvider
        value={(_load, key) =>
          held(
            key.startsWith('account-mode:')
              ? null
              : key.endsWith('venue-pairs')
                ? PAIRS
                : key.startsWith('trade-sheet-price:')
                  ? {
                      asOf: START,
                      value: { symbol: 'PURR-USDC', bid: world.price, ask: world.price },
                      slippageCapBps: { known: true, value: '100' },
                    }
                  : { conversions: [], orders: [] },
          ) as never
        }
      >
        <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: null, guard: null, wallets: [], sign }}>
          <TestVenueProvider
            owner={OWNER}
            api={{}}
            actions={{ run, resend: vi.fn() }}
            account={{
              balances: held({
                value: [
                  { asset: 'USDC', free: '1000' },
                  { asset: 'PURR', free: '40' },
                ],
              }),
              openOrders: held({ value: [] }),
            }}
          >
            <TestSessionProvider value={{ userId: 'u-test', api: { rest, call: () => new Promise(() => undefined) } }}>
              <CommandBuy
                asset="PURR"
                symbol="PURR-USDC"
                side={over.side}
                start={{ amount, inCoin: over.inCoin ?? false }}
                onClose={onClose}
              />
            </TestSessionProvider>
          </TestVenueProvider>
        </TestWalletProvider>
      </TestPolledProvider>,
    ),
  );
  await pass(600);
}
const sheet = () => host.querySelector<HTMLDialogElement>('dialog.app-sheet')!;
const line = (name: string) => sheet().querySelector(`[data-line="${name}"] dd`)?.textContent ?? null;
const reviewKey = () => sheet().querySelector<HTMLButtonElement>('.finder-capsule--keys > button')!;
const commandEnter = () =>
  act(async () => void sheet().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })));
const nothingSent = () => {
  expect(rest.mock.calls.map(([path]) => path).filter((path) => /accept|submit|limit/.test(String(path)))).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
};

describe('the buy form ⌘K opens', () => {
  // Catches: "25 USDC" beside "5 PURR" when whole coins leave part of it unspent, so the two figures disagree.
  it('says what the coins cost when that is less than the amount typed', async () => {
    await form('25');
    expect(quotes.map(({ from, to, amount }) => ({ from, to, amount }))).toEqual([{ from: 'USDC', to: 'PURR', amount: '25' }]);
    expect(line('get')).toBe('5 PURR · costs about 23.50 USDC');
    expect(line('free')).toContain('1,000');
    expect(line('price')).toContain('4.7');
  });

  // Catches: a Review key that looks ready, or answers ⌘↵, while there is no price to review.
  it('keeps Review off, by hand and by key, while there is no price', async () => {
    world.price = null;
    await form('25');
    expect(reviewKey().disabled).toBe(true);
    await commandEnter();
    await pass(600);
    expect(sheet().dataset.step).toBe('form');
    nothingSent();
  });

  // Catches: an amount typed in ⌘K going to the venue from the form instead of from its review.
  it.each([
    ['a buy in dollars', '25', {}],
    ['a buy in coins', '5', { inCoin: true }],
    ['a sale', '20', { side: 'sell' as const }],
  ])('%s goes no further than the review, however long it waits', async (_name, amount, over) => {
    await form(amount, over);
    expect(reviewKey().disabled).toBe(false);
    await commandEnter();
    await pass(10);
    expect(host.querySelector('[data-testid="cvt-review"]')).not.toBeNull();
    await pass(5_000);
    nothingSent();
  });

  // Catches: a review confirmed on a price that has run out since it was opened.
  it('offers a fresh price instead of Confirm once the reviewed one is too old', async () => {
    await form('25');
    await commandEnter();
    await pass(16_000);
    const last = [...sheet().querySelectorAll('button')].at(-1)!;
    expect(last.textContent).toContain('fresh price');
    world.price = '4.9';
    await act(async () => last.click());
    await pass(10);
    expect(quotes).toHaveLength(2);
    expect(host.querySelector('[data-testid="cvt-review"]')?.textContent).toContain('4.90');
    nothingSent();
  });
});
