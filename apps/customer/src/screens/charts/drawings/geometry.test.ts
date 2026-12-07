import { describe, expect, it } from 'vitest';
import { diffAtTick, percentChange, ratioText, roundToTick, tickPlaces } from './decimal';
import { extensionPrices, FIB_LEVELS, measureFigures, positionFigures, retracementPrices } from './geometry';

// TEST values only: the figures are computed from these fixture points, never from market data.
const pt = (time: number, price: string) => ({ time, price });

describe('decimal helpers at the tick size', () => {
  it('rounds to the nearest tick, half away from zero, at the tick places', () => {
    expect(roundToTick('121.46', '0.01')).toBe('121.46');
    expect(roundToTick('121.46', '0.5')).toBe('121.5');
    expect(roundToTick('121.245', '0.01')).toBe('121.25');
    expect(roundToTick('-121.245', '0.01')).toBe('-121.25');
    expect(roundToTick('65000', '0.1')).toBe('65000.0');
  });

  it('refuses a blank, malformed or non-positive tick', () => {
    expect(tickPlaces('')).toBeNull();
    expect(tickPlaces('abc')).toBeNull();
    expect(tickPlaces('0')).toBeNull();
    expect(roundToTick('1', '')).toBeNull();
    expect(roundToTick('1', '-0.01')).toBeNull();
  });

  it('computes differences, percentages and ratios exactly', () => {
    expect(diffAtTick('100', '104', '0.01')).toBe('4.00');
    expect(percentChange('100', '95')).toBe('-5.00');
    expect(ratioText('10', '5')).toBe('2.00');
    expect(ratioText('10', '0')).toBeNull();
  });
});

describe('Fibonacci retracement and extension', () => {
  it('draws a retracement from bar 50 to bar 80 at the figures of the two points', () => {
    // Fixture: the first point at 110.00, the second at 140.00. Level L is b + (a - b) * L.
    const levels = retracementPrices(pt(50, '110.00'), pt(80, '140.00'), FIB_LEVELS, '0.01');
    expect(levels).not.toBe('bad-price');
    const byLevel = Object.fromEntries((levels as Array<{ level: string; price: string }>).map((l) => [l.level, l.price]));
    expect(byLevel['0']).toBe('140.00');
    expect(byLevel['0.5']).toBe('125.00');
    expect(byLevel['0.618']).toBe('121.46');
    expect(byLevel['1']).toBe('110.00');
  });

  it('refuses a blank or invalid level and a blank tick', () => {
    expect(retracementPrices(pt(1, '1'), pt(2, '2'), ['0.5', ''], '0.01')).toBe('bad-levels');
    expect(retracementPrices(pt(1, '1'), pt(2, '2'), [], '0.01')).toBe('bad-levels');
    expect(retracementPrices(pt(1, '1'), pt(2, '2'), ['0.5'], '')).toBe('bad-tick');
  });

  it('projects extension levels from the third point with the first leg', () => {
    // Rule: c + (b - a) * level. Here (b - a) = 10 and c = 105, so level 1.618 gives 121.18.
    const levels = extensionPrices(pt(1, '100'), pt(2, '110'), pt(3, '105'), ['1.618'], '0.01') as Array<{ price: string }>;
    expect(levels[0]!.price).toBe('121.18');
  });
});

describe('position box', () => {
  it('gives the risk, the reward and the risk to reward ratio for a long', () => {
    const figures = positionFigures('long', pt(1, '100'), pt(2, '95'), pt(3, '110'), '0.01');
    expect(typeof figures).toBe('object');
    if (typeof figures === 'string') return;
    expect(figures.risk).toBe('5.00');
    expect(figures.reward).toBe('10.00');
    expect(figures.ratio).toBe('2.00');
    expect(figures.riskPct).toBe('5.00');
  });

  it('refuses a stop or target on the wrong side of the entry', () => {
    expect(positionFigures('long', pt(1, '100'), pt(2, '105'), pt(3, '110'), '0.01')).toBe('wrong-side');
    expect(positionFigures('short', pt(1, '100'), pt(2, '95'), pt(3, '90'), '0.01')).toBe('wrong-side');
  });
});

describe('measure and info figures', () => {
  it('refuses as outside the bars when a point has no bar, instead of counting clamped bars', () => {
    const outside = (time: number) => (time > 60 ? null : time);
    expect(measureFigures(pt(40, '100'), pt(90, '104'), '0.01', outside)).toBe('outside-bars');
  });
});
