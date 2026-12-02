// @vitest-environment happy-dom
// J-derivatives-03 #4, "the protection arms on the filled size", on a venue that links no exits to an entry (svc-trade
// refuses `trade.attached_entry_unfilled` there, as on Hyperliquid's adapter): a resting limit entry that fills in parts
// gets its take profit and stop loss on each part as it lands, not only once it stops resting.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, run, createProtection, orderByClientId } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
  orderByClientId: vi.fn(),
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', () => ({
  useVenueRead: (_fn: unknown, key: string) => {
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
  },
}));

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueAccount: () => ({ balances: empty, positions: empty, openOrders: empty, fills: empty, reload: vi.fn() }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      createProtection,
      orderByClientId,
      markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
    }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useExitSigner: () => () => ({ signer: { role: 'agent', address: '0x2222222222222222222222222222222222222222' } }),
  useSignPrepared: () => async () => ({ kind: 'outcome', outcome: { definite: true, accepted: true } }),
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

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  preview.mockReset();
  // The review reads the best price fresh: here it answers as the poll does.
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9.045' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9.045' },
          liquidationPrice: { known: false },
        },
      },
    },
  });
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(status: VenueUp = STATUS) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" />));
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => ticket().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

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
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

const ENTRY_CLOID = '0x0e17';
const read = (status: string, filled: string) => ({
  ok: true,
  data: { asOf: ASOF, value: { status, filled, symbol: 'BTC-PERP', clientOrderId: ENTRY_CLOID } },
});

beforeEach(() => {
  mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
  run.mockReset().mockResolvedValue({
    kind: 'outcome',
    clientOrderId: ENTRY_CLOID,
    outcome: { definite: true, accepted: true, order: { status: 'open', filled: '0', venueClientOrderId: ENTRY_CLOID } },
  });
  createProtection
    .mockReset()
    .mockResolvedValueOnce({
      ok: false,
      code: 'trade.attached_entry_unfilled',
      message: 'TEST Venue links no exit to an entry that has filled nothing',
    })
    .mockResolvedValue({ ok: true, data: { restsOn: 'engine' } });
  orderByClientId.mockReset();
});

const settle = () => act(async () => {});
// One poll interval (VENUE_POLL_MS), committed before the next, as a browser commits between reads.
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
const sizes = () => createProtection.mock.calls.slice(1).map(([req]) => [req.kind, req.quantity]);
const line = () => host.querySelector('[data-testid="venue-attached"]')?.textContent;

async function placeRestingLong() {
  render();
  await press(button(typesGroup(), 'Limit'));
  type(field('Size (BTC)'), '0.8');
  type(field('Price'), '89000');
  type(field('Stop loss (optional)'), '85000');
  type(field('Take profit (optional)'), '95000');
  await press(button(ticket(), 'Review long'));
  const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
  const confirm = [...review.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Open long')!;
  await press(confirm);
}

describe('a resting entry on a venue that links no exits is protected as each part fills', () => {
  it('sets the stop and target on the 0.5 filled while the entry still rests, then on the 0.3 that fills after', async () => {
    vi.useFakeTimers();
    try {
      orderByClientId.mockResolvedValueOnce(read('partially_filled', '0.5')).mockResolvedValue(read('filled', '0.8'));
      await placeRestingLong();
      await settle();
      expect(sizes()).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
      expect(line()).toBe('Take profit and stop loss set on the 0.5 this order filled');

      await poll();
      expect(sizes()).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
        ['stop_loss', '0.3'],
        ['take_profit', '0.3'],
      ]);
      expect(line()).toBe('Take profit and stop loss set on the 0.8 this order filled');

      for (let i = 0; i < 5; i++) await poll();
      expect(orderByClientId).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets nothing more when the entry is cancelled with no further fill', async () => {
    vi.useFakeTimers();
    try {
      orderByClientId.mockResolvedValueOnce(read('partially_filled', '0.5')).mockResolvedValue(read('cancelled', '0.5'));
      await placeRestingLong();
      await settle();
      for (let i = 0; i < 5; i++) await poll();
      expect(sizes()).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
      expect(orderByClientId).toHaveBeenCalledTimes(2);
      expect(line()).toBe('Take profit and stop loss set on the 0.5 this order filled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says plainly when a part is refused while the entry still rests: later fills get no stop or target', async () => {
    vi.useFakeTimers();
    try {
      createProtection
        .mockReset()
        .mockResolvedValueOnce({
          ok: false,
          code: 'trade.attached_entry_unfilled',
          message: 'TEST Venue links no exit to an entry that has filled nothing',
        })
        .mockResolvedValueOnce({ ok: false, code: 'trade.venue_refused', message: 'TEST Venue refused the trigger order' })
        .mockResolvedValue({ ok: true, data: { restsOn: 'engine' } });
      orderByClientId.mockResolvedValueOnce(read('partially_filled', '0.5')).mockResolvedValue(read('filled', '0.8'));
      await placeRestingLong();
      await settle();
      expect(sizes()).toEqual([['stop_loss', '0.5']]);
      const failed = () => host.querySelector('[data-testid="venue-attached-failed"]');
      expect(failed()?.textContent).toContain('The stop loss was not set: TEST Venue refused the trigger order');
      expect(host.querySelector('[data-testid="venue-attached-stopped"]')?.textContent).toBe(
        'This order still rests, and the desk has stopped setting the take profit and stop loss: any part that fills from now on gets none. Protected so far: 0 of the 0.5 filled. Set them on the position with its exit orders.',
      );

      for (let i = 0; i < 5; i++) await poll();
      expect(sizes()).toEqual([['stop_loss', '0.5']]);
      expect(orderByClientId).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[data-testid="venue-attached-stopped"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it('says how much is protected so far when a later part is refused while the entry rests', async () => {
    vi.useFakeTimers();
    try {
      createProtection
        .mockReset()
        .mockResolvedValueOnce({
          ok: false,
          code: 'trade.attached_entry_unfilled',
          message: 'TEST Venue links no exit to an entry that has filled nothing',
        })
        .mockResolvedValueOnce({ ok: true, data: { restsOn: 'engine' } })
        .mockResolvedValueOnce({ ok: true, data: { restsOn: 'engine' } })
        .mockResolvedValueOnce({ ok: false, code: 'venue.signature_refused', message: 'TEST wallet refused the signature' });
      orderByClientId.mockResolvedValueOnce(read('partially_filled', '0.3')).mockResolvedValue(read('partially_filled', '0.5'));
      await placeRestingLong();
      await settle();
      await poll();
      expect(sizes()).toEqual([
        ['stop_loss', '0.3'],
        ['take_profit', '0.3'],
        ['stop_loss', '0.2'],
      ]);
      const failed = host.querySelector<HTMLElement>('[data-testid="venue-attached-failed"]')!;
      expect([...failed.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
        'The stop loss was not set: TEST wallet refused the signature',
        'Code: venue.signature_refused',
        'This order still rests, and the desk has stopped setting the take profit and stop loss: any part that fills from now on gets none. Protected so far: 0.3 of the 0.5 filled. Set them on the position with its exit orders.',
      ]);
      for (let i = 0; i < 5; i++) await poll();
      expect(orderByClientId).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

// An entry that fills a part the moment it is placed and rests for the rest (J-derivatives-03 #4).
describe('an entry that partly fills when placed and then rests is protected on every later part too', () => {
  const placedPartly = () =>
    run.mockReset().mockResolvedValue({
      kind: 'outcome',
      clientOrderId: ENTRY_CLOID,
      outcome: { definite: true, accepted: true, order: { status: 'partially_filled', filled: '0.5', venueClientOrderId: ENTRY_CLOID } },
    });
  const calls = () => createProtection.mock.calls.map(([req]) => [req.kind, req.quantity]);

  it('on a venue that links no exits: sets them on the 0.5 filled at placement, then on the 0.3 that fills after', async () => {
    vi.useFakeTimers();
    try {
      placedPartly();
      // svc-trade refuses an exit sized past what the entry filled on a venue that links none, before anything is signed.
      createProtection
        .mockReset()
        .mockResolvedValueOnce({ ok: false, code: 'trade.protection_above_entry_fill', message: '0.8 is more than the entry filled (0.5)' })
        .mockResolvedValue({ ok: true, data: { restsOn: 'engine' } });
      orderByClientId.mockResolvedValueOnce(read('partially_filled', '0.5')).mockResolvedValue(read('filled', '0.8'));
      await placeRestingLong();
      await settle();
      expect(calls()).toEqual([
        ['stop_loss', '0.8'],
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
      expect(line()).toBe('Take profit and stop loss set on the 0.5 this order filled');

      await poll();
      expect(calls().slice(1)).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
        ['stop_loss', '0.3'],
        ['take_profit', '0.3'],
      ]);
      expect(line()).toBe('Take profit and stop loss set on the 0.8 this order filled');
      for (let i = 0; i < 5; i++) await poll();
      expect(orderByClientId).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a venue that links no exits: a refused stop on the 0.5 filled at placement says later fills get none, with 0 of 0.5 protected', async () => {
    vi.useFakeTimers();
    try {
      placedPartly();
      createProtection
        .mockReset()
        .mockResolvedValueOnce({ ok: false, code: 'trade.protection_above_entry_fill', message: '0.8 is more than the entry filled (0.5)' })
        .mockResolvedValueOnce({ ok: false, code: 'venue.signature_refused', message: 'TEST wallet refused the signature' });
      orderByClientId.mockResolvedValue(read('partially_filled', '0.5'));
      await placeRestingLong();
      await settle();
      expect(calls()).toEqual([
        ['stop_loss', '0.8'],
        ['stop_loss', '0.5'],
      ]);
      const failed = host.querySelector<HTMLElement>('[data-testid="venue-attached-failed"]')!;
      expect([...failed.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
        'The stop loss was not set: TEST wallet refused the signature',
        'Code: venue.signature_refused',
        'This order still rests, and the desk has stopped setting the take profit and stop loss: any part that fills from now on gets none. Protected so far: 0 of the 0.5 filled. Set them on the position with its exit orders.',
      ]);
      for (let i = 0; i < 5; i++) await poll();
      expect(calls()).toHaveLength(2);
      expect(failed.isConnected).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a venue that links no exits: reads the entry only once the exits on the part filled at placement have answered (#12342)', async () => {
    vi.useFakeTimers();
    try {
      placedPartly();
      // The stop on the 0.5 filled at placement waits on the person's wallet while the entry fills to 0.8.
      let refuse: (answer: unknown) => void = () => {};
      createProtection
        .mockReset()
        .mockResolvedValueOnce({ ok: false, code: 'trade.protection_above_entry_fill', message: '0.8 is more than the entry filled (0.5)' })
        .mockImplementationOnce(() => new Promise((resolve) => (refuse = resolve)))
        .mockResolvedValue({ ok: true, data: { restsOn: 'engine' } });
      orderByClientId.mockResolvedValue(read('partially_filled', '0.8'));
      await placeRestingLong();
      await settle();
      for (let i = 0; i < 3; i++) await poll();
      expect(calls()).toEqual([
        ['stop_loss', '0.8'],
        ['stop_loss', '0.5'],
      ]);
      expect(orderByClientId).not.toHaveBeenCalled();

      await act(async () => refuse({ ok: false, code: 'venue.signature_refused', message: 'TEST wallet refused the signature' }));
      for (let i = 0; i < 5; i++) await poll();
      expect(calls()).toEqual([
        ['stop_loss', '0.8'],
        ['stop_loss', '0.5'],
      ]);
      expect(orderByClientId).not.toHaveBeenCalled();
      expect(host.querySelector('[data-testid="venue-attached-stopped"]')?.textContent).toBe(
        'This order still rests, and the desk has stopped setting the take profit and stop loss: any part that fills from now on gets none. Protected so far: 0 of the 0.5 filled. Set them on the position with its exit orders.',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a venue that links exits: attaches them to the whole entry, which the venue arms on what it fills', async () => {
    vi.useFakeTimers();
    try {
      placedPartly();
      createProtection.mockReset().mockResolvedValue({ ok: true, data: { restsOn: 'engine' } });
      await placeRestingLong();
      await settle();
      expect(createProtection.mock.calls.map(([req]) => [req.kind, req.quantity, req.attachTo !== undefined])).toEqual([
        ['stop_loss', '0.8', true],
        ['take_profit', '0.8', true],
      ]);
      expect(line()).toBe('Take profit and stop loss attached to this order: the venue arms them on what it fills');
      for (let i = 0; i < 5; i++) await poll();
      expect(orderByClientId).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
