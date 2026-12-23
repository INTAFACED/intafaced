import { describe, expect, it } from 'vitest';
import { buildLadder, myOrdersAt } from './order-flow';

describe('myOrdersAt (J-charts-desk-14 #7, one-click cancel)', () => {
  const order = (side: 'buy' | 'sell', price: string | null, remaining: string, id: string) => ({ id, side, price, remaining });
  const mine = [
    order('buy', '100.0', '0.5', 'b1'),
    order('buy', '100.1', '0.2', 'b2'),
    order('buy', '99.8', '0.3', 'b3'),
    order('sell', '100.1', '0.4', 's1'),
    order('sell', '100.2', '0.1', 's2'),
    order('buy', '100.0', '0', 'filled'),
    order('buy', null, '1', 'market'),
  ];

  it('on one tick, the orders at exactly that price with something left; a price that is not a number is no row', () => {
    expect(myOrdersAt(mine, '100.0', '0.1').map((o) => o.id)).toEqual(['b1']);
    expect(myOrdersAt(mine, '100.1', '0.1').map((o) => o.id)).toEqual(['b2', 's1']);
    expect(myOrdersAt(mine, 'abc', '0.1')).toEqual([]);
  });

  it('on a wider step, bids round down and asks round up into the row, as the ladder sums them', () => {
    expect(myOrdersAt(mine, '100.0', '0.2').map((o) => o.id)).toEqual(['b1', 'b2']);
    expect(myOrdersAt(mine, '100.2', '0.2').map((o) => o.id)).toEqual(['s1', 's2']);
    expect(myOrdersAt(mine, '99.8', '0.2').map((o) => o.id)).toEqual(['b3']);
  });

  it('matches the ladder: a row holding my sizes is exactly the orders it would cancel', () => {
    const book = { bids: [['100.0', '1']], asks: [['100.2', '1']] } as never;
    const rows = buildLadder(book, '0.2', mine).rows.filter((row) => row.myBid || row.myAsk);
    expect(rows.map((row) => [row.price, row.myBid, row.myAsk])).toEqual([
      ['100.2', '', '0.5'],
      ['100', '0.7', ''],
      ['99.8', '0.3', ''],
    ]);
    expect(rows.map((row) => myOrdersAt(mine, row.price, '0.2').map((o) => o.id))).toEqual([['s1', 's2'], ['b1', 'b2'], ['b3']]);
  });
});
