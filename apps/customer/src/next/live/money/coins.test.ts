import { describe, expect, it } from 'vitest';
import { boughtOf, dayOf, soldInADay } from './coins';
import { ago, hash, moved, none, NOW, passed } from './month.testkit';
import { movedOf } from './moved';

const eth = { asset: 'ETH', where: 'trading', amount: '0.1', price: '3300.5', value: '330.05', change24h: '0.1' } as const;
const fill = (side: 'buy' | 'sell', amount: string, price: string, days: number, feeAsset = 'USDC', fee = '0') => ({
  fillId: `${side}-${days}`,
  venueClientOrderId: null,
  symbol: 'ETH-USDC',
  side,
  price,
  amount,
  role: 'taker' as const,
  venueFee: fee,
  builderFee: '0',
  feeAsset,
  realisedPnl: null,
  filledAt: new Date(ago(days)).toISOString(),
});
const after = (...fills: ReturnType<typeof fill>[]) => movedOf({ ...none, fills });

describe('what a coin did', () => {
  // Catches: one side of a prediction held since ever and its purchase owed beside it, because its trades and its balance go by two names.
  it('knows what was bought of a prediction as what is held of it', () => {
    const all = after({ ...fill('buy', '50', '0.22', 2), symbol: '#797341' }, { ...fill('buy', '20', '0.23', 1), symbol: '#797341' });
    const held = { ...eth, asset: '+797341', amount: '70', price: '0.25', value: '17.5' };
    expect(boughtOf(held, all)).toMatchObject({ cost: '15.6', gain: '1.9' });
  });

  // Catches: a new quote showing the previous gain, or another history keeping the old purchase price.
  it('uses the current value, quantity and history when the same coin changes', () => {
    const first = after(fill('buy', '0.1', '3000', 2));
    const next = after(fill('buy', '0.1', '3200', 2));
    expect(boughtOf(eth, first)).toMatchObject({ cost: '300', gain: '30.05' });
    expect(boughtOf({ ...eth, value: '329' }, first)).toMatchObject({ cost: '300', gain: '29' });
    expect(boughtOf({ ...eth, amount: '0.11' }, first)).toBeNull();
    expect(boughtOf(eth, next)).toMatchObject({ cost: '320', gain: '10.05' });
    expect(boughtOf(eth, first)).toMatchObject({ cost: '300', gain: '30.05' });
  });

  // Catches: keeping a sale for a second day when the list stays the same and only time changes.
  it('drops a sale at the exact 24-hour boundary', () => {
    const all = after(fill('buy', '0.2', '3000', 2), fill('sell', '0.1', '3100', 1));
    expect(soldInADay(eth, all, NOW - 1)).toBe(true);
    expect(soldInADay(eth, all, NOW)).toBe(false);
    expect(dayOf(eth, all, NOW)).toEqual(dayOf(eth, [], NOW));
    const unknown = { ...all[0]!, at: NaN };
    const mixed = [unknown, ...all];
    expect(soldInADay(eth, mixed, NOW)).toBe(false);
    expect(dayOf(eth, mixed, NOW - 1)).toEqual(dayOf(eth, all, NOW - 1));
  });

  it('counts a coin held for longer than a day by its price, and one bought today by what was paid', () => {
    // 330.05 is 10 % above 300.0454…
    expect(Number(dayOf(eth, moved, NOW))).toBeCloseTo(30.0045, 3);
    expect(dayOf(eth, after(fill('buy', '0.1', '3200', 0.5, 'USDC', '0.5')), NOW)).toBe('9.55');
    expect(dayOf({ ...eth, asset: 'USDC' }, moved, NOW)).toBe('0');
  });

  // Catches: "You own $0.48, +$0.08 +19.99 % since you bought" over "bought at 49,189, +$0.01": the eight cents were made by what had been sold.
  it('tells of a coin that was sold in part only what the coins that are left did', () => {
    const left = { ...eth, amount: '0.0001', value: '0.33005' };
    const today = after(fill('buy', '0.1', '3200', 0.5), fill('sell', '0.0999', '3250', 0.4));
    expect([dayOf(left, today, NOW), boughtOf(left, today)?.gain]).toEqual(['0.01005', '0.01005']);
    // of one that was there before, by its price of a day ago: 3300.5 is 10 % above 3000.4545…
    const older = after(fill('buy', '0.1', '2000', 9), fill('sell', '0.0999', '3250', 0.4));
    expect(Number(dayOf(left, older, NOW))).toBeCloseTo(0.0300045, 7);
    // sold out in between: what came before has nothing to do with these
    const again = after(fill('buy', '1', '2000', 9), fill('sell', '1', '2100', 0.6), fill('buy', '0.1', '3200', 0.5));
    expect(dayOf(eth, again, NOW)).toBe('10.05');
    expect([soldInADay(left, today, NOW), soldInADay(left, older, NOW), soldInADay(eth, moved, NOW)]).toEqual([true, true, false]);
  });

  // Catches: a coin that somebody sent in today shown as a gain of its whole worth.
  it('doesn’t know the day of a coin that came another way or has no price of yesterday', () => {
    const sent = movedOf({ ...none, passed: [passed('in', 'ETH', '0.1', 0.5, hash('1'))] });
    expect(dayOf({ ...eth, where: 'wallet' }, sent, NOW)).toBeNull();
    expect(dayOf({ ...eth, change24h: null }, moved, NOW)).toBeNull();
  });

  it('knows what the coins that are left cost', () => {
    expect(boughtOf(eth, moved)).toEqual({ at: ago(8), price: '3000', cost: '300.21', gain: '29.84' });
    const parted = after(fill('buy', '0.1', '2000', 9), fill('buy', '0.1', '3000', 8), fill('sell', '0.1', '4000', 7));
    expect(boughtOf(eth, parted)).toEqual({ at: ago(9), price: '2500', cost: '250', gain: '80.05' });
    // Catches: an average price of 20499.99999999999991799 after a part of a coin was sold whose fee was taken in the coin.
    const inCoin = after(
      { ...fill('buy', '0.02', '20500', 9), venueFee: '0.000007', builderFee: '0', feeAsset: 'ETH' },
      fill('sell', '0.005', '22000', 8),
    );
    expect(boughtOf({ ...eth, amount: '0.014993', value: '314.853' }, inCoin)).toEqual({
      at: ago(9),
      price: '20500',
      cost: '307.46411244',
      gain: '7.38888756',
    });
    // sold out in between: the older purchase has nothing to do with these
    const again = after(fill('buy', '1', '2000', 9), fill('sell', '1', '2100', 8), fill('buy', '0.1', '3000', 7));
    expect(boughtOf(eth, again)).toMatchObject({ at: ago(7), price: '3000' });
  });

  // Catches: a cost told for coins of which a part was a gift, or was bought before the lists begin.
  it('says nothing about the cost when the trades don’t explain the amount', () => {
    expect(boughtOf({ ...eth, amount: '0.2', value: '660.1' }, moved)).toBeNull();
    expect(boughtOf(eth, after(fill('sell', '0.1', '3000', 7)))).toBeNull();
    expect(boughtOf({ ...eth, where: 'wallet' }, moved)).toBeNull();
  });
});
