import { describe, expect, it } from 'vitest';
import { fitColumns, fitMiddle } from './depth-fit';

const HEADS = { price: 'Price', mine: 'Mine', size: 'Size', sizeUnit: 'Size (BTC)', total: 'Total' };
const OWN = { price: '58,901.0', mine: ['0.05'], size: '0.01406', total: '0.03567' };

describe('what the book draws at a width', () => {
  // Catches: a narrow book squeezing four columns until a price or a size is cut, or a wide one dropping Total; the types allow any set of columns.
  it('drops the total before a figure is cut, then keeps its own orders as a tick', () => {
    const at = (width: number) => fitColumns(width, 16, OWN, HEADS);
    expect(at(320)).toMatchObject({ total: true, tick: false, unit: true });
    expect(at(220)).toMatchObject({ total: true, tick: false });
    expect(at(185)).toMatchObject({ total: false, tick: false });
    expect(at(150)).toMatchObject({ total: false, tick: true });
  });

  // Catches: the columns of a market with long figures keeping the shares of a short one, so the longest price runs into the size.
  it('gives each column room for its longest figure', () => {
    const share = (template: string | undefined) => [...(template ?? '').matchAll(/, (\d+)fr/g)].map((one) => Number(one[1]));
    const [price = 0] = share(fitColumns(320, 16, OWN, HEADS).template);
    const [longer = 0] = share(fitColumns(320, 16, { ...OWN, price: '0.00000123' }, HEADS).template);
    expect(longer).toBeGreaterThan(price);
  });

  // Catches: the last price and the spread overlapping between the two sides of a narrow book, where only a drawn page would show it.
  it('shortens the spread before it takes a second line', () => {
    const words = { last: 'Last 58,847', spread: 'Spread 57 (9.7 bps)', short: 'Spread 57' };
    expect(fitMiddle(320, 16, words)).toBe('whole');
    expect(fitMiddle(170, 16, words)).toBe('short');
    expect(fitMiddle(110, 16, words)).toBe('two lines');
    expect(fitMiddle(0, 16, words)).toBe('whole');
  });
});
