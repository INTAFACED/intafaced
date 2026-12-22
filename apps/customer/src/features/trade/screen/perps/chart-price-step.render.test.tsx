// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useChartPriceStep } from './chart-price-step';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PURR = { symbol: 'PURR-USDC', tickSize: '0.00000001', priceSignificantFigures: 5 };
const BTC = { symbol: 'BTC-USDC', tickSize: '0.000001', priceSignificantFigures: 5 };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function Step({ market, price, spot }: { market: typeof PURR; price: string | null; spot: boolean }) {
  return useChartPriceStep(market, price, spot);
}
const stepFor = (market: typeof PURR, price: string | null, spot = true) => {
  act(() => root.render(<Step market={market} price={price} spot={spot} />));
  return host.textContent;
};

describe('the step a chart writes its prices in', () => {
  // Catches: a cheap coin's spot chart writing 4.57950000, because the venue's listed tick is far finer than the five figures it prices in; both are valid tick strings to the types.
  it('is the one the venue prices a spot coin in, once a price is read', () => {
    expect(stepFor(PURR, null)).toBe('0.00000001');
    expect(stepFor(PURR, '4.5795')).toBe('0.0001');
    expect(stepFor(BTC, '64210')).toBe('1');
  });

  // Catches: the chart being drawn anew, its zoom lost, each time the price crosses 10, 100 or 1,000; the chart restarts on a new step and no other test moves a price that far.
  it('stays the same while the price of that market moves', () => {
    expect(stepFor(PURR, '9.9987')).toBe('0.0001');
    expect(stepFor(PURR, '10.004')).toBe('0.0001');
    expect(stepFor(PURR, null)).toBe('0.0001');
  });

  // Catches: a perpetual's chart changing its digits with this, though its listed tick is already the one it trades in; the type is the same for both.
  it('is the listed tick for every other chart', () => {
    expect(stepFor({ ...BTC, symbol: 'BTC-PERP', tickSize: '0.1' }, '64210.5', false)).toBe('0.1');
  });
});
