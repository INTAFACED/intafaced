import { describe, expect, it } from 'vitest';
import { buysWithin, movedLimitPrice, onVenuePriceRule, venueBound } from './venue-price.js';

function venueTakes(price: string, tick: string): boolean {
  const [whole = '0', fraction = ''] = price.split('.');
  if (fraction === '') return true;
  const tickPlaces = (tick.split('.')[1] ?? '').length;
  const sig = (whole + fraction).replace(/^0+/, '').length;
  return fraction.length <= tickPlaces && sig <= 5;
}

describe('onVenuePriceRule', () => {
  it('a carry across a power of ten stays on the rule', () => {
    expect(onVenuePriceRule('9.999951', '0.000001', 'up')).toBe('10');
    expect(onVenuePriceRule('99999.5', '0.1', 'up')).toBe('100000');
  });

  it('never moves past the price it was given in the wrong direction, and the venue takes every answer', () => {
    const ticks = ['1', '0.1', '0.01', '0.001', '0.000001', '0.00000001'];
    for (let i = 0; i < 2000; i += 1) {
      const scale = 10 ** ((i % 12) - 5);
      const raw = ((i * 7919.123457) % 1000) * scale + scale / 3;
      const price = raw.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
      const tick = ticks[i % ticks.length]!;
      for (const toward of ['up', 'down'] as const) {
        const out = onVenuePriceRule(price, tick, toward);
        expect(venueTakes(out, tick), `${price} ${tick} ${toward} → ${out}`).toBe(true);
        const cmp = Number(out) - Number(price);
        if (toward === 'down') expect(cmp).toBeLessThanOrEqual(0);
        else expect(cmp).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('a zero tick (the market not read) sets no tick rule: only 5 significant figures, and the price still goes', () => {
    expect(onVenuePriceRule('59302.8', '0', 'up')).toBe('59303');
    expect(onVenuePriceRule('0.0123456789', '0', 'down')).toBe('0.012345');
    expect(venueBound('sell', { moved: '54000.63', reference: '60000.7', tick: '0' })).toBe('54001');
  });

  it('refuses what is not a decimal, or a tick that is not a power of ten', () => {
    expect(() => onVenuePriceRule('1e5', '0.1', 'up')).toThrow(RangeError);
    expect(() => onVenuePriceRule('100', '0.5', 'up')).toThrow(RangeError);
    expect(() => onVenuePriceRule('100', '10', 'up')).toThrow(RangeError);
  });
});

describe('venueBound', () => {
  it('a cap finer than one price step takes the nearest price beyond the reference, never the reference itself', () => {
    expect(venueBound('buy', { moved: '10.001', reference: '10', tick: '0.01' })).toBe('10.01');
    expect(venueBound('sell', { moved: '9.999', reference: '10', tick: '0.01' })).toBe('9.99');
    expect(venueBound('buy', { moved: '62432.4', reference: '62432', tick: '0.1' })).toBe('62433');
  });
});

describe('movedLimitPrice', () => {
  // Catches: a moved stop or target whose limit price lands on a sixth significant figure, which the venue refuses; the types only say it is a decimal.
  it('a limit keeps its distance from the trigger it moves with, at a price the venue takes and on the same side of the trigger', () => {
    expect(movedLimitPrice('sell', { limit: '99.987', from: '100.5', to: '101.25', tick: '0.0001' })).toBe('100.74');
    expect(movedLimitPrice('buy', { limit: '99.987', from: '99.5', to: '100.25', tick: '0.0001' })).toBe('100.73');
    expect(movedLimitPrice('sell', { limit: '2890', from: '2900', to: '2950', tick: '0.1' })).toBe('2940');
    expect(movedLimitPrice('sell', { limit: '99.999', from: '100', to: '101', tick: '0.0001' })).toBe('100.99');
    expect(movedLimitPrice('sell', { limit: '5', from: '100', to: '90', tick: '0.1' })).toBe('0');
  });
});

describe('buysWithin', () => {
  // Catches: "buy $500" that costs $500.10 when the price runs to the order's own highest price, and one that spends $496 of it because of the market's
  // steps; both are sums of plain text to a type.
  it('spends all but half a percent of an amount where the steps allow it, and never a cent more than the amount', () => {
    expect(buysWithin({ spend: '100', best: '100', worst: '100.5', lot: '0.001', tick: '0.01' })).toEqual({
      size: '0.995',
      worst: '100.5',
    });
    let closer = 0;
    for (const best of ['0.012345', '1.2043', '7.8', '42.75', '349.12', '1580.3', '49312'])
      for (const lot of ['1', '0.1', '0.01', '0.001', '0.0001', '0.00001'])
        for (const spend of ['20', '100', '500.55', '1000', '2060.18', '12345.67']) {
          const tick = '0.000001',
            worst = venueBound('buy', { moved: (Number(best) * 1.005).toFixed(6), reference: best, tick }),
            made = buysWithin({ spend, best, worst, lot, tick }),
            what = JSON.stringify({ best, lot, spend, made }),
            units = (n: string): bigint => BigInt(Math.round(Number(n) * 1e6));
          expect(units(made.size) * units(made.worst) <= units(spend) * 1_000_000n, what).toBe(true);
          expect(Number(made.worst), what).toBeLessThanOrEqual(Number(worst));
          expect(Number(made.worst), what).toBeGreaterThan(Number(best));
          expect(units(made.size) % units(lot), what).toBe(0n);
          if (made.worst !== worst) closer += 1;
        }
    expect(closer).toBeGreaterThan(20);
  });

  // Catches: $107.02 bought for $107.70 where one more step of the market still fits.
  it('takes one more step where it fits below the amount', () => {
    expect(buysWithin({ spend: '107.7', best: '60.12', worst: '60.42', lot: '0.01', tick: '0.001' })).toEqual({
      size: '1.79',
      worst: '60.167',
    });
  });

  it('keeps the size an amount was made of', () => {
    // 0.002 at no more than 50,250 is 100.50.
    expect(buysWithin({ spend: '100.5', best: '50000', worst: '50250', lot: '0.001', tick: '0.1' })).toEqual({
      size: '0.002',
      worst: '50250',
    });
  });
});
