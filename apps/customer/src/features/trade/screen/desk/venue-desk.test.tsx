import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const access = vi.hoisted(() => ({ now: 'loading' as 'loading' | 'unread' | 'verified' | 'verify' | 'review' }));
vi.mock('./venue-access', async (actual) => ({
  ...(await actual<typeof import('./venue-access')>()),
  useTradeAccess: () => access.now,
}));
import { builderApproved, requiredBuilderFeeBps } from '../../venue/VenueReview';
import type { AsOf, OrderIntent, VenueMarket, VenuePreview } from '../../venue-api';
import { VenueReviewRows } from './VenueReviewRows';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import {
  HeldDraft,
  amountForValue,
  depositTransfer,
  listedPlaces,
  ownClientIdProblem,
  valueOf,
  intentOf,
  lockShortfall,
  pendingOrders,
  previewMoved,
  refusedAtHeldWorst,
  slippageLimit,
  ticketProblem,
  type TicketFields,
} from './venue-desk';
import { TestSessionProvider } from '../../../session';

const OWNER = '0x1234567890abcdef1234567890abcdef1234abcd';
const MARKET: VenueMarket = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '0.1',
  lotSize: '0.00001',
  minOrderNotional: '10',
  priceBandBps: '9500',
  maxOpenOrders: 1000,
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
};
const limitBuy: TicketFields = { side: 'buy', type: 'limit', price: '60000.1', amount: '0.1' };

describe('the ticket asks the venue as the order is typed', () => {
  it('a market order is IOC at its worst price, and with no book on its side there is no order', () => {
    const market: TicketFields = { side: 'buy', type: 'market', price: '', amount: '0.001' };
    expect(ticketProblem(market, MARKET, null)).toBe('no_book');
    expect(ticketProblem(market, MARKET, '60600.2', false)).toBe('no_cap');
    expect(ticketProblem({ ...market, type: 'limit', price: '60000' }, MARKET, null, false)).toBeNull();
    expect(intentOf(market, MARKET, '60600.2', 'order:x:y:z', true)).toMatchObject({
      type: 'market',
      timeInForce: 'IOC',
      price: '60600.2',
    });
  });

  it('a market intent is never built with the owner’s price protection blank; a limit is', () => {
    const market: TicketFields = { side: 'buy', type: 'market', price: '', amount: '0.001' };
    expect(intentOf(market, MARKET, '60600.2', 'order:x:y:z', false)).toBeNull();
    expect(intentOf(limitBuy, MARKET, null, 'order:x:y:z', false)).toMatchObject({ type: 'limit', price: '60000.1' });
  });
});

describe('the slippage limit, from the venue’s own best prices', () => {
  const best = { symbol: 'BTC-USDC', bid: '59999.9', ask: '60000.1' };
  it('a buy pays at most the ask plus the bound, a sell at least the bid less it, each rounded toward the market', () => {
    expect(slippageLimit('buy', best, '100', '0.1')).toBe('60600');
    expect(slippageLimit('sell', best, '100', '0.1')).toBe('59400');
    expect(slippageLimit('buy', best, '50', '0.1')).toBe('60300');
    expect(slippageLimit('buy', { ...best, ask: '1.23456' }, '100', '0.0001')).toBe('1.2469');
  });
  it('the limit is a price the venue takes: at most 5 significant figures, rounded toward the market', () => {
    const btc = { symbol: 'BTC-PERP', bid: '62423', ask: '62432' };
    expect(slippageLimit('buy', btc, '50', '0.1')).toBe('62744');
    expect(slippageLimit('sell', btc, '50', '0.1')).toBe('62111');
  });
});

describe('the client id held for retry', () => {
  it('the same order reviewed again keeps its key; a changed order or a definite answer gets a new one', () => {
    let now = 1_000;
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => now++);
    const first = draft.keyFor(limitBuy);
    expect(first).toMatch(/^order:0x1234567890abcdef1234567890abcdef1234abcd:btc-usdc:\S+$/);
    expect(draft.keyFor({ ...limitBuy })).toBe(first);
    expect(draft.keyFor({ ...limitBuy, amount: '0.10' })).toBe(first);
    const changed = draft.keyFor({ ...limitBuy, price: '60000.2' });
    expect(changed).not.toBe(first);
    draft.settle(changed);
    expect(draft.keyFor({ ...limitBuy, price: '60000.2' })).not.toBe(changed);
  });

  it('the person’s own client order id is the key, whatever the order: a changed order under it goes to the door to refuse (J-cex-spot-02 #5)', () => {
    let now = 1_500;
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => now++);
    const own = draft.keyFor({ ...limitBuy });
    const first = draft.hold(limitBuy, null, 'my-bot-7').key;
    expect(first).toBe('order:0x1234567890abcdef1234567890abcdef1234abcd:btc-usdc:own-my-bot-7');
    expect(first).not.toBe(own);
    expect(draft.hold({ ...limitBuy, price: '60000.2' }, null, 'my-bot-7').key).toBe(first);
    draft.settle(first);
    expect(draft.hold(limitBuy, null, ' my-bot-7 ').key).toBe(first);
    expect(draft.hold(limitBuy, null, '').key).not.toBe(first);
    expect(ownClientIdProblem('')).toBe(false);
    expect(ownClientIdProblem('my-bot-7')).toBe(false);
    expect(ownClientIdProblem('my bot')).toBe(true);
    expect(ownClientIdProblem('a:b')).toBe(true);
    expect(ownClientIdProblem('x'.repeat(33))).toBe(true);
  });

  it('a market order’s worst price is held with its key: polled best prices never change the intent sent for a key', () => {
    let now = 2_000;
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => now++);
    const market: TicketFields = { side: 'buy', type: 'market', price: '', amount: '0.001' };
    const first = draft.hold(market, '60600.2');
    const intentAt = (worst: string) => {
      const held = draft.hold(market, worst);
      return intentOf(market, MARKET, held.worst, held.key, true);
    };
    expect(intentAt('60700.3')).toEqual(intentOf(market, MARKET, '60600.2', first.key, true));
    expect(intentAt('60500.1')).toMatchObject({ clientOrderKey: first.key, price: '60600.2' });
  });

  it('a door refusal at the held worst price frees the key; every other refusal keeps it for retry', () => {
    expect(refusedAtHeldWorst({ kind: 'refused', code: 'trade.venue.price_outside_protection' })).toBe(true);
    expect(refusedAtHeldWorst({ kind: 'refused', code: 'trade.venue.insufficient_balance' })).toBe(false);
    expect(refusedAtHeldWorst({ kind: 'unknown' })).toBe(false);
  });
});

const preview = (over: Partial<VenuePreview> = {}): AsOf<VenuePreview> => ({
  venueId: 'test-venue',
  asOf: '2026-11-09T10:00:00.000Z',
  value: {
    symbol: 'BTC-USDC',
    kind: 'spot',
    lock: { asset: 'USDC', amount: '6000.01' },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'BTC', amount: '0.00001' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
    perpetual: null,
    ...over,
  },
});
const intent: OrderIntent = intentOf(limitBuy, MARKET, null, 'order:0xowner:btc-usdc:abc1', true)!;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the review’s lines are the venue’s', () => {
  it('uses the versioned preview builderFeeBps for approval instead of the boot status rate', () => {
    const status = {
      enabled: true as const,
      available: true as const,
      venue: { id: 'test-venue-sim', displayName: 'TEST venue', proofLevel: 'simulator' as const },
      test: true,
      chainId: 84532,
      builder: { address: '0x00000000000000000000000000000000000000bb', feeBps: '0.5' },
    };
    const v2Preview = preview({ builderFee: { known: true, value: { asset: 'USDC', amount: '1.8' } }, builderFeeBps: '3' });
    expect(requiredBuilderFeeBps(status, v2Preview.value)).toBe('3');
    const accountWith = (approvedBps: string) =>
      ({ approval: { data: { value: approvedBps, venueId: 'test-venue-sim', asOf: '2026-11-24T00:00:00Z' } } }) as Parameters<
        typeof builderApproved
      >[0];
    expect(builderApproved(accountWith('2'), status, requiredBuilderFeeBps(status, v2Preview.value))).toBe(false);
    expect(builderApproved(accountWith('3'), status, requiredBuilderFeeBps(status, v2Preview.value))).toBe(true);
    const html = renderToStaticMarkup(
      <TestSessionProvider value={{ api: {}, userId: 'u1' }}>
        <VenueReviewRows intent={{ ...intent, side: 'sell' }} preview={v2Preview} status={status} approved={false} />
      </TestSessionProvider>,
    );
    expect(text(html)).toContain('3 bps');
    expect(text(html)).not.toContain('0.5 bps');
  });
});

describe('J-cex-spot-03: market by spend, every time in force, self-trade, tag and unit', () => {
  it('a spend sizes the most whole lots whose cost at the worst price stays within it', () => {
    expect(amountForValue('100', '60300.2', '0.00001')).toBe('0.00165');
    expect(amountForValue('100', '60300.2', '0.0001')).toBe('0.0016');
    expect(amountForValue('1', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('100', null, '0.0001')).toBeNull();
    expect(valueOf('0.001', '30000')).toBe('30');
  });
});

describe('the deposit is the person’s own transfer', () => {
  const route = {
    chainId: 84532,
    token: '0x00000000000000000000000000000000000000c0',
    tokenDecimals: 6,
    address: '0x00000000000000000000000000000000000000d0',
    asset: 'USDC',
  };
  it('an ERC-20 transfer of the amount in token units, to the venue’s deposit address, on the route’s token', () => {
    const sent = depositTransfer(route, '1000', 6);
    expect(sent?.to).toBe(route.token);
    expect(sent?.units).toBe(1_000_000_000n);
    expect(sent?.data).toBe(`0xa9059cbb${'0'.repeat(24)}${route.address.slice(2)}${(1_000_000_000).toString(16).padStart(64, '0')}`);
  });
  it('refuses an amount past the asset list’s precision, even within the token’s decimals (J-wallet-01 #5)', () => {
    expect(depositTransfer(route, '1.001', 2)).toBeNull();
    expect(depositTransfer(route, '1.01', 2)?.units).toBe(1_010_000n);
    expect(depositTransfer(route, '1.0000001', 8)).toBeNull();
  });
});

describe('the venue desk’s Deposit and Withdraw use the supported asset list’s rows (J-wallet-01 #5)', () => {
  const rows = [
    { assetId: 'USDC', precision: 6, state: 'active', allowedActions: ['deposit', 'withdraw', 'trade', 'transfer'] },
    { assetId: 'USDT', precision: 2, state: 'active', allowedActions: ['withdraw'] },
    { assetId: 'OLD', precision: 6, state: 'retired', allowedActions: [] },
    { assetId: 'HALT', precision: 6, state: 'halted', allowedActions: ['deposit', 'withdraw'] },
  ];
  it('refuses an unread list, an unlisted asset, and one not active or not open to the action', () => {
    expect(listedPlaces(null, 'USDC', 'deposit', 6)).toEqual({ ok: false, why: 'unread' });
    expect(listedPlaces(rows, 'BTC', 'deposit', 6)).toEqual({ ok: false, why: 'unlisted' });
    expect(listedPlaces(rows, 'USDT', 'deposit', 6)).toEqual({ ok: false, why: 'closed' });
    expect(listedPlaces(rows, 'OLD', 'withdraw', 6)).toEqual({ ok: false, why: 'closed' });
    expect(listedPlaces(rows, 'HALT', 'withdraw', 6)).toEqual({ ok: false, why: 'closed' });
  });
});

describe('J-cex-spot-02: placing safely on the venue desk', () => {
  const preview = (over: Partial<VenuePreview> = {}): VenuePreview => ({
    symbol: 'BTC-USDC',
    kind: 'spot',
    lock: { asset: 'USDC', amount: '6000' },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'BTC', amount: '0.00001' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
    fill: { known: true, value: { amount: '0', averagePrice: null } },
    perpetual: null,
    ...over,
  });

  it('refuses a lock above the free balance of the asset it locks, from the venue figures, and lets an exact one pass', () => {
    expect(lockShortfall(preview(), [{ asset: 'USDC', free: '5999.99' }])).toEqual({ asset: 'USDC', lock: '6000', free: '5999.99' });
    expect(lockShortfall(preview(), [{ asset: 'USDC', free: '6000' }])).toBeNull();
    expect(lockShortfall(preview(), [{ asset: 'BTC', free: '10' }])).toEqual({ asset: 'USDC', lock: '6000', free: '0' });
  });

  it('calls a preview moved when any figure the review showed changed, and the same figures unmoved', () => {
    expect(previewMoved(preview(), preview())).toBe(false);
    expect(previewMoved(preview(), preview({ role: 'taker' }))).toBe(true);
    expect(previewMoved(preview(), preview({ lock: { asset: 'USDC', amount: '6000.1' } }))).toBe(true);
    expect(previewMoved(preview(), preview({ fill: { known: true, value: { amount: '0.01', averagePrice: '60000' } } }))).toBe(true);
  });

  it('keeps an order with no definite answer across a reload, once per client id, until the venue names it', () => {
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: '0.01',
      price: '60000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: 'order:k1',
      builderFee: null,
    };
    const store = new Map<string, string>();
    const session = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const before = globalThis.sessionStorage;
    Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });
    try {
      pendingOrders(OWNER).add({ clientOrderId: '0xabc', key: 'order:k1', intent });
      pendingOrders(OWNER).add({ clientOrderId: '0xabc', key: 'order:k1', intent });
      expect(pendingOrders(OWNER).list()).toEqual([{ clientOrderId: '0xabc', key: 'order:k1', intent }]);
      expect(pendingOrders('0xother').list()).toEqual([]);
      pendingOrders(OWNER).remove('0xabc');
      expect(pendingOrders(OWNER).list()).toEqual([]);
    } finally {
      Object.defineProperty(globalThis, 'sessionStorage', { value: before, configurable: true });
    }
  });
});

describe('a price the venue refuses for its significant figures is refused on the ticket', () => {
  const CAPPED = { ...MARKET, tickSize: '0.001', priceSignificantFigures: 5 } as VenueMarket;
  const buy = (price: string): TicketFields => ({ side: 'buy', type: 'limit', price, amount: '0.1' });
  const venueTakes = (price: string) => onVenuePriceRule(price, CAPPED.tickSize, 'down') === price;

  it('95000.001 is off the step at that price, as the venue says; 95001 and 9500.1 are on it', () => {
    expect(venueTakes('95000.001')).toBe(false);
    expect(ticketProblem(buy('95000.001'), CAPPED, null)).toBe('price_step');
    expect(ticketProblem(buy('95001'), CAPPED, null)).toBeNull();
    expect(ticketProblem(buy('95001.000'), CAPPED, null)).toBeNull();
    expect(ticketProblem(buy('9500.1'), CAPPED, null)).toBeNull();
    expect(ticketProblem(buy('9500.12'), CAPPED, null)).toBe('price_step');
    expect(ticketProblem(buy('123456'), CAPPED, null)).toBeNull();
  });
});
