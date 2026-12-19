import { describe, expect, it } from 'vitest';
import { movedLimitPrice, onVenuePriceRule, venueBound } from './venue-price.js';

function venueTakes(price: string, tick: string): boolean {
  const [whole = '0', fraction = ''] = price.split('.');
  if (fraction === '') return true;
  const tickPlaces = (tick.split('.')[1] ?? '').length;
  const sig = (whole + fraction).replace(/^0+/, '').length;
  return fraction.length <= tickPlaces && sig <= 5;
}

describe('onVenuePriceRule', () => {
  it('BTC-PERP at about 62,424 plus a 50 bps cap: a buy rounds down, a sell up, to 5 significant figures', () => {
    expect(onVenuePriceRule('62744.16', '0.1', 'down')).toBe('62744');
    expect(onVenuePriceRule('62110.885', '0.1', 'up')).toBe('62111');
  });

  it('keeps a price already on the rule, and a whole number of any size', () => {
    expect(onVenuePriceRule('62744', '0.1', 'down')).toBe('62744');
    expect(onVenuePriceRule('1234.5', '0.1', 'up')).toBe('1234.5');
    expect(onVenuePriceRule('123456.7', '0.1', 'down')).toBe('123456');
    expect(onVenuePriceRule('123456.7', '0.1', 'up')).toBe('123457');
  });

  it('below one, leading zeros are not significant; the tick still bounds the places', () => {
    expect(onVenuePriceRule('0.00123456', '0.00000001', 'down')).toBe('0.0012345');
    expect(onVenuePriceRule('0.00123456', '0.00000001', 'up')).toBe('0.0012346');
    expect(onVenuePriceRule('0.123456', '0.0001', 'up')).toBe('0.1235');
    expect(onVenuePriceRule('3.456789', '0.01', 'down')).toBe('3.45');
  });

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
  it('rounds toward the market while that stays beyond the reference', () => {
    expect(venueBound('buy', { moved: '62744.16', reference: '62432', tick: '0.1' })).toBe('62744');
    expect(venueBound('sell', { moved: '62110.885', reference: '62423', tick: '0.1' })).toBe('62111');
  });

  it('a cap finer than one price step takes the nearest price beyond the reference, never the reference itself', () => {
    expect(venueBound('buy', { moved: '10.001', reference: '10', tick: '0.01' })).toBe('10.01');
    expect(venueBound('sell', { moved: '9.999', reference: '10', tick: '0.01' })).toBe('9.99');
    expect(venueBound('buy', { moved: '62432.4', reference: '62432', tick: '0.1' })).toBe('62433');
  });

  it('a zero cap stays at the reference', () => {
    expect(venueBound('buy', { moved: '10', reference: '10', tick: '0.01' })).toBe('10');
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
