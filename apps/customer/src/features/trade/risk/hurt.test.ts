import { describe, expect, it } from 'vitest';
import { SCALE, dec } from '../../../data/decimal';
import type { VenuePosition } from '../venue-api';
import { followedStop, hurtFixture as account, stopOrder, waitingOrder } from './__fixtures__/hurt-fixture';
import { firstOut, moveBy, percentMove, stopToOffer, weekendOf, type HurtAccount } from './hurt';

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
const stopAt = (price: string, remaining = '1') => stopOrder('BTC-PERP', 'sell', price, remaining);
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

  it('a stop only our server follows counts, and says so by where it waits', () => {
    const protections = [followedStop({ symbol: 'BTC-PERP', side: 'sell', quantity: '1', triggerPrice: '96', currentTrigger: '97' })];
    expect(moveBy(one(btc(), { protections }), falls('5')).change).toBe('-3');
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

it('the time without an outside price: every stock held and every order waiting in one, and no coin', () => {
  const held = account('mixed');
  const order = waitingOrder({ symbol: 'xyz:NVDA-PERP', side: 'buy', price: '200' });
  const { positions, orders, unknown } = weekendOf({ ...held, orders: [order, waitingOrder({ symbol: 'ETH-PERP', side: 'buy' })] });
  expect(positions.map((p) => p.position.symbol)).toEqual(['xyz:CRCL-PERP', 'xyz:MU-PERP', 'xyz:NVDA-PERP']);
  expect(positions[0]!.close).toMatchObject({ closesAt: '2026-12-24T18:00:00.000Z', reopensAt: '2026-12-28T01:05:00.000Z' });
  expect(orders.map((o) => o.order)).toEqual([order]);
  // Its close on Christmas Eve is published for its neighbours only, half an hour apart.
  expect(unknown).toEqual(['xyz:GOLD-PERP']);
});

it('a missing stop is offered 3% away, or half way to the liquidation when that is nearer', () => {
  expect(stopToOffer(btc())).toBe('97');
  expect(stopToOffer(btc({ liquidationPrice: { known: true, value: '96' } }))).toBe('98');
  expect(stopToOffer(btc({ side: 'short', liquidationPrice: { known: true, value: '110' } }))).toBe('103');
  expect(stopToOffer(btc({ liquidationPrice: { known: true, value: '101' } }))).toBeNull();
});
