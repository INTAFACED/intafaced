import { describe, expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import {
  type UserVenueDescriptor,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type VenueCandle,
} from '@intafaced/venue-contracts';
import { readTradeJournal, type JournalVenue } from './trade-journal.js';
import { InMemoryTradeJournalStore } from './trade-journal-store.js';

const at = (hhmmss: string) => new Date(`2026-11-20T${hhmmss}.000Z`);

function fill(
  over: Partial<UserVenueFill> & Pick<UserVenueFill, 'fillId' | 'symbol' | 'side' | 'price' | 'amount' | 'filledAt'>,
): UserVenueFill {
  return { venueClientOrderId: null, role: 'taker', venueFee: a('0'), builderFee: a('0'), feeAsset: 'USDC', realisedPnl: null, ...over };
}

function candle(hhmm: string, low: string, high: string): VenueCandle {
  return { openAt: at(`${hhmm}:00`), openPrice: a(low), highPrice: a(high), lowPrice: a(low), closePrice: a(high), baseVolume: a('1') };
}

function trigger(
  symbol: string,
  side: 'buy' | 'sell',
  role: 'stop_loss' | 'take_profit',
  price: string,
  placedAt: Date,
  parent: string | null,
): UserVenueOrderRecord {
  return {
    placedAt,
    order: partial<UserVenueOrder>({
      venueOrderId: `${role}-${price}`,
      venueClientOrderId: null,
      symbol,
      side,
      price: a(price),
      reduceOnly: true,
      trigger: { price: a(price), source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
      parentClientOrderId: parent,
    }),
  };
}

function payment(symbol: string, side: 'long' | 'short', amount: string, periodAt: Date): UserVenueFundingPayment {
  return {
    paymentId: `fund-${symbol}-${periodAt.toISOString()}`,
    symbol,
    side,
    size: a('2'),
    markPrice: a('100'),
    rate: a('0'),
    amount: a(amount),
    asset: 'USDC',
    periodAt,
  };
}

const btcFills = [
  fill({
    fillId: 'b1',
    venueClientOrderId: 'c-entry',
    symbol: 'BTC-PERP',
    side: 'buy',
    price: a('100'),
    amount: a('1'),
    venueFee: a('0.05'),
    builderFee: a('0.01'),
    filledAt: at('10:00:30'),
  }),
  fill({
    fillId: 'b2',
    venueClientOrderId: 'c-add',
    symbol: 'BTC-PERP',
    side: 'buy',
    price: a('102'),
    amount: a('1'),
    venueFee: a('0.06'),
    filledAt: at('10:02:10'),
  }),
  fill({
    fillId: 'b3',
    venueClientOrderId: 'c-exit',
    symbol: 'BTC-PERP',
    side: 'sell',
    price: a('110'),
    amount: a('2'),
    venueFee: a('0.11'),
    realisedPnl: a('18'),
    filledAt: at('10:05:20'),
  }),
];
const btcCandles = [
  candle('09:59', '90', '120'),
  candle('10:00', '98', '100.5'),
  candle('10:01', '99.5', '101'),
  candle('10:02', '101', '103'),
  candle('10:03', '102', '106'),
  candle('10:04', '105', '109'),
  candle('10:05', '108', '110.5'),
  candle('10:06', '109', '113'),
  candle('10:07', '95', '110'),
];
const btcOrders = [
  trigger('BTC-PERP', 'sell', 'stop_loss', '96', at('10:00:30'), 'c-entry'),
  trigger('BTC-PERP', 'sell', 'take_profit', '112', at('10:00:30'), 'c-entry'),
  trigger('BTC-PERP', 'sell', 'stop_loss', '100', at('10:03:00'), null),
];
const btcFunding = [
  payment('BTC-PERP', 'long', '-0.5', at('10:04:00')),
  payment('BTC-PERP', 'long', '-9', at('09:00:00')),
  payment('ETH-PERP', 'long', '-7', at('10:04:00')),
];

const ethFills = [
  fill({
    fillId: 'e1',
    symbol: 'ETH-PERP',
    side: 'sell',
    price: a('50'),
    amount: a('3'),
    venueFee: a('0.3'),
    realisedPnl: a('5'),
    filledAt: at('10:06:00'),
  }),
  fill({
    fillId: 'e2',
    symbol: 'ETH-PERP',
    side: 'buy',
    price: a('45'),
    amount: a('2'),
    venueFee: a('0.09'),
    realisedPnl: a('10'),
    filledAt: at('10:08:00'),
  }),
  fill({ fillId: 'e3', symbol: 'ETH-PERP', side: 'buy', price: a('46'), amount: a('1'), venueFee: a('0.046'), filledAt: at('10:09:00') }),
];
const ethCandles = [candle('10:06', '49.5', '51'), candle('10:07', '44', '50'), candle('10:08', '44.5', '46'), candle('10:09', '45', '46')];

describe('trade journal: the read and its own record', () => {
  const account = { venueId: 'hl-test', owner: '0x1111111111111111111111111111111111111111', subAccount: null };
  function venue(over: Partial<JournalVenue> = {}): JournalVenue {
    const asOf = at('10:10:00');
    const venueId = 'hl-test';
    return partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: 'hl-test', displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({
        venueId,
        asOf,
        value: [
          partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' }),
          partial<UserVenueMarket>({ symbol: 'ETH-PERP', kind: 'perpetual' }),
          partial<UserVenueMarket>({ symbol: 'BTC-USDC', kind: 'spot' }),
        ],
      }),
      fills: async () => ({
        venueId,
        asOf,
        value: [
          ...btcFills,
          ...ethFills,
          fill({ fillId: 'spot', symbol: 'BTC-USDC', side: 'sell', price: a('100'), amount: a('1'), filledAt: at('10:01:00') }),
        ],
      }),
      positions: async () => ({ venueId, asOf, value: [partial<UserVenuePosition>({ symbol: 'ETH-PERP', side: 'long', size: a('1') })] }),
      orderHistory: async () => ({ venueId, asOf, value: btcOrders }),
      fundingPayments: async () => ({ venueId, asOf, value: btcFunding }),
      candles: async (symbol: string) => ({ venueId, asOf, value: symbol === 'BTC-PERP' ? btcCandles : ethCandles }),
      ...over,
    });
  }
  let clock = at('10:10:00');
  const deps = (v: JournalVenue, store = new InMemoryTradeJournalStore()) => ({
    venue: async () => v,
    account: async () => account,
    ownWallets: async () => [account],
    store,
    now: () => clock,
  });
  const input = { owner: account.owner, since: '2026-11-20T09:00:00.000Z', limit: 50 };

  it("refuses a wallet the caller's own wallet never signed for through the door, reading and keeping nothing (#11222)", async () => {
    const store = new InMemoryTradeJournalStore();
    const read: string[] = [];
    const watched = venue({
      fills: async () => {
        read.push('fills');
        return { venueId: 'hl-test', asOf: at('10:10:00'), value: btcFills };
      },
    });
    const asked: unknown[] = [];
    const theirs = {
      ...deps(watched, store),
      ownWallets: async (userId: string, venueId: string) => {
        asked.push({ userId, venueId });
        return [{ owner: '0x2222222222222222222222222222222222222222', subAccount: null }];
      },
    };
    await expect(readTradeJournal(theirs, input, 'user-1')).rejects.toMatchObject({ code: 'trade.journal_wallet_not_own' });
    expect(asked).toEqual([{ userId: 'user-1', venueId: 'hl-test' }]);
    expect(read).toEqual([]);
    expect(store.rows.size).toBe(0);
  });
});
