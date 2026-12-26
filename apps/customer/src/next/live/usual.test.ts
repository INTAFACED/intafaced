/** An offer of somebody's usual stop is only true when they have one, and its price never loses more than usual. */
import { describe, expect, it } from 'vitest';
import { usualAway, usualStop, type Closed } from '../base/usual-stop';
import { closedOf } from './usual';

/** Long trades from 100, with the stop this far below. Null: none. */
const past = (...stops: (string | null)[]): Closed[] => stops.map((stop) => ({ side: 'long', entry: '100', stop }));
const steady = ['99', '99.1', '98.9', '99', '99.2', '98.8', '99', '99'];

describe('the usual stop', () => {
  it('is the middle of the last eight, and nothing when one of them lies elsewhere', () => {
    expect(usualAway(past(...steady))).toBe('0.01');
    // a quarter of 1 is 0.25: up to 1.25 away still counts, and nothing past it
    expect(usualAway(past(...steady.slice(1), '98.75'))).toBe('0.01');
    expect(usualAway(past(...steady.slice(1), '98.7'))).toBeNull();
    // the ninth is too old to count
    expect(usualAway(past(...steady, '90'))).toBe('0.01');
  });

  it('says nothing for too few, for trades that mostly had none, and for a stop on the side that wins', () => {
    expect(usualAway(past(...steady.slice(1)))).toBeNull();
    expect(usualAway(past(...steady.slice(1), '101'))).toBeNull();
    expect(usualAway(past(...steady.flatMap((stop) => [stop, null])))).toBe('0.01');
    expect(usualAway(past(null, null, ...steady.flatMap((stop) => [stop, null])))).toBeNull();
    expect(usualAway([])).toBeNull();
  });

  it('counts a short the same way, and puts the price on a step of the market towards the entry', () => {
    const short = steady.map((stop): Closed => ({ side: 'short', entry: '100', stop: String(200 - Number(stop)) }));
    expect(usualAway(short)).toBe('0.01');
    expect([usualStop('46902.5', 'long', '0.009', '1'), usualStop('46902.5', 'short', '0.009', '1')]).toEqual(['46481', '47324']);
    expect(usualStop('100', 'long', '0.01', '0.01')).toBe('99');
  });

  it('takes each trade from its first fill and the newest first, whatever was added later', () => {
    const trade = (closedAt: string, first: string) => ({
      side: 'long' as const,
      closedAt,
      entryPrice: '105',
      plannedStop: '99',
      fills: [
        { opening: false, filledAt: '2026-12-02T00:00:00.000Z', price: '120' },
        { opening: true, filledAt: '2026-12-01T01:00:00.000Z', price: '110' },
        { opening: true, filledAt: '2026-12-01T00:00:00.000Z', price: first },
      ] as never,
    });
    expect(closedOf([trade('2026-12-02T00:00:00.000Z', '100'), trade('2026-12-03T00:00:00.000Z', '101')])).toEqual([
      { side: 'long', entry: '101', stop: '99' },
      { side: 'long', entry: '100', stop: '99' },
    ]);
  });
});

// carry test, never merged
