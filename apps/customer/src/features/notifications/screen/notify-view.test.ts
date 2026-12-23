import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../app/beta-volt';
import betaScreens from '../../../app/beta-screens.json';
import { rooms } from '../../../app/navigation';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { kindIcon } from './kind-icon';
import { inboxKey } from './use-notifications';
import { offersAllow } from './DrawnPrefs';
import { describe as describeNotification, linkFor, type NotifyMarket } from './notify-view';

const BTC_ID = '0f7bf12e-3e49-4ad6-920f-25dc5c39e860';
const markets = new Map<string, NotifyMarket>([[BTC_ID, { id: BTC_ID, base: 'BTC', quote: 'USDT' }]]);
const copy = notifyCopy;

afterEach(() => void vi.unstubAllGlobals());

const base: Notification = {
  id: '971d3bb5-edb2-40a1-b653-4741f2277d5b',
  userId: 'u',
  kind: 'trade.fill',
  titleKey: 'notify.trade.fill.title',
  bodyKey: 'notify.trade.fill.body',
  title: 'Order filled',
  body: `buy 0.00015 on ${BTC_ID} at 64733.35.`,
  params: { qty: '0.00015', side: 'buy', price: '64733.35', fillId: 'f', orderId: 'o', marketId: BTC_ID },
  href: '/trade/orders/o',
  severity: 'info',
  readAt: null,
  createdAt: '2026-10-13T19:49:41.524Z',
};

describe('describe', () => {
  it('writes a fill from its params, with the coin and the price in its quote coin, never the market id', () => {
    const text = describeNotification(base, markets, copy, 'device');
    expect(text.title).toBe('Order filled');
    expect(text.body).toBe('Bought 0.00015 BTC at 64,733.35 USDT');
    expect(text.icon).toBe('fill');
    expect(JSON.stringify(text)).not.toContain(BTC_ID);
  });

  it('says a sell as a sell, and falls back to a plain line while the market name is unknown', () => {
    expect(describeNotification({ ...base, params: { ...base.params, side: 'sell' } }, markets, copy, 'device').body).toBe(
      'Sold 0.00015 BTC at 64,733.35 USDT',
    );
    expect(describeNotification(base, new Map(), copy, 'device').body).toBe('Your buy order was filled.');
  });

  it('describes a cancelled limit order with its price, and says so only when part of it filled', () => {
    const cancelled: Notification = {
      ...base,
      kind: 'trade.order.terminal',
      title: 'Order cancelled',
      params: {
        status: 'cancelled',
        side: 'buy',
        type: 'limit',
        qty: '0.00017',
        price: '30000',
        filledQty: '0',
        marketId: BTC_ID,
        orderId: 'o',
      },
    };
    const text = describeNotification(cancelled, markets, copy, 'device');
    expect(text.title).toBe('Order cancelled');
    expect(text.body).toBe('Buy 0.00017 BTC at 30,000 USDT');
    expect(
      describeNotification(
        { ...cancelled, params: { ...cancelled.params, filledQty: '0.00005', status: 'expired' } },
        markets,
        copy,
        'device',
      ),
    ).toMatchObject({
      title: 'Order expired',
      body: 'Buy 0.00017 BTC at 30,000 USDT · 0.00005 filled',
    });
  });

  it('keeps a quote asset that is not a dollar coin as a unit after the price', () => {
    const eth = new Map([[BTC_ID, { id: BTC_ID, base: 'ETH', quote: 'BTC' }]]);
    expect(describeNotification(base, eth, copy, 'device').body).toBe('Bought 0.00015 ETH at 64,733.35 BTC');
  });

  it("says when a price alert fired in the viewer's own zone, not in UTC (#13366)", () => {
    const fired: Notification = {
      ...base,
      kind: 'alert.price.crossed',
      title: 'Price alert',
      body: 'BTC-PERP crossed above 53576 (mark 53590) at 2026-12-04 15:49:56 UTC.',
      params: { firedAt: '2026-12-04 15:49:56 UTC' },
    };
    expect(describeNotification(fired, markets, copy, 'UTC+8').body).toMatch(
      /^BTC-PERP crossed above 53576 \(mark 53590\) at 4 Dec( 2026)?, 23:49 UTC\+8\.$/,
    );
  });

  it('uses a clean service sentence for other kinds, but never a catalogue key or an id', () => {
    const other: Notification = { ...base, kind: 'something.new', title: 'Welcome aboard', body: 'Thanks for joining.' };
    expect(describeNotification(other, markets, copy, 'device')).toMatchObject({
      title: 'Welcome aboard',
      body: 'Thanks for joining.',
      icon: 'bell',
    });
    const raw: Notification = { ...other, title: 'notify.something.new.title', body: `Thing ${BTC_ID}` };
    expect(describeNotification(raw, markets, copy, 'device')).toMatchObject({ title: 'Account update', body: '' });
  });
});

describe('linkFor', () => {
  it('opens a fill in Activity Trades and an ended order in Activity Orders', () => {
    expect(linkFor(base)).toBe('/money/activity?tab=trades&fill=f');
    expect(linkFor({ kind: 'trade.order.terminal', href: '/trade/orders/o' })).toBe('/money/activity?tab=orders');
  });
  it('opens a fill on its own trade, filtered to its coin when the market is known; an ended order gets no coin filter (Orders has none)', () => {
    expect(linkFor(base, markets)).toBe('/money/activity?tab=trades&asset=BTC&fill=f');
    expect(linkFor({ ...base, params: { ...base.params, fillId: 'a b' } })).toBe('/money/activity?tab=trades&fill=a%20b');
    expect(linkFor({ ...base, kind: 'trade.order.terminal', params: { marketId: BTC_ID } }, markets)).toBe('/money/activity?tab=orders');
    expect(linkFor({ ...base, params: { marketId: 'unknown' } }, markets)).toBe('/money/activity?tab=trades');
  });
  it('opens a live room for every target svc-notify emits', () => {
    const emitted: Array<[string, string]> = [
      ['/trade/orders/o1', '/trade/orders/o1'],
      ['/trade/futures', '/trade/futures'],
      ['/p2p/orders/t1', '/p2p/orders/t1'],
      ['/uc/ad', '/uc/ad'],
      ['/verification', '/verification'],
      ['/uc/safe', '/uc/safe'],
      ['/uc/account', '/uc/account'],
      ['/token', '/token'],
      ['/money/activity?tab=transfers', '/money/activity?tab=transfers'],
      ['/bank/transfers', '/bank/transfers'],
      ['/support', '/support'],
      ['/wallet/venue', '/wallet/venue'],
      ['/bank/loans/l1', '/bank/loans/detail?loan=l1'],
      ['/agents/sessions/s1', '/agents'],
      [`/trade/${BTC_ID}`, '/trade/spot/BTC-USDT'],
      [`/markets/${BTC_ID}`, '/trade/spot/BTC-USDT'],
    ];
    for (const [href, room] of emitted) expect(linkFor({ kind: 'x', href }, markets), href).toBe(room);
    expect(linkFor({ kind: 'x', href: '/markets/00000000-0000-4000-8000-000000000000' }, markets)).toBe('/trade');
    expect(linkFor({ kind: 'x', href: `/trade/${BTC_ID}` })).toBe('/trade');
    expect(linkFor({ kind: 'x', href: `/markets/${BTC_ID.toUpperCase()}` }, markets)).toBe('/trade/spot/BTC-USDT');
    expect(linkFor({ kind: 'x', href: '/bank/loans/detail' })).toBe('/bank/loans/detail');
    expect(linkFor({ kind: 'x', href: '/bank/loans/detail?loan=l1' })).toBe('/bank/loans/detail?loan=l1');
    const lower = new Map([[BTC_ID, { id: BTC_ID, base: 'btc', quote: 'usdt' }]]);
    expect(linkFor({ kind: 'x', href: `/markets/${BTC_ID}` }, lower)).toBe('/trade/spot/BTC-USDT');
  });
  it('opens a live room for a stored old-style link', () => {
    expect(linkFor({ kind: 'p2p.escrow.locked', href: '/p2p/trades/t1' })).toBe('/p2p/orders/t1');
    expect(linkFor({ kind: 'x', href: '/settings/verification' })).toBe('/verification');
    expect(linkFor({ kind: 'alert.price.crossed', href: '/markets/BTC-PERP' })).toBe('/trade/perps?symbol=BTC-PERP');
    expect(linkFor({ kind: 'x', href: '/profile/rank' })).toBe('/uc/account');
    expect(linkFor({ kind: 'x', href: '/token/stakes/s1' })).toBe('/token');
    expect(linkFor({ kind: 'x', href: '/p2p/trades/a%20b' })).toBe('/p2p/orders/a%20b');
    expect(linkFor({ kind: 'x', href: '/trade/futures/positions/p1' })).toBe('/trade/futures');
  });
  it('gives no link on the beta to a room that left the app, as it did while the room was only hidden', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    for (const href of ['/pay/request/r1', '/pay/payments/p1', '/pay/payouts/s1', '/uc/recharge?asset=BTC&network=btc'])
      expect(linkFor({ kind: 'x', href }), href).toBeNull();
  });
  it('gives no link to an unknown or outside address', () => {
    expect(linkFor({ kind: 'x', href: null })).toBeNull();
    expect(linkFor({ kind: 'x', href: '//evil.example/path' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/trades/a\\b' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/nowhere/at/all' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/markets/not-a-market' }, markets)).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/trades/..' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/orders/%2E%2E' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/uc/./safe' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/money/activity?tab=transfers&q=a/..' })).toBe('/money/activity?tab=transfers&q=a/..');
  });
});

describe('the row mark and the deposit words', () => {
  // Catches: every inbox row drawn with the bell; the drawing gives each kind its own mark.
  it('gives each kind its own mark, the bell only for a kind with none', () => {
    expect(kindIcon('trade.venue.deposit')).toBe('deposit');
    expect(kindIcon('identity.security.new_device')).toBe('shield');
    expect(kindIcon('identity.security.password_changed')).toBe('lock');
    expect(kindIcon('identity.kyc.approved')).toBe('shield');
    expect(kindIcon('pay.transfer_received')).toBe('receive');
    expect(kindIcon('wallet.received')).toBe('receive');
    expect(kindIcon('trade.fill')).toBe('trade');
    expect(kindIcon('alert.price.crossed')).toBe('pulse');
    expect(kindIcon('something.new')).toBe('bell');
  });

  // Catches: a stop that fired on the venue read as "Your sell order was filled.", with no market, size, price or result; the params are untyped text.
  it('says which stop fired on the venue, how much, at what price, what it made or cost, and what is still open', () => {
    const fired = {
      ...base,
      params: {
        symbol: 'BTC-PERP',
        marketId: 'BTC-PERP',
        side: 'sell',
        price: '45109',
        qty: '0.001',
        exit: 'stop_loss',
        trigger: '45115',
        result: '-0.41',
        fee: '0.02',
        asset: 'USDC',
        stillOpen: '0',
      },
    };
    const said = (params: object) => describeNotification({ ...fired, params: { ...fired.params, ...params } }, markets, copy, 'device');
    expect(said({})).toMatchObject({
      title: 'Stop loss filled',
      body: 'Sold 0.001 BTC-PERP at 45,109. Result −0.41 USDC, fees 0.02 USDC. Position closed.',
    });
    expect(said({ exit: 'take_profit', result: '3', stillOpen: '0.002' })).toMatchObject({
      title: 'Take profit filled',
      body: 'Sold 0.001 BTC-PERP at 45,109. Result +3 USDC, fees 0.02 USDC. 0.002 still open.',
    });
    expect(said({ exit: undefined, stillOpen: undefined })).toMatchObject({ title: 'Order filled', body: 'Sold 0.001 BTC-PERP at 45,109' });
  });

  // Catches: a deposit row showing the raw decimal or a made-up figure; the server sends the amount as a plain string.
  it('says a deposit to the trading account with its amount, and nothing made up when the amount is unreadable', () => {
    const deposit = { ...base, kind: 'trade.venue.deposit', params: { amount: '2000', asset: 'USDC', venueId: 'hyperliquid' } };
    expect(describeNotification(deposit, markets, copy, 'device')).toMatchObject({
      title: 'Deposit credited',
      body: '2,000 USDC to your trading account',
    });
    expect(describeNotification({ ...deposit, params: { amount: 'lots', asset: 'USDC' } }, markets, copy, 'device').body).toBe('');
  });
});

describe('the inbox read', () => {
  // Catches: the inbox falling back to grey rows each time the sign-in token is renewed: a renewed token makes a new API
  // client for the same person, and a read keyed by that client starts again from nothing.
  it('is keyed by the person and the page, never by the API client', () => {
    const read = { userId: 'person-1', limit: 20, unreadOnly: false, enabled: true, cycle: 0 };
    expect(inboxKey(read)).toBe(inboxKey({ ...read }));
    expect(inboxKey(read)).not.toBe(inboxKey({ ...read, userId: 'person-2' }));
    expect(inboxKey(read)).not.toBe(inboxKey({ ...read, unreadOnly: true }));
    expect(inboxKey(read)).not.toBe(inboxKey({ ...read, cycle: 1 }));
  });
});

describe('the device key', () => {
  // Catches: "Allow notifications on this device" vanishing from Ways we reach you once the browser has said no or has no
  // push, so the room no longer matches its drawing and the person never learns how to turn it on.
  it('is offered until this device allows notifications', () => {
    const press = () => undefined;
    expect(offersAllow({ permission: 'default', step: 'idle', press })).toBe(true);
    expect(offersAllow({ permission: 'denied', step: 'idle', press })).toBe(true);
    expect(offersAllow({ permission: 'unsupported', step: 'idle', press })).toBe(true);
    expect(offersAllow({ permission: 'granted', step: 'idle', press })).toBe(false);
    expect(offersAllow({ permission: 'granted', step: 'codeSent', press })).toBe(true);
  });
});
