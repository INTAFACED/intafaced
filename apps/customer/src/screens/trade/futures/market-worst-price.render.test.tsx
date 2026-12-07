// @vitest-environment happy-dom
// A market order's worst price is never a limit price left over from the ticket's Limit tab, sent silently
// while the review names only the slippage cap. Switching to Market re-fills the field from the best price and the cap
// (the bound svc-trade itself puts on a market order, `slippageLimit`); a worst price on the wrong side of the market
// is refused before anything is sent; and the review names the worst price the order goes at.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], feeTier: null } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
    /** The account's own fee rates (`acct-tier:<venue>:<owner>`): the read as it stands; null reads as not answered yet. */
    feeTier: { data: unknown; failure: unknown } | null;
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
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
    if (key.startsWith('acct-tier:') && mockState.feeTier) return { ...mockState.feeTier, reload: vi.fn() };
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
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({ preview, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }) }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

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
  mockState.feeTier = null;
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
  act(() => mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />));
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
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

describe('the futures ticket never sends a worst price left over from a limit order', () => {
  it('re-fills the worst price from the best ask plus the 50 bps cap when the ticket switches from Limit to Market', async () => {
    render();
    await chooseType('Limit');
    type(ticketField('Price'), '20000');
    await chooseType('Market');
    // 90000 × (1 + 0.005) = 90450, on the 1 tick: the bound svc-trade puts on a market buy.
    expect(ticketField('Worst price (slippage limit)').value).toBe('90450');
  });

  it('refuses a market buy whose worst price sits below the best ask, and sends nothing', async () => {
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '20000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.venue.worst_price_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'A market buy’s worst price, 20,000 USDC, is below the best ask of 90,000 USDC, so it cannot fill. Raise it, or use a limit order. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-review"]')).toBeNull();
  });

  it('refuses a market buy worth just under the venue’s smallest order at the best ask, though it is worth it at its worst price, and sends nothing (#13002)', async () => {
    mockState.markets = [{ ...BTC, lotSize: '0.000001', minOrderNotional: '10' }];
    render();
    await chooseType('Market');
    // 0.000111 BTC is 9.99 USDC at the 90,000 ask; at the 90,450 worst price it would be 10.03995. The value named is at the
    // worst price, the one a typed value is sized at, so typing it buys the 0.000112 BTC named.
    type(ticketField('Size (BTC)'), '0.000111');
    expect(ticketField('Worst price (slippage limit)').value).toBe('90450');
    expect(ticket().querySelector('[data-testid="venue-ticket-below-minimum"]')?.textContent).toBe(
      'Under the venue’s smallest order: 0.000112 BTC, which is 10.1304 USDC at this price.',
    );
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.below_min_notional"]');
    expect(refusal?.textContent).toContain('Under the venue’s smallest order: 0.000112 BTC, which is 10.1304 USDC at this price.');
    expect(preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-review"]')).toBeNull();
  });

  it('names the worst price the market order goes at in its review, beside the slippage cap', async () => {
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    await press(button(ticket(), 'Review long'));
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', price: '90450', timeInForce: 'IOC' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('90,450 USDC');
    expect(review.querySelector('[data-line="slippage-cap"]')?.textContent).toBe('50 bps');
  });

  it('states the slippage the typed worst price allows, never the 50 bps cap beside a worst price 498 bps away (issue 14397)', async () => {
    mockState.best = { bid: '60000', ask: '60010' };
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '63000');
    await press(button(ticket(), 'Review long'));
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', price: '63000' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('63,000 USDC');
    expect(review.querySelector('[data-line="slippage-cap"]')?.textContent).toBe('498.26 bps, wider than the desk’s 50 bps');
  });

  it('re-fills the worst price from the best bid less the cap when a market order turns to Short, and refuses one above the bid', async () => {
    render();
    await chooseType('Market');
    await press(button(ticket(), 'Short'));
    // 89990 × (1 − 0.005) = 89540.05, up toward the market on the venue's price rule: the bound on a market sell.
    expect(ticketField('Worst price (slippage limit)').value).toBe('89541');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '95000');
    await press(button(ticket(), 'Review short'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.venue.worst_price_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'A market sell’s worst price, 95,000 USDC, is above the best bid of 89,990 USDC, so it cannot fill. Lower it, or use a limit order. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
  });

  it('with no fresh best price, refuses nothing it cannot check and still names the worst price it sends', async () => {
    render();
    bestPrices.mockResolvedValue({ ok: false, message: 'TEST Venue did not answer', code: 'trade.venue.unavailable' });
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '91000');
    await press(button(ticket(), 'Review long'));
    expect(ticket().querySelector('[data-code="trade.venue.worst_price_wrong_side"]')).toBeNull();
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', price: '91000' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('91,000 USDC');
  });
});

const ETH: VenueMarket = {
  ...BTC,
  symbol: 'ETH-PERP',
  baseAsset: 'ETH',
  tickSize: '0.1',
  lotSize: '0.01',
  mark: { known: true, value: '3000' },
};

async function choose(symbol: string) {
  const tile = host.querySelector<HTMLButtonElement>(`[data-testid="venue-contract-list"] button[aria-label^="${symbol} "]`)!;
  await press(tile);
}

// A market ticket on a contract chosen after the desk opened shows its worst price from that contract's best price and
// the cap, and reviews at it even before that contract's best-price poll has answered.
describe('a market ticket on a newly chosen contract has its worst price from that contract', () => {
  it('shows the worst price from the new contract’s best ask plus the 50 bps cap, with no price typed', async () => {
    mockState.markets = [BTC, ETH];
    render();
    await choose('ETH-PERP');
    await chooseType('Market');
    // 3000 × (1 + 0.005) = 3015, on the 0.1 tick.
    expect(ticketField('Worst price (slippage limit)').value).toBe('3015');
  });

  it('reviews a market order there at that worst price, never "Enter a price."', async () => {
    mockState.markets = [BTC, ETH];
    render();
    await choose('ETH-PERP');
    await chooseType('Market');
    type(ticketField('Size (ETH)'), '0.01');
    await press(button(ticket(), 'Review long'));
    expect(ticket().textContent).not.toContain('Enter a price.');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', type: 'market', price: '3015', timeInForce: 'IOC' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('3,015 USDC');
  });

  it('with the new contract’s best-price poll not in yet, the review works its worst price out from the fresh read', async () => {
    mockState.markets = [BTC, ETH];
    mockState.unpolled = ['ETH-PERP'];
    render();
    await choose('ETH-PERP');
    await chooseType('Market');
    type(ticketField('Size (ETH)'), '0.01');
    await press(button(ticket(), 'Review long'));
    expect(ticket().textContent).not.toContain('Enter a price.');
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', type: 'market', price: '3015' });
  });
});

// A stop corrected after a size-from-risk refusal is read afresh (J-derivatives-34 #1 #2): the refusal for the
// old stop goes, and the size and the loss at the new stop show, before Review is pressed again.
describe('a corrected stop clears the refusal for the old one', () => {
  const riskField = () =>
    host.querySelector<HTMLInputElement>(
      `#${[...ticket().querySelectorAll('label')].find((l) => l.textContent?.includes('Loss at the stop (USDC)'))!.htmlFor}`,
    )!;

  it('drops the wrong-side alert and shows the worked-out size and loss once the stop moves below the mark', async () => {
    // A TEST builder fee of 0.5 bps, so the size can be worked out after every fee.
    render({ ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } });
    await chooseType('Market');
    await press(button(ticket(), 'More order options'));
    await press(ticket().querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Size from my risk"]')!);
    type(riskField(), '12');
    type(ticketField('Stop loss (optional)'), '91000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.risk_size.stop_wrong_side"]');
    expect(refusal?.textContent).toBe('Refused: a long’s stop must sit below the mark, 90,000 USDC. Nothing was sent.');

    type(ticketField('Stop loss (optional)'), '89000');
    expect(ticket().querySelector('[role="alert"]')).toBeNull();
    const note = ticket().querySelector<HTMLElement>('[data-testid="venue-risk-size"]');
    expect(note?.dataset.reason).toBeUndefined();
    expect(note?.dataset.size).toBe('0.007');
    // The exact loss is kept on the line; its words show it in cents, rounded up.
    expect(note?.dataset.loss).toBe('10.5896525');
    expect(note?.textContent).toContain('Size 0.007 BTC, worked out from a loss of 12 USDC at a stop of 89,000 USDC');
    expect(note?.textContent).toContain('At the stop it loses 10.59 USDC, after the venue’s fee');
    expect(preview).not.toHaveBeenCalled();
  });
});

// A fee the venue has not answered with yet is a wait in the venue's own words, never "not published".
describe('size from risk while the venue holds the fee read', () => {
  const HELD = "info userFees not sent: the venue's rate limit holds reads for 5 s more";
  const BUILT: VenueUp = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } };
  const note = () => ticket().querySelector<HTMLElement>('[data-testid="venue-risk-size"]');
  const alert = () => ticket().querySelector<HTMLElement>('[role="alert"]');

  it('says the venue is holding the read, then fills the size in once the fee comes, with nothing pressed again', async () => {
    mockState.markets = [{ ...BTC, makerFeeBps: { known: false }, takerFeeBps: { known: false } }];
    mockState.feeTier = { data: null, failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: HELD } };
    render(BUILT);
    await chooseType('Market');
    await press(button(ticket(), 'More order options'));
    await press(ticket().querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Size from my risk"]')!);
    const label = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.includes('Loss at the stop (USDC)'))!;
    type(host.querySelector<HTMLInputElement>(`#${label.htmlFor}`)!, '12');
    type(ticketField('Stop loss (optional)'), '89000');
    expect(note()?.dataset.reason).toBe('fee_unread');
    expect(note()?.textContent).toContain(HELD);
    expect(note()?.textContent).not.toContain('not published');

    await press(button(ticket(), 'Review long'));
    expect(alert()?.textContent).toContain(HELD);
    expect(preview).not.toHaveBeenCalled();

    const rates = { makerFeeBps: { known: true, value: '1' }, takerFeeBps: { known: true, value: '3' } };
    mockState.feeTier = { data: { asOf: ASOF, value: { account: { perpetual: rates } } }, failure: null };
    act(() => root!.render(<VenueFuturesDesk mode={{ mode: 'on', status: BUILT, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />));
    expect(alert()).toBeNull();
    expect(note()?.dataset.size).toBe('0.007');
  });
});

// J-derivatives-03 #4: the protection arms on the filled size, so a take profit or stop the ticket already knows sits on
// the wrong side of the mark (it could never arm) is refused before the entry is sent, never after it fills.
describe('the ticket refuses an exit on the wrong side of the mark before it sends the entry', () => {
  const EXITS: VenueMarket = { ...BTC, triggerSources: ['mark'] };

  it('refuses a long’s stop above the mark, and sends nothing', async () => {
    mockState.markets = [EXITS];
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Stop loss (optional)'), '91000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'Refused: a long’s stop loss must sit below the mark, 90,000 USDC, or it could never arm. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-review"]')).toBeNull();
  });

  it('refuses a long’s take profit at the mark, and sends nothing', async () => {
    mockState.markets = [EXITS];
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Take profit (optional)'), '90000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'Refused: a long’s take profit must sit above the mark, 90,000 USDC, or it could never arm. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
  });

  it('refuses a short’s stop below the mark, and sends nothing', async () => {
    mockState.markets = [EXITS];
    render();
    await chooseType('Market');
    await press(button(ticket(), 'Short'));
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Stop loss (optional)'), '89000');
    await press(button(ticket(), 'Review short'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'Refused: a short’s stop loss must sit above the mark, 90,000 USDC, or it could never arm. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
  });

  it('judges the exits on the venue’s mark when Review is pressed, not on the desk’s last poll', async () => {
    mockState.markets = [{ ...EXITS, mark: { known: true, value: '88000' } }];
    render();
    mockState.markets = [EXITS];
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Stop loss (optional)'), '89000');
    await press(button(ticket(), 'Review long'));
    expect(ticket().querySelector('[data-code="trade.protection_wrong_side"]')).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it('reviews a long whose stop sits below the mark and take profit above it', async () => {
    mockState.markets = [EXITS];
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Stop loss (optional)'), '89000');
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    expect(ticket().querySelector('[data-code="trade.protection_wrong_side"]')).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
  });
});

// A limit order that will rest arms its exits when it fills, at its own price, so they are judged on that price.
describe('a resting limit order’s exits are judged on its own limit price', () => {
  async function reviewAt(side: 'long' | 'short', price: string, exits: { takeProfit?: string; stopLoss?: string }) {
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], mark: { known: true, value: '1563.5' } }];
    mockState.best = { bid: '1563', ask: '1564' };
    render();
    await chooseType('Limit');
    if (side === 'short') await press(button(ticket(), 'Short'));
    type(ticketField('Price'), price);
    type(ticketField('Size (BTC)'), '0.01');
    if (exits.takeProfit) type(ticketField('Take profit (optional)'), exits.takeProfit);
    if (exits.stopLoss) type(ticketField('Stop loss (optional)'), exits.stopLoss);
    await press(button(ticket(), `Review ${side}`));
    return ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]')?.textContent ?? null;
  }

  it.each([
    ['long', '1500', { takeProfit: '1545', stopLoss: '1450' }],
    ['long', '1200', { takeProfit: '1400' }],
    ['short', '1650', { takeProfit: '1600', stopLoss: '1700' }],
  ] as const)('accepts a %s at %s with %o', async (side, price, exits) => {
    expect(await reviewAt(side, price, exits)).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['long', '1500', { stopLoss: '1540' }, 'a long’s stop loss must sit below the order’s limit price, 1,500 USDC'],
    ['short', '1650', { stopLoss: '1600' }, 'a short’s stop loss must sit above the order’s limit price, 1,650 USDC'],
    // Priced through the book it fills at once, so the mark judges it.
    ['long', '1600', { stopLoss: '1580' }, 'a long’s stop loss must sit below the mark, 1,563.5 USDC, or it could never arm'],
  ] as const)('refuses a %s at %s with %o, and sends nothing', async (side, price, exits, words) => {
    expect(await reviewAt(side, price, exits)).toBe(`Refused: ${words}. Nothing was sent.`);
    expect(preview).not.toHaveBeenCalled();
  });
});

// S13, issue 14400: the venue's refusal of a first order with no leverage set offers the way to set it, below the ticket.
describe('a first order refused for want of leverage', () => {
  it('names the venue’s refusal and takes the trader to the leverage setting', async () => {
    preview.mockResolvedValue({
      ok: false,
      reason: 'error',
      status: 422,
      code: 'trade.venue.leverage_not_set',
      message: 'no leverage is set on BTC-PERP for this account: set it first',
    });
    render();
    await chooseType('Limit');
    type(ticketField('Price'), '40000');
    type(ticketField('Size (BTC)'), '0.001');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector<HTMLElement>('[role="alert"][data-code="trade.venue.leverage_not_set"]')!;
    expect(refusal.textContent).toContain('no leverage is set on BTC-PERP for this account: set it first');
    const go = button(refusal, 'Set leverage');
    expect(go).toBeDefined();
    await press(go);
    const box = document.activeElement as HTMLInputElement;
    expect(box.id).toBe('venue-leverage-BTC-PERP');
    expect(box.closest('[data-testid="venue-margin"]')).not.toBeNull();
  });
});
