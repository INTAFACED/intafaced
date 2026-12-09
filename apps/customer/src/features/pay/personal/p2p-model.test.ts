import { describe, expect, it } from 'vitest';
import type { Trade } from '../schemas';
import { exceedsAvailable, makerSummary, escrowView, placedNotice } from './p2p-model';

const BUYER = 'b0000000-0000-4000-8000-000000000001';
const SELLER = 's0000000-0000-4000-8000-000000000002';
const trade = (over: Partial<Trade> = {}): Trade => ({
  id: 't1',
  offerId: 'o1',
  sellerId: SELLER,
  buyerId: BUYER,
  asset: 'USDT',
  amount: '100',
  fiatCurrency: 'EUR',
  fiatAmount: '92',
  price: '0.92',
  method: 'sepa',
  status: 'escrowed',
  resolution: null,
  deadlineAt: null,
  createdAt: '2026-10-17T00:00:00Z',
  escrowedAt: '2026-10-17T00:01:00Z',
  resolvedAt: null,
  settledAt: null,
  sharedFrom: false,
  releaseWindowSeconds: null,
  escrowKind: 'ledger',
  contract: null,
  ...over,
});

describe('escrowView', () => {
  const states = (view: ReturnType<typeof escrowView>) => view.steps.map((s) => s.state).join(',');
  it('payment sent: the seller verifies and releases', () => {
    const seller = escrowView(trade({ status: 'fiat_sent' }), SELLER);
    expect(states(seller)).toBe('done,done,done,current');
    expect(seller.waitingOn).toBe('you');
    // Once the buyer has marked paid the seller cannot cancel (svc-p2p refuses it); release or dispute only.
    expect(seller.actions).toEqual(['release', 'dispute']);
    const buyer = escrowView(trade({ status: 'fiat_sent' }), BUYER);
    expect(buyer.waitingOn).toBe('counterparty');
    expect(buyer.actions).toEqual(['dispute']);
  });
});

describe('who is on the other side', () => {
  it('summarises a maker only from the returned record', () => {
    expect(makerSummary({ tradesTotal: 0, completed: 0, cancelled: 0, completionRate: 0, avgReleaseSecs: 0 })).toEqual({ kind: 'new' });
    expect(makerSummary({ tradesTotal: 10, completed: 9, cancelled: 1, completionRate: 0.9, avgReleaseSecs: 120 })).toEqual({
      kind: 'record',
      orders: 10,
      completionRate: 0.9,
      releaseSecs: 120,
    });
    // Orders but none completed: there is no release time to average, so none is shown.
    expect(makerSummary({ tradesTotal: 3, completed: 0, cancelled: 3, completionRate: 0, avgReleaseSecs: 0 })).toMatchObject({
      releaseSecs: null,
    });
  });
});

describe('exceedsAvailable', () => {
  it('compares exact decimals and only judges a complete quantity', () => {
    expect(exceedsAvailable('530.152143', '530.152142')).toBe(true);
    expect(exceedsAvailable('530.152142', '530.152142')).toBe(false);
    expect(exceedsAvailable('12.5', '530.152142')).toBe(false);
    expect(exceedsAvailable('1000000000000000000', '999999999999999999.999999999999999999')).toBe(true);
    expect(exceedsAvailable('', '5')).toBe(false);
    expect(exceedsAvailable('abc', '5')).toBe(false);
    expect(exceedsAvailable('0', '0')).toBe(false);
    expect(exceedsAvailable('1', '0')).toBe(true);
  });
});

describe('placedNotice', () => {
  const trade = { id: 'AAAA', price: '0.92', fiatAmount: '92' };
  const quote = { price: '0.92', fiatAmount: '92' };
  it('opens a new order straight away', () => {
    expect(placedNotice({ heldReference: null, trade, quote, placedNow: false })).toBe(null);
  });
  it('says an order the service already had is the earlier one', () => {
    expect(placedNotice({ heldReference: 'aaaa', trade, quote, placedNow: false })).toBe('earlier');
  });
  it('says a resend placed it under the earlier reference', () => {
    expect(placedNotice({ heldReference: 'aaaa', trade, quote, placedNow: true })).toBe('resent');
  });
  it('puts a moved price first when a resend placed it at another price', () => {
    expect(placedNotice({ heldReference: 'aaaa', trade: { ...trade, price: '0.93' }, quote, placedNow: true })).toBe('moved');
  });
});

describe('makerSummary with unfinished trades', () => {
  const base = { tradesTotal: 0, completed: 0, cancelled: 0, completionRate: 0, avgReleaseSecs: 0 };
  it('has three states: new, only open trades, and a finished record', () => {
    expect(makerSummary(base)).toEqual({ kind: 'new' });
    expect(makerSummary({ ...base, tradesTotal: 1 })).toEqual({ kind: 'unfinished', orders: 1 });
    expect(makerSummary({ ...base, tradesTotal: 2, cancelled: 2 })).toMatchObject({ kind: 'record', completionRate: 0, releaseSecs: null });
  });
});
