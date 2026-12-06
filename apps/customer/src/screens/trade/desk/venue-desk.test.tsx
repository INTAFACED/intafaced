import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// The venue header's email notice reads the session; a static render runs no effect, so identity is never asked.
vi.mock('../../../features/session', async (actual) => ({
  ...(await actual<typeof import('../../../features/session')>()),
  useSession: () => ({ api: {}, userId: 'u1' }),
}));
// The trading access identity's kyc.status gives; a static render reads none, so each test sets the one it draws.
const access = vi.hoisted(() => ({ now: 'loading' as 'loading' | 'unread' | 'verified' | 'verify' | 'review' }));
vi.mock('./venue-access', async (actual) => ({
  ...(await actual<typeof import('./venue-access')>()),
  useTradeAccess: () => access.now,
}));
import { OrdersTable } from '../../../features/trade/venue/VenueKit';
import { builderApproved, requiredBuilderFeeBps } from '../../../features/trade/venue/VenueReview';
import type { AsOf, OrderIntent, VenueMarket, VenueOrder, VenuePreview, VenueUp } from '../../../features/trade/venue-api';
import { finishedSpotOrders } from './venue-order-reads';
import { VenueReviewRows } from './VenueReviewRows';
import { VenueVerifyDesk } from './VenueVerifyDesk';
import { WithdrawalLine } from './VenueAccountPanel';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import {
  deskTif,
  gtdClientId,
  venueTifOf,
  HeldDraft,
  amountForValue,
  depositPlaces,
  depositTransfer,
  listedPlaces,
  offeredTif,
  tagProblem,
  ownClientIdProblem,
  valueOf,
  venueSelfTrade,
  intentOf,
  lockShortfall,
  pendingOrders,
  previewMoved,
  refusedAtHeldWorst,
  shortAddress,
  slippageLimit,
  ticketProblem,
  withdrawStep,
  type TicketFields,
} from './venue-desk';

// J-cex-spot-01 on the venue spot desk: the preview asked as the order is typed, the review's lines, the client id held
// for retry, no builder-fee approval on a known zero, the deposit's own transfer, and the step-up before the wallet.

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
  // TEST: the venue publishes each rule a spot order is checked against (J-cex-spot-04).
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
  it('a typed limit is the preview body the door takes: place_order, GTC, its price, amount and the held key', () => {
    const key = new HeldDraft(OWNER, MARKET.symbol, () => 1).keyFor(limitBuy);
    expect(intentOf(limitBuy, MARKET, null, key, true)).toEqual({
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: '0.1',
      price: '60000.1',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    });
  });

  it('asks nothing until the order is whole and on the market’s steps', () => {
    expect(ticketProblem({ ...limitBuy, amount: '' }, MARKET, null)).toBe('amount');
    expect(ticketProblem({ ...limitBuy, price: '' }, MARKET, null)).toBe('price');
    expect(ticketProblem({ ...limitBuy, amount: '0.000001' }, MARKET, null)).toBe('amount_step');
    expect(ticketProblem({ ...limitBuy, price: '60000.15' }, MARKET, null)).toBe('price_step');
    expect(intentOf({ ...limitBuy, amount: '' }, MARKET, null, 'order:x:y:z', true)).toBeNull();
    expect(ticketProblem(limitBuy, MARKET, null)).toBeNull();
  });

  it('a market order is IOC at its worst price, and with no book on its side there is no order', () => {
    const market: TicketFields = { side: 'buy', type: 'market', price: '', amount: '0.001' };
    expect(ticketProblem(market, MARKET, null)).toBe('no_book');
    // With the owner's price protection blank, a market order is refused, never bounded by a figure the desk made up.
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
    // 6 significant figures (60600.2) is a price the venue refuses: 5 at most, a buy's cap down, a sell's up.
    expect(slippageLimit('buy', best, '100', '0.1')).toBe('60600'); // 60600.101
    expect(slippageLimit('sell', best, '100', '0.1')).toBe('59400'); // 59399.901
    expect(slippageLimit('buy', best, '50', '0.1')).toBe('60300'); // 60300.1005
    expect(slippageLimit('buy', { ...best, ask: '1.23456' }, '100', '0.0001')).toBe('1.2469'); // 1.2469056 down
  });
  it('the limit is a price the venue takes: at most 5 significant figures, rounded toward the market', () => {
    // BTC-PERP, tick 0.1: 62432 × 1.005 = 62744.16, which the venue refuses at 6 figures; a buy's cap rounds down.
    const btc = { symbol: 'BTC-PERP', bid: '62423', ask: '62432' };
    expect(slippageLimit('buy', btc, '50', '0.1')).toBe('62744');
    // 62423 × 0.995 = 62110.885; a sell's floor rounds up, so neither goes past the protection the review shows.
    expect(slippageLimit('sell', btc, '50', '0.1')).toBe('62111');
  });
  it('no price on the side the order meets is no limit', () => {
    expect(slippageLimit('buy', { ...best, ask: null }, '100', '0.1')).toBeNull();
    expect(slippageLimit('sell', null, '100', '0.1')).toBeNull();
  });
});

describe('the client id held for retry', () => {
  it('the same order reviewed again keeps its key; a changed order or a definite answer gets a new one', () => {
    let now = 1_000;
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => now++);
    const first = draft.keyFor(limitBuy);
    expect(first).toMatch(/^order:0x1234567890abcdef1234567890abcdef1234abcd:btc-usdc:\S+$/);
    expect(draft.keyFor({ ...limitBuy })).toBe(first);
    // "0.10" is the same order as "0.1".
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
    // Another price under the same id is the same key: the desk never mints its way past the door's conflict.
    expect(draft.hold({ ...limitBuy, price: '60000.2' }, null, 'my-bot-7').key).toBe(first);
    draft.settle(first);
    expect(draft.hold(limitBuy, null, ' my-bot-7 ').key).toBe(first);
    // Blank is the desk's own minted id, never the own one.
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
    // The book moved twice; the key, and so the whole intent, is the one first sent.
    expect(intentAt('60700.3')).toEqual(intentOf(market, MARKET, '60600.2', first.key, true));
    expect(intentAt('60500.1')).toMatchObject({ clientOrderKey: first.key, price: '60600.2' });
  });

  it('a changed amount, side or type mints a new key, held at the worst price of that moment', () => {
    let now = 3_000;
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => now++);
    const market: TicketFields = { side: 'buy', type: 'market', price: '', amount: '0.001' };
    const first = draft.hold(market, '60600.2');
    const bigger = draft.hold({ ...market, amount: '0.002' }, '60700.3');
    expect(bigger.key).not.toBe(first.key);
    expect(bigger.worst).toBe('60700.3');
    const sell = draft.hold({ ...market, amount: '0.002', side: 'sell' }, '59399.9');
    expect(sell.key).not.toBe(bigger.key);
    expect(sell.worst).toBe('59399.9');
    const limit = draft.hold({ ...market, amount: '0.002', side: 'sell', type: 'limit', price: '60000' }, null);
    expect(limit.key).not.toBe(sell.key);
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
    // The key carries the wallet address: held on the line for the order it sends, never drawn.
    expect(html).toContain('data-order-key="order:0xowner:btc-usdc:abc1"');
    expect(shown).not.toContain('order:0xowner');
    expect(shown).toContain('Sent once Held under one order id: a retry can’t place it twice');
    expect(shown).toMatch(/As of \S+ \S+ 2026, \d{1,2}:\d{2}/);
    expect(shown).toContain('TEST');
  });

  it('asks no builder-fee approval on a known zero, even with the fee published and nothing approved', () => {
    const html = renderToStaticMarkup(
      <VenueReviewRows
        intent={intent}
        preview={preview()}
        status={{ builder: { address: '0x00000000000000000000000000000000000000bb', feeBps: '2' }, test: true }}
        approved={false}
      />,
    );
    expect(text(html)).not.toMatch(/approv/i);
  });

  it('a sell that carries our fee shows it, and says the approval is not signed', () => {
    const html = renderToStaticMarkup(
      <VenueReviewRows
        intent={{ ...intent, side: 'sell' }}
        preview={preview({ builderFee: { known: true, value: { asset: 'USDC', amount: '1.2' } } })}
        status={{ builder: { address: '0x00000000000000000000000000000000000000bb', feeBps: '2' }, test: true }}
        approved={false}
      />,
    );
    expect(text(html)).toMatch(/Our builder fee 1\.2 USDC · Not signed/);
  });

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
    // Approved 2 bps under v1: not enough for v2's 3 bps, even though boot status is 0.5 bps.
    expect(builderApproved(accountWith('2'), status, requiredBuilderFeeBps(status, v2Preview.value))).toBe(false);
    expect(builderApproved(accountWith('3'), status, requiredBuilderFeeBps(status, v2Preview.value))).toBe(true);
    const html = renderToStaticMarkup(
      <VenueReviewRows intent={{ ...intent, side: 'sell' }} preview={v2Preview} status={status} approved={false} />,
    );
    expect(text(html)).toContain('3 bps');
    expect(text(html)).not.toContain('0.5 bps');
  });
});

describe('J-cex-spot-03: market by spend, every time in force, self-trade, tag and unit', () => {
  it('a spend sizes the most whole lots whose cost at the worst price stays within it', () => {
    // 100 / 60300.2 = 0.0016583… → 0.00165 at a 0.00001 lot; 0.00166 × 60300.2 would pass 100.
    expect(amountForValue('100', '60300.2', '0.00001')).toBe('0.00165');
    expect(amountForValue('100', '60300.2', '0.0001')).toBe('0.0016');
    expect(amountForValue('1', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('100', null, '0.0001')).toBeNull();
    expect(valueOf('0.001', '30000')).toBe('30');
  });

  it('a limit carries the picked time in force; a market order stays IOC', () => {
    const key = new HeldDraft(OWNER, MARKET.symbol, () => 1).keyFor(limitBuy);
    expect(intentOf({ ...limitBuy, tif: 'IOC' }, MARKET, null, key, true)?.timeInForce).toBe('IOC');
    expect(intentOf({ ...limitBuy, tif: 'ALO' }, MARKET, null, key, true)?.timeInForce).toBe('ALO');
    expect(intentOf({ ...limitBuy, type: 'market', tif: 'ALO' }, MARKET, '60300.2', key, true)?.timeInForce).toBe('IOC');
  });

  it('a changed time in force is a new order with a new key', () => {
    const draft = new HeldDraft(OWNER, MARKET.symbol, () => 1);
    const gtc = draft.keyFor(limitBuy);
    expect(draft.keyFor({ ...limitBuy, tif: 'IOC' })).not.toBe(gtc);
  });

  it('only what the venue offers can be picked: FOK and GTD are not offered by the TEST venue', () => {
    expect(offeredTif(MARKET, 'GTC')).toBe('GTC');
    expect(offeredTif(MARKET, 'ALO')).toBe('ALO');
    expect(offeredTif(MARKET, 'FOK')).toBeNull();
    expect(offeredTif(MARKET, 'GTD')).toBeNull();
  });

  it('good till date the venue lacks is run by our engine: it rests good till cancelled; fill-or-kill stays not offered', () => {
    expect(deskTif(MARKET, 'GTD')).toBe('GTD');
    expect(deskTif(MARKET, 'FOK')).toBeNull();
    expect(deskTif(MARKET, 'ALO')).toBe('ALO');
    expect(venueTifOf('GTD')).toBe('GTC');
    expect(venueTifOf('IOC')).toBe('IOC');
    const id = gtdClientId('order:0xabc:BTC-USDC:1763640000000:3');
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(gtdClientId('order:0xabc:BTC-USDC:1763640000000:3')).toBe(id);
    expect(gtdClientId('order:0xabc:BTC-USDC:1763640000000:4')).not.toBe(id);
  });

  it('the self-trade rule is the venue’s own, or none where it publishes none', () => {
    expect(venueSelfTrade({ selfTrade: { known: true, value: 'cancel_resting' } })).toBe('cancel_resting');
    expect(venueSelfTrade({ selfTrade: { known: false } })).toBeNull();
    expect(venueSelfTrade({})).toBeNull();
  });

  it('a tag is optional, up to 32 plain characters', () => {
    expect(tagProblem('')).toBe(false);
    expect(tagProblem('desk-run_1.a')).toBe(false);
    expect(tagProblem('x'.repeat(33))).toBe(true);
    expect(tagProblem('<b>')).toBe(true);
  });

  it('the review shows a market order’s price protection in words, the venue’s self-trade rule and the tag', () => {
    const market = intentOf({ ...limitBuy, type: 'market' }, MARKET, '60300.2', 'order:0xowner:btc-usdc:abc2', true)!;
    const html = renderToStaticMarkup(
      <VenueReviewRows
        intent={market}
        preview={preview()}
        status={{ builder: null, test: true }}
        approved={null}
        protectionBps="50"
        selfTrade="cancel_resting"
        tag="desk-1"
      />,
    );
    const shown = text(html);
    expect(shown).toContain('Price protection You won’t pay more than 60,300.2 USDC per BTC (50 bps above the best ask)');
    expect(shown).toContain('If it meets my own order Cancel my resting order');
    expect(shown).toContain('Tag desk-1');
    const sell = renderToStaticMarkup(
      <VenueReviewRows
        intent={{ ...market, side: 'sell' }}
        preview={preview()}
        status={{ builder: null, test: true }}
        approved={null}
        protectionBps="50"
      />,
    );
    expect(text(sell)).toContain('You won’t sell for less than 60,300.2 USDC per BTC (50 bps below the best bid)');
    expect(text(sell)).toContain('If it meets my own order not published by this venue');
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
  it('refuses an amount past the token’s decimals, or none', () => {
    expect(depositTransfer(route, '1.0000001', 6)).toBeNull();
    expect(depositTransfer(route, '0', 6)).toBeNull();
    expect(depositTransfer(route, 'ten', 6)).toBeNull();
  });
  it('refuses an amount past the asset list’s precision, even within the token’s decimals (J-wallet-01 #5)', () => {
    expect(depositTransfer(route, '1.001', 2)).toBeNull();
    expect(depositTransfer(route, '1.01', 2)?.units).toBe(1_010_000n);
    // A list precision finer than the token's: the token's decimals still bound it.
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

describe('a withdrawal confirms it’s you before the wallet is asked', () => {
  it('the press asks for the step-up first; only an approval reaches the signing step', () => {
    expect(withdrawStep('10', null, 6)).toEqual({ step: 'step_up' });
    expect(withdrawStep('10', { id: 'approval-1' }, 6)).toEqual({ step: 'sign', stepUpApprovalId: 'approval-1' });
    expect(withdrawStep('', null, 6)).toEqual({ step: 'refuse', why: 'amount' });
    // Finer than the list's precision for the asset: refused before the step-up (J-wallet-01 #5).
    expect(withdrawStep('10.0000001', null, 6)).toEqual({ step: 'refuse', why: 'amount' });
  });
  it('names the destination by its short address, and tracks the venue’s withdrawal by its nonce with its fee or not known', () => {
    expect(shortAddress(OWNER)).toBe('0x1234…abcd');
    const pending = renderToStaticMarkup(
      <WithdrawalLine
        withdrawal={{
          nonce: '1731',
          asset: 'USDC',
          amount: '10',
          destination: OWNER,
          status: 'pending',
          fee: { known: false },
          networkFee: { known: false },
        }}
        asOf="2026-11-09T10:00:00.000Z"
      />,
    );
    expect(pending).toContain('data-nonce="1731"');
    expect(text(pending)).toContain('Pending on the venue');
    expect(text(pending)).toContain('Venue withdrawal fee not known');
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
    // The venue's fees were not read: they read Not known, never a figure.
    expect(shown).toContain('maker not known, taker not known');
    expect(shown).not.toMatch(/\d+(\.\d+)? bps/);
    // The venue account panel is there, so a closed Buy is the refusal and never a missing wallet: the wallet row, no
    // venue figure, and Deposit and Withdraw off.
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

// J-cex-spot-02 on the venue spot desk: a lock the venue account can't cover is refused before Confirm, a preview that
// moved between Review and Confirm is asked again, and an order with no definite answer is kept across a reload.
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
    // No balance row for the locked asset is nothing free.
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
      // A new page (a reload) reads the same list.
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

  it('a market that publishes no cap keeps its tick alone', () => {
    expect(ticketProblem(limitBuy, MARKET, null)).toBeNull();
  });
});
