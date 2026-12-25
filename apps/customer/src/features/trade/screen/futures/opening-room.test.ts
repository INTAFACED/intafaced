import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { marginShortfall } from './margin-short';
import { roomMargin, roomSize, roomTaken, type RoomFor } from './opening-room';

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
