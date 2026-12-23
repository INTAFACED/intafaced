// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { VENUE_POLL_MS } from '../../venue/poll';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-01T00:00:00Z';
const mockState: { markets: unknown[]; positions: unknown[]; venueHolds: unknown[] | null | 'unread' } = {
  markets: [],
  positions: [],
  venueHolds: null,
};
const run = vi.fn();
const bestPrices = vi.fn();
const preview = vi.fn();
const createProtection = vi.fn();
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
const freshReads = {
  positions: async () =>
    mockState.venueHolds === 'unread'
      ? { ok: false, reason: 'unreachable', message: 'TEST down' }
      : { ok: true, data: { asOf: ASOF, value: mockState.venueHolds ?? mockState.positions } },
  openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: [] } }),
  protections: async () => ({ ok: true, data: { protections: [] } }),
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

vi.mock('../../../../shared/resource', async (original) => {
  const real = await original<typeof import('../../../../shared/resource')>();
  return {
    ...real,
    useResource: ((...args: Parameters<typeof real.useResource>) =>
      args[1].includes(':reverse:')
        ? real.useResource(...args)
        : { resource: { status: 'loading' }, reload: vi.fn() }) as typeof real.useResource,
  };
});

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '90000' },
  funding: { known: false },
};
const ETH: VenueMarket = {
  ...BTC,
  symbol: 'ETH-PERP',
  baseAsset: 'ETH',
  tickSize: '0.1',
  lotSize: '0.001',
  mark: { known: true, value: '3000' },
};

const ETH_LONG = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.053',
  entryPrice: '3000',
  markPrice: '3000',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '15.9',
  leverageBps: 100000,
  liquidationPrice: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC, ETH];
  mockState.positions = [ETH_LONG];
  mockState.venueHolds = null;
  run.mockReset();
  run.mockResolvedValue({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true });
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, bid: '2999', ask: '3000' }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockReset();
  preview.mockImplementation(async (_owner: string, intent: { symbol: string }) => ({
    ok: true,
    data: {
      venueId: 'hyperliquid',
      asOf: ASOF,
      value: {
        symbol: intent.symbol,
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '0' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC-PERP', amount: '0.018837' } },
        builderFee: { known: true, value: { asset: 'USDC-PERP', amount: '0.006279' } },
        perpetual: null,
      },
    },
  }));
});

function closeButton(row: HTMLElement, name: string) {
  return [...row.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find((b) => b.textContent?.trim() === name)!;
}
async function closeShare(row: HTMLElement, share: string) {
  expect(closeButton(row, 'Close 100%')).toBeDefined();
  await typeShare(row, share);
}
async function typeShare(row: HTMLElement, share: string) {
  const input = row.querySelector<HTMLInputElement>('[data-testid="venue-close"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, share);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function confirmButton() {
  return [...document.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close-review"] button')].find(
    (b) => b.textContent?.trim() === 'Confirm close',
  )!;
}

afterEach(() => {
  vi.useRealTimers();
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

describe('a position row closes on its own contract while the desk shows another', () => {
  it('Close 40% on the ETH-PERP row, with the desk on BTC-PERP, sends 0.021 ETH-PERP and names the close in ETH', async () => {
    root = createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, ...freshReads }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
    expect(row).not.toBeNull();
    await closeShare(row, '40');
    await act(async () => {
      closeButton(row, 'Close 40%').click();
    });
    await pass(700);
    await act(async () => {
      confirmButton().click();
    });
    await pass(10);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'ETH-PERP',
      side: 'sell',
      amount: '0.021',
      reduceOnly: true,
    });
    expect(row.querySelector('[data-testid="venue-close-outcome"]')?.textContent).toContain('Close of 0.021 ETH');
    const sizeHead = [...host.querySelectorAll('[data-testid="venue-positions"] th')].map((th) => th.textContent);
    expect(sizeHead).not.toContain('Size (BTC)');
  });
});

describe('a position close is sent only after its review is confirmed', () => {
  it('Close 40% opens a review naming the size, side, worst price and fees, and sends nothing until Confirm close', async () => {
    root = createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, ...freshReads }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
    await closeShare(row, '40');
    await act(async () => {
      closeButton(row, 'Close 40%').click();
    });
    expect(run).not.toHaveBeenCalled();
    expect(preview).toHaveBeenCalledTimes(1);
    const review = document.querySelector<HTMLElement>('[data-testid="venue-close-review"]')!;
    expect(review).not.toBeNull();
    const line = (name: string) => review.querySelector<HTMLElement>(`[data-line="${name}"]`)!;
    expect(line('close-size').dataset.value).toBe('0.021');
    expect(line('close-size').textContent).toContain('0.021 ETH');
    expect(line('close-side').dataset.value).toBe('sell');
    expect(line('close-side').textContent).toContain('Sell, reduce-only, at the market');
    const sent = preview.mock.calls[0]![1] as { price: string; amount: string; side: string; reduceOnly: boolean };
    expect(sent).toMatchObject({ amount: '0.021', side: 'sell', reduceOnly: true, symbol: 'ETH-PERP' });
    expect(line('worst-price').dataset.value).toBe(sent.price);
    expect(line('worst-price').textContent).toContain('USDC');
    // The venue calls the coin USDC-PERP; its trader knows it as USDC (#16702).
    expect(line('venue-fee').textContent).toBe('0.018837 USDC');
    expect(line('builder-fee').textContent).toBe('0.006279 USDC');
    const keys = [...(review.closest('dialog') ?? review).querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(keys).toEqual(['Cancel', 'Confirm close']);

    run.mockResolvedValue({ kind: 'outcome', outcome: { definite: true, accepted: true }, reused: false, clientOrderId: null, nonce: 1 });
    let resolve: (v: unknown) => void = () => {};
    run.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    await pass(700);
    await act(async () => {
      const confirm = confirmButton();
      confirm.click();
      confirm.click();
    });
    await pass(10);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toEqual(sent);
    await act(async () => resolve({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true }));
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();
  });

  it('Cancel on the review sends nothing, and a refused preview names its reason and sends nothing', async () => {
    root = createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, ...freshReads }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
    await closeShare(row, '40');
    await act(async () => {
      closeButton(row, 'Close 40%').click();
    });
    const cancel = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close-review"] button')].find(
      (b) => b.textContent?.trim() === 'Cancel',
    )!;
    await act(async () => {
      cancel.click();
    });
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();
    expect(run).not.toHaveBeenCalled();

    preview.mockResolvedValueOnce({ ok: false, code: 'trade.close_slippage_unset', message: 'TEST close tolerance is blank' });
    await act(async () => {
      closeButton(row, 'Close 40%').click();
    });
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();
    expect(row.querySelector('[data-testid="venue-close-refused"]')?.textContent).toBe(
      'The close was not sent: TEST close tolerance is blank',
    );
    expect(run).not.toHaveBeenCalled();
  });
});

describe('what Confirm close sends is the position the venue holds then', () => {
  const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
  const size = () => document.querySelector<HTMLElement>('[data-testid="venue-close-review"] [data-line="close-size"]')?.dataset.value;
  const press = async () => {
    await pass(700);
    await act(async () => confirmButton().click());
    await pass(10);
  };
  const row = () => host.querySelector<HTMLElement>('tr[data-symbol="ETH-PERP"]')!;
  const show = () =>
    act(() =>
      root!.render(
        <TestVenueProvider
          owner={owner}
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, orderByClientId, ...freshReads }}
          read={(_fn: unknown, key: string) => ({
            data: key === 'venue-markets' ? { asOf: ASOF, value: mockState.markets } : null,
            failure: null,
            reload: vi.fn(),
          })}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  let owner = '';
  let owners = 0;
  const orderByClientId = vi.fn();
  const LOST = { kind: 'unknown', clientOrderId: 'c-1', nonce: '1' };
  const closeAgain = async (share: string) => {
    await typeShare(row(), share);
    await act(async () => closeButton(row(), `Close ${share}%`).click());
    await pass(10);
  };
  const sentAgain = (call: number, whole?: 'whole') => {
    expect(run.mock.calls[call]![0]).toEqual(run.mock.calls[0]![0]);
    expect(run.mock.calls[call]![1]).toEqual({ resendLostWithSameSignature: true, ...(whole && { whole: true }) });
  };
  beforeEach(async () => {
    owner = `0x${String((owners += 1)).padStart(40, '0')}`;
    orderByClientId.mockReset().mockResolvedValue({ ok: true, data: { asOf: ASOF, value: null } });
    root = createRoot(host);
    show();
    await closeShare(row(), '40');
    await act(async () => closeButton(row(), 'Close 40%').click());
    await pass(10);
    expect(size()).toBe('0.021');
  });

  // Catches: a part close under the venue's smallest order signed and then refused, with no word of what does work; the minimum is a figure no type checks.
  it('a part under the smallest order is said before it is signed, and all of it closes instead', async () => {
    mockState.markets = [BTC, { ...ETH, minOrderNotional: '80' }];
    act(() => root!.unmount());
    root = createRoot(host);
    show();
    await closeShare(row(), '40');
    await act(async () => closeButton(row(), 'Close 40%').click());
    await pass(10);
    expect(words('venue-close-too-small')).toContain('under this venue’s smallest order of 80 USDC');
    expect(confirmButton()).toBeUndefined();
    const all = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Close all of it')!;
    await act(async () => all.click());
    await pass(10);
    expect(words('venue-close-too-small')).toBeNull();
    await press();
    expect(run.mock.calls.map(([intent]) => intent.amount)).toEqual(['0.053']);
  });

  // Catches: a Close key left off for good by an answer that never came, or a second close under a new name that can sell twice.
  it('after a close with no answer, closing again sends that same order and never another', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: 'c-1', nonce: '1' });
    await press();
    await act(async () => closeButton(row(), 'Close 40%').click());
    await pass(10);
    expect(words('venue-close-same-again')).toContain('never a second one');
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    const [first, second] = run.mock.calls;
    expect(second![0]).toEqual(first![0]);
    expect(second![1]).toEqual({ resendLostWithSameSignature: true });
  });

  // Catches: 50% typed after a 40% close that may still land, sent as a second order, so 90% goes instead of what was asked.
  it('after a part close with no answer, another percentage still sends that same order', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: 'c-1', nonce: '1' });
    await press();
    await typeShare(row(), '50');
    await act(async () => closeButton(row(), 'Close 50%').click());
    await pass(10);
    expect(words('venue-close-same-again')).toContain('never a second one');
    expect(size()).toBe('0.021');
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    const [first, second] = run.mock.calls;
    expect(second![0]).toEqual(first![0]);
    expect(second![1]).toEqual({ resendLostWithSameSignature: true });
  });

  // Catches: a lost 40% close that did fill, and 40% of what is left sold on top of it.
  it('after a part close with no answer, a position that got smaller still sends that same order', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: 'c-1', nonce: '1' });
    await press();
    mockState.venueHolds = [{ ...ETH_LONG, size: '0.032' }];
    await act(async () => closeButton(row(), 'Close 40%').click());
    await pass(10);
    await press();
    expect(words('send-review-changed')).not.toBeNull();
    expect(size()).toBe('0.021');
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    const [first, second] = run.mock.calls;
    expect(second![0]).toEqual(first![0]);
    expect(second![1]).toEqual({ resendLostWithSameSignature: true });
  });

  // Catches: a position nobody can leave while a part close has no answer. The whole of it can only close, never sell twice.
  it('after a part close with no answer, the whole position can still be closed', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: 'c-1', nonce: '1' });
    await press();
    await typeShare(row(), '100');
    await act(async () => closeButton(row(), 'Close 100%').click());
    await pass(10);
    expect(words('venue-close-same-again')).toBeNull();
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    const [first, second] = run.mock.calls;
    expect(second![0]).toMatchObject({ amount: ETH_LONG.size, reduceOnly: true });
    expect(second![0].clientOrderKey).not.toBe(first![0].clientOrderKey);
  });

  // Catches: a lost 40% forgotten because its repeat was refused, so the next press sells a second part.
  it('after a part close with no answer, a refused repeat still leaves only that same order to send', async () => {
    run.mockResolvedValueOnce(LOST);
    await press();
    await closeAgain('40');
    await press();
    expect(words('venue-close-outcome')).toContain('TEST');
    expect(words('venue-close-unanswered')).toContain('0.021 ETH');
    await closeAgain('50');
    await press();
    expect(run).toHaveBeenCalledTimes(3);
    sentAgain(1);
    sentAgain(2);
  });

  // Catches: a lost 40% forgotten because the trader only looked at closing everything.
  it('after a part close with no answer, opening the whole close and cancelling it still leaves that same order', async () => {
    run.mockResolvedValueOnce(LOST);
    await press();
    await closeAgain('100');
    expect(size()).toBe('0.053');
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click());
    await closeAgain('40');
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    sentAgain(1);
  });

  // Catches: a lost 40% forgotten with the window that sent it, whether its answer was lost before or after the window went.
  it.each(['before', 'after'])('a part close whose answer is lost %s its window closes is still the only one to send', async (when) => {
    let answer!: (value: unknown) => void;
    run.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await press();
    if (when === 'before') await act(async () => answer(LOST));
    act(() => root!.unmount());
    if (when === 'after') await act(async () => answer(LOST));
    root = createRoot(host);
    show();
    expect(words('venue-close-unanswered')).toContain('0.021 ETH');
    await closeAgain('50');
    expect(words('venue-close-same-again')).toContain('never a second one');
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    sentAgain(1);
  });

  // Catches: "Not known …" left standing over the good news, which pushed it out of the panel (#16702), and a close that filled in part called filled.
  it.each([
    [{ status: 'filled', amount: '0.021', filled: '0.021' }, 'Close of 0.021 ETH: Filled on the venue.'],
    [
      { status: 'canceled', amount: '0.021', filled: '0.01' },
      'Close of 0.021 ETH: Filled 0.01 of 0.021 on the venue. The other 0.011 did not fill and is cancelled.',
    ],
    [{ status: 'rejected', amount: '0.021', filled: '0' }, 'Close of 0.021 ETH: Read back from the venue: Rejected'],
  ])('once a lost close is read back as %o, its answer takes the place of "not known"', async (order, said) => {
    run.mockResolvedValueOnce(LOST);
    await press();
    expect(words('venue-close-outcome')).toContain('Not known');
    orderByClientId.mockResolvedValue({ ok: true, data: { asOf: ASOF, value: order } });
    await pass(VENUE_POLL_MS);
    expect(words('venue-close-outcome')).toBe(said);
    expect([words('venue-close-unanswered'), words('venue-read-back')]).toEqual([null, null]);
  });

  function broughtIntoView() {
    const shownAt: (string | undefined)[] = [];
    const real = Element.prototype.scrollIntoView;
    onTestFinished(() => void (Element.prototype.scrollIntoView = real));
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      shownAt.push(this.dataset.testid);
    };
    return shownAt;
  }

  // Catches: an answer that ends below the edge of its panel, because only one that was read back later came into view (#16702).
  it.each([
    ['refused', { kind: 'refused', code: 'trade.TEST', message: 'TEST: this press sent nothing.', beforeWallet: true }, 'TEST: this press'],
    ['unknown', LOST, 'Not known'],
  ])('an answer that comes at once (%s) brings itself into view', async (_kind, answer, said) => {
    const shownAt = broughtIntoView();
    run.mockResolvedValueOnce(answer);
    await press();
    expect(words('venue-close-outcome')).toContain(said);
    expect(shownAt).toContain('venue-close-outcome');
  });

  // Catches: a second press whose answer says the same as the first, left below the edge because its words are not new (#16702).
  it('the same answer to a second press brings itself into view again, with what the venue says now', async () => {
    run.mockResolvedValueOnce(LOST).mockResolvedValueOnce(LOST);
    await press();
    await closeAgain('40');
    const shownAt = broughtIntoView();
    await press();
    expect(words('venue-close-outcome')).toContain('Not known');
    expect(shownAt).toEqual(expect.arrayContaining(['venue-close-outcome', 'venue-read-back']));
  });

  // Catches: a trader held to an order the venue has already answered for.
  it('once the venue says what became of a lost part close, the next close is a new order', async () => {
    run.mockResolvedValueOnce(LOST);
    await press();
    orderByClientId.mockResolvedValue({ ok: true, data: { asOf: ASOF, value: { status: 'filled' } } });
    await closeAgain('50');
    expect(words('venue-close-same-again')).toBeNull();
    await press();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0].amount).toBe('0.026');
    expect(run.mock.calls[1]![0].clientOrderKey).not.toBe(run.mock.calls[0]![0].clientOrderKey);
  });

  // Catches: a position nobody can leave because the lost whole close can't be sent again. A second whole one can't sell past zero.
  it('a whole close whose repeat is refused can be sent as a new order', async () => {
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click());
    run.mockResolvedValueOnce(LOST);
    for (const _ of [1, 2, 3]) {
      await closeAgain('100');
      await press();
    }
    expect(run).toHaveBeenCalledTimes(3);
    sentAgain(1, 'whole');
    expect(run.mock.calls[2]![0]).toMatchObject({ amount: ETH_LONG.size, reduceOnly: true });
    expect(run.mock.calls[2]![0].clientOrderKey).not.toBe(run.mock.calls[0]![0].clientOrderKey);
  });

  // Catches: 40% of a size the position no longer has, sent because the row had not been read again.
  it('a size that changed is shown again, and only the new one is sent', async () => {
    mockState.venueHolds = [{ ...ETH_LONG, size: '0.1' }];
    await press();
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-changed')).not.toBeNull();
    expect(size()).toBe('0.04');
    await press();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ amount: '0.04', reduceOnly: true });
  });

  // Catches: a close sent for a position a stop already closed, or a key that does nothing and doesn't say why.
  it('a position that is gone sends nothing and says so', async () => {
    mockState.venueHolds = [];
    await press();
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-problem')).toContain('no longer open on this side, so nothing was sent');
  });

  // Catches: a way out of a position held shut because the venue does not answer a read.
  it('a position that cannot be read still closes, because the order can only reduce it', async () => {
    mockState.venueHolds = 'unread';
    await press();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ amount: '0.021', reduceOnly: true });
  });

  // Catches: a close without an answer called failed, so the trader closes twice.
  it('a close that never got an answer is said to be unknown', async () => {
    run.mockReset();
    run.mockRejectedValue(new Error('TEST gone'));
    await press();
    expect(words('venue-close-review')).toBeNull();
    expect(words('venue-close')).toMatch(/not known|no answer|couldn’t confirm|unknown/i);
  });
});

describe('the Close key is off, with the reason beside it, unless the percent is a whole number from 1 to 100', () => {
  const RANGE = 'Enter a whole number from 1 to 100.';
  async function typed(value: string) {
    root = createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, ...freshReads }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const close = host.querySelector<HTMLElement>(
      '[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"] [data-testid="venue-close"]',
    )!;
    const box = close.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return { close, box };
  }

  it.each(['0', '150', 'abc', '', '1.5', '-5', '1e1'])('"%s": the key is off and the box says why', async (value) => {
    const { close, box } = await typed(value);
    const key = close.querySelector('button')!;
    expect(key.disabled).toBe(true);
    expect(key.textContent?.trim()).toBe('Close');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe(RANGE);
  });

  it.each(['1', '100'])('"%s": the key is on and opens the review', async (value) => {
    const { close } = await typed(value);
    const key = closeButton(close.parentElement!, `Close ${value}%`);
    expect(key.disabled).toBe(false);
    expect(close.textContent).not.toContain(RANGE);
    await act(async () => {
      key.click();
    });
    expect(preview).toHaveBeenCalledTimes(1);
  });
});

describe('every open position offers Exit orders and Reverse, whichever contract the desk shows', () => {
  const button = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);
  const type = (label: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(`[data-testid="protect-dialog"] input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  beforeEach(async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    const long = venue.positions.find((p) => p.side === 'long');
    if (!long) throw new Error('the recording holds no long after its fifth action');
    mockState.markets = [BTC, { ...ETH, triggerSources: ['mark'] }];
    mockState.positions = [
      { ...long, symbol: 'BTC-PERP', side: 'short' },
      { ...long, symbol: 'ETH-PERP', size: '0.053', markPrice: '3000' },
    ];
    createProtection.mockReset();
    createProtection.mockResolvedValue({
      ok: true,
      data: {
        restsOn: 'venue',
        actionKey: 'protection:eth',
        prepared: { venueClientOrderId: '0x01', nonce: 1 },
        signed: true,
        lastOutcome: { definite: true, accepted: true, order: { status: 'open' } },
      },
    });
    root = createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          wallet={{}}
          account={{
            balances: emptyRead,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: emptyRead,
            fills: emptyRead,
          }}
          actions={{ run, resend: vi.fn() }}
          api={{ preview, bestPrices, createProtection, ...freshReads }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  });

  it('with the desk on BTC-PERP, a stop armed on the ETH-PERP row is for the ETH-PERP position', async () => {
    for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
      const row = host.querySelector(`[data-testid="venue-positions"] tr[data-symbol="${symbol}"]`)!;
      expect(button(row, `Exit orders ${symbol}`)?.disabled).toBe(false);
      expect(button(row, `Reverse ${symbol}`)?.disabled).toBe(false);
    }
    await act(async () => button(host, 'Exit orders ETH-PERP')!.click());
    const dialog = document.querySelector('[data-testid="protect-dialog"]')!;
    await act(async () => button(dialog, 'Stop loss')!.click());
    await act(async () => type('Trigger price', '2800'));
    await act(async () => button(dialog, 'Arm exit order')!.click());
    await pass(10);
    expect(createProtection).not.toHaveBeenCalled();
    await pass(700);
    await act(async () => button(document, 'Confirm exit order')!.click());
    await pass(10);
    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(createProtection.mock.calls[0]![0]).toMatchObject({
      symbol: 'ETH-PERP',
      kind: 'stop_loss',
      side: 'sell',
      quantity: '0.053',
      triggerPrice: '2800',
    });
    expect(dialog.querySelector('[data-testid="protection-outcome"]')).not.toBeNull();
  });

  // Catches: a reverse priced at the service's own limit, which the smallest move before Confirm then refuses.
  it('Reverse on the ETH-PERP row closes the ETH-PERP position at a price on its own tick, inside the limit', async () => {
    expect(button(host, 'Reverse ETH-PERP')?.disabled).toBe(false);
    await act(async () => button(host, 'Reverse ETH-PERP')!.click());
    await vi.waitFor(() => expect(document.querySelector('[data-testid="reverse-cost"]')?.textContent).toContain('2,986.5'));
    await pass(700);
    const confirm = button(document, 'Sign the reverse')!;
    await act(async () => confirm.click());
    await pass(10);
    expect(run.mock.calls[0]![0]).toMatchObject({ symbol: 'ETH-PERP', side: 'sell', amount: '0.053', price: '2986.5', reduceOnly: true });
  });
});
