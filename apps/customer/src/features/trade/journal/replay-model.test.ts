import { describe, expect, it } from 'vitest';
import { tradeReplaySchema, type TradeReplay } from '@intafaced/contracts/trade-journal-procedures';
import { replayPlan } from './replay-model';

const bar = (hhmm: string) => ({
  openAt: `2026-11-20T${hhmm}:00.000Z`,
  openPrice: '100',
  highPrice: '101',
  lowPrice: '99',
  closePrice: '100',
  baseVolume: '1',
});

/*
 * A long opened 10:02:10 @ 100, its stop 95 placed 10:02:20 and moved to 90 at 10:03:30, closed 10:04:40 @ 102. Bars
 * 09:52 to 10:06: the entry bar 10:02 is index 10; the replay starts at index 0.
 */
const replay: TradeReplay = tradeReplaySchema.parse({
  venue: { id: 'hl-test', name: 'TEST venue', test: true },
  trade: {
    tradeId: 'x1',
    symbol: 'XRPY-PERP',
    side: 'long',
    openedAt: '2026-11-20T10:02:10.000Z',
    closedAt: '2026-11-20T10:04:40.000Z',
    entryPrice: '100',
    exitPrice: '102',
    size: '1',
    fills: [
      {
        fillId: 'x1',
        filledAt: '2026-11-20T10:02:10.000Z',
        side: 'buy',
        price: '100',
        amount: '1',
        venueFee: '0.04',
        builderFee: '0',
        feeAsset: 'USDC',
        opening: true,
        split: false,
      },
      {
        fillId: 'x2',
        filledAt: '2026-11-20T10:04:40.000Z',
        side: 'sell',
        price: '102',
        amount: '1',
        venueFee: '0.04',
        builderFee: '0',
        feeAsset: 'USDC',
        opening: false,
        split: false,
      },
    ],
    feeAsset: 'USDC',
    realisedPnl: '2',
    venueFees: '0.08',
    builderFees: '0',
    funding: '0',
    fundingPayments: 0,
    netPnl: '1.92',
    plannedStop: '95',
    plannedTarget: null,
    risk: '5',
    rMultiple: '0.384',
    rMissing: null,
    excursion: {
      interval: '1m',
      complete: true,
      mae: { price: '99', perUnit: '1', usd: '1', pct: '1' },
      mfe: { price: '102', perUnit: '2', usd: '2', pct: '2' },
    },
    disciplined: { exit: 'unresolved', exitPrice: null, netPnl: null },
    rules: { verdict: 'kept', netPnl: '1.92', oneR: '5', widenedStop: null, dailyLoss: null },
    fillIds: ['x1', 'x2'],
    storedAt: '2026-11-20T10:05:00.000Z',
    source: 'venue',
  },
  tickSize: '0.01',
  stops: [
    { price: '95', placedAt: '2026-11-20T10:02:20.000Z' },
    { price: '90', placedAt: '2026-11-20T10:03:30.000Z' },
  ],
  interval: '1m',
  bars: {
    source: 'venue',
    asOf: '2026-11-20T10:07:00.000Z',
    candles: [
      '09:52',
      '09:53',
      '09:54',
      '09:55',
      '09:56',
      '09:57',
      '09:58',
      '09:59',
      '10:00',
      '10:01',
      '10:02',
      '10:03',
      '10:04',
      '10:05',
      '10:06',
    ].map(bar),
    entryIndex: 10,
    startIndex: 0,
  },
});

describe('replayPlan', () => {
  const plan = replayPlan(replay)!;
  it('points each arrow the way the trade went: a long enters up and exits down, a short the other way (#13555)', () => {
    expect(plan.arrows).toEqual({ entry: 'up', exit: 'down' });
    const short = replayPlan({ ...replay, trade: { ...replay.trade, side: 'short' } })!;
    expect(short.arrows).toEqual({ entry: 'down', exit: 'up' });
  });
});
