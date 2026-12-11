import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../session', async (actual) => ({
  ...(await actual<typeof import('../../../session')>()),
  useSession: () => ({ api: {}, userId: 'u1' }),
}));
const access = vi.hoisted(() => ({ now: 'loading' as 'loading' | 'unread' | 'verified' | 'verify' | 'review' }));
vi.mock('./venue-access', async (actual) => ({
  ...(await actual<typeof import('./venue-access')>()),
  useTradeAccess: () => access.now,
}));
import { OrdersTable } from '../../venue/VenueKit';
import type { AsOf, OrderIntent, VenueMarket, VenueOrder, VenuePreview, VenueUp } from '../../venue-api';
import { finishedSpotOrders } from './venue-order-reads';
import { VenueReviewRows } from './VenueReviewRows';
import { VenueVerifyDesk } from './VenueVerifyDesk';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { HeldDraft, depositPlaces, depositTransfer, listedPlaces, ownClientIdProblem, intentOf, slippageLimit, ticketProblem, type TicketFields } from './venue-desk';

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
  it('lock, venue’s fee, our builder fee reading none, maker, good till cancelled, the client id, the as-of time', () => {
    const html = renderToStaticMarkup(
      <VenueReviewRows intent={intent} preview={preview()} status={{ builder: null, test: true }} approved={null} />,
    );
    const shown = text(html);
    expect(shown).toContain('The venue locks 6,000.01 USDC');
    expect(shown).toContain('Venue’s fee 0.00001 BTC');
    expect(shown).toMatch(/Our builder fee None: the venue charges no builder fee on a spot buy/);
    expect(shown).toContain('Fee role Maker');
    expect(shown).toContain('Time in force Good till cancelled');
    expect(html).toContain('data-order-key="order:0xowner:btc-usdc:abc1"');
    expect(shown).not.toContain('order:0xowner');
    expect(shown).toContain('Sent once Held under one order id: a retry can’t place it twice');
    expect(shown).toMatch(/As of \S+ \S+ 2026, \d{1,2}:\d{2}/);
    expect(shown).toContain('TEST');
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
  it('takes the listed precision for an asset open to the action', () => {
    expect(listedPlaces(rows, 'USDC', 'deposit', 6)).toEqual({ ok: true, places: 6, from: 'list' });
    expect(listedPlaces(rows, 'USDT', 'withdraw', 18)).toEqual({ ok: true, places: 2, from: 'list' });
  });
  it('refuses an unread list, an unlisted asset, and one not active or not open to the action', () => {
    expect(listedPlaces(null, 'USDC', 'deposit', 6)).toEqual({ ok: false, why: 'unread' });
    expect(listedPlaces(rows, 'BTC', 'deposit', 6)).toEqual({ ok: false, why: 'unlisted' });
    expect(listedPlaces(rows, 'USDT', 'deposit', 6)).toEqual({ ok: false, why: 'closed' });
    expect(listedPlaces(rows, 'OLD', 'withdraw', 6)).toEqual({ ok: false, why: 'closed' });
    expect(listedPlaces(rows, 'HALT', 'withdraw', 6)).toEqual({ ok: false, why: 'closed' });
  });
  it('a person the list is not open to (a bank read refused as theirs) keeps the bound the desk had before the list', () => {
    expect(listedPlaces('gated', 'USDC', 'deposit', 6)).toEqual({ ok: true, places: 6, from: 'venue' });
    expect(listedPlaces('gated', 'USDC', 'withdraw', 18)).toEqual({ ok: true, places: 18, from: 'venue' });
  });
  it('a deposit takes the finer of the list’s precision and the token’s decimals', () => {
    const route = {
      chainId: 84532,
      token: '0x00000000000000000000000000000000000000c0',
      tokenDecimals: 6,
      address: '0x00000000000000000000000000000000000000d0',
      asset: 'USDC',
    };
    expect(depositPlaces(route, 2)).toBe(2);
    expect(depositPlaces(route, 8)).toBe(6);
  });
});


describe('a person not verified for trading', () => {
  it('sees the venue desk’s forms with Price and Amount, each order button off with the way to Verify, and no venue figure', () => {
    const status = {
      available: true,
      venue: { id: 'test-venue', displayName: 'TEST venue' },
      test: true,
      builder: null,
    } as VenueUp;
    const html = renderToStaticMarkup(<VenueVerifyDesk status={status} symbol="BTC-USDC" />);
    const shown = text(html);
    expect(html).toContain('data-access="verify"');
    expect(html.match(/aria-label="Price"/g)).toHaveLength(2);
    expect(html.match(/aria-label="Amount"/g)).toHaveLength(2);
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*aria-describedby="dk-reason-buy"[^>]*>|<button[^>]*aria-describedby="dk-reason-buy"[^>]*disabled/,
    );
    expect(shown).toContain('Buy BTC');
    expect(shown).toContain('Sell BTC');
    expect(html.match(/id="dk-reason-(buy|sell)"/g)).toHaveLength(2);
    expect(shown).toContain('Verify your identity first');
    expect(shown).toContain('Verify now');
    expect(shown).toContain('maker not known, taker not known');
    expect(shown).not.toMatch(/\d+(\.\d+)? bps/);
    expect(html).toMatch(/<section[^>]*aria-label="Your venue account"[^>]*data-access="verify"/);
    expect(shown).toContain('Verify for trading to see the venue’s figures');
    expect(html).not.toContain('data-cell="free"');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Deposit<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Withdraw<\/button>/);
  });

  it('held by the checks (J-cex-spot-01 #2 and #3): each order button off with "under review", never the way to Verify or why', () => {
    access.now = 'review';
    try {
      const status = { available: true, venue: { id: 'test-venue', displayName: 'TEST venue' }, test: true, builder: null } as VenueUp;
      const html = renderToStaticMarkup(<VenueVerifyDesk status={status} symbol="BTC-USDC" />);
      const shown = text(html);
      expect(html).toContain('data-testid="if-desk" data-market="BTC-USDC" data-venue="on" data-access="review"');
      expect(html).toMatch(
        /<button[^>]*disabled[^>]*aria-describedby="dk-reason-buy"[^>]*>|<button[^>]*aria-describedby="dk-reason-buy"[^>]*disabled/,
      );
      expect(shown.match(/Your account is under review/g)).toHaveLength(2);
      expect(shown).toContain('Orders wait until the review is done. Nothing was sent.');
      expect(shown).not.toContain('Verify your identity first');
      expect(shown).not.toContain('Verify now');
      expect(html).not.toContain('href="/verification"');
      expect(shown).not.toMatch(/screen|sanction|watch ?list/i);
      expect(html).toMatch(/<section[^>]*aria-label="Your venue account"[^>]*data-access="review"/);
      expect(shown).toContain('open once the review is done');
    } finally {
      access.now = 'loading';
    }
  });
});

describe('an order the desk placed that filled (J-cex-spot-01 #8)', () => {
  const order = (id: string, status: string, filled: string, locked: string): VenueOrder => ({
    venueOrderId: `v-${id}`,
    venueClientOrderId: id,
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    timeInForce: 'GTC',
    price: '60000',
    amount: '0.001',
    filled,
    remaining: status === 'filled' ? '0' : '0.001',
    averagePrice: null,
    status,
    locked,
    lockedAsset: 'USDC',
    reduceOnly: false,
  });

  const rowsOf = (html: string) =>
    [...html.matchAll(/<tr[^>]*data-client-order-id="(0x\w+)"[^>]*>(.*?)<\/tr>/g)].map((m) => ({ id: m[1], body: m[2]! }));
  const open = (value: VenueOrder[]) => ({ value, asOf: '2026-11-12T00:00:00.000Z' }) as AsOf<VenueOrder[]>;

  it('is listed as a finished order, Filled, with nothing to cancel; a cancelled one keeps Cancel again', () => {
    const html = renderToStaticMarkup(
      <OrdersTable
        orders={null}
        test
        onCancel={() => undefined}
        finished={[order('0xdone', 'filled', '0.001', '0'), order('0xgone', 'canceled', '0', '0')]}
      />,
    );
    expect(html).toContain('data-testid="venue-finished-orders"');
    const rows = rowsOf(html);
    expect(rows.map((r) => r.id)).toEqual(['0xdone', '0xgone']);
    expect(rows[0]!.body).toMatch(/data-cell="status"[^>]*><bdi>Filled<\/bdi>/);
    expect(rows[0]!.body).not.toContain('<button');
    expect(rows[1]!.body).toContain('Cancel again');
  });

  it('only finished spot orders are kept, each once: no working order and no perpetual one (#13538)', () => {
    const markets = [
      { symbol: 'BTC-USDC', kind: 'spot' },
      { symbol: 'BTC-PERP', kind: 'perpetual' },
    ] as VenueMarket[];
    const read = [
      order('0xgone', 'canceled', '0', '0'),
      order('0xdone', 'filled', '0.001', '0'),
      order('0xdone', 'filled', '0.001', '0'),
      order('0xpart', 'partially_filled', '0.0005', '30'),
      { ...order('0xperp', 'filled', '0.001', '0'), symbol: 'BTC-PERP' },
    ];
    expect(finishedSpotOrders(read, markets).map((o) => o.venueClientOrderId)).toEqual(['0xgone', '0xdone']);
  });

  it('Open orders names an open perpetual order as one (#13538)', () => {
    const html = renderToStaticMarkup(
      <OrdersTable
        orders={open([order('0xspot', 'open', '0', '60'), { ...order('0xperp', 'open', '0', '60'), symbol: 'BTC-PERP' }])}
        test
        onCancel={() => undefined}
        isPerpetual={(symbol) => symbol === 'BTC-PERP'}
      />,
    );
    expect(rowsOf(html).map((r) => r.body.includes('Perpetual'))).toEqual([false, true]);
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
