import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';
import { marginShortfall } from './margin-short';
import { NO_EXIT } from './ticket-draft';
import { exitPriceOf, exitResultAt, exitShownIn, type ExitBasis } from './ticket-exits';
import { roomMargin, roomSize, roomTaken, type RoomFor } from './opening-room';
import { largestSize, shareOfSize, sizeOfShare } from './ticket-size';
import { openingFeeBps, ticketSummary } from './ticket-summary';

const known = <T>(value: T) => ({ known: true, value }) as const;
type Tiered = Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'>;

const TWO_TIERS: Tiered = {
  maxLeverageBps: 400_000,
  makerFeeBps: known('1.5'),
  takerFeeBps: known('4.5'),
  maintenanceMarginRate: known('0.0125'),
  marginTiers: known([
    { fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' },
    { fromNotional: '150000000', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '1875000' },
  ]),
};
const BOOK = { bestBid: '59990', bestAsk: '60000' };
const x = (times: number) => ({ leverageBps: times * 10_000, marginMode: 'isolated' }) as const;

const order = (side: 'buy' | 'sell', size: string, price: string, times: number, fillAt?: string) =>
  ticketSummary({
    market: TWO_TIERS,
    side,
    type: 'market',
    book: BOOK,
    size,
    entry: price,
    ...(fillAt ? { fillAt } : {}),
    position: x(times),
    held: undefined,
    reduceOnly: false,
    builderFeeBps: '1',
  })!;

const costOf = (side: 'buy' | 'sell', price: string, times: number) => (size: string) => {
  const s = order(side, size, price, times);
  return s?.margin && s.fee ? formatAmount(parseAmount(s.margin) + parseAmount(s.fee)) : null;
};

const equityAt = (side: 'buy' | 'sell', size: string, entry: string, margin: string, fee: string, at: string) => {
  const moved = (parseAmount(at) - parseAmount(entry)) * (side === 'buy' ? 1n : -1n);
  return parseAmount(margin) - parseAmount(fee) + (moved * parseAmount(size)) / parseAmount('1');
};
const owedAt = (size: string, at: string) => {
  const notional = (parseAmount(size) * parseAmount(at)) / parseAmount('1');
  const first = (notional * parseAmount('0.0125')) / parseAmount('1');
  const second = (notional * parseAmount('0.025')) / parseAmount('1') - parseAmount('1875000');
  return first > second ? first : second;
};

describe('the ticket works out what the venue will', () => {
  // Catches: a liquidation price that uses the wrong tier's rate or deduction near a tier edge; types can't see it and no other test holds
  // the ticket's figure to the venue's own rule: liquidated once margin and result fall to the maintenance owed at that price.
  it.each([
    ['buy', '0.001', 10],
    ['sell', '0.001', 10],
    ['buy', '2499.99', 20],
    ['buy', '2500', 20],
    ['buy', '2500.01', 20],
    ['sell', '2499.99', 20],
    ['sell', '2500', 20],
    ['sell', '2500.01', 20],
    ['buy', '9000', 20],
    ['sell', '9000', 20],
    ['buy', '1', 1],
    ['sell', '1', 40],
  ] as const)('%s %s at %sx is liquidated where its equity meets the maintenance owed, to a cent', (side, size, times) => {
    const s = order(side, size, '60000', times);
    const at = s.liquidation ?? '0';
    if (s.liquidationGap === 'none') {
      expect(equityAt(side, size, '60000', s.margin!, s.fee!, '0.01') > owedAt(size, '0.01')).toBe(true);
      return;
    }
    const cent = parseAmount('0.01');
    const safer = formatAmount(parseAmount(at) + (side === 'buy' ? cent : -cent));
    const worse = formatAmount(parseAmount(at) - (side === 'buy' ? cent : -cent));
    expect(equityAt(side, size, '60000', s.margin!, s.fee!, safer) > owedAt(size, safer), `safe at ${safer}`).toBe(true);
    expect(equityAt(side, size, '60000', s.margin!, s.fee!, worse) < owedAt(size, worse), `gone at ${worse}`).toBe(true);
  });

  // Catches: a market short costed at its worst price, under what the venue takes as margin (size x mark / leverage), so the ticket says it
  // fits and the venue refuses it.
  it('costs a market short at the bid it sells into, not at its lower worst price', () => {
    const s = order('sell', '1', '59990', 10, '59990');
    expect(s.value).toBe('59990');
    expect(s.margin).toBe('5999');
  });

  // Catches: Max that the ticket's own margin check then refuses, or that leaves more than one step unused.
  it.each([
    ['buy', '1000', '60000', '0.00001', 10],
    ['sell', '1000', '59990', '0.00001', 10],
    ['buy', '25443.42', '60300', '0.00001', 40],
    ['sell', '7', '59990', '0.00001', 3],
    ['buy', '9000000', '60300', '0.00001', 20],
    ['buy', '12.34', '0.0123', '1', 5],
    ['sell', '12.34', '0.0123', '1', 5],
  ] as const)('the largest %s on %s free at %s fits, and one step more does not', (side, free, price, lot, times) => {
    const cost = costOf(side, price, times);
    const largest = largestSize({
      free,
      price,
      leverage: String(times),
      feeBps: openingFeeBps(TWO_TIERS, 'market', side, price, BOOK, '1'),
      lot,
      reduceOnly: false,
      against: null,
      costOf: cost,
    })!;
    const more = formatAmount(parseAmount(largest) + parseAmount(lot));
    const short = (size: string) => marginShortfall({ cost: cost(size), free, reduceOnly: false, side, size, position: undefined });
    expect(short(largest)).toBeNull();
    expect(short(more)).not.toBeNull();
    expect(shareOfSize(largest, largest)).toBe('100');
    expect([shareOfSize('0.9665', '3.8662'), shareOfSize('3.8661', '3.8662')]).toEqual(['25', '99.99']);
  });

  // Catches: a share that leaves out the position an opposite order closes first, which needs no margin.
  it('counts what an opposite order closes on top of what it can open, and a reduce-only share is of the position', () => {
    const given = { price: '100', leverage: '10', feeBps: '0', lot: '0.1', against: '3', costOf: () => '0' };
    expect(largestSize({ ...given, free: '50', reduceOnly: false })).toBe('8');
    expect(largestSize({ ...given, free: '0', reduceOnly: false })).toBe('3');
    expect(largestSize({ ...given, free: null, reduceOnly: true })).toBe('3');
    expect(largestSize({ ...given, free: null, reduceOnly: false })).toBeNull();
    expect(sizeOfShare('50', '3', '0.1')).toEqual({ ok: true, size: '1.5' });
    expect(sizeOfShare('101', '3', '0.1')).toEqual({ ok: false, reason: 'over_all' });
    expect(sizeOfShare('25', null, '0.1')).toEqual({ ok: false, reason: 'unread' });
    expect(sizeOfShare('25', '0', '0.1')).toEqual({ ok: false, reason: 'none' });
  });
});

describe('what the exchange says one side may open (#16689), as it answered on its test network on 23 Dec 2026', () => {
  const HELD_LONG = {
    symbol: 'BTC-PERP',
    leverageBps: 200_000,
    markPrice: '46794',
    buy: { margin: '14.552934', size: '0.00622' },
    sell: { margin: '23.911734', size: '0.01022' },
  };
  const FLAT = {
    ...HELD_LONG,
    markPrice: '46756.3',
    buy: { margin: '18.516688', size: '0.00792' },
    sell: { margin: '18.516688', size: '0.00792' },
  };
  const long = { side: 'long', size: '0.002' } as const;
  const of = (side: 'buy' | 'sell', given: Partial<RoomFor> = {}): RoomFor => ({
    room: HELD_LONG,
    side,
    leverageBps: 200_000,
    held: long,
    ...given,
  });
  const market = { type: 'market', price: '47000', waits: false } as const;
  const limit = (price: string) => ({ type: 'limit', price, waits: false }) as const;

  // Catches: a largest order below the exchange's own, from a margin that may leave the account instead of one that may trade, or for
  // the wrong side; and a Max that the ticket's own margin check then refuses.
  it('is the largest order of that side, and one step more is short', () => {
    for (const [side, size, more] of [
      ['buy', '0.00622', '0.00623'],
      ['sell', '0.01022', '0.01023'],
    ] as const) {
      const room = of(side);
      expect(roomSize(room, market, '0.00001')).toBe(size);
      expect(roomSize(room, limit('46794'), '0.00001')).toBe(size);
      const short = (asked: string) =>
        marginShortfall({
          cost: roomTaken(room, [{ ...market, size: asked }]),
          free: roomMargin(room),
          reduceOnly: false,
          side,
          size: asked,
          position: long,
        });
      expect([short(size), short(more)]).toEqual([null, '0.023397']);
    }
  });

  // Catches: a limit order counted at the mark: the exchange took 0.01188 at 23,400 with 0.00792 the most at the mark, left exactly
  // 4.617088 free, and refused 0.00751 at 60,000.
  it('counts a resting order at its own price: a buy below the mark takes less, a sell above it takes more', () => {
    const flat = (side: 'buy' | 'sell') => of(side, { room: FLAT, held: undefined });
    const taken = roomTaken(flat('buy'), [{ ...limit('23400'), size: '0.01188' }])!;
    expect(formatAmount(parseAmount('18.516688') - parseAmount(taken))).toBe('4.617088');
    expect(roomSize(flat('buy'), limit('23400'), '0.00001')).toBe('0.01582');
    expect(roomSize(flat('sell'), limit('60000'), '0.00001')).toBe('0.00617');
    expect(roomSize(flat('buy'), limit('60000'), '0.00001')).toBe('0.00792');
  });

  // Catches: a leverage picked but not signed that leaves the position held at its old margin, so the ticket promises too much.
  it('a lower leverage takes more margin for the position held, and frees more when the order closes it', () => {
    expect(roomMargin(of('buy', { leverageBps: 100_000 }))).toBe('9.873534');
    expect(roomMargin(of('sell', { leverageBps: 100_000 }))).toBe('28.591134');
    expect(roomSize(of('buy', { leverageBps: 100_000 }), market, '0.00001')).toBe('0.00211');
    expect(roomMargin(of('buy', { leverageBps: 100_000, held: undefined }))).toBe('14.552934');
  });
});

const basis = (side: 'buy' | 'sell', change: Partial<ExitBasis> = {}): ExitBasis => ({
  side,
  entry: '60000',
  size: '0.5',
  entryFeeBps: '5.5',
  exitFeeBps: '5.5',
  stepAt: (price) => priceStepOf({ tickSize: '0.1', priceSignificantFigures: 5 }, price),
  ...change,
});
const priced = (...given: Parameters<typeof exitPriceOf>) => {
  const at = exitPriceOf(...given);
  return at.ok ? at.price : at.reason;
};

describe('a take profit or stop loss typed as a percentage or money', () => {
  // Catches: a stop rounded to a price that loses more than was typed, or a target that wins less, on either side.
  it.each(['buy', 'sell'] as const)('%s: money typed is never beaten by the loss, and always reached by the win, fees counted', (side) => {
    for (const amount of ['50', '100', '333.33', '5000']) {
      const stop = priced('stop_loss', { unit: 'money', text: amount }, basis(side));
      const target = priced('take_profit', { unit: 'money', text: amount }, basis(side));
      const lost = parseAmount(exitResultAt(stop, basis(side))!.money!);
      const won = parseAmount(exitResultAt(target, basis(side))!.money!);
      const step = parseAmount('1');
      expect(-lost <= parseAmount(amount) && -lost > parseAmount(amount) - step, `${side} loses ${amount} at ${stop}`).toBe(true);
      expect(won >= parseAmount(amount) && won < parseAmount(amount) + step, `${side} wins ${amount} at ${target}`).toBe(true);
    }
  });

  // Catches: a short's stop put below its entry, or a price between two steps of the venue; both are valid numbers and the venue would refuse or fire them.
  it('moves the right way from the entry on each side, on a price the venue takes', () => {
    const five = { unit: 'percent', text: '5' } as const;
    expect(priced('take_profit', five, basis('buy'))).toBe('63000');
    expect(priced('stop_loss', five, basis('buy'))).toBe('57000');
    expect(priced('take_profit', five, basis('sell'))).toBe('57000');
    expect(priced('stop_loss', five, basis('sell'))).toBe('63000');
    expect(priced('stop_loss', { unit: 'percent', text: '0.333' }, basis('buy'))).toBe('59801');
    expect(priced('stop_loss', { unit: 'percent', text: '0.333' }, basis('sell'))).toBe('60199');
  });

  // Catches: a figure that has no price (fees above the loss, a fall past zero, no size) turned into one anyway.
  it('says why there is no price instead of making one up', () => {
    expect(priced('stop_loss', { unit: 'money', text: '10' }, basis('buy'))).toBe('under_fees');
    expect(priced('stop_loss', { unit: 'percent', text: '100' }, basis('buy'))).toBe('past_zero');
    expect(priced('take_profit', { unit: 'money', text: '40000' }, basis('sell'))).toBe('past_zero');
    expect(priced('stop_loss', { unit: 'money', text: '10' }, basis('buy', { size: '' }))).toBe('no_size');
    expect(priced('stop_loss', { unit: 'percent', text: '5' }, basis('buy', { entry: null }))).toBe('no_entry');
    expect(priced('stop_loss', NO_EXIT, basis('buy'))).toBe('blank');
    expect(exitResultAt('57000', basis('buy', { exitFeeBps: null }))).toEqual({ money: '-1500', afterFees: false, movePercent: '-5' });
    expect(exitResultAt('57000', basis('buy', { size: '' }))).toEqual({ money: null, afterFees: false, movePercent: '-5' });
  });

  // Catches: an exit that moves when the trader only changes how it is shown, because each change rounded it again.
  it('shows one exit the same in every unit, and the typed text as typed', () => {
    const typed = { unit: 'percent', text: '5.0' } as const;
    expect(exitShownIn('percent', 'stop_loss', typed, basis('buy'))).toBe('5.0');
    expect(exitShownIn('price', 'stop_loss', typed, basis('buy'))).toBe('57000');
    expect(exitShownIn('money', 'stop_loss', typed, basis('buy'))).toBe('1532.17');
  });
});
