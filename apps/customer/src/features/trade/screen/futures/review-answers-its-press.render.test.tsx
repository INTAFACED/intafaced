// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
  held: unknown[] | null;
  approvedBps: string;
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], held: [], approvedBps: '0' };
const sendsNothing = async () => ({ kind: 'waiting' });
const run = vi.fn<(intent: unknown) => Promise<unknown>>(sendsNothing);
const preview = vi.fn();
const bestPrices = vi.fn();
const routePreview = vi.fn();
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

vi.mock('./VenueRoutes', () => ({
  RoutedReview: ({ title, confirmLabel, intent }: { title: string; confirmLabel: string; intent: { side: string } }) => (
    <div data-testid="routed-review" data-side={intent.side}>
      <h2>{title}</h2>
      <button type="button">{confirmLabel}</button>
    </div>
  ),
  VenueRoutes: () => null,
  PrimaryLeverageRoutes: () => null,
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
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
  lotSize: '0.001',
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

const PREVIEW = {
  asOf: ASOF,
  value: {
    symbol: 'BTC-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '5.8' },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'USDC', amount: '0.058' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
    perpetual: {
      leverageBps: 100000,
      marginMode: 'isolated',
      initialMargin: { known: true, value: '5.8' },
      liquidationPrice: { known: false },
    },
  },
};
const ROUTE = { symbol: 'BTC-PERP', side: 'buy', amount: '0.01', chosen: null };

function heldBack() {
  let answer!: (value: unknown) => void;
  const promise = new Promise((resolve) => (answer = resolve));
  return { promise, answer };
}

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.held = [];
  mockState.approvedBps = '0';
  run.mockReset().mockImplementation(sendsNothing);
  preview.mockReset();
  routePreview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(status: VenueUp = STATUS, owner = '0x1111111111111111111111111111111111111111') {
  root ??= createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={owner}
        wallet={{}}
        risk
        resource
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          routePreview,
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
        }}
        account={{
          balances: EMPTY_LIST,
          positions: { ...EMPTY_LIST, data: mockState.held && { asOf: ASOF, value: mockState.held } },
          openOrders: EMPTY_LIST,
          fills: EMPTY_LIST,
          approval: { data: { asOf: ASOF, venueId: 'hyperliquid', value: mockState.approvedBps }, failure: null, reload: vi.fn() },
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list')
            return {
              data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
            return {
              data: {
                asOf: ASOF,
                value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
                slippageCapBps: { known: true, value: '50' },
              },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const row = (line: string) => review()!.querySelector(`[data-line="${line}"]`)?.textContent;
const shown = (text: string) => document.body.textContent?.includes(text) ?? false;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}
async function answer(held: { answer: (value: unknown) => void }, value: unknown) {
  await act(async () => {
    held.answer(value);
  });
}

async function limitLong() {
  await chooseType('Limit');
  type(ticketField('Price'), '58000');
  type(ticketField('Size (BTC)'), '0.01');
}

const changes: Array<[string, () => Promise<void> | void]> = [
  ['side', () => press(button(ticket(), 'Short'))],
  ['type', () => chooseType('Market')],
  ['size', () => type(ticketField('Size (BTC)'), '0.02')],
  ['price', () => type(ticketField('Price'), '57000')],
];

describe('an open review of a market order reads a fresh price when its own runs out (#16690)', () => {
  const SECOND = 1000;
  const OLD = { bid: '89990', ask: '90000' };
  const NEW = { bid: '90390', ask: '90400' };
  const quoted = (book: { bid: string; ask: string }) => async (symbol: string) => ({
    ok: true,
    data: { asOf: new Date().toISOString(), value: { symbol, ...book }, slippageCapBps: { known: true, value: '50' } },
  });
  const silent = async () => ({ ok: false, reason: 'unreachable', message: 'TEST no answer' });
  // In steps, because React draws nothing until an act ends, and a real screen draws between two looks at the clock.
  async function pass(ms: number) {
    for (let left = ms; left > 0; left -= 250)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(Math.min(250, left));
      });
  }
  const openLong = () => button(review()!, 'Open long');
  const notice = () => review()!.querySelector('[data-testid="venue-review-renewed"]')?.textContent ?? null;
  const accepted = {
    kind: 'outcome',
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
    reused: false,
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(ASOF), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    bestPrices.mockImplementation(quoted(OLD));
    preview.mockImplementation(async () => ({ ok: true, data: { ...PREVIEW, asOf: new Date().toISOString() } }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function reviewLong(size = '0.01') {
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), size);
    await press(button(ticket(), 'Review long'));
  }

  // Catches: a review that goes dead while its trader reads it, and one that swaps in a new price under a finger already on its way to the key.
  it('shows the new price beside the old one, waits a moment, and then sends exactly the price it shows', async () => {
    await reviewLong();
    expect(row('worst-price')).toBe('90,450 USDC');
    expect(notice()).toBeNull();
    bestPrices.mockImplementation(quoted(NEW));
    await pass(15 * SECOND + 250);
    expect(row('worst-price')).toBe('90,852 USDC');
    expect(notice()).toContain('The worst price was 90,450 USDC and is now 90,852 USDC.');
    expect(openLong().disabled).toBe(true);
    await press(openLong());
    expect(run).not.toHaveBeenCalled();
    await pass(700);
    expect(openLong().disabled).toBe(false);
    run.mockResolvedValue(accepted);
    await press(openLong());
    expect(run.mock.calls.map(([sent]) => sent)).toEqual([
      expect.objectContaining({ kind: 'place_order', side: 'buy', amount: '0.01', price: '90852' }),
    ]);
  });

  it('keeps reading for as long as the review stays open, and names no change while the price stands still', async () => {
    await reviewLong();
    for (let turn = 0; turn < 3; turn++) {
      await pass(16 * SECOND);
      expect(openLong().disabled).toBe(false);
      expect(notice()).toBeNull();
    }
    expect(preview).toHaveBeenCalledTimes(4);
  });

  // Catches: a key that works again on the old price because the read of a new one failed, and a review that gives up after one failure.
  it('without an answer the key stays off, the review says why, and it works again once the venue answers', async () => {
    await reviewLong();
    bestPrices.mockImplementation(silent);
    await pass(16 * SECOND);
    expect(openLong().disabled).toBe(true);
    expect(review()!.textContent).toContain('TEST Venue did not answer with a current price.');
    await press(openLong());
    await pass(10 * SECOND);
    expect(openLong().disabled).toBe(true);
    expect(run).not.toHaveBeenCalled();
    bestPrices.mockImplementation(quoted(NEW));
    await pass(7 * SECOND);
    expect(openLong().disabled).toBe(false);
    expect(row('worst-price')).toBe('90,852 USDC');
    expect(review()!.textContent).not.toContain('out of date');
  });

  // Catches: a second order under a new key, offered while the first is in the wallet, has gone out, or has no answer.
  it.each([
    ['is still in the wallet', () => new Promise(() => undefined)],
    ['was accepted', async () => accepted],
    ['has no answer', async () => ({ kind: 'unknown', clientOrderId: null, nonce: null })],
    ['was refused', async () => ({ kind: 'refused', code: 'trade.venue.feed_stale', message: 'TEST refusal', beforeWallet: true })],
  ])('an order that %s is never renewed into a second one', async (_what, sent) => {
    await reviewLong();
    run.mockImplementation(sent);
    await press(openLong());
    await pass(32 * SECOND);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(row('worst-price')).toBe('90,450 USDC');
    expect(review()!.textContent).not.toContain('out of date');
    await press(openLong());
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('closed while the fresh price is on its way, the review stays closed', async () => {
    await reviewLong();
    const late = heldBack();
    preview.mockReturnValueOnce(late.promise);
    await pass(16 * SECOND);
    await press(button(review()!, 'Back'));
    await answer(late, { ok: true, data: { ...PREVIEW, asOf: new Date().toISOString() } });
    await pass(SECOND);
    expect(review()).toBeNull();
  });

  it('a split order is read again as a whole, and its key sends the price it shows', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.01');
    await press(button(ticket(), 'Review long'));
    await press(button(host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]')!, 'Place as 2 orders'));
    const split = () => document.querySelector<HTMLElement>('[data-testid="venue-split-review"]')!;
    const price = () => split().querySelector('[data-line="worst-price"]')?.textContent;
    expect(price()).toBe('90,450 USDC');
    bestPrices.mockImplementation(quoted(NEW));
    await pass(15 * SECOND + 250);
    expect(price()).toBe('90,852 USDC');
    expect(split().textContent).toContain('The worst price was 90,450 USDC and is now 90,852 USDC.');
    expect(button(split(), 'Open long').disabled).toBe(true);
    await pass(700);
    await press(button(split(), 'Open long'));
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_orders', orders: [{ price: '90852' }, { price: '90852' }] });
  });
});

describe('a review answers only the ticket it was pressed on (#12938)', () => {
  it('opens the review of an unchanged ticket, every word from the order it sends', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await answer(held, { ok: true, data: PREVIEW });
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', amount: '0.01', price: '58000' });
    expect(review()).not.toBeNull();
    expect(shown('Review: open long')).toBe(true);
    expect(button(review()!, 'Open long')).toBeDefined();
    expect(shown('Open short')).toBe(false);
  });

  // Catches: an open review surviving a wallet switch on the same contract. The ticket edits below keep the same wallet.
  it('a wallet switch on the same market discards the previous review', async () => {
    render();
    await limitLong();
    preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review long'));
    expect(review()).not.toBeNull();
    render(STATUS, '0x2222222222222222222222222222222222222222');
    expect(review()).toBeNull();
    expect(ticketField('Size (BTC)').value).toBe('');
  });

  // Catches: two presses starting two previews and a valid reply for another symbol reaching Confirm. Schema checks cannot compare requests.
  it('a second activation shares the pending review and a reply for another market leaves the ticket editable', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Review long'));
    expect(preview).toHaveBeenCalledTimes(1);
    await answer(held, { ok: true, data: { ...PREVIEW, value: { ...PREVIEW.value, symbol: 'ETH-PERP' } } });
    expect(review()).toBeNull();
    expect(ticket().textContent).toContain('different market');
    expect(ticketField('Size (BTC)').value).toBe('0.01');
    preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review long'));
    expect(review()).not.toBeNull();
  });

  // Catches: a stale best price opening review or an old review remaining actionable. Neither the schema nor the limit tests advance time.
  it('a market order refuses an old quote, recovers with a fresh one and loses confirmation when that quote expires', async () => {
    vi.useFakeTimers({ now: new Date(ASOF), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      render();
      await chooseType('Market');
      type(ticketField('Size (BTC)'), '0.01');
      bestPrices.mockResolvedValueOnce({
        ok: true,
        data: {
          asOf: '2026-11-24T23:59:00Z',
          value: { symbol: 'BTC-PERP', ...mockState.best },
          slippageCapBps: { known: true, value: '50' },
        },
      });
      await press(button(ticket(), 'Review long'));
      expect(preview).not.toHaveBeenCalled();
      expect(ticket().textContent).toContain('out of date');
      preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
      await press(button(ticket(), 'Review long'));
      expect(button(review()!, 'Open long').disabled).toBe(false);
      await act(async () => {
        vi.advanceTimersByTime(15001);
      });
      expect(button(review()!, 'Open long').disabled).toBe(true);
      expect(review()!.textContent).toContain('out of date');
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a first market order that runs out of time while its trader approves the fee in the wallet: the review said both "press
  // Open long" and "The price is out of date", with the key off (#16556). Neither half is wrong alone, so only the whole press shows it.
  it.each([
    ['the approve key', 'Approve our builder fee in your wallet'],
    ['the order key, which asks for the fee first', 'Open long'],
  ])('after a slow fee approval through %s the review has a fresh price and its key sends it', async (_by, pressed) => {
    vi.useFakeTimers({ now: new Date(ASOF), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const asOf = () => new Date().toISOString();
    const quoted = (ask: string) => async (symbol: string) => ({
      ok: true,
      data: { asOf: asOf(), value: { symbol, bid: '89990', ask }, slippageCapBps: { known: true, value: '50' } },
    });
    const withFee = { ...PREVIEW.value, builderFee: { known: true, value: { asset: 'USDC', amount: '0.09' } } };
    const accepted = {
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
      reused: false,
    };
    preview.mockImplementation(async () => ({ ok: true, data: { asOf: asOf(), value: withFee } }));
    const status = { ...STATUS, builder: { address: '0x2222222222222222222222222222222222222222', feeBps: '1' } };
    try {
      bestPrices.mockImplementation(quoted('90000'));
      render(status);
      await chooseType('Market');
      type(ticketField('Size (BTC)'), '0.01');
      await press(button(ticket(), 'Review long'));
      const wallet = heldBack();
      run.mockReturnValueOnce(wallet.promise);
      await press(button(review()!, pressed));
      bestPrices.mockImplementation(quoted('90400'));
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      mockState.approvedBps = '1';
      await answer(wallet, accepted);
      render(status);
      expect(run.mock.calls.map(([sent]) => (sent as { kind: string }).kind)).toEqual(['approve_builder_fee']);
      expect(review()!.textContent).toContain('Our builder fee is approved.');
      expect(review()!.textContent).not.toContain('out of date');
      expect(button(review()!, 'Open long').disabled).toBe(true);
      expect(row('worst-price')).toBe('90,852 USDC');
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      expect(button(review()!, 'Open long').disabled).toBe(false);
      await press(button(review()!, 'Open long'));
      expect(run.mock.calls.at(-1)![0]).toMatchObject({ kind: 'place_order', side: 'buy', amount: '0.01', price: '90852' });
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: an order that goes out although its trader closed the review, switched wallet or left while the wallet asked about the fee. The approval's answer is a valid one, so only the whole press shows it.
  it.each([
    ['the review was closed', () => press(button(review()!, 'Back'))],
    ['the wallet was switched', (status: VenueUp) => render(status, '0x3333333333333333333333333333333333333333')],
    ['the desk was left', () => act(() => root!.render(null))],
  ])('a fee approved after %s sends no order', async (_when, withdraw) => {
    const status = { ...STATUS, builder: { address: '0x2222222222222222222222222222222222222222', feeBps: '1' } };
    const withFee = { ...PREVIEW.value, builderFee: { known: true, value: { asset: 'USDC', amount: '0.09' } } };
    preview.mockResolvedValue({ ok: true, data: { asOf: ASOF, value: withFee } });
    render(status);
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const wallet = heldBack();
    run.mockReturnValueOnce(wallet.promise);
    await press(button(review()!, 'Open long'));
    await withdraw(status);
    expect(review()).toBeNull();
    await answer(wallet, {
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
      reused: false,
    });
    expect(run.mock.calls.map(([sent]) => (sent as { kind: string }).kind)).toEqual(['approve_builder_fee']);
  });

  for (const [what, change] of changes) {
    it(`drops a late answer when the ${what} changed after the press: no review opens, nothing can be sent`, async () => {
      render();
      await limitLong();
      const held = heldBack();
      preview.mockReturnValueOnce(held.promise);
      await press(button(ticket(), 'Review long'));
      await change();
      await answer(held, { ok: true, data: PREVIEW });
      expect(review()).toBeNull();
      expect(shown('Review: open')).toBe(false);
    });
  }

  it('drops a late refusal for a ticket since changed: the refusal named another order', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: false, code: 'trade.venue.unavailable', message: 'TEST refusal for the long' });
    expect(shown('TEST refusal for the long')).toBe(false);
  });

  it('after a dropped answer, the next press reviews the ticket as it is now, and its words say short', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: true, data: PREVIEW });
    preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review short'));
    expect(preview.mock.calls[1]![1]).toMatchObject({ side: 'sell' });
    expect(shown('Review: open short')).toBe(true);
    expect(button(review()!, 'Open short')).toBeDefined();
  });

  it('the routed review: a late route for a ticket since changed opens nothing; an unchanged one says the side it sends', async () => {
    render({ ...STATUS, routes: true });
    await limitLong();
    const late = heldBack();
    routePreview.mockReturnValueOnce(late.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(late, { ok: true, data: ROUTE });
    expect(host.querySelector('[data-testid="routed-review"]')).toBeNull();

    const held = heldBack();
    routePreview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review short'));
    await answer(held, { ok: true, data: { ...ROUTE, side: 'sell' } });
    const routed = host.querySelector<HTMLElement>('[data-testid="routed-review"]')!;
    expect(routed.dataset.side).toBe('sell');
    expect(routed.textContent).toBe('Review: open shortOpen short');
  });

  it('the split review: a late answer for a ticket since changed opens nothing, and a stale offer is withdrawn', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await limitLong();
    preview.mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review long'));
    const offer = () => host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]');
    expect(offer()).not.toBeNull();

    const held = heldBack();
    preview.mockReset();
    preview.mockReturnValueOnce(held.promise).mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(offer()!, 'Place as 2 orders'));
    await press(button(offer()!, 'Place as 2 orders'));
    expect(preview).toHaveBeenCalledTimes(1);
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: true, data: PREVIEW });
    expect(preview).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-split-review"]')).toBeNull();
    expect(offer()).toBeNull();
  });

  // Catches: one mismatched leg passing because the first part matched. The single-order case cannot exercise a mixed set of replies.
  it('rejects a mismatched second split leg and keeps the original size editable', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await limitLong();
    preview.mockResolvedValueOnce({ ok: true, data: PREVIEW }).mockResolvedValueOnce({
      ok: true,
      data: { ...PREVIEW, value: { ...PREVIEW.value, symbol: 'ETH-PERP' } },
    });
    await press(button(ticket(), 'Review long'));
    await press(button(host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]')!, 'Place as 2 orders'));
    expect(preview).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="venue-split-review"]')).toBeNull();
    expect(ticket().textContent).toContain('different market');
    expect(ticketField('Size (BTC)').value).toBe('0.01');
  });

  it('the split review of an unchanged ticket names the side its orders send', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await press(button(ticket(), 'Short'));
    await limitLong();
    preview.mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review short'));
    await press(button(host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]')!, 'Place as 2 orders'));
    const split = document.querySelector<HTMLElement>('[data-testid="venue-split-review"]');
    expect(split).not.toBeNull();
    expect(preview.mock.calls.every(([, order]) => (order as { side: string }).side === 'sell')).toBe(true);
    expect(shown('Review split: 2 orders (open short)')).toBe(true);
    expect(button(split!, 'Open short')).toBeDefined();
  });
});

const [HELD] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 3 })).positions;
describe('a review says what the order does to the position held', () => {
  const holding = (side: 'long' | 'short', size: string) => [{ ...HELD, symbol: 'BTC-PERP', side, size }];
  const title = () => review()?.closest('[role="dialog"], dialog')?.querySelector('h2')?.textContent;
  async function reviewLong() {
    render();
    await limitLong();
    preview.mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review long'));
  }

  // Catches: "open long" over an order that only makes a short smaller, and the last position's words kept for the next one.
  it('a buy while short makes the short smaller, in the title and on the key that sends it', async () => {
    mockState.held = holding('short', '3');
    await reviewLong();
    expect(title()).toBe('Review: make your short smaller');
    expect(button(review()!, 'Make short smaller').disabled).toBe(false);
    expect(shown('Open long')).toBe(false);
  });

  // Catches: Confirm on "make your short smaller" opening a long because a stop closed the short while the review was open; the venue would take that order.
  it('when the position closes while the review is open, Confirm waits for a new review and nothing is sent', async () => {
    mockState.held = holding('short', '3');
    await reviewLong();
    mockState.held = [];
    render();
    expect(title()).toBe('Review: make your short smaller');
    expect(button(review()!, 'Make short smaller').disabled).toBe(true);
    expect(review()!.textContent).toContain('Your position changed');
    await press(button(review()!, 'Make short smaller'));
    expect(run).not.toHaveBeenCalled();
    await press(button(review()!, 'Back'));
    await press(button(ticket(), 'Review long'));
    expect(title()).toBe('Review: open long');
  });

  // Catches: the order's own fill read as a changed position, which would ask the trader to send the same order twice.
  it('the order’s own fill never asks for a second order', async () => {
    let answered!: (value: unknown) => void;
    run.mockImplementation(() => new Promise((done) => (answered = done)));
    await reviewLong();
    await press(button(review()!, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
    mockState.held = holding('long', '0.01');
    render();
    expect(title()).toBe('Review: open long');
    expect(review()!.textContent).not.toContain('Your position changed');
    await act(async () => answered({ kind: 'waiting' }));
    expect(review()!.textContent).not.toContain('Your position changed');
  });

  // Catches: a position that could not be read taken for no position.
  it('while the positions are not read, the review says buy and claims no position', async () => {
    mockState.held = null;
    await reviewLong();
    expect(title()).toBe('Review: buy BTC-PERP');
    expect(button(review()!, 'Buy')).toBeDefined();
  });

  // Catches: an entry sent with a stop the price has already passed: the stop is refused after the fill and the position stands with none.
  it('when the price passes the stop while the review is open, the order waits and says so', async () => {
    mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.01');
    type(ticketField('Stop loss (optional)'), '88000');
    preview.mockResolvedValue({ ok: true, data: { ...PREVIEW, asOf: new Date().toISOString() } });
    bestPrices.mockImplementation(async (symbol: string) => ({
      ok: true,
      data: {
        asOf: new Date().toISOString(),
        value: { symbol, ...bestOf(symbol) },
        slippageCapBps: { known: true, value: '50' },
      },
    }));
    await press(button(ticket(), 'Review long'));
    expect(button(review()!, 'Open long').disabled).toBe(false);
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], mark: { known: true, value: '87900' } }];
    render();
    expect(button(review()!, 'Open long').disabled).toBe(true);
    expect(review()!.textContent).toContain('a long’s stop loss must sit below the mark, 87,900 USDC');
    await press(button(review()!, 'Open long'));
    expect(run).not.toHaveBeenCalled();
  });
});
