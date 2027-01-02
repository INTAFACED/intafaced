import { describe, expect, it } from 'vitest';
import { add, dec, str } from '../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { hurtFixture, stopOrder, waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import { orderOf, tradeEventOf } from './account';
import { firedOf } from './orders/guards';
import { waitingSize } from '../base/waiting-size';
import { whatIf } from './act';
import { coinPrice, dayMove, exitTold, slippageBps, standsAt } from './figures';
import type { SoFar } from './orders/so-far';
import { cents } from './orders/words';
import { tradesOf, untoldOf, walked } from './trades-of';

describe('what a size costs in the book', () => {
  const book = {
    asks: [
      { price: '100', size: '10' },
      { price: '101', size: '1000' },
    ],
    bids: [{ price: '99', size: '20' }],
  };
  it('costs nothing at the best price, and more where the order runs deeper', () => {
    const cost = slippageBps(book);
    expect(cost['1000']?.buy).toBe('0');
    // 1,000 at 100 and 4,000 at 101: 49.60396 coins for 5,000
    expect(Number(cost['5000']?.buy)).toBeCloseTo(79.84, 2);
  });
  it('says nothing about a size the book cannot fill', () => {
    const cost = slippageBps(book);
    expect(cost['5000']?.sell).toBeNull();
    expect(cost['1000000']?.buy).toBeNull();
    expect(slippageBps({ asks: [], bids: [] })['1000']).toEqual({ buy: null, sell: null });
  });
});

// Catches: a coin without any price, so that nothing on the screens can buy it and what a person owns of it is worth nothing.
describe('what a coin costs, where the exchange publishes a mark for futures only', () => {
  it.each([
    ['the last trade', { last: '60005', bid: '60000', ask: '60010' }, '60005'],
    ['what is bid, when the last trade was lower', { last: '58000', bid: '60000', ask: '60010' }, '60000'],
    ['what is asked, when it was higher', { last: '61000', bid: '60000', ask: '60010' }, '60010'],
    ['the middle, when nothing was traded yet', { last: null, bid: '60000', ask: '60010' }, '60005'],
    ['the last trade, when nobody offers', { last: '60005', bid: null, ask: null }, '60005'],
    ['nothing anybody knows, from one side alone', { last: null, bid: '60000', ask: null }, null],
  ])('is %s', (_name, row, price) => expect(coinPrice(row)).toBe(price));
});

// Catches: a loss drawn as if the stop weren't there, and a profit drawn past the target.
describe('a position at another price', () => {
  const at = (trigger: string) => ({ trigger }) as never;
  const held = { side: 'long', size: '0.004', entry: '47160', stop: at('46212'), target: at('48000'), liquidation: null } as const;
  const say = (one: Parameters<typeof standsAt>[0], price: string) => {
    const { profit, parted: _parted, ...rest } = standsAt(one, price);
    return { ...rest, profit: str(profit) };
  };
  it('stops at its stop, at its target, and at a liquidation that comes before the stop', () => {
    expect(say(held, '44802')).toEqual({ ends: 'stop', price: '46212', profit: '-3.792' });
    expect(say(held, '50000')).toEqual({ ends: 'target', price: '48000', profit: '3.36' });
    expect(say({ ...held, liquidation: '46500' }, '44802')).toEqual({ ends: 'liquidation', price: '46500', profit: '-2.64' });
    expect(say(held, '47000')).toEqual({ ends: null, price: '47000', profit: '-0.64' });
  });
  it('does the same for a short', () => {
    const short = { ...held, side: 'short', stop: at('48000'), target: at('46000') } as const;
    expect(say(short, '50000')).toEqual({ ends: 'stop', price: '48000', profit: '-3.36' });
    expect(say(short, '45000')).toEqual({ ends: 'target', price: '46000', profit: '4.64' });
  });
});

// Catches: a stop for a part drawn as if it closed everything, and the farther of two targets counted before the nearer one.
describe('a position with an exit for a part', () => {
  const guard = (kind: 'stop' | 'target', trigger: string, covers: string) =>
    ({ orderId: trigger, kind, trigger, covers, state: 'armed', rests: 'exchange' }) as const;
  const held = { side: 'long', size: '2', entry: '100', stop: null, target: null, liquidation: null } as const;
  it('closes that part there, and the rest goes on', () => {
    // half of 2 leaves at 95 for −5, the other one stands at 90 for −10
    expect(standsAt({ ...held, stop: { trigger: '95', covers: '0.5' } }, '90')).toEqual({
      ends: null,
      price: '90',
      profit: dec('-15'),
      parted: true,
    });
    // 1 leaves at 110 for 10, the last one at 120 for 20: 120 for both would be 40, so no one price may stand for the whole
    const guards = [guard('target', '120', '1'), guard('target', '110', '1'), guard('stop', '95', '2')];
    expect(standsAt({ ...held, guards }, '130')).toEqual({ ends: 'target', price: '120', profit: dec('30'), parted: true });
    expect(standsAt({ ...held, guards }, '115')).toEqual({ ends: null, price: '115', profit: dec('25'), parted: true });
    // two halves at the same price leave at one: −5 each
    const twice = [guard('stop', '95', '1'), { ...guard('stop', '95', '1'), orderId: 'other' }];
    expect(standsAt({ ...held, guards: twice }, '90')).toEqual({ ends: 'stop', price: '95', profit: dec('-10'), parted: false });
    // the rest is liquidated at 80 after half was stopped at 95: −5 and −20
    const near = { ...held, liquidation: '80', guards: [guard('stop', '95', '1')] };
    expect(standsAt(near, '70')).toEqual({ ends: 'liquidation', price: '80', profit: dec('-25'), parted: true });
  });
});

// Catches: what a position makes at a price without the orders that fill on the way there: one that adds past its stop, or one that closes a part.
describe('a position with orders that fill on the way', () => {
  const MARKET = 'BTC-PERP';
  const held = {
    ...hurtFixture('isolated').positions[0]!,
    symbol: MARKET,
    side: 'long',
    size: '2',
    entryPrice: '100',
    markPrice: '100',
  } as const;
  const rests = (id: string, side: 'buy' | 'sell', price: string, more: Partial<VenueOrder> = {}) =>
    waitingOrder({ symbol: MARKET, side, price, venueOrderId: id, venueClientOrderId: id, ...more });
  const at = (price: string, orders: VenueOrder[], end: string | null = null) => {
    const position: VenuePosition = { ...held, unrealisedPnl: '0', liquidationPrice: end ? { known: true, value: end } : { known: false } };
    const then = whatIf({ [MARKET]: price }, { account: { ...hurtFixture('isolated'), positions: [position], orders }, sums: NOW_SUMS });
    return [then.positions[0], then.equity];
  };
  const NOW_SUMS = { equity: '1000', free: '500', marginUsed: '20' };
  const stop = stopOrder(MARKET, 'sell', '90', '2');
  // Catches: the rounding of the exchange's entry taken for a gain. "If it falls 0% you gain $0.58" (a tester, 25 Dec 2026).
  it('adds only what the move itself makes to what the exchange says it makes now', () => {
    const now = { ...held, side: 'short', size: '13.7', entryPrice: '100.1', unrealisedPnl: '1.95' } as const;
    const move = (price: string) => {
      const own = { ...hurtFixture('isolated'), positions: [{ ...now, liquidationPrice: { known: false } } as VenuePosition], orders: [] };
      const then = whatIf({ [MARKET]: price }, { account: own, sums: NOW_SUMS });
      return [then.change, then.openProfit, then.positions[0]?.profit, then.equity];
    };
    // 13.7 × (100.1 − 100) is 1.37, and the exchange says 1.95 because it bought at 100.1423…
    expect(move('100')).toEqual(['0', '1.95', '1.95', '1000']);
    expect(move('105')).toEqual(['-68.5', '-66.55', '-66.55', '931.5']);
    expect(move('95')).toEqual(['68.5', '70.45', '70.45', '1068.5']);
  });
  it('counts them, each at its own price, and says how many', () => {
    // the stop closes 2 at 90 for −20, and before it 1 was bought at 95, which stands at 85 for −10
    expect(at('85', [stop, rests('a', 'buy', '95')])).toEqual([
      expect.objectContaining({
        price: '85',
        profit: '-30',
        ends: null,
        fills: 1,
        met: [
          { what: 'buy', price: '95' },
          { what: 'stop', price: '90' },
        ],
      }),
      '970',
    ]);
    // one that closes 1 at 110 for 10; the other 1 stands at 120 for 20
    expect(at('120', [rests('b', 'sell', '110', { reduceOnly: true })])).toEqual([
      expect.objectContaining({ price: '120', profit: '30', ends: null, fills: 1 }),
      '1030',
    ]);
    // 3 are liquidated at 80: 2 for −40, and the one that was bought at 95 for −15
    expect(at('70', [rests('a', 'buy', '95')], '80')[0]).toMatchObject({ price: '80', profit: '-55', ends: 'liquidation' });
    // both leave at 110, so nothing stands at 120
    expect(at('120', [rests('c', 'sell', '110', { reduceOnly: true, remaining: '2' })])[0]).toMatchObject({ price: '110', profit: '20' });
  });
  it('is the same as before where none fills', () => {
    const [then] = at('85', [stop, rests('d', 'buy', '80')]);
    expect(then).toMatchObject({ price: '90', profit: '-20', ends: 'stop' });
    expect(then).not.toHaveProperty('fills');
  });
});

// Catches: "If every price falls 10%" without the order that fills and stops out inside that fall, so the account looked $15 better (a tester, 26 Dec 2026).
describe('an order that waits where no position stands', () => {
  const XRP = 'XRP-PERP';
  const account = hurtFixture('isolated');
  const market = { ...account.markets![0]!, symbol: XRP, mark: { known: true, value: '0.809' } } as const;
  const buy = waitingOrder({ symbol: XRP, side: 'buy', price: '0.76', remaining: '657', venueClientOrderId: '0xA1' });
  const its = { ...stopOrder(XRP, 'sell', '0.7372', '657'), waitsForEntry: true, venueClientOrderId: '0xA2' };
  const at = (price: string, orders: VenueOrder[], mark: (typeof account.markets & {})[number]['mark'] = market.mark) =>
    whatIf(
      { [XRP]: price },
      {
        account: { ...account, positions: [], orders, markets: [{ ...market, mark }] },
        sums: { equity: '1000', free: '500', marginUsed: '0' },
      },
    );
  it('opens at its own price and leaves at the stop that came with it', () => {
    // 657 × (0.7372 − 0.76)
    expect(at('0.7281', [buy, { ...its, parentClientOrderId: '0xa1' }])).toMatchObject({
      change: '-14.9796',
      equity: '985.0204',
      opened: [
        {
          market: XRP,
          profit: '-14.9796',
          ends: 'stop',
          met: [
            { what: 'buy', price: '0.76' },
            { what: 'stop', price: '0.7372' },
          ],
        },
      ],
    });
    // 657 × (0.75 − 0.76): filled, and still open there
    expect(at('0.75', [buy, { ...its, parentClientOrderId: '0xa1' }]).opened).toMatchObject([{ profit: '-6.57', ends: null }]);
  });
  it('is in no sum where the price doesn’t reach it, or where it only closes', () => {
    for (const orders of [[buy], [{ ...buy, side: 'sell', reduceOnly: true } as VenueOrder]]) {
      const then = at('0.77', orders);
      expect(then.change).toBe('0');
      expect(then).not.toHaveProperty('opened');
    }
  });
  // Catches: a loss up to a stop that the trade never reaches, because the exchange has closed it by force before that (#19187).
  it('ends where its own margin is gone, before a stop that lies beyond that', () => {
    const tiers = {
      known: true,
      value: [{ minNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
    };
    const set = (marginMode: 'isolated' | 'cross', leverageBps: number, orders: VenueOrder[], price = '0.7281') =>
      whatIf(
        { [XRP]: price },
        {
          account: {
            ...account,
            positions: [],
            orders,
            markets: [{ ...market, tickSize: '0.0001', marginTiers: tiers } as typeof market],
            set: new Map([[XRP, { marginMode, leverageBps }]]),
          },
          sums: { equity: '1000', free: '500', marginUsed: '0' },
        },
      );
    const stopped = { ...its, parentClientOrderId: '0xa1' };
    // 20 times: 0.038 of margin for each, of which 2.5 % of the price must stay. 0.76 − 0.038 = 0.975 × 0.74051
    for (const orders of [[buy, stopped], [buy]]) {
      const then = set('isolated', 200_000, orders);
      expect(then.opened).toMatchObject([
        {
          ends: 'liquidation',
          met: [
            { what: 'buy', price: '0.76' },
            { what: 'liquidation', price: expect.stringMatching(/^0\.7405/) },
          ],
        },
      ]);
      expect(Number(then.change)).toBeCloseTo(-657 * (0.76 - 0.7405), 1);
      // The exchange may keep the rest of the margin, and never more than that margin: 657 × 0.76 / 20
      expect(Number(then.worst)).toBeCloseTo(-24.97, 1);
    }
    // It holds until there, and with less leverage its stop comes first.
    expect(set('isolated', 200_000, [buy, stopped], '0.75').opened).toMatchObject([{ profit: '-6.57', ends: null }]);
    expect(set('isolated', 100_000, [buy, stopped]).opened).toMatchObject([{ profit: '-14.9796', ends: 'stop' }]);
    // With all of the account behind it the stop comes first as well.
    expect(set('cross', 200_000, [buy, stopped])).toMatchObject({ change: '-14.9796', opened: [{ ends: 'stop' }] });
  });
  it('says it isn’t counted where nobody knows whose the stop is, or what the price is now', () => {
    for (const then of [at('0.7281', [buy, its]), at('0.7281', [buy], { known: false } as never)]) {
      expect(then.change).toBe('0');
      expect(then.opened).toMatchObject([{ market: XRP, profit: null, ends: null }]);
    }
  });
});

// Catches: a trade that lost told as one that won, because its funding or its minus sign was left out.
describe('what a finished trade earned', () => {
  const fill = (at: string, side: 'buy' | 'sell', positionBefore: string, realisedPnl: string) => ({
    fillId: at,
    symbol: 'BTC-PERP',
    side,
    amount: '1',
    price: '100',
    positionBefore,
    realisedPnl,
    venueFee: '0.5',
    builderFee: '0.1',
    filledAt: `2026-12-22T${at}:00.000Z`,
  });
  const paid = (at: string, amount: string, symbol = 'BTC-PERP') => ({ symbol, amount, periodAt: `2026-12-22T${at}:00.000Z` });
  it('counts its fees and the funding of its own time and market, and nothing else', () => {
    const fills = [fill('10:30', 'buy', '0', '0'), fill('12:30', 'sell', '1', '10')];
    const payments = [
      paid('10:00', '-50'),
      paid('11:00', '-7'),
      paid('12:00', '-5'),
      paid('12:00', '-90', 'ETH-PERP'),
      paid('13:00', '-50'),
    ];
    const [one] = tradesOf(fills as never, payments as never);
    expect(one?.result).toBe('-3.2');
  });
  // Catches: a trade that its own stop ended months ago told as ended by hand, because only the newest orders were asked (intafaced#17450).
  it('says what ended it, and that it isn’t known where the exchange no longer lists that order', () => {
    const ended = (origin?: 'user' | 'stop' | 'take_profit') =>
      tradesOf([fill('10:30', 'buy', '0', '0'), { ...fill('12:30', 'sell', '1', '10'), origin }] as never, [])[0]?.ended;
    expect([ended('stop'), ended('take_profit'), ended('user'), ended()]).toEqual(['stop', 'target', 'by hand', 'unknown']);
  });
  // Catches: the trade a turn begins left out of what closed, its fee or an hour of funding counted in both, and a trade told with a fill of it missing.
  it('tells both trades of a fill that turned, each cost once, and none that a fill is missing from', () => {
    const turn = { ...fill('11:00', 'sell', '1', '10'), amount: '3' };
    const fills = [fill('10:30', 'buy', '0', '0'), turn, { ...fill('12:30', 'buy', '-2', '-4'), amount: '2' }];
    const told = tradesOf(fills as never, [paid('11:00', '-7'), paid('12:00', '-5')] as never);
    // 0.6 + a third of 0.6, and the other two thirds + 0.6
    expect(told.map(({ side, size, result }) => [side, size, result])).toEqual([
      ['short', '2', '-10'],
      ['long', '1', '2.2'],
    ]);
    expect(tradesOf([fills[0], fill('12:30', 'sell', '2', '10'), fill('12:40', 'sell', '1', '10')] as never, [])).toEqual([]);
  });
  // Catches: Trade.size summing every add instead of reporting the largest open size held during the trade.
  it('sets size to the peak open position rather than cumulative adds', () => {
    const step = (at: string, side: 'buy' | 'sell', amount: string, price: string, positionBefore: string, realisedPnl: string) => ({
      ...fill(at, side, positionBefore, realisedPnl),
      amount,
      price,
    });
    // Long: buy 2 @ 100, sell 1 @ 110, buy 1 @ 103, sell 2 @ 116 -> peak is 2 (not 3), entry avg 101, exit avg 114.
    const [long] = tradesOf(
      [
        step('10:00', 'buy', '2', '100', '0', '0'),
        step('10:10', 'sell', '1', '110', '2', '10'),
        step('10:20', 'buy', '1', '103', '1', '0'),
        step('10:30', 'sell', '2', '116', '2', '30'),
      ] as never,
      [],
    );
    expect(long).toMatchObject({ side: 'long', size: '2', traded: '3', entry: '101', exit: '114' });
    // Scales past initial size after a partial close: buy 1, sell 0.5, buy 2 (peak 2.5), sell 2.5.
    const [grown] = tradesOf(
      [
        step('11:00', 'buy', '1', '100', '0', '0'),
        step('11:10', 'sell', '0.5', '110', '1', '5'),
        step('11:20', 'buy', '2', '100', '0.5', '0'),
        step('11:30', 'sell', '2.5', '110', '2.5', '25'),
      ] as never,
      [],
    );
    expect(grown).toMatchObject({ size: '2.5', traded: '3' });
    // Short: sell 2, buy 1, sell 1, buy 2 -> peak is 2 (not 3).
    const [short] = tradesOf(
      [
        step('12:00', 'sell', '2', '100', '0', '0'),
        step('12:10', 'buy', '1', '90', '-2', '10'),
        step('12:20', 'sell', '1', '97', '-1', '0'),
        step('12:30', 'buy', '2', '84', '-2', '30'),
      ] as never,
      [],
    );
    expect(short).toMatchObject({ side: 'short', size: '2', traded: '3', entry: '99', exit: '86' });
    // Ordinary trade without a partial-close-then-readd omits traded (equals peak size).
    const [simple] = tradesOf([step('13:00', 'buy', '2', '100', '0', '0'), step('13:10', 'sell', '2', '110', '2', '20')] as never, []);
    expect(simple?.size).toBe('2');
    expect(simple).not.toHaveProperty('traded');
  });
  // Catches: non-dollar fees (such as HYPE) subtracted directly from USDC trade results instead of marking the trade untold.
  it('treats a trade with a non-zero non-dollar fee as untold, while keeping dollar-denominated and zero fees', () => {
    const closeAt = Date.parse('2026-12-22T12:30:00.000Z');
    const hypeOpen = [
      { ...fill('10:30', 'buy', '0', '0'), venueFee: '0.5', builderFee: '0', feeAsset: 'HYPE' },
      { ...fill('12:30', 'sell', '1', '10'), feeAsset: 'USDC' },
    ];
    expect(tradesOf(hypeOpen as never, [])).toEqual([]);
    expect(untoldOf(hypeOpen as never, [])).toEqual([{ market: 'BTC-PERP', at: closeAt }]);

    const hypeCloseRebate = [
      { ...fill('10:30', 'buy', '0', '0'), feeAsset: 'USDC' },
      { ...fill('12:30', 'sell', '1', '10'), venueFee: '-0.2', builderFee: '0', feeAsset: 'HYPE' },
    ];
    expect(tradesOf(hypeCloseRebate as never, [])).toEqual([]);
    expect(untoldOf(hypeCloseRebate as never, [])).toEqual([{ market: 'BTC-PERP', at: closeAt }]);

    // A flip carrying a HYPE fee taints both the closing trade and the newly opened trade.
    const hypeFlip = [
      { ...fill('10:30', 'buy', '0', '0'), feeAsset: 'USDC' },
      { ...fill('11:00', 'sell', '1', '10'), amount: '3', venueFee: '0.5', builderFee: '0', feeAsset: 'HYPE' },
      { ...fill('12:30', 'buy', '-2', '4'), amount: '2', feeAsset: 'USDC' },
    ];
    expect(tradesOf(hypeFlip as never, [])).toEqual([]);
    expect(untoldOf(hypeFlip as never, [])).toEqual([
      { market: 'BTC-PERP', at: Date.parse('2026-12-22T11:00:00.000Z') },
      { market: 'BTC-PERP', at: closeAt },
    ]);

    // USDC-PERP normalizes to USDC; a zero fee in HYPE adds $0 and still tells the trade.
    const allowed = [
      { ...fill('10:30', 'buy', '0', '0'), venueFee: '0.5', builderFee: '0.1', feeAsset: 'USDC-PERP' },
      { ...fill('12:30', 'sell', '1', '10'), venueFee: '0', builderFee: '0', feeAsset: 'HYPE' },
    ];
    expect(tradesOf(allowed as never, []).map((one) => one.result)).toEqual(['9.4']);
    expect(untoldOf(allowed as never, [])).toEqual([]);
  });
  // Catches: perp trade events subtracting a non-dollar fee (such as HYPE) directly from USDC realised PnL into event.effect.
  it('omits event.effect on perp orders with a non-zero non-dollar fee', () => {
    const hype = tradeEventOf([{ ...fill('12:30', 'sell', '1', '10'), venueFee: '0.5', builderFee: '0', feeAsset: 'HYPE' }] as never);
    expect(hype.amount).toBe('10');
    expect(hype).not.toHaveProperty('effect');

    const mixed = tradeEventOf([
      { ...fill('12:30', 'sell', '2', '5'), venueFee: '0.1', builderFee: '0', feeAsset: 'USDC' },
      { ...fill('12:31', 'sell', '1', '5'), venueFee: '0.2', builderFee: '0', feeAsset: 'HYPE' },
    ] as never);
    expect(mixed.amount).toBe('10');
    expect(mixed).not.toHaveProperty('effect');

    const usdcPerp = tradeEventOf([
      { ...fill('12:30', 'sell', '1', '10'), venueFee: '0.5', builderFee: '0.1', feeAsset: 'USDC-PERP' },
    ] as never);
    expect(usdcPerp.effect).toBe('9.4');

    const zeroHype = tradeEventOf([{ ...fill('12:30', 'sell', '1', '10'), venueFee: '0', builderFee: '0', feeAsset: 'HYPE' }] as never);
    expect(zeroHype.effect).toBe('10');
  });
  // Catches: a buy that only opens saying "Unknown" on the desk, so that its line and the sale's don't come to the trade (seen on the beta).
  it('counts the fee of a fill that opens, so that the lines of a round trip come to its result', () => {
    const buy = { ...fill('12:30', 'buy', '0.0004', '0'), realisedPnl: null, venueFee: '0.01005', builderFee: '0', feeAsset: 'USDC' };
    const sale = { ...fill('12:31', 'sell', '0.0004', '0.038'), venueFee: '0.010068', builderFee: '0', feeAsset: 'USDC' };
    const [opened, closed] = [tradeEventOf([buy] as never), tradeEventOf([sale] as never)];
    expect(opened).toMatchObject({ amount: null, effect: '-0.01005' });
    expect(closed).toMatchObject({ amount: '0.038', effect: '0.027932' });
    // one order that closed and turned: what it closed, less both fees
    expect(tradeEventOf([sale, buy] as never)).toMatchObject({ amount: null, effect: '0.017882' });
    // a result nobody can read, a fee in another coin and a coin bought for dollars stay unknown
    for (const other of [{ realisedPnl: 'x' }, { feeAsset: 'HYPE' }, { symbol: 'HYPE-USDC' }])
      expect(tradeEventOf([{ ...buy, ...other }] as never)).not.toHaveProperty('effect');
  });
  it('keeps the minus of a loss under one dollar', () => {
    expect([cents('-0.5'), cents('-0.001'), cents('0.009'), cents('-1234.561')]).toEqual(['-0.50', '-0.01', '0.00', '-1,234.57']);
  });
  // Catches: Hyperliquid daily-aggregated funding rows (00:00 UTC) dropped on opening day, misattributed when multiple trades share a UTC
  // day, or left out without a word: 319 of 4,029 real trades showed a result that lacked funding they had paid.
  it('attributes unambiguous daily-aggregated funding (opening/middle/closing days) and gives no result where a row is shared', () => {
    const dayFill = (iso: string, side: 'buy' | 'sell', positionBefore: string, realisedPnl: string) => ({
      fillId: iso,
      symbol: 'BTC-PERP',
      side,
      amount: '1',
      price: '100',
      positionBefore,
      realisedPnl,
      venueFee: '0',
      builderFee: '0',
      filledAt: iso,
    });
    const daily = (dayIso: string, amount: string, samples?: number, side: 'long' | 'short' = 'long') => ({
      symbol: 'BTC-PERP',
      side,
      amount,
      periodAt: dayIso,
      ...(samples === undefined ? {} : { samples }),
    });
    // 1) Opening day (16:29 UTC -> 7 marks), middle day (24 marks), closing day (16:10 UTC -> 17 marks)
    const single = tradesOf(
      [dayFill('2026-11-10T16:29:00.000Z', 'buy', '0', '0'), dayFill('2026-11-12T16:10:00.000Z', 'sell', '1', '20')] as never,
      [
        daily('2026-11-10T00:00:00.000Z', '-1.4', 7),
        daily('2026-11-11T00:00:00.000Z', '-4.8', 24),
        daily('2026-11-12T00:00:00.000Z', '-3.4', 17),
      ] as never,
    );
    expect(single[0]?.result).toBe('10.4');
    // 2) Two trades on the SAME UTC day (same market/side, combined samples: 20) -> nobody knows what either came to
    const sameDay = [
      dayFill('2026-11-10T00:30:00.000Z', 'buy', '0', '0'),
      dayFill('2026-11-10T10:30:00.000Z', 'sell', '1', '5'),
      dayFill('2026-11-10T12:30:00.000Z', 'buy', '0', '0'),
      dayFill('2026-11-10T22:30:00.000Z', 'sell', '1', '6'),
    ] as never;
    const shared = walked(sameDay, [daily('2026-11-10T00:00:00.000Z', '-4', 20)] as never);
    expect(shared.ended).toEqual([]);
    expect(shared.untold.map((one) => one.at)).toEqual([Date.parse('2026-11-10T10:30:00.000Z'), Date.parse('2026-11-10T22:30:00.000Z')]);
    expect(shared.unshared.map((one) => [one.trade.exit, str(one.closed), one.funding, 'result' in one.trade])).toEqual([
      ['100', '5', null, false],
      ['100', '6', null, false],
    ]);
    // a day that came to nothing leaves both as they are
    expect(tradesOf(sameDay, [daily('2026-11-10T00:00:00.000Z', '0', 20)] as never).map((t) => t.result)).toEqual(['6', '5']);
    // External: a market has one row a day, and its side is that of the mean size. One that reads short holds these longs' hours too
    const readsShort = walked(sameDay, [daily('2026-11-10T00:00:00.000Z', '-4', 21, 'short')] as never);
    expect([readsShort.ended.length, readsShort.unshared.length]).toEqual([0, 2]);
    // 2a) A short and a long share the day's one row, whichever came first and whichever side it reads: neither is told without it
    const short = (from: string, to: string) => [dayFill(from, 'sell', '0', '0'), dayFill(to, 'buy', '-1', '5')];
    const long = (from: string, to: string) => [dayFill(from, 'buy', '0', '0'), dayFill(to, 'sell', '1', '6')];
    const [early, late] = [
      ['2026-11-10T04:30:00.000Z', '2026-11-10T05:30:00.000Z'],
      ['2026-11-10T08:30:00.000Z', '2026-11-10T10:30:00.000Z'],
    ] as const;
    for (const fills of [
      [...short(...early), ...long(...late)],
      [...long(...early), ...short(...late)],
    ])
      for (const side of ['long', 'short'] as const) {
        const both = walked(fills as never, [daily('2026-11-10T00:00:00.000Z', '-3', 3, side)] as never);
        expect([both.ended.length, both.unshared.map((one) => one.funding), both.untold.length]).toEqual([0, [null, null], 2]);
      }
    // the same short alone on its day keeps its row, and so does a long of the day before
    const apart = walked(
      [...long('2026-11-09T08:30:00.000Z', '2026-11-09T10:30:00.000Z'), ...short(...early)] as never,
      [daily('2026-11-10T00:00:00.000Z', '0.5', 1, 'short'), daily('2026-11-09T00:00:00.000Z', '-2', 2)] as never,
    );
    expect(apart.ended.map((one) => [one.trade.side, one.trade.result])).toEqual([
      ['short', '5.5'],
      ['long', '4'],
    ]);
    // 2b) One trade alone, and the row counts other hours than it was open
    const fewer = walked(
      [dayFill('2026-11-10T00:30:00.000Z', 'buy', '0', '0'), dayFill('2026-11-10T10:30:00.000Z', 'sell', '1', '5')] as never,
      [daily('2026-11-10T00:00:00.000Z', '-4', 9)] as never,
    );
    expect([fewer.ended.length, fewer.unshared.length]).toEqual([0, 1]);
    // 3) Mixed closing day: Trade 1 closed 16:10 UTC (17 marks), Trade 2 opened 17:30 UTC (still running, 6 marks), samples: 23 -> Day 2 row is of both, so neither is known
    const mixedClose = walked(
      [
        dayFill('2026-11-10T16:29:00.000Z', 'buy', '0', '0'),
        dayFill('2026-11-11T16:10:00.000Z', 'sell', '1', '10'),
        dayFill('2026-11-11T17:30:00.000Z', 'buy', '0', '0'),
      ] as never,
      [daily('2026-11-10T00:00:00.000Z', '-1.4', 7), daily('2026-11-11T00:00:00.000Z', '-4.6', 23)] as never,
    );
    expect(mixedClose.ended).toEqual([]);
    expect([mixedClose.unshared.length, mixedClose.running[0]?.funding]).toEqual([1, null]);
    // 4) Hourly rows (no samples) keep exact periodAt > openedAt && periodAt <= closedAt rule
    const hourlyOnly = tradesOf(
      [dayFill('2026-11-10T16:29:00.000Z', 'buy', '0', '0'), dayFill('2026-11-10T19:10:00.000Z', 'sell', '1', '10')] as never,
      [
        daily('2026-11-10T00:00:00.000Z', '-9'),
        daily('2026-11-10T17:00:00.000Z', '-0.5'),
        daily('2026-11-10T18:00:00.000Z', '-0.3'),
      ] as never,
    );
    expect(hourlyOnly[0]?.result).toBe('9.2');
    // 5) Held for one full hour of the day: the day's sum of that one hour stands at 00:00, before the trade began
    const oneHour = [dayFill('2026-11-10T16:29:00.000Z', 'buy', '0', '0'), dayFill('2026-11-10T17:10:00.000Z', 'sell', '1', '10')] as never;
    expect(tradesOf(oneHour, [daily('2026-11-10T00:00:00.000Z', '-0.5', 1)] as never)[0]?.result).toBe('9.5');
  });
});

// Catches: the loss of the stop placed first shown, though the price meets a nearer one before it and that one closes everything.
describe('the stop that a position shows', () => {
  const rests = (price: string, remaining: string, role = 'stop_loss') =>
    ({
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      reduceOnly: true,
      remaining,
      venueClientOrderId: `${role}:${price}`,
      trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
    }) as Partial<VenueOrder> as VenueOrder;
  const held = (end: string | null = null) =>
    ({
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      entryPrice: '100',
      markPrice: '100',
      liquidationPrice: end === null ? { known: false, none: true } : { known: true, value: end },
    }) as VenuePosition;
  const sum = { net: '-0.05', parted: false } as SoFar;
  // Leaving costs 5 hundredths of a percent, and coming in cost 0.05.
  const told = (orders: VenueOrder[], end?: string) => exitTold(held(end), orders, 'stop_loss', { sum, bps: dec('5') });
  it.each([
    // 5 down to 95, 0.0475 for leaving and 0.05 for coming in
    ['the nearer of two that each cover it all', [rests('80', '1'), rests('95', '1')], undefined, '95', '-5.0975', '-5', undefined],
    // 0.6 leaves at 95 and the other 0.4 at 90: 3 + 4, and 0.0285 + 0.018 + 0.05
    ['two parts, each at its own price', [rests('90', '1'), rests('95', '0.6')], undefined, '95', '-7.0965', '-7', undefined],
    ['one for the whole position, which the exchange writes with size 0', [rests('95', '0')], undefined, '95', '-5.0975', '-5', undefined],
    ['a part, and no more than that', [rests('95', '0.25')], undefined, '95', null, '-1.25', '0.25', '0.75'],
    ['only what comes before the liquidation', [rests('95', '0.25'), rests('80', '1')], '85', '95', null, '-1.25', '0.25', '0.75'],
    ['nothing, when the liquidation comes before all of them', [rests('80', '1')], '85', '80', null, '0', '0', '1'],
  ] as const)('counts %s', (_name, orders, end, trigger, result, open, covers, bare?: string) => {
    expect(told([...orders], end)).toEqual({
      orderId: `stop_loss:${trigger}`,
      trigger,
      result,
      open,
      // the price stands at the entry: what lies ahead is the result without the 0.05 for coming in
      ...(result === null ? {} : { ahead: str(add(dec(result)!, dec('0.05')!)) }),
      ...(covers === undefined ? {} : { covers, bare }),
    });
  });
  // Catches: one stop that the risk list and the notice of the closed app call no protection, and every row calls whole (`coverOfStops` is the one judge).
  it('says of a stop that would close all of it when nobody can count on that', () => {
    const unsure = (position: VenuePosition, ...orders: VenueOrder[]) =>
      exitTold(position, orders, 'stop_loss', { sum, bps: dec('5') })?.unsure;
    const unknown = { ...held(), liquidationPrice: { known: false } } as VenuePosition;
    const limit = { ...rests('95', '1'), type: 'limit' } as VenueOrder;
    expect([unsure(held(), rests('95', '1')), unsure(held('90'), rests('95', '1'))]).toEqual([undefined, undefined]);
    expect([unsure(held(), limit), unsure(unknown, rests('95', '1')), unsure(unknown, limit)]).toEqual(['limit', 'end', 'limit']);
    // One that counts stands behind it, for all of it.
    expect(unsure(held(), limit, rests('80', '0'))).toBeUndefined();
  });
  // Catches: "Comes next: stop −$2,247.37" beside "$2,248.80 from now" for the same stop, on one page (seen on the beta).
  it('counts what lies ahead from the price of now', () => {
    const ahead = (markPrice: string, side: 'long' | 'short', at: string) =>
      exitTold({ ...held(), side, markPrice }, [{ ...rests(at, '1'), side: side === 'long' ? 'sell' : 'buy' }], 'stop_loss', {
        sum,
        bps: dec('5'),
      })?.ahead;
    expect([ahead('110', 'long', '95'), ahead('97', 'long', '95'), ahead('90', 'short', '105')]).toEqual([
      '-15.0475',
      '-2.0475',
      '-15.0525',
    ]);
  });
});

// Catches: the total fell by $190 and "in 24h" by $6, because the price was new and its percentage up to half a minute old (seen on the beta).
it('counts the day of a price from where it began to that very price', () => {
  const row = { open: '47000', changePct: '0.057' };
  expect([dayMove(row, '49820'), dayMove(row, '48880'), dayMove(row, '46530')]).toEqual(['0.06', '0.04', '-0.01']);
  expect(dayMove({ open: null, changePct: '0.057' }, '49820')).toBe('0.057');
  expect([dayMove({}, '49820'), dayMove(undefined, '49820')]).toEqual([null, null]);
});

// Catches: a smaller closing order counted as a trade while its remaining quantity and the triggered stop are both still known.
it('knows the remainder of a reduced order even when its trades are unavailable', () => {
  const stop = stopOrder('ETH-PERP', 'sell', '1500', '0.0089');
  const order = {
    ...stop,
    amount: '0.0127',
    filled: '0.0038',
    fillUnverified: true,
    status: 'partially_filled',
    trigger: { ...stop.trigger!, state: 'triggered' },
  } as const;
  const shown = orderOf(order, 0);
  expect(shown.filled).toEqual({ remaining: '0.0089' });
  expect(waitingSize(shown)).toBe('0.0089');
  expect(firedOf({ symbol: stop.symbol, side: 'long', size: '0.02' }, [order])).toMatchObject({ left: '0.0089', done: null });
});

// Catches: a take profit that fired in a thin book counted neither as an exit that waits nor as one that fired (#22598), or taken for a stop.
it('tells a take profit that still fills apart from a stop that does', () => {
  const resting = stopOrder('ETH-PERP', 'sell', '3100', '0.1696');
  const filling = {
    ...resting,
    amount: '0.2',
    filled: '0.0304',
    status: 'partially_filled',
    trigger: { ...resting.trigger!, role: 'take_profit', state: 'triggered' },
  } as const;
  const trade = { symbol: 'ETH-PERP', side: 'long', size: '0.5696' } as const;
  expect(firedOf(trade, [filling], 'target')).toEqual({ trigger: '3100', done: '0.0304', left: '0.1696' });
  expect(firedOf(trade, [filling])).toBeNull();
  const waiting = { ...filling, trigger: { ...filling.trigger, state: 'waiting' } } as const;
  expect(firedOf(trade, [waiting], 'target')).toBeNull();
});
