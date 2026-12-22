import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueOrder } from '../../venue-api';
import {
  axisRows,
  baseStepOf,
  crosses,
  fittingChoice,
  groupLevels,
  heldChoice,
  middleOf,
  ownKey,
  ownMarks,
  placesFor,
  shareOf,
  sizeWords,
  steadyScale,
  stepChoices,
  turnOf,
} from './depth-rows';

const n = parseAmount;
const read = (levels: ReturnType<typeof groupLevels>) =>
  levels.map((l) => [formatAmount(l.price), formatAmount(l.amount), formatAmount(l.total), l.atLeast]);
const ASKS = [
  { price: '100.5', amount: '0.1' },
  { price: '101', amount: '0.2' },
  { price: '104', amount: '0.3' },
];
const BIDS = [
  { price: '99.5', amount: '0.1' },
  { price: '98', amount: '0.2' },
  { price: '95', amount: '0.4' },
];

describe('price grouping', () => {
  it('adds exactly, best price first, and leaves the feed as it was', () => {
    expect(read(groupLevels(ASKS, n('0.5'), 'ask'))).toEqual([
      ['100.5', '0.1', '0.1', false],
      ['101', '0.2', '0.3', false],
      ['104', '0.3', '0.6', false],
    ]);
    expect(ASKS[0]).toEqual({ price: '100.5', amount: '0.1' });
    expect(groupLevels([], n('1'), 'ask')).toEqual([]);
  });

  it('never shows a price better than the venue has: asks group up, bids group down', () => {
    expect(read(groupLevels(ASKS, n('5'), 'ask'))).toEqual([['105', '0.6', '0.6', true]]);
    expect(read(groupLevels(BIDS, n('5'), 'bid'))).toEqual([['95', '0.7', '0.7', false]]);
  });

  it('says at least when the venue’s own depth ends inside the last group', () => {
    expect(groupLevels(BIDS, n('10'), 'bid').at(-1)?.atLeast).toBe(true);
    expect(groupLevels(BIDS, n('0.5'), 'bid').at(-1)?.atLeast).toBe(false);
  });

  it('counts value in the quote asset from each real price, not from the group’s price', () => {
    expect(read(groupLevels(ASKS.slice(0, 2), n('5'), 'ask', 'quote'))).toEqual([['105', '30.25', '30.25', true]]);
  });

  it('starts from the step the venue takes at this price, and from a finer one when a published price needs it', () => {
    const capped = { tickSize: '0.1', priceSignificantFigures: 5 };
    expect(formatAmount(baseStepOf(capped, ['58786', '58781']))).toBe('1');
    expect(formatAmount(baseStepOf(capped, ['99999.5', '100001']))).toBe('0.1');
    expect(formatAmount(baseStepOf({ tickSize: '1' }, ['0.25', '0.5']))).toBe('0.01');
  });

  it('offers no group wider than one hundredth of the price, and keeps a saved one inside the offer', () => {
    expect(stepChoices(n('1'), n('58786'))).toEqual([1, 2, 5, 10, 20, 50, 100, 200, 500]);
    expect(stepChoices(n('1'), null)).toEqual([1]);
    expect(heldChoice(2_000, [1, 2, 5])).toBe(5);
    expect(fittingChoice(n('1'), n('57'), stepChoices(n('1'), n('58786')))).toBe(20);
    expect(fittingChoice(n('1'), null, [1, 2])).toBe(1);
  });
});

describe('the ladder axis', () => {
  it('keeps every price step, with the empty ones empty', () => {
    const step = n('1');
    const asks = groupLevels([{ price: '102', amount: '1' }], step, 'ask');
    const bids = groupLevels([{ price: '99', amount: '2' }], step, 'bid');
    const centre = middleOf(n('99'), n('102'), null, step)!;
    const rows = axisRows(centre, step, 5, { asks, bids });
    expect(rows.map((r) => [formatAmount(r.price), r.bid?.amount ?? null, r.ask?.amount ?? null])).toEqual([
      ['102', null, n('1')],
      ['101', null, null],
      ['100', null, null],
      ['99', n('2'), null],
      ['98', null, null],
    ]);
  });

  it('centres on the one side there is, then on the last trade, and on nothing when nothing is known', () => {
    expect(middleOf(null, n('12.4'), n('9'), n('1'))).toBe(n('12'));
    expect(middleOf(null, null, n('9'), n('1'))).toBe(n('9'));
    expect(middleOf(null, null, null, n('1'))).toBeNull();
  });

  it('knows which click takes the other side now and which one waits', () => {
    const best = { bid: n('99'), ask: n('102') };
    expect([crosses('bid', n('102'), best), crosses('bid', n('101'), best)]).toEqual([true, false]);
    expect([crosses('ask', n('99'), best), crosses('ask', n('100'), best)]).toEqual([true, false]);
    expect(crosses('bid', n('500'), { bid: null, ask: null })).toBe(false);
  });
});

describe('depth bars and sizes', () => {
  it('measures both sides on one scale that a small change does not move', () => {
    expect(formatAmount(steadyScale(n('4.2')))).toBe('5');
    expect(formatAmount(steadyScale(n('4.9')))).toBe('5');
    expect(formatAmount(steadyScale(n('0.013')))).toBe('0.015');
    expect(steadyScale(0n)).toBe(0n);
    expect([shareOf(n('5'), n('5')), shareOf(n('1'), n('5')), shareOf(n('9'), n('5')), shareOf(n('1'), 0n)]).toEqual([
      '1.000',
      '0.200',
      '1.000',
      '0',
    ]);
  });

  it('writes a size the same width each time, and never writes a real size as zero', () => {
    expect(placesFor([n('0.00255'), n('0.0034'), n('0.02')], 5)).toBe(5);
    expect(placesFor([n('12'), n('14')], 5)).toBe(1);
    expect(placesFor([n('1200')], 5)).toBe(0);
    expect(sizeWords(n('0.0004'), 2)).toBe('<0.01');
    expect(sizeWords(n('9999.5'), 1)).toBe('9,999.5');
    expect([sizeWords(n('100123'), 0), sizeWords(n('1234567'), 0)]).toEqual(['100.1K', '1.23M']);
  });
});

describe('the trader’s own orders', () => {
  const order = (over: Partial<VenueOrder>): VenueOrder => ({
    venueOrderId: '1',
    venueClientOrderId: null,
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    timeInForce: 'GTC',
    price: '98.4',
    amount: '1',
    filled: '0.4',
    remaining: '0.6',
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: false,
    ...over,
  });

  it('sit on the level that holds them, with what is left of each, and a stop is marked as waiting', () => {
    const marks = ownMarks(
      [
        order({}),
        order({ price: '98.1', remaining: '0.1' }),
        order({ symbol: 'ETH-PERP' }),
        order({ side: 'sell', trigger: { price: '95', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null } }),
      ],
      'BTC-PERP',
      n('1'),
    );
    expect(marks.get(ownKey('bid', n('98')))).toEqual({ size: n('0.7'), orders: 2, waiting: false });
    expect(marks.get(ownKey('ask', n('95')))).toEqual({ size: n('0.6'), orders: 1, waiting: true });
    expect(marks.size).toBe(2);
  });

  it('turns a price by the last different one before it', () => {
    expect(turnOf(['101', '101', '100'])).toBe('up');
    expect(turnOf(['100', '100', '101'])).toBe('down');
    expect(turnOf(['100', '100'])).toBe('flat');
    expect(turnOf([])).toBe('flat');
  });
});
