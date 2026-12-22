// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderIntent, VenueUp } from '../../venue-api';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { TestPolledProvider, TestWalletProvider } from '../../../protocol';
import { TestVenueProvider } from '../../venue/venue.testkit';
import ConvertScreen from '../convert/index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = '2026-12-19T10:00:00.000Z';
const ACCOUNT_WIDE = /^(assets:|standing:|0x[0-9a-f]{40}:)/;
let owner = '';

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
    {
      symbol: 'PURR-USDC',
      base: 'PURR',
      quote: 'USDC',
      maxPerConvert: null,
      minOrderNotional: '10',
      lotSize: '0.01',
      tickSize: '0.0001',
    },
  ],
};

type Sent = 'accepted' | 'refused' | 'lost';
type Ask = { owner: string; from: string; to: string; amount: string; price: string; limitKey: string };
let host: HTMLDivElement;
let root: Root;
let turn = 0;
let market: { ask: string; role: 'maker' | 'taker'; fee: string; down: boolean };
let answers: Sent[] = [];
const previews: OrderIntent[] = [];
const prepares: Ask[] = [];
const submits: string[] = [];
const sign = vi.fn(() => Promise.resolve({ status: 'signed', signature: '0xTEST' }));

const order = (state: string) => ({
  venueClientOrderId: '0xlimit',
  symbol: 'PURR-USDC',
  side: 'buy',
  status: state,
  amount: '25',
  remaining: '25',
  price: '0.8',
  averagePrice: null,
});
const down = { ok: false, reason: 'network', message: 'TEST the venue gave no answer' };
let status: VenueUp = STATUS;
let onVenue: ReturnType<typeof order> | null = null;
let resolved: 'waiting' | 'never_arrived' = 'waiting';
const resolves: string[] = [];
const call = (record: { name: string }, input: { actionKey: string }) => {
  if (record.name !== 'trade.venueConvert.resolveUnanswered') return new Promise(() => undefined);
  resolves.push(input.actionKey);
  return Promise.resolve({ ok: true, data: { state: resolved, detail: null, coinKept: null } });
};

const venueApi = {
  bestPrices: () =>
    Promise.resolve(market.down ? down : { ok: true, data: { asOf: START, value: { symbol: 'PURR-USDC', bid: '0.99', ask: market.ask } } }),
  preview: (_owner: string, intent: OrderIntent) => {
    previews.push(intent);
    return Promise.resolve(
      market.down
        ? down
        : {
            ok: true,
            data: {
              venueId: 'test-hl',
              asOf: START,
              value: {
                symbol: 'PURR-USDC',
                kind: 'spot',
                lock: { asset: 'USDC', amount: '20' },
                role: market.role,
                venueFee: { known: true, value: { asset: 'PURR', amount: market.fee } },
                builderFee: { known: true, value: { asset: 'PURR', amount: '0' } },
                builderFeeBps: null,
                fill: { known: true, value: { amount: '0', averagePrice: null } },
                perpetual: null,
              },
            },
          },
    );
  },
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: START, value: onVenue } }),
};

const rest = (path: unknown, _schema: unknown, options?: { body?: unknown }) => {
  if (path === '/venue/status') return Promise.resolve({ ok: true, data: status });
  if (path === '/venue/convert/limit') {
    const ask = options!.body as Ask;
    prepares.push(ask);
    return Promise.resolve({
      ok: true,
      data: {
        actionKey: `convert:${ask.owner}:limit:${ask.limitKey}`,
        reused: prepares.filter((p) => p.limitKey === ask.limitKey).length > 1,
        signed: false,
        lastOutcome: null,
        prepared: {
          digest: '0xdigest',
          venueClientOrderId: '0xlimit',
          signer: { role: 'owner', address: ask.owner },
          typedData: { domain: {}, types: {}, primaryType: 'Order', message: {} },
        },
      },
    });
  }
  if (path === '/venue/convert/submit') {
    submits.push((options!.body as { actionKey: string }).actionKey);
    const answer = answers.shift() ?? 'accepted';
    if (answer === 'lost') return Promise.resolve({ ok: false, reason: 'uncertain', message: 'TEST the answer was lost' });
    return Promise.resolve({
      ok: true,
      data: {
        outcome:
          answer === 'accepted'
            ? { definite: true, accepted: true, venueRef: null, order: order('open'), asOf: START }
            : { definite: true, accepted: false, refusal: { venueId: 'test-hl', code: 'venue_rejected', detail: 'TEST no' }, asOf: START },
      },
    });
  }
  return new Promise(() => undefined);
};

beforeEach(() => {
  setDefaultPoller(poller);
  vi.useFakeTimers({ now: new Date(START) });
  turn += 1;
  owner = `0x${String(turn).padStart(40, '2')}`;
  status = STATUS;
  market = { ask: '1', role: 'maker', fee: '0.01', down: false };
  answers = [];
  onVenue = null;
  resolved = 'waiting';
  resolves.length = 0;
  previews.length = 0;
  prepares.length = 0;
  submits.length = 0;
  sign.mockClear();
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
const keyNamed = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;
const review = () => host.querySelector<HTMLElement>('[data-testid="cvt-limit-review"]');
const line = (name: string) => review()?.querySelector(`[data-line="${name}"]`)?.textContent ?? null;
const byTest = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = async (words: string) => {
  const key = keyNamed(words);
  expect(key, `the key "${words}"`).not.toBeNull();
  await act(async () => key!.click());
  await pass(0);
};
const fill = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const sentNothing = () => {
  expect(prepares).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
  expect(submits).toEqual([]);
};

async function openForm() {
  await act(async () =>
    root.render(
      <TestPolledProvider
        value={(_load, key) => ({
          data: (ACCOUNT_WIDE.test(key) || key.startsWith('account-mode:')
            ? null
            : key.endsWith('venue-pairs')
              ? PAIRS
              : key.startsWith('trade-sheet-price:')
                ? { value: { symbol: 'PURR-USDC', bid: '0.99', ask: '1' }, slippageCapBps: { known: true, value: '100' } }
                : { conversions: [], orders: [] }) as never,
          failure: null,
          reload: () => undefined,
        })}
      >
        <TestWalletProvider
          value={{ status: 'connected', address: owner as `0x${string}`, chainId: null, guard: null, wallets: [], sign: sign as never }}
        >
          <TestVenueProvider
            owner={owner}
            api={venueApi}
            actions={{ run: vi.fn(), resend: vi.fn() }}
            account={{
              balances: { data: { value: [{ asset: 'USDC', free: '1000' }] }, failure: null, reload: () => undefined },
              openOrders: { data: { value: [] }, failure: null, reload: () => undefined },
            }}
          >
            <TestSessionProvider value={{ userId: 'u-test', api: { rest, call } }}>
              <ConvertScreen path="/trade/convert" search="" params={{}} />
            </TestSessionProvider>
          </TestVenueProvider>
        </TestWalletProvider>
      </TestPolledProvider>,
    ),
  );
  await press('Limit');
  await fillForm();
}
async function fillForm() {
  await fill(host.querySelector('[data-testid="cvt-card"] .app-tradesheet__entry input') as HTMLInputElement, '20');
  await fill(
    [...host.querySelectorAll<HTMLInputElement>('[data-testid="cvt-card"] input')].find(
      (i) => !i.closest('.app-tradesheet__entry') && i.inputMode === 'decimal',
    )!,
    '0.8',
  );
}
async function openReview() {
  await openForm();
  await press('Review limit convert');
  await pass(800);
}

describe('A limit convert on the venue opens a review before anything is sent (project-state decision PR #5078)', () => {
  // Catches: the key on the form sends the order at once; types and lint cannot see
  // which press reaches the venue.
  it('shows the order and sends nothing, and Back sends nothing', async () => {
    await openReview();
    sentNothing();
    expect(review()).not.toBeNull();
    expect(review()?.textContent).not.toContain('You pay');
    expect(line('spend')).toContain('20.00 USDC');
    expect(line('max-cost')).toContain('20.00 USDC');
    expect(line('target')).toContain('1 PURR = 0.8 USDC');
    expect(line('price-now')).toContain('1 PURR = 1 USDC');
    expect(line('get-about')).toContain('24.99 PURR');
    expect(line('venue-fee')).toContain('0.01 PURR');
    sentNothing();
    expect(previews.at(-1)).toMatchObject({
      symbol: 'PURR-USDC',
      side: 'buy',
      type: 'limit',
      amount: '25',
      price: '0.8',
      timeInForce: 'GTC',
    });
    await act(async () => byTest('cvt-card')!.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click());
    await pass(800);
    expect(review()).toBeNull();
    sentNothing();
  });

  // Catches: one review sends two orders when Confirm is pressed twice, or sends something else than it showed.
  it('sends the reviewed order once, however often Confirm is pressed', async () => {
    await openReview();
    const confirm = keyNamed('Place limit convert')!;
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await pass(100);
    expect(prepares).toHaveLength(1);
    expect(prepares[0]).toMatchObject({ from: 'USDC', to: 'PURR', amount: '20', price: '0.8' });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(submits).toHaveLength(1);
    expect(byTest('cvt-limit-result')?.textContent).toContain('Resting on the venue');
  });

  // Catches: the second half of a double press on the form lands on Confirm, which takes its place.
  it('gives Confirm no effect in the moment the review appears', async () => {
    await openForm();
    await press('Review limit convert');
    expect(keyNamed('Place limit convert')!.disabled).toBe(true);
    sentNothing();
    await pass(800);
    expect(keyNamed('Place limit convert')!.disabled).toBe(false);
  });

  // Catches: a review left open for minutes sends on figures the person read long ago, or calls its own age a change.
  it('reads the price again by itself when the review is left open, and one press then sends one order', async () => {
    await openReview();
    market.ask = '0.9';
    await pass(31_000);
    sentNothing();
    expect(line('price-now')).toContain('1 PURR = 0.9 USDC');
    expect(review()!.textContent).not.toContain('This changed while the review was open');
    await pass(800);
    await press('Place limit convert');
    expect(submits).toHaveLength(1);
  });

  // Catches: an order reviewed as one that waits fills at once, because the market crossed the rate while it was read.
  it('asks again when the market reached the rate, and says the order now fills at once', async () => {
    await openReview();
    expect(byTest('cvt-limit-crosses')).toBeNull();
    market = { ...market, ask: '0.79', role: 'taker', fee: '0.02' };
    await press('Place limit convert');
    sentNothing();
    expect(review()!.textContent).toContain('This changed while the review was open');
    expect(byTest('cvt-limit-crosses')).not.toBeNull();
    expect(line('venue-fee')).toContain('0.02 PURR');
    await pass(800);
    await press('Place limit convert');
    expect(submits).toHaveLength(1);
  });

  // Catches: an order goes out on a price that could not be read again at the moment of sending.
  it('sends nothing while the venue cannot be read', async () => {
    await openReview();
    market.down = true;
    await press('Place limit convert');
    sentNothing();
    expect(review()!.textContent).toContain('TEST the venue gave no answer');
    market.down = false;
    await press('Place limit convert');
    expect(submits).toHaveLength(1);
  });

  // Catches: a review that offers Confirm while nothing can sign, or that is lost on the way to starting a session.
  it('offers the trading session instead of Confirm while only a session can sign, and keeps the review', async () => {
    status = { ...STATUS, tradesSignedBy: 'session_key' };
    await openReview();
    expect(review()!.textContent).toContain('trading session');
    expect(keyNamed('Place limit convert')).toBeNull();
    await press('Wallet and trading session');
    expect(byTest('trade-wallet')).not.toBeNull();
    await act(async () => byTest('cvt-card')!.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click());
    expect(review()).not.toBeNull();
    sentNothing();
  });

  // Catches: a lost answer is shown as placed, or a second order can be sent while the first may rest on the venue.
  it('holds a lost answer as unknown, offers no second send, and shows the order once the venue has it', async () => {
    answers = ['lost'];
    await openReview();
    await press('Place limit convert');
    expect(submits).toHaveLength(1);
    expect(byTest('cvt-limit-result')).toBeNull();
    expect(byTest('cvt-unknown')?.textContent).toContain('20.00 USDC');
    expect(keyNamed('Place limit convert')).toBeNull();
    expect(keyNamed('Review limit convert')).toBeNull();
    await press('Check order');
    expect(byTest('cvt-unknown')).not.toBeNull();
    onVenue = order('open');
    await press('Check order');
    expect(byTest('cvt-limit-result')?.textContent).toContain('Resting on the venue');
    expect(submits).toHaveLength(1);
  });

  // Catches: an order that never reached the venue holds the sheet on "Check order" for good, so nothing can be bought or
  // sold there again; or the next try goes out under the key of the lost one, which answers only for that one.
  it('opens the form again once a lost order can no longer arrive, and the next one has a key of its own', async () => {
    answers = ['lost', 'accepted'];
    await openReview();
    await press('Place limit convert');
    await press('Check order');
    expect(byTest('cvt-unknown')?.textContent).toContain('Nothing was sent again');
    resolved = 'never_arrived';
    await press('Check order');
    expect(resolves).toEqual([submits[0], submits[0]]);
    expect(byTest('cvt-unknown')).toBeNull();
    expect(byTest('cvt-message')?.textContent).toContain('never reached the trading venue');
    expect(byTest('cvt-message')?.textContent).toContain('Nothing was bought or sold');
    expect(byTest('cvt-message')?.textContent).toContain('20.00 USDC');
    expect(submits).toHaveLength(1);
    await press('Try again');
    await fillForm();
    await press('Review limit convert');
    await pass(800);
    await press('Place limit convert');
    expect(submits).toHaveLength(2);
    expect(new Set(prepares.map((p) => p.limitKey)).size).toBe(2);
  });

  // Catches: after the venue refused, the same key is used again, so every new try answers with the old refusal.
  it('gives a new try after a refusal a key of its own, and a new review', async () => {
    answers = ['refused', 'accepted'];
    await openReview();
    await press('Place limit convert');
    expect(host.textContent).toContain('Not converted: TEST no');
    expect(byTest('cvt-limit-result')).toBeNull();
    await pass(1_000);
    await press('Review limit convert');
    await pass(800);
    expect(submits).toHaveLength(1);
    await press('Place limit convert');
    expect(submits).toHaveLength(2);
    expect(new Set(prepares.map((p) => p.limitKey)).size).toBe(2);
    expect(byTest('cvt-limit-result')).not.toBeNull();
  });
});
