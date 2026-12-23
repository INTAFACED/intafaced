import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { inboxKey } from './use-notifications';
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

describe('linkFor', () => {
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
