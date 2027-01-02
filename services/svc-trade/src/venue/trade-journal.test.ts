import { describe, expect, it } from 'vitest';
import { parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { tradeJournalSchema } from '@intafaced/contracts/trade-journal-procedures';
import { partial } from '@intafaced/service-kit/testing';
import {
  VenueRefusalError,
  type UserVenueDescriptor,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type PreparedVenueAction,
  type VenueCandle,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { readTradeJournal, type JournalVenue } from './trade-journal.js';
import { InMemoryTradeJournalStore } from './trade-journal-store.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';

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
  async function answered(read: Promise<unknown>) {
    const outcome = await read.then(
      (journal) => ({ journal, refusal: null }),
      (err: unknown) => ({ journal: null, refusal: err instanceof Error ? err.message : String(err) }),
    );
    expect(outcome.refusal).toBeNull();
    return tradeJournalSchema.parse(outcome.journal);
  }

  // Catches: a stop added minutes after a trade opened counted as what it risked, so one small risk pulled the average of all trades (#21695).
  // Every figure of it is well formed, so no type or schema sees that.
  it('gives a trade no risk when its first stop came later, also one that was kept with a risk', async () => {
    const stopAt = (placedAt: Date, parent: string | null = null) =>
      venue({
        orderHistory: async () => ({
          venueId: 'hl-test',
          asOf: clock,
          value: [trigger('BTC-PERP', 'sell', 'stop_loss', '96', placedAt, parent)],
        }),
      });
    const btc = async (v: JournalVenue, store?: InMemoryTradeJournalStore) =>
      (await answered(readTradeJournal(deps(v, store), input, 'user-1'))).trades.find((t) => t.symbol === 'BTC-PERP');
    const none = {
      plannedStop: '96',
      risk: null,
      rMultiple: null,
      rMissing: 'no_stop_when_opened',
      rules: { verdict: 'no_stop', oneR: null },
    };
    const store = new InMemoryTradeJournalStore();

    // With its entry, or seconds after it: our engine covers what filled of a resting entry.
    expect(await btc(stopAt(at('10:00:30'), 'c-entry'), store)).toMatchObject({ risk: '10', rMissing: null, rules: { verdict: 'kept' } });
    expect(await btc(stopAt(at('10:00:50')))).toMatchObject({ risk: '10', rMissing: null });
    expect(await btc(stopAt(at('10:02:00')))).toMatchObject(none);
    // The same trade, kept before with a risk.
    expect(await btc(stopAt(at('10:02:00')), store)).toMatchObject(none);
  });

  // Catches: every open page asked the venue for a person's whole order history again and again without one new trade, and a tenth of what one address may
  // ask went there. What the trades say must stay the same without that read.
  it('reads the order history for a new trade and not again for the trades it knows', async () => {
    const store = new InMemoryTradeJournalStore();
    let reads = 0;
    const read = (fills: UserVenueFill[]) =>
      answered(
        readTradeJournal(
          deps(
            venue({
              fills: async () => ({ ...account, asOf: clock, value: fills }),
              positions: async () => ({ ...account, asOf: clock, value: [] }),
              orderHistory: async () => {
                reads += 1;
                return { ...account, asOf: clock, value: [trigger('BTC-PERP', 'sell', 'stop_loss', '96', at('10:02:00'), null)] };
              },
            }),
            store,
          ),
          input,
          'user-1',
        ),
      );
    const before = clock;
    try {
      await read(btcFills);
      await read(btcFills);
      // Just closed: the venue may not list its last stop yet.
      expect(reads).toBe(2);
      clock = at('10:30:00');
      const asked = await read(btcFills);
      expect(reads).toBe(3);
      expect(asked.trades[0]).toMatchObject({ plannedStop: '96', risk: null, rMissing: 'no_stop_when_opened' });
      const again = await read(btcFills);
      expect(reads).toBe(3);
      expect(again.trades).toEqual(asked.trades);
      await read([...btcFills, ...ethFills]);
      expect(reads).toBe(4);
    } finally {
      clock = before;
    }
  });

  // Catches: the chart is complete before the last funding period is published. The same fills must give the same result as a fresh read.
  it('includes each newly reported funding period once and keeps the original replay', async () => {
    const store = new InMemoryTradeJournalStore();
    const later = payment('BTC-PERP', 'long', '0.125', at('10:05:20'));
    const earlier = payment('BTC-PERP', 'long', '9', at('10:00:30'));
    const rows = [...btcFunding, earlier, later];
    const read = (payments: UserVenueFundingPayment[] | null, first = false, book = store) => {
      const v = venue({
        fills: async () => ({ ...account, asOf: clock, value: btcFills }),
        positions: async () => ({ ...account, asOf: clock, value: [] }),
        fundingPayments: payments === null ? undefined : async () => ({ ...account, asOf: clock, value: payments }),
        ...(!first
          ? {
              candles: async () => {
                throw new Error('old candles are gone');
              },
            }
          : {}),
      });
      return answered(readTradeJournal(deps(v, book), input, 'user-1'));
    };
    const original = (await read(btcFunding, true)).trades[0]!;
    expect(original).toMatchObject({ funding: '-0.5', fundingPayments: 1, netPnl: '17.27', excursion: { complete: true } });
    const replay = await store.replayOf(account, original.tradeId);
    expect(replay?.complete).toBe(true);
    const fresh = await read(rows, true, new InMemoryTradeJournalStore());
    expect(fresh.trades[0]).toMatchObject({ funding: '-0.375', fundingPayments: 2, netPnl: '17.395', rules: { netPnl: '17.395' } });
    for (const payments of [rows, rows, btcFunding, [], null]) {
      const journal = await read(payments);
      expect(journal.trades).toEqual(fresh.trades);
      expect(journal.totals).toEqual(fresh.totals);
      expect(await store.replayOf(account, original.tradeId)).toEqual(replay);
    }
  });

  // Catches: a trade held longer than one read of its prices reaches, or first read long after it, asking the exchange for the same minutes on every visit.
  it.each([
    ['read right after its close', 0, '10:10:00', 3],
    ['first read an hour after its close', 0, '11:30:00', 1],
    ['held for longer than one read reaches', 13, '23:10:00', 1],
  ] as const)('a trade whose prices are missing, %s', async (_name, hours, now, times) => {
    const store = new InMemoryTradeJournalStore();
    let asked = 0;
    const was = clock;
    clock = at(now);
    const value = btcFills.map((f) => (f.side === 'sell' ? { ...f, filledAt: new Date(f.filledAt.getTime() + hours * 3_600_000) } : f));
    const v = venue({
      fills: async () => ({ ...account, asOf: clock, value }),
      positions: async () => ({ ...account, asOf: clock, value: [] }),
      candles: async () => {
        asked++;
        return { ...account, asOf: clock, value: [] };
      },
    });
    const read = () => answered(readTradeJournal(deps(v, store), input, 'user-1'));
    await read();
    await read();
    const { trades } = await read();
    clock = was;
    expect(asked).toBe(times);
    expect(trades[0]).toMatchObject({ netPnl: '17.27', excursion: { complete: false } });
    expect(trades[0]!.rMultiple).not.toBeNull();
  });

  // Catches: one late component hiding another, or counting either twice on the next read.
  it.each(['together', 'settlement first', 'funding first'])('combines the closing adjustment and first payment %s', async (order) => {
    const store = new InMemoryTradeJournalStore();
    const read = (settled: boolean, paid: boolean) => {
      const value = btcFills.map((f) => (settled && f.side === 'sell' ? { ...f, settlementAdjustment: a('1') } : f));
      const v = venue({
        fills: async () => ({ ...account, asOf: clock, value }),
        positions: async () => ({ ...account, asOf: clock, value: [] }),
        fundingPayments: async () => ({ ...account, asOf: clock, value: paid ? btcFunding : [] }),
      });
      return answered(readTradeJournal(deps(v, store), input, 'user-1'));
    };
    expect((await read(false, false)).trades[0]).toMatchObject({ netPnl: '17.77', fundingPayments: 0 });
    if (order === 'settlement first') expect((await read(true, false)).trades[0]?.netPnl).toBe('18.77');
    if (order === 'funding first') expect((await read(false, true)).trades[0]?.netPnl).toBe('17.27');
    for (const current of [true, false]) {
      const journal = await read(current, current);
      expect(journal.trades[0]).toMatchObject({
        settlementAdjustment: '1',
        funding: '-0.5',
        fundingPayments: 1,
        netPnl: '18.27',
        rules: { netPnl: '18.27' },
      });
      expect(journal.totals).toMatchObject({ count: 1, netPnl: '18.27', rulesNetPnl: '18.27' });
    }
  });

  // Catches: a complete journal keeping its old result when the same closing fill now carries a separate settlement.
  it.each([
    ['2.5', '19.77'],
    ['-3.25', '14.02'],
  ])('counts settlement %s once with charges and funding, even on a kept trade', async (adjustment, net) => {
    const store = new InMemoryTradeJournalStore();
    const read = async (withSettlement: boolean, fresh = false) => {
      const value = btcFills.map((f) => (withSettlement && f.side === 'sell' ? { ...f, settlementAdjustment: a(adjustment) } : f));
      const v = venue({
        ...(withSettlement && !fresh
          ? {
              candles: async () => {
                throw new Error('old candles are gone');
              },
            }
          : {}),
        fills: async () => ({ ...account, asOf: at('10:10:00'), value }),
        positions: async () => ({ ...account, asOf: at('10:10:00'), value: [] }),
      });
      return answered(readTradeJournal(deps(v, fresh ? new InMemoryTradeJournalStore() : store), input, 'user-1'));
    };
    expect((await read(false)).trades[0]).toMatchObject({ netPnl: '17.27', excursion: { complete: true } });
    const fresh = await read(true, true);
    for (const journal of [await read(true), await read(true)]) {
      expect(journal.trades).toEqual(fresh.trades);
      expect(journal.trades[0]).toMatchObject({
        realisedPnl: '18',
        settlementAdjustment: adjustment,
        netPnl: net,
        rules: { netPnl: net },
        disciplined: { netPnl: '21.77' },
      });
      expect(journal.totals).toMatchObject({ netPnl: net, rulesNetPnl: net });
    }
  });

  it('a venue with no funding history still lists every trade, its funding and net result named unknown, never 0 (#12905)', async () => {
    const notOffered = async () => {
      throw new VenueRefusalError({
        venueId: 'hl-test',
        code: 'not_offered',
        detail: 'TEST venue does not offer fundingPayments',
      } as never);
    };
    for (const v of [venue({ fundingPayments: undefined }), venue({ fundingPayments: notOffered })]) {
      const j = await answered(readTradeJournal(deps(v), input, 'user-1'));
      expect(j.trades.map((t) => [t.symbol, t.realisedPnl === null, t.funding, t.fundingPayments, t.netPnl, t.rMultiple])).toEqual([
        ['ETH-PERP', false, null, null, null, null],
        ['BTC-PERP', false, null, null, null, null],
      ]);
      expect(j.totals).toMatchObject({ count: 2, netPnl: '0', netUnknown: 2 });
    }
  });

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

  describe("J-portfolio-18 #3 #15942: a minute the trade shares with the person's other trade reads from the venue's time-stamped prints", () => {
    const x = (hhmmss: string) => new Date(`2026-11-20T19:${hhmmss}Z`);
    const sharedFills = [
      fill({ fillId: 'l1', symbol: 'XJRN-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: x('22:30.000') }),
      fill({
        fillId: 'l2',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('90.5'),
        amount: a('1'),
        filledAt: x('23:07.100'),
        realisedPnl: a('-9.5'),
      }),
      fill({ fillId: 's1', symbol: 'XJRN-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: x('23:11.563') }),
      fill({ fillId: 's2', symbol: 'XJRN-PERP', side: 'buy', price: a('98'), amount: a('1'), filledAt: x('23:40.000') }),
      fill({
        fillId: 's3',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('102'),
        amount: a('1'),
        filledAt: x('24:10.000'),
        realisedPnl: a('3'),
      }),
      fill({
        fillId: 's4',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('104'),
        amount: a('1'),
        filledAt: x('24:30.000'),
        realisedPnl: a('5'),
      }),
    ];
    const minute = (mm: string, low: string, high: string): VenueCandle => ({
      openAt: x(`${mm}:00.000`),
      openPrice: a(low),
      highPrice: a(high),
      lowPrice: a(low),
      closePrice: a(high),
      baseVolume: a('1'),
    });
    const sharedCandles = [minute('22', '100', '100'), minute('23', '90.5', '100'), minute('24', '102', '104')];
    const printOf = (f: UserVenueFill) => ({
      tradeId: f.fillId,
      symbol: f.symbol,
      price: f.price,
      amount: f.amount,
      takerSide: f.side,
      tradedAt: f.filledAt,
    });
    const allPrints = sharedFills.map(printOf).reverse();
    const sharedVenue = (over: Partial<JournalVenue>) =>
      venue({
        markets: async () => ({
          venueId: 'hl-test',
          asOf: x('30:00.000'),
          value: [partial<UserVenueMarket>({ symbol: 'XJRN-PERP', kind: 'perpetual' })],
        }),
        fills: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: sharedFills }),
        positions: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        orderHistory: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        fundingPayments: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        candles: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: sharedCandles }),
        ...over,
      });
    const read = async (v: JournalVenue) => {
      clock = x('30:00.000');
      const j = await answered(readTradeJournal(deps(v), { owner: account.owner, since: '2026-11-20T19:00:00.000Z', limit: 50 }, 'user-1'));
      return Object.fromEntries(j.trades.map((t) => [t.fills[0]!.fillId, t.excursion]));
    };

    // Catches: the journal taking the 1-minute candle's low from the person's own earlier close in the minute a trade opened; every type and candle-only test passes while the figure is another trade's price.
    it('the scaled trade opened after the earlier 90.5 close reads its MAE at 98, its own lowest price while open', async () => {
      const ex = await read(sharedVenue({ trades: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: allPrints }) }));
      expect(ex.s1).toMatchObject({ complete: true, mae: { price: '98', perUnit: '1', usd: '2', pct: '1.01' }, mfe: { price: '104' } });
      expect(ex.l1).toMatchObject({ complete: true, mae: { price: '90.5' }, mfe: { price: '100' } });
    });
  });
});

describe('trade journal: the "keeping my rules" line (J-portfolio-19)', () => {
  const tripFills = (side: 'long' | 'short', exit: string): UserVenueFill[] => [
    fill({
      fillId: 'r1',
      venueClientOrderId: '0xentry',
      symbol: 'SOL-PERP',
      side: side === 'long' ? 'buy' : 'sell',
      price: a('100'),
      amount: a('1'),
      venueFee: a('0.1'),
      filledAt: at('10:00:10'),
    }),
    fill({
      fillId: 'r2',
      symbol: 'SOL-PERP',
      side: side === 'long' ? 'sell' : 'buy',
      price: a(exit),
      amount: a('1'),
      venueFee: a('0.1'),
      realisedPnl: side === 'long' ? sub(a(exit), a('100')) : sub(a('100'), a(exit)),
      filledAt: at('10:03:10'),
    }),
  ];
  const candles = (low: string, high: string, exit: string) => [
    candle('10:00', '99', '101'),
    candle('10:01', '99', '101'),
    candle('10:02', low, high),
    candle('10:03', exit, exit),
  ];

  it('a stop widened in place (the venue reports only where it stands now) and then hit is capped at the stop it was placed with (#13683)', async () => {
    const owner = '0x1111111111111111111111111111111111111111';
    const venueId = 'test-venue';
    const account = { venueId, owner, subAccount: null };
    const doorActions = new InMemoryPreparedActionStore();
    const took: VenueSubmitOutcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: at('10:00:00') };
    const act = async (key: string, intent: VenueIntent, when: Date, outcome: VenueSubmitOutcome, cloid: string | null = null) => {
      const prepared = partial<PreparedVenueAction>({ venueId, account, intent, venueClientOrderId: cloid, builderFee: null });
      await doorActions.insertOnce('user-1', key, prepared, when);
      await doorActions.signOnce('user-1', key, { digest: '0x', signature: '0x', signedBy: owner } as never, when);
      await doorActions.recordOutcome('user-1', key, outcome);
    };
    await act(
      'order:sl',
      {
        kind: 'place_order',
        symbol: 'SOL-PERP',
        side: 'sell',
        type: 'market',
        amount: a('1'),
        price: a('80'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: 'sl',
        builderFee: null,
        trigger: { price: a('95'), source: 'mark', role: 'stop_loss' },
      } as VenueIntent,
      at('10:00:10'),
      took,
      '0xstop',
    );
    const move = (to: string): VenueIntent => ({
      kind: 'move_trigger',
      symbol: 'SOL-PERP',
      venueClientOrderId: '0xSTOP',
      triggerPrice: a(to),
      price: a(to),
    });
    await act(`trigger-move:${owner}:0xstop:90`, move('90'), at('10:01:00'), took);
    await act(`trigger-move:${owner}:0xstop:85`, move('85'), at('10:01:30'), {
      definite: true,
      accepted: false,
      refusal: { venueId, code: 'venue_rejected', detail: 'TEST refusal' } as never,
      asOf: at('10:01:30'),
    });

    const inPlace = trigger('SOL-PERP', 'sell', 'stop_loss', '90', at('10:00:10'), '0xentry');
    const stopOrder = { ...inPlace, order: { ...inPlace.order, venueClientOrderId: '0xstop' } };
    const asOf = at('10:10:00');
    const v = partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: venueId, displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({ venueId, asOf, value: [partial<UserVenueMarket>({ symbol: 'SOL-PERP', kind: 'perpetual' })] }),
      fills: async () => ({ venueId, asOf, value: tripFills('long', '92') }),
      positions: async () => ({ venueId, asOf, value: [] }),
      orderHistory: async () => ({ venueId, asOf, value: [stopOrder] }),
      fundingPayments: async () => ({ venueId, asOf, value: [] }),
      candles: async () => ({ venueId, asOf, value: candles('92', '100', '92') }),
    });
    const deps = {
      venue: async () => v,
      account: async () => account,
      ownWallets: async () => [account],
      store: new InMemoryTradeJournalStore(),
      now: () => asOf,
      doorActions,
    };
    const j = tradeJournalSchema.parse(await readTradeJournal(deps, { owner, since: at('09:00:00').toISOString(), limit: 10 }, 'user-1'));
    expect(j.trades).toHaveLength(1);
    const t = j.trades[0]!;
    expect(t.plannedStop).toBe('95');
    expect(t.rules).toEqual({ verdict: 'capped', netPnl: '-5.2', oneR: '5', widenedStop: '90', dailyLoss: null });
    expect(j.totals.rulesNetPnl).toBe('-5.2');
    expect(t.netPnl).toBe('-8.2');
  });

  // Catches: non-settlement perp fees (such as HYPE on Hyperliquid) or non-USD funding being subtracted from or added to USD realisedPnl in netPnl, disciplined.netPnl, and rules.
  it('leaves netPnl, disciplined.netPnl, and rules incomplete when fees or funding are non-zero in a non-USD asset, while computing exact USD figures for USDC, USDC-PERP, and zero-fee trades', async () => {
    const owner = '0x1111111111111111111111111111111111111111';
    const venueId = 'hl-test';
    const account = { venueId, owner, subAccount: null };
    const asOf = at('10:10:00');
    const run = async (fills: UserVenueFill[], funding: UserVenueFundingPayment[], orders: UserVenueOrderRecord[] = btcOrders) => {
      const v = partial<JournalVenue>({
        venue: partial<UserVenueDescriptor>({ id: venueId, displayName: 'TEST venue', proofLevel: 'simulator' }),
        markets: async () => ({
          venueId,
          asOf,
          value: [partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' })],
        }),
        fills: async () => ({ venueId, asOf, value: fills }),
        positions: async () => ({ venueId, asOf, value: [] }),
        orderHistory: async () => ({ venueId, asOf, value: orders }),
        fundingPayments: async () => ({ venueId, asOf, value: funding }),
        candles: async () => ({ venueId, asOf, value: btcCandles }),
      });
      return tradeJournalSchema.parse(
        await readTradeJournal(
          {
            venue: async () => v,
            account: async () => account,
            ownWallets: async () => [account],
            store: new InMemoryTradeJournalStore(),
            now: () => asOf,
          },
          { owner, since: at('09:00:00').toISOString(), limit: 10 },
          'user-1',
        ),
      );
    };
    const perpFunding = (asset: string, amount = '-0.5'): UserVenueFundingPayment => ({
      ...payment('BTC-PERP', 'long', amount, at('10:04:00')),
      asset,
    });
    const withFeeAsset = (feeAsset: string, over?: { readonly venueFee?: string; readonly builderFee?: string }) =>
      btcFills.map((f) => ({
        ...f,
        feeAsset,
        ...(over?.venueFee !== undefined ? { venueFee: a(over.venueFee) } : {}),
        ...(over?.builderFee !== undefined ? { builderFee: a(over.builderFee) } : {}),
      }));

    // All fills charged in HYPE (non-zero): fee figures stay preserved in HYPE, USD realisedPnl & funding stay intact,
    // while netPnl, rMultiple, disciplined.netPnl, and rules stay unknown/incomplete instead of subtracting HYPE from USD.
    const hypeJournal = await run(withFeeAsset('HYPE'), [perpFunding('USDC-PERP')]);
    expect(hypeJournal.trades).toHaveLength(1);
    expect(hypeJournal.trades[0]).toMatchObject({
      feeAsset: 'HYPE',
      realisedPnl: '18',
      venueFees: '0.22',
      builderFees: '0.01',
      funding: '-0.5',
      fundingPayments: 1,
      netPnl: null,
      rMultiple: null,
      rMissing: 'no_result',
      disciplined: { exit: 'target', exitPrice: '112', netPnl: null },
      rules: { verdict: 'incomplete', netPnl: null },
    });
    expect(hypeJournal.totals).toMatchObject({
      count: 1,
      netPnl: '0',
      netUnknown: 1,
      disciplinedCount: 0,
      disciplinedNetPnl: '0',
      rulesNetPnl: '0',
    });

    // Negative maker rebate in HYPE or offsetting HYPE fees across fills still cannot be valued in USD.
    const hypeRebate = await run(
      [
        { ...btcFills[0]!, feeAsset: 'HYPE', venueFee: a('-0.05'), builderFee: a('0') },
        { ...btcFills[1]!, feeAsset: 'HYPE', venueFee: a('0'), builderFee: a('0') },
        { ...btcFills[2]!, feeAsset: 'HYPE', venueFee: a('-0.05'), builderFee: a('0') },
      ],
      [perpFunding('USDC-PERP')],
    );
    expect(hypeRebate.trades[0]).toMatchObject({ feeAsset: 'HYPE', netPnl: null, rules: { verdict: 'incomplete', netPnl: null } });

    const hypeOffsetting = await run(
      [
        { ...btcFills[0]!, feeAsset: 'HYPE', venueFee: a('0.05'), builderFee: a('0') },
        { ...btcFills[1]!, feeAsset: 'HYPE', venueFee: a('0'), builderFee: a('0') },
        { ...btcFills[2]!, feeAsset: 'HYPE', venueFee: a('-0.05'), builderFee: a('0') },
      ],
      [perpFunding('USDC-PERP')],
    );
    expect(hypeOffsetting.trades[0]).toMatchObject({ feeAsset: 'HYPE', netPnl: null, rules: { verdict: 'incomplete', netPnl: null } });

    // Non-USD funding payment with USDC fees cannot be added into USD funding or netPnl.
    const hypeFunding = await run(btcFills, [perpFunding('HYPE')]);
    expect(hypeFunding.trades[0]).toMatchObject({
      feeAsset: 'USDC',
      realisedPnl: '18',
      funding: null,
      fundingPayments: 1,
      netPnl: null,
      rMultiple: null,
      rMissing: 'no_result',
      rules: { verdict: 'incomplete', netPnl: null },
    });

    // USDC and USDC-PERP fees with USDC-PERP funding still compute exact USD netPnl, disciplined.netPnl, and rules.
    for (const feeAsset of ['USDC', 'USDC-PERP'] as const) {
      const usdJournal = await run(withFeeAsset(feeAsset), [perpFunding('USDC-PERP')]);
      expect(usdJournal.trades[0]).toMatchObject({
        feeAsset,
        realisedPnl: '18',
        venueFees: '0.22',
        builderFees: '0.01',
        funding: '-0.5',
        fundingPayments: 1,
        netPnl: '17.27',
        rMissing: null,
        disciplined: { exit: 'target', exitPrice: '112', netPnl: '21.77' },
        rules: { verdict: 'kept', netPnl: '17.27' },
      });
    }

    // Zero fees in a non-USD asset add $0, so exact USD netPnl still resolves.
    const zeroHype = await run(withFeeAsset('HYPE', { venueFee: '0', builderFee: '0' }), [perpFunding('USDC-PERP')]);
    expect(zeroHype.trades[0]).toMatchObject({
      feeAsset: 'HYPE',
      venueFees: '0',
      builderFees: '0',
      funding: '-0.5',
      netPnl: '17.5',
      disciplined: { exit: 'target', exitPrice: '112', netPnl: '22' },
      rules: { verdict: 'kept', netPnl: '17.5' },
    });
  });
});

// Catches: daily-aggregated Hyperliquid funding (stamped at 00:00 UTC with samples >= 2) dropped on opening day, misattributed on mixed same-day
// trades, or left out of a net result that then looks whole.
describe('trade journal: daily-aggregated funding attribution', () => {
  const owner = '0x1111111111111111111111111111111111111111';
  const venueId = 'hl-test';
  const account = { venueId, owner, subAccount: null };
  const utc = (iso: string) => new Date(iso);
  const dailyPay = (symbol: string, side: 'long' | 'short', amount: string, dayIso: string, samples?: number): UserVenueFundingPayment => ({
    ...payment(symbol, side, amount, utc(dayIso)),
    ...(samples === undefined ? {} : { samples }),
  });
  const runJournal = async (opts: {
    fills: UserVenueFill[];
    funding: UserVenueFundingPayment[];
    positions?: UserVenuePosition[];
    since: string;
    now: string;
  }) => {
    const asOf = utc(opts.now);
    const fundingRead: { since: Date | null } = { since: null };
    const v = partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: venueId, displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({ venueId, asOf, value: [partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' })] }),
      fills: async () => ({ venueId, asOf, value: opts.fills }),
      positions: async () => ({ venueId, asOf, value: opts.positions ?? [] }),
      orderHistory: async () => ({ venueId, asOf, value: [] }),
      fundingPayments: async (_a, since) => {
        fundingRead.since = since;
        return { venueId, asOf, value: opts.funding.filter((p) => p.periodAt.getTime() >= since.getTime()) };
      },
      candles: async () => ({ venueId, asOf, value: [] }),
    });
    const journal = tradeJournalSchema.parse(
      await readTradeJournal(
        {
          venue: async () => v,
          account: async () => account,
          ownWallets: async () => [account],
          store: new InMemoryTradeJournalStore(),
          now: () => asOf,
        },
        { owner, since: opts.since, limit: 50 },
        'user-1',
      ),
    );
    return { journal, fundingSinceSeen: fundingRead.since };
  };

  it('attributes unambiguous opening-day (16:29 UTC, samples: 7), middle-day (24), and closing-day (16:10 UTC, samples: 17) daily rows', async () => {
    const fills = [
      fill({ fillId: 'd1', symbol: 'BTC-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: utc('2026-11-10T16:29:00.000Z') }),
      fill({
        fillId: 'd2',
        symbol: 'BTC-PERP',
        side: 'sell',
        price: a('120'),
        amount: a('1'),
        realisedPnl: a('20'),
        filledAt: utc('2026-11-12T16:10:00.000Z'),
      }),
    ];
    const funding = [
      dailyPay('BTC-PERP', 'long', '-1.4', '2026-11-10T00:00:00.000Z', 7),
      dailyPay('BTC-PERP', 'long', '-4.8', '2026-11-11T00:00:00.000Z', 24),
      dailyPay('BTC-PERP', 'long', '-3.4', '2026-11-12T00:00:00.000Z', 17),
    ];
    const { journal, fundingSinceSeen } = await runJournal({
      fills,
      funding,
      since: '2026-11-10T16:00:00.000Z',
      now: '2026-11-25T10:00:00.000Z',
    });
    expect(fundingSinceSeen?.toISOString()).toBe('2026-11-10T00:00:00.000Z');
    expect(journal.trades).toHaveLength(1);
    expect(journal.trades[0]).toMatchObject({ funding: '-9.6', fundingPayments: 3, netPnl: '10.4' });
  });

  it('knows no funding and no result where a daily row is shared by two trades, or by a later open one on the closing day', async () => {
    // Two trades on the SAME UTC day (same market/side, combined samples: 20 = 10 + 10)
    const twoSameDay = [
      fill({
        fillId: 't1-open',
        symbol: 'BTC-PERP',
        side: 'buy',
        price: a('100'),
        amount: a('1'),
        filledAt: utc('2026-11-10T00:30:00.000Z'),
      }),
      fill({
        fillId: 't1-close',
        symbol: 'BTC-PERP',
        side: 'sell',
        price: a('105'),
        amount: a('1'),
        realisedPnl: a('5'),
        filledAt: utc('2026-11-10T10:30:00.000Z'),
      }),
      fill({
        fillId: 't2-open',
        symbol: 'BTC-PERP',
        side: 'buy',
        price: a('105'),
        amount: a('1'),
        filledAt: utc('2026-11-10T12:30:00.000Z'),
      }),
      fill({
        fillId: 't2-close',
        symbol: 'BTC-PERP',
        side: 'sell',
        price: a('110'),
        amount: a('1'),
        realisedPnl: a('5'),
        filledAt: utc('2026-11-10T22:30:00.000Z'),
      }),
    ];
    const sameDay = await runJournal({
      fills: twoSameDay,
      funding: [dailyPay('BTC-PERP', 'long', '-4', '2026-11-10T00:00:00.000Z', 20)],
      since: '2026-11-10T00:00:00.000Z',
      now: '2026-11-25T10:00:00.000Z',
    });
    expect(sameDay.journal.trades.map((t) => [t.tradeId, t.realisedPnl, t.funding, t.netPnl])).toEqual([
      ['t2-open', '5', null, null],
      ['t1-open', '5', null, null],
    ]);

    // Closing day (Day 2, closed 16:10 UTC = 17 marks) mixed with a second STILL-OPEN trade at 17:30 UTC (6 marks, total 23)
    const mixedClose = await runJournal({
      fills: [
        fill({ fillId: 'm1', symbol: 'BTC-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: utc('2026-11-10T16:29:00.000Z') }),
        fill({
          fillId: 'm2',
          symbol: 'BTC-PERP',
          side: 'sell',
          price: a('110'),
          amount: a('1'),
          realisedPnl: a('10'),
          filledAt: utc('2026-11-11T16:10:00.000Z'),
        }),
        fill({ fillId: 'm3', symbol: 'BTC-PERP', side: 'buy', price: a('111'), amount: a('1'), filledAt: utc('2026-11-11T17:30:00.000Z') }),
      ],
      positions: [partial<UserVenuePosition>({ symbol: 'BTC-PERP', side: 'long', size: a('1') })],
      funding: [
        dailyPay('BTC-PERP', 'long', '-1.4', '2026-11-10T00:00:00.000Z', 7),
        dailyPay('BTC-PERP', 'long', '-4.6', '2026-11-11T00:00:00.000Z', 23),
      ],
      since: '2026-11-10T00:00:00.000Z',
      now: '2026-11-25T10:00:00.000Z',
    });
    // Day 1 (-1.4) is its own; the mixed row of Day 2 (-4.6) isn't, so what it paid in all isn't known.
    expect(mixedClose.journal.trades).toHaveLength(1);
    expect(mixedClose.journal.trades[0]).toMatchObject({ realisedPnl: '10', funding: null, netPnl: null });
  });

  it('keeps hourly rows (no samples) on the exact existing periodAt > openedAt && periodAt <= closedAt rule', async () => {
    const fills = [
      fill({ fillId: 'h1', symbol: 'BTC-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: utc('2026-11-10T16:29:00.000Z') }),
      fill({
        fillId: 'h2',
        symbol: 'BTC-PERP',
        side: 'sell',
        price: a('110'),
        amount: a('1'),
        realisedPnl: a('10'),
        filledAt: utc('2026-11-10T19:10:00.000Z'),
      }),
    ];
    const funding = [
      dailyPay('BTC-PERP', 'long', '-9', '2026-11-10T00:00:00.000Z'),
      dailyPay('BTC-PERP', 'long', '-0.5', '2026-11-10T17:00:00.000Z'),
      dailyPay('BTC-PERP', 'long', '-0.3', '2026-11-10T18:00:00.000Z'),
      dailyPay('BTC-PERP', 'long', '-7', '2026-11-10T20:00:00.000Z'),
    ];
    const { journal } = await runJournal({
      fills,
      funding,
      since: '2026-11-10T00:00:00.000Z',
      now: '2026-11-25T10:00:00.000Z',
    });
    expect(journal.trades[0]).toMatchObject({ funding: '-0.8', fundingPayments: 2, netPnl: '9.2' });

    // Held for one full hour of the day: the day's sum of that one hour stands at 00:00, before the trade began.
    const short = await runJournal({
      fills: [fills[0]!, { ...fills[1]!, filledAt: utc('2026-11-10T17:10:00.000Z') }],
      funding: [dailyPay('BTC-PERP', 'long', '-0.5', '2026-11-10T00:00:00.000Z', 1)],
      since: '2026-11-10T00:00:00.000Z',
      now: '2026-11-25T10:00:00.000Z',
    });
    expect(short.journal.trades[0]).toMatchObject({ funding: '-0.5', fundingPayments: 1, netPnl: '9.5' });
  });
});
