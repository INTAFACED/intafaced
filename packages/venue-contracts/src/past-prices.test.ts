import { expect, it } from 'vitest';
import { pastPricesOf, type PastBar } from './past-prices.js';

const STEP_MS = 900_000;
const FROM = Date.UTC(2026, 11, 27);
const bar = (i: number, close = `${100 + i}.5`): PastBar => ({
  openMs: FROM + i * STEP_MS,
  open: `${100 + i}.0`,
  high: `${102 + i}.25`,
  low: `${99 + i}.125`,
  close,
});
const plain = (bars: readonly PastBar[]) => {
  const first = bars[0]?.openMs ?? 0;
  const text = (of: (one: PastBar) => string | number) => bars.map(of).join(' ');
  return {
    symbol: 'ETH-PERP',
    openAt: new Date(first),
    at: text((one) => (one.openMs - first) / STEP_MS),
    open: text((one) => one.open),
    high: text((one) => one.high),
    low: text((one) => one.low),
    close: text((one) => one.close),
  };
};

// Catches: a past price told from the text that was kept, although the market has moved on or the exchange has put a bar right since.
it('tells exactly what the bars say, whatever was told of this market before', () => {
  const told = (bars: readonly PastBar[]) => expect(pastPricesOf('ETH-PERP', '15m', bars)).toEqual(plain(bars));
  // a time in which nobody traded has no bar
  const day = [0, 1, 2, 4, 5, 6].map((i) => bar(i));
  told(day);
  told(day);
  told([...day.slice(0, -1), bar(6, '555.5')]);
  told([...day.slice(1), bar(7)]);
  told(day.map((one, i) => (i === 2 ? bar(2, '1.5') : one)));
  told([...day.slice(0, 4), bar(5, '2.5'), bar(6)]);
  told(day);
  // the caller's own list grows in place
  const own = [...day];
  told(own);
  own[2] = bar(2, '3.5');
  told(own);
  told([]);
  told([bar(0)]);
  told([bar(0), bar(1)]);
});

// Catches: the texts of markets nobody asks for any more filling the memory, or one that was let go of coming back wrong.
it('tells the same of a market after thousands of others', () => {
  const bars = Array.from({ length: 372 }, (_, i) => bar(i));
  const first = pastPricesOf('ETH-PERP', '15m', bars);
  for (let i = 0; i < 1_000; i += 1) pastPricesOf(`M${i}-PERP`, '15m', bars);
  expect(pastPricesOf('ETH-PERP', '15m', bars)).toEqual(first);
  expect(first).toEqual(plain(bars));
});
