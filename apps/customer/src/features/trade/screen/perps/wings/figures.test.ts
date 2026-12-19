import { describe, expect, it } from 'vitest';
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import { dec, str } from '../../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../../venue-api';
import { depthWithin, exitPricesOf, ifExitsHit, ifMarketsMove, nearestToFill, nearestToLiquidation, percentOfWhole } from './figures';

const position = (over: Partial<VenuePosition>): VenuePosition => ({
  symbol: 'BTC',
  side: 'long',
  size: '2',
  entryPrice: '100',
  markPrice: '110',
  unrealisedPnl: '20',
  marginMode: 'cross',
  margin: '22',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '95' },
  ...over,
});
const short = position({
  symbol: 'ETH',
  side: 'short',
  size: '10',
  entryPrice: '50',
  markPrice: '40',
  liquidationPrice: { known: true, value: '47' },
});

const exit = (over: Partial<ProtectionView>): ProtectionView => ({
  id: '1',
  kind: 'stop_market',
  role: 'stop_loss',
  restsOn: 'venue',
  label: 'Stop',
  symbol: 'BTC',
  side: 'sell',
  quantity: '2',
  triggerSource: 'mark',
  triggerPrice: '105',
  limitPrice: null,
  trailingDistance: null,
  currentTrigger: null,
  status: 'armed',
  failure: null,
  cancelReason: null,
  venueOrderId: null,
  venueClientOrderId: null,
  parentClientOrderId: null,
  agentPermission: null,
  clientOrderId: 'c1',
  actionKey: null,
  placedAt: null,
  ...over,
});

describe('what the account wing works out', () => {
  // Catches: a short that gains when its market rises, or a liquidation the table of moves leaves out.
  it('moves every position with its own side, and counts each one the move would liquidate', () => {
    const moves = ifMarketsMove([position({}), short], '1000', '62');
    expect(moves?.map((one) => [one.percent, one.pnl, one.equity, one.liquidated])).toEqual([
      [-20, '36', '1036', 1],
      [-10, '18', '1018', 0],
      [-5, '9', '1009', 0],
      [5, '-9', '991', 0],
      [10, '-18', '982', 0],
      [20, '-36', '964', 1],
    ]);
  });

  // Catches: a table of moves that counts a position it can't read as zero.
  it('refuses the whole table when one position has no readable mark', () => {
    expect(ifMarketsMove([position({}), position({ markPrice: '' })], '1000', '62')).toBeNull();
  });

  // Catches: only the first of two part exits being counted, which would show half the loss a person set.
  it('adds up every armed exit of a position, nearest first, and never more than the position holds', () => {
    const halves = [exit({ id: '1', quantity: '1', triggerPrice: '90' }), exit({ id: '2', quantity: '1', triggerPrice: '105' })];
    expect(ifExitsHit([position({}), short], halves, 'stop_loss')).toEqual({ result: '-5', covered: 1, open: 2 });
    expect(ifExitsHit([position({})], [...halves, exit({ id: '3', quantity: '2', triggerPrice: '80' })], 'stop_loss')?.result).toBe('-5');
    expect(ifExitsHit([short], [exit({ symbol: 'ETH', side: 'buy', quantity: '10', triggerPrice: '45' })], 'stop_loss')?.result).toBe('50');
  });

  // Catches: a stop that was cancelled, or a target, counted as a stop that still protects.
  it('counts only armed exits of the kind asked for, and has no figure when there are none', () => {
    expect(ifExitsHit([position({})], [exit({ status: 'cancelled' }), exit({ role: 'take_profit' })], 'stop_loss')).toBeNull();
  });

  // Catches: a position row naming a cancelled stop, or a further exit while a nearer one fires first.
  it('names the nearest armed target and stop of a position, and none where there is none', () => {
    const exits = [
      exit({ id: '1', triggerPrice: '90' }),
      exit({ id: '2', triggerPrice: '108' }),
      exit({ id: '3', triggerPrice: '109', status: 'cancelled' }),
      exit({ id: '4', role: 'take_profit', triggerPrice: '150' }),
    ];
    expect(exitPricesOf(position({}), exits)).toEqual({ target: '150', stop: '108' });
    expect(exitPricesOf(short, exits)).toEqual({ target: null, stop: null });
  });

  // Catches: the position closest to liquidation hidden under a safer one, or an unknown price shown as close.
  it('puts the position closest to liquidation first and leaves out one whose price nobody knows', () => {
    const unknown = position({ symbol: 'SOL', liquidationPrice: { known: false } });
    expect(nearestToLiquidation([short, position({}), unknown]).map((one) => one.position.symbol)).toEqual(['BTC', 'ETH']);
  });

  // Catches: one stop listed twice, once as the venue's order and once as our own record of it.
  it('lists a waiting price once, nearest to the mark first', () => {
    const order: VenueOrder = {
      venueOrderId: '9',
      venueClientOrderId: 'same',
      symbol: 'BTC',
      side: 'buy',
      type: 'limit',
      timeInForce: 'GTC',
      price: '100',
      amount: '1',
      filled: '0',
      remaining: '1',
      averagePrice: null,
      status: 'open',
      locked: '100',
      lockedAsset: 'USDC',
      reduceOnly: false,
    };
    const rows = nearestToFill(
      [order],
      [exit({ id: 'a', venueClientOrderId: 'same' }), exit({ id: 'b', triggerPrice: '108' })],
      () => '110',
    );
    expect(rows.map((one) => [one.kind, one.price])).toEqual([
      ['stop', '108'],
      ['limit', '100'],
    ]);
  });

  // Catches: a depth chart that adds levels from outside the range it names.
  it('adds up the book only inside the range asked for', () => {
    const levels = [
      { price: '99', amount: '1' },
      { price: '98', amount: '2' },
      { price: '80', amount: '50' },
    ];
    expect(depthWithin(levels, dec('100')!, dec('5')!).map((one) => str(one.total))).toEqual(['99', '295']);
  });

  // Catches: a bar drawn wider than its track, or one that crashes when nothing has been read.
  it('keeps every bar between nothing and its whole track', () => {
    expect(percentOfWhole(dec('-5')!, dec('10')!)).toBe('50%');
    expect(percentOfWhole(dec('30')!, dec('10')!)).toBe('100%');
    expect(percentOfWhole(dec('1')!, 0n)).toBe('0%');
  });
});
