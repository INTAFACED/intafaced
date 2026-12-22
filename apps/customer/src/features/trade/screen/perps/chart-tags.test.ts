import { expect, it } from 'vitest';
import type { ChartOrderLine } from '../chart/PriceChart';
import { inkOn, tagsOf } from './chart-tags';
import { chartTagsCopy } from './chart-tags-copy';

const t = chartTagsCopy.forLocale('en').t;
const lines: ChartOrderLine[] = [
  { price: '58640', side: 'buy', title: 'Buy 0.1', size: '0.10' },
  { price: '57900', side: 'sell', title: 'Stop', kind: 'stop', size: '0.25' },
  { price: '59700', side: 'sell', title: 'Target', kind: 'target' },
  { price: '41000', side: 'sell', title: 'Liq.', kind: 'liquidation' },
  { price: '60000', side: 'buy', title: 'BTC 60000 C', full: 'Buy 2 BTC 60000 C' },
];

// Catches: a stop named as a plain sell, a size left out of an order's words, or an option's own name lost; each is a valid string.
it('one vocabulary names every line: its purpose first, its size only on an order', () => {
  const tags = tagsOf(lines, [{ price: 60100, title: 'Yesterday' }], 'BTC', t);
  expect(tags.map(({ words, tone }) => [words, tone])).toEqual([
    ['Buy 0.10', 'up'],
    ['Stop', 'down'],
    ['Target', 'up'],
    ['Liq. est.', 'quiet'],
    ['BTC 60000 C', 'quiet'],
    ['Yesterday', 'quiet'],
  ]);
  expect(tags.map(({ name }) => name)).toEqual([
    'Buy order, 0.10 BTC',
    'Stop, closes 0.25 BTC',
    'Target on your position',
    'Estimated liquidation price',
    'Buy 2 BTC 60000 C',
    'Yesterday',
  ]);
  expect(new Set(tags.map(({ id }) => id)).size).toBe(tags.length);
});

// Catches: dark figures on a dark candle colour the trader picked, so the last price can't be read; the colour is only known at run time.
it('the last price is written in the ink its candle’s colour can carry', () => {
  expect(inkOn('#28ed39', '#060607', '#f5f5f5')).toBe('#060607');
  expect(inkOn('#e7491a', '#060607', '#f5f5f5')).toBe('#060607');
  expect(inkOn('#1b2a6b', '#060607', '#f5f5f5')).toBe('#f5f5f5');
});
