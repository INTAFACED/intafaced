import { venuePositionSchema } from '@intafaced/contracts/trade-venue-door';
import { describe, expect, it } from 'vitest';
import { SCALE, dec } from '../../../data/decimal';
import type { VenuePosition } from '../venue-api';
import { followedStop, hurtFixture as account, stopOrder, waitingOrder } from './__fixtures__/hurt-fixture';
import {
  addingOrders,
  coverOf,
  exitsOf,
  firstOut,
  kindOf,
  moveBy,
  moveOnly,
  percentMove,
  poolsOf,
  stopToOffer,
  weekendOf,
  type HurtAccount,
} from './hurt';

/** The one market moves this share of the way to the liquidation price the exchange reports; 1004 is just past it. */
const toward = (position: VenuePosition, permille: bigint) => (symbol: string) => {
  if (symbol !== position.symbol || !position.liquidationPrice.known) return null;
  const mark = dec(position.markPrice)!;
  return ((((dec(position.liquidationPrice.value)! - mark) * SCALE) / mark) * permille) / 1000n;
};
const goes = (held: HurtAccount, position: VenuePosition, permille: bigint) =>
  moveBy(held, toward(position, permille)).closes.some((one) => one.position === position && one.by === 'liquidation');

const btc = (more: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: '1',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '10',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '91' },
  ...more,
});
const stopAt = (price: string, remaining = '1', type?: string) => stopOrder('BTC-PERP', 'sell', price, remaining, type);
const falls = (percent: string) => (_symbol: string) => percentMove(percent, true);
const one = (position: VenuePosition, more: Partial<HurtAccount> = {}): HurtAccount => ({
  positions: [position],
  orders: [],
  protections: [],
  markets: [],
  mode: 'unified',
  crossAvailable: null,
  ...more,
});

describe('a liquidation comes where the exchange says it does', () => {
  for (const name of ['isolated', 'sharedStocks', 'ownBesideShared', 'mixed', 'twoAccounts'] as const) {
    const held = account(name);
    for (const position of held.positions.filter((p) => p.liquidationPrice.known)) {
      it(`${name}: ${position.marginMode} ${position.side} ${position.symbol}`, () => {
        expect([goes(held, position, 996n), goes(held, position, 1004n)]).toEqual([false, true]);
        // The same answer from the rest of the account when the exchange says nothing about this one.
        const unread: VenuePosition = { ...position, liquidationPrice: { known: false } };
        const rest = { ...held, positions: held.positions.map((p) => (p === position ? unread : p)) };
        const reached = (permille: bigint) => moveBy(rest, toward(position, permille)).closes.some((c) => c.position === unread);
        expect([reached(996n), reached(1004n)]).toEqual([false, true]);
      });
    }
  }

  it('a shared margin goes as a whole, and a position with a margin of its own goes alone', () => {
    const held = account('ownBesideShared');
    const own = held.positions.find((p) => p.marginMode === 'isolated')!;
    const { first } = firstOut(held);
    expect(first).toMatchObject({ position: own, together: null });
    const shared = firstOut({ ...held, positions: held.positions.filter((p) => p !== own) }).first!;
    expect(shared.together).toHaveLength(5);
    const { closes } = moveBy(held, toward(shared.position, 1004n));
    expect(closes.map((c) => c.position)).toEqual(shared.together);
  });

  it('stocks and coins with separate accounts at the exchange don’t pay for each other', () => {
    const held = account('twoAccounts');
    const coin = held.positions.find((p) => p.marginMode === 'cross')!;
    expect(moveBy(held, toward(coin, 1004n)).closes.map((c) => c.position)).toEqual([coin]);
  });

  it('the exchange contradicts its own margin rates: the positions are named as unknown and nothing is claimed', () => {
    const held = account('contradicts');
    const { closes, unknown } = moveBy(held, () => percentMove('50', false));
    expect(closes).toEqual([]);
    expect(unknown).toHaveLength(3);
  });

  it('already past its liquidation price: it is out at once', () => {
    const held = account('past');
    expect(firstOut(held).first!.away.startsWith('-')).toBe(true);
    expect(moveBy(held, falls('1')).closes).toMatchObject([{ by: 'liquidation' }]);
  });
});

describe('what a move costs', () => {
  it('a stop on the way ends the loss there, one behind the liquidation does nothing', () => {
    expect(moveBy(one(btc(), { orders: [stopAt('97')] }), falls('5'))).toMatchObject({
      change: '-3',
      closes: [{ by: 'stop', at: '97', whole: true }],
    });
    expect(moveBy(one(btc(), { orders: [stopAt('90')] }), falls('12'))).toMatchObject({
      change: '-10',
      closes: [{ by: 'liquidation', at: '91' }],
    });
  });

  it('a stop for a part of it: the rest goes on', () => {
    const { change, closes } = moveBy(one(btc(), { orders: [stopAt('98', '0.5')] }), falls('4'));
    expect([change, closes]).toMatchObject(['-3', [{ by: 'stop', whole: false }]]);
  });

  // Catches: what is left behind a stop for a part judged by the liquidation of the whole, which comes before its own does.
  it.each([
    // Worth 13.55 now, because 13.55 - 9 = 5% of 91. Once half is closed at 96, 11.55 - 0.5 x (100 - p) = 5% of 0.5 x p at 80.947.
    ['long', '91', '96', ['88', '80.96', '80.93'], '-13.55'],
    // 109 the other way: worth 14.45, and once half is closed at 104, 12.45 - 0.5 x (p - 100) = 5% of 0.5 x p at 118.952.
    ['short', '109', '104', ['112', '118.93', '118.97'], '-14.45'],
  ] as const)('a stop for a part of a %s that shares its margin moves the liquidation of the rest', (side, value, stop, prices, all) => {
    const held = btc({ side, marginMode: 'cross', liquidationPrice: { known: true, value } });
    const market: NonNullable<HurtAccount['markets']>[number] = {
      symbol: 'BTC-PERP',
      tickSize: '1',
      marginTiers: { known: true, value: [{ maintenanceRate: '0.05' }] },
      listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
    } as never;
    const orders = [stopOrder('BTC-PERP', side === 'long' ? 'sell' : 'buy', stop, '0.5')];
    const at = (price: string, markets = [market]) =>
      moveBy(one(held, { orders, markets, mode: 'standard' }), () => dec(price)! / 100n - SCALE);
    const out = (price: string) => at(price).closes.some((close) => close.by === 'liquidation');
    expect(prices.map(out)).toEqual([false, false, true]);
    expect(at(prices[2]).change).toBe(all);
    expect(at(prices[0], [{ ...market, marginTiers: { known: false } }]).unknown).toEqual([held]);
  });

  it('a stop that may not fill is not counted on, and is named: a limit stop, and one only our server follows', () => {
    const held = btc();
    const protections = [followedStop({ symbol: 'BTC-PERP', side: 'sell', quantity: '1', triggerPrice: '96', currentTrigger: '97' })];
    expect(moveBy(one(held, { protections }), falls('5'))).toMatchObject({ change: '-5', closes: [], passed: [held] });
    expect(moveBy(one(held, { orders: [stopAt('97', '1', 'limit')] }), falls('5'))).toMatchObject({ change: '-5', passed: [held] });
  });

  it('a stop on the whole position, which the exchange writes with size 0, closes all of it', () => {
    const { change, closes } = moveBy(one(btc(), { orders: [stopAt('97', '0')] }), falls('5'));
    expect([change, closes]).toMatchObject(['-3', [{ by: 'stop', whole: true }]]);
  });

  it('a stop where nobody says when the position is liquidated: named as unknown, not as closed in time', () => {
    const held = btc({ liquidationPrice: { known: false } });
    expect(moveBy(one(held, { orders: [stopAt('97')] }), falls('5')).unknown).toEqual([held]);
  });

  it('a shared margin that runs out costs all it holds, not more', () => {
    const held = account('sharedStocks');
    const { change, closes } = moveBy(held, () => percentMove('90', false));
    expect(closes).toHaveLength(held.positions.length);
    expect(moveBy(held, () => percentMove('95', false)).change).toBe(change);
    // Without the liquidation the same move would have cost more than the account holds.
    const short = held.positions.reduce((sum, p) => sum + (p.side === 'short' ? 1 : -1) * Number(p.size) * Number(p.markPrice), 0);
    expect(-Number(change)).toBeLessThan(short * 0.9);
  });

  it('a waiting order that would open something is named, not counted', () => {
    const order = waitingOrder({ symbol: 'BTC-PERP', side: 'buy', price: '98' });
    const { change, reached } = moveBy(one(btc(), { orders: [order] }), falls('5'));
    expect([change, reached]).toEqual(['-5', [order]]);
    expect(moveBy(one(btc(), { orders: [order] }), falls('1')).reached).toEqual([]);
  });
});

// Catches: a calm answer beside a stop that can't help. Every one of these is a valid order, so nothing else would notice.
describe('which stops count', () => {
  const cover = (orders: ReturnType<typeof stopAt>[], more: Partial<HurtAccount> = {}, held = btc()) =>
    coverOf(held, { ...one(held), orders, ...more });
  const unread = { liquidationPrice: { known: false } } as const;
  it.each([
    ['the whole of it, before the liquidation', cover([stopAt('95')]), { kind: 'whole', price: '95', not: null }],
    ['size 0 is the whole position', cover([stopAt('95', '0')]), { kind: 'whole', covers: '1' }],
    ['two that make up the whole', cover([stopAt('95', '0.4'), stopAt('93', '0.6')]), { kind: 'whole', price: '95' }],
    ['only a part', cover([stopAt('95', '0.4')]), { kind: 'part', covers: '0.4' }],
    [
      'a part, and the rest too late',
      cover([stopAt('95', '0.4'), stopAt('90', '0.6')]),
      { kind: 'part', not: { price: '90', worth: 'late' } },
    ],
    ['behind the liquidation', cover([stopAt('90')]), { kind: 'none', not: { price: '90', worth: 'late' } }],
    ['at the liquidation price itself', cover([stopAt('91')]), { kind: 'none', not: { worth: 'late' } }],
    ['a limit stop', cover([stopAt('95', '1', 'limit')]), { kind: 'none', not: { worth: 'limit' } }],
    ['nobody says where the liquidation is', cover([stopAt('95')], {}, btc(unread)), { kind: 'none', not: { worth: 'unsure' } }],
    ['never liquidated', cover([stopAt('95')], {}, btc({ liquidationPrice: { known: false, none: true } })), { kind: 'whole' }],
    ['stops not read', cover([], { orders: null }), { kind: 'unread' }],
  ])('%s', (_name, got, meant) => expect(got).toMatchObject(meant));

  it('a target, and a stop our server follows, are no protection', () => {
    const target = { ...stopAt('110'), trigger: { ...stopAt('110').trigger!, role: 'take_profit' } };
    expect(cover([target])).toMatchObject({ kind: 'none', not: null });
    const protections = [followedStop({ symbol: 'BTC-PERP', side: 'sell', quantity: '1', triggerPrice: '95' })];
    expect(cover([], { protections })).toMatchObject({ kind: 'none', not: { price: '95', worth: 'server' } });
  });

  it('a short: a stop above the liquidation price is the late one', () => {
    const short = btc({ side: 'short', liquidationPrice: { known: true, value: '110' } });
    const at = (price: string) => cover([stopOrder('BTC-PERP', 'buy', price, '1')], {}, short).kind;
    expect([at('105'), at('111')]).toEqual(['whole', 'none']);
  });
});

it('a waiting order adds when it opens, grows or turns a position; one that closes, a stop and spot don’t', () => {
  const order = (more: Partial<Parameters<typeof waitingOrder>[0]>) =>
    waitingOrder({ symbol: 'BTC-PERP', side: 'buy', price: '98', ...more });
  const adding = [
    order({}),
    order({ symbol: 'ETH-PERP', side: 'sell', price: '10', remaining: '2' }),
    order({ side: 'sell', price: '105', remaining: '3' }),
  ];
  const not = [order({ side: 'sell', price: '105' }), stopAt('95'), order({ symbol: 'BTC/USDC' }), order({ status: 'cancelled' })];
  const { orders, worth } = addingOrders(one(btc(), { orders: [...adding, ...not] }));
  expect([orders, worth]).toEqual([adding, '433']);
});

it('a missing stop is offered 3% away, or half way to the liquidation when that is nearer', () => {
  expect(stopToOffer(btc())).toBe('97');
  expect(stopToOffer(btc({ liquidationPrice: { known: true, value: '96' } }))).toBe('98');
  expect(stopToOffer(btc({ side: 'short', liquidationPrice: { known: true, value: '110' } }))).toBe('103');
  expect(stopToOffer(btc({ liquidationPrice: { known: true, value: '101' } }))).toBeNull();
});

// Catches: a margin below zero refused by the app's own contract, and with it every position of that person.
it('an isolated position whose winnings were taken out has a margin below zero: it is read, and still judged', () => {
  const held = account('twoAccounts');
  const taken = held.positions.find((position) => position.marginMode === 'isolated')!;
  expect(venuePositionSchema.safeParse(taken).success).toBe(true);
  expect(taken.margin).toBe('-3.765576');
  expect([goes(held, taken, 996n), goes(held, taken, 1004n)]).toEqual([false, true]);
});

// Catches: a read that failed turned into a fact about the account.
it('without the account’s mode, stocks and coins that may share a margin are named as unknown', () => {
  const shared = (held: HurtAccount) => held.positions.filter((position) => position.marginMode === 'cross');
  const unread = account('noPrice', { mode: null });
  expect(moveBy(unread, falls('10'))).toMatchObject({ unknown: shared(unread), closes: [] });
  expect(moveBy(account('noPrice', { mode: 'portfolio_margin' }), falls('10')).unknown).toHaveLength(8);
  // The exchange's own markets share one margin in every mode.
  const coins = account('mixed', { mode: null });
  const own = { ...coins, positions: coins.positions.filter(({ symbol }) => !symbol.startsWith('xyz:')) };
  expect(moveBy(own, falls('10')).unknown).toEqual(moveBy({ ...own, mode: 'unified' }, falls('10')).unknown);
});

it('a list of markets that didn’t load leaves the hours and the kind of every position unknown', () => {
  const held = account('mixed', { markets: null });
  const symbols = held.positions.map(({ symbol }) => symbol);
  expect(weekendOf(held)).toMatchObject({ positions: [], orders: [], unknown: symbols });
  expect(symbols.map((symbol) => kindOf(held, symbol))).toEqual(symbols.map(() => null));
  // With the list, only gold is left: nobody publishes its hours.
  expect(weekendOf(account('mixed')).unknown).toEqual(['xyz:GOLD-PERP']);
  expect(['DOGE-PERP', 'xyz:NVDA-PERP', 'xyz:GOLD-PERP'].map((symbol) => kindOf(account('mixed'), symbol))).toEqual([
    'crypto',
    'stocks',
    'other',
  ]);
});

describe('cached pools, exits and single-symbol moves stay exact on changes', () => {
  it('moveOnly matches moveBy across every fixture, with and without stops, including already-past positions', () => {
    for (const name of ['isolated', 'sharedStocks', 'ownBesideShared', 'mixed', 'twoAccounts', 'past', 'contradicts'] as const) {
      const held = account(name);
      for (const position of held.positions) {
        const share = position.side === 'long' ? percentMove('12', true) : percentMove('12', false);
        const fullWithStops = moveBy(held, (s) => (s === position.symbol ? share : null));
        const fastWithStops = moveOnly(held, position.symbol, share, true);
        expect(fastWithStops.change).toBe(dec(fullWithStops.change));
        expect(fastWithStops.unknown).toEqual(fullWithStops.unknown);

        const bareAccount: HurtAccount = { ...held, orders: [], protections: [] };
        const fullNoStops = moveBy(bareAccount, (s) => (s === position.symbol ? share : null));
        const fastNoStops = moveOnly(held, position.symbol, share, false);
        expect(fastNoStops.change).toBe(dec(fullNoStops.change));
        expect(fastNoStops.unknown).toEqual(fullNoStops.unknown);
      }
    }
  });

  it('invalidates cached pools and exits when positions, marks, orders, markets, mode or crossAvailable change', () => {
    const pos = btc({ marginMode: 'cross', liquidationPrice: { known: true, value: '91' } });
    const positions = [pos];
    const base = one(pos, { positions, orders: [stopAt('95')], mode: 'standard', crossAvailable: '10' });
    expect(exitsOf(pos, base)).toHaveLength(1);
    expect(coverOf(pos, base).kind).toBe('whole');

    // Same position object, different orders array -> must see updated exits and cover.
    const noOrders = { ...base, orders: [] };
    expect(exitsOf(pos, noOrders)).toEqual([]);
    expect(coverOf(pos, noOrders).kind).toBe('none');

    // Same positions array, updated mode / crossAvailable -> poolsOf must recompute.
    const crossPos = btc({ marginMode: 'cross', liquidationPrice: { known: false } });
    const crossMarket = {
      symbol: 'BTC-PERP',
      tickSize: '1',
      marginTiers: { known: true, value: [{ maintenanceRate: '0.05' }] },
      listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
    } as NonNullable<HurtAccount['markets']>[number];
    const crossBase = one(crossPos, {
      positions: [crossPos],
      markets: [crossMarket],
      mode: 'standard',
      crossAvailable: '10',
    });
    const beforePools = poolsOf(crossBase);
    const updatedCross = { ...crossBase, crossAvailable: '50' };
    expect(poolsOf(updatedCross)[0]?.equity).toBe(dec('55'));
    expect(beforePools[0]?.equity).toBe(dec('15'));

    // New position object with moved mark price -> moveOnly reflects new mark.
    const movedPos = btc({ markPrice: '200', liquidationPrice: { known: false, none: true } });
    const movedAccount = one(movedPos);
    expect(moveOnly(movedAccount, 'BTC-PERP', percentMove('10', true), false).change).toBe(dec('-20'));
  });
});
