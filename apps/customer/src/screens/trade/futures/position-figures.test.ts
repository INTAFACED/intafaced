import { describe, expect, it } from 'vitest';
import { openResultRatio, orderTotal, positionValue } from './position-figures';

describe('the perp desk’s worked-out figures (issue 12900)', () => {
  it('values a position at the mark', () => {
    expect(positionValue({ size: '0.25', markPrice: '58814.5' })).toBe('14703.625');
  });

  it('gives the open result as a ratio of the cost at entry, signed', () => {
    expect(openResultRatio({ size: '0.25', entryPrice: '57638.2', unrealisedPnl: '294.07' })).toBe('0.020407993309992331');
    expect(openResultRatio({ size: '3', entryPrice: '1709.2', unrealisedPnl: '-149.35' })).toBe('-0.029126686949059989');
  });

  it('has no ratio for a position of no size, never a zero', () => {
    expect(openResultRatio({ size: '0', entryPrice: '57638.2', unrealisedPnl: '0' })).toBeNull();
  });

  it('totals an order only once something filled at a known price', () => {
    expect(orderTotal('0.15', '57638.2')).toBe('8645.73');
    expect(orderTotal('0', null)).toBeNull();
    expect(orderTotal('0.1', null)).toBeNull();
  });
});
