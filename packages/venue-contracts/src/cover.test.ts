import { parseAmount as a } from '@intafaced/ledger-client/money';
import { describe, expect, it } from 'vitest';
import { closedBy, coverOfStops, standsAsExit, type CoveredTrade, type StandingExit } from './cover.js';

const long: CoveredTrade = { side: 'long', size: a('10'), end: a('80') };
const stop = (trigger: string, size = '0', more: Partial<StandingExit> = {}): StandingExit => ({
  trigger: a(trigger),
  size: a(size),
  limit: false,
  ...more,
});

describe('what protects a trade', () => {
  it('counts a stop at the exchange, at the market, before the forced close, and nothing else', () => {
    expect(coverOfStops(long, [stop('90')]).kind).toBe('whole');
    const weak = [stop('80'), stop('90', '0', { limit: true }), stop('90', '0', { ours: true })];
    const cover = coverOfStops(long, weak);
    expect(cover.kind).toBe('none');
    expect(cover.weak.map(({ worth }) => worth)).toEqual(['late', 'limit', 'server']);
    expect(coverOfStops({ ...long, end: null }, [stop('90')]).weak[0]?.worth).toBe('unsure');
    expect(coverOfStops({ ...long, end: 'none' }, [stop('1')]).kind).toBe('whole');
    expect(coverOfStops({ side: 'short', size: a('10'), end: a('120') }, [stop('120')]).weak[0]?.worth).toBe('late');
  });

  it('gives several stops what those before them left open', () => {
    const { parts, bare, kind } = coverOfStops(long, [stop('85', '8'), stop('95', '4')]);
    expect(parts.map(({ exit, size }) => [exit.trigger, size])).toEqual([
      [a('95'), a('4')],
      [a('85'), a('6')],
    ]);
    expect([bare, kind]).toEqual([0n, 'whole']);
    expect(coverOfStops(long, [stop('95', '4')])).toMatchObject({ kind: 'part', covered: a('4'), bare: a('6') });
  });

  it('meets the targets of a long from below and those of a short from above', () => {
    const at = (side: 'long' | 'short') =>
      closedBy({ side, size: a('10') }, 'target', [stop('110', '5'), stop('120', '5')]).parts.map(({ exit }) => exit.trigger);
    expect(at('long')).toEqual([a('110'), a('120')]);
    expect(at('short')).toEqual([a('120'), a('110')]);
  });

  it('never closes more than the trade, and always says what is left', () => {
    const sizes = [0n, 1n, 4n, 9n, 20n];
    const triggers = [1n, 80n, 95n];
    const one = sizes.flatMap((size) => triggers.flatMap((trigger) => [false, true].map((limit) => ({ size, trigger, limit }))));
    for (const size of [1n, 5n, 13n]) {
      for (const first of one) {
        for (const second of one) {
          const { covered, bare, parts, weak } = coverOfStops({ side: 'long', size, end: 80n }, [first, second]);
          expect(covered + bare).toBe(size);
          expect(bare >= 0n && parts.every((part) => part.size > 0n)).toBe(true);
          expect(parts.length + weak.length).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('takes no exit for one that stands before its entry filled, after it fired, or on another trade', () => {
    const order = { symbol: 'BTC-PERP', side: 'sell', reduceOnly: true, trigger: { role: 'stop_loss', state: 'waiting' } } as const;
    const is = (more: object) => standsAsExit({ symbol: 'BTC-PERP', side: 'long' }, { ...order, ...more }, 'stop_loss');
    expect(is({})).toBe(true);
    const not = [
      { waitsForEntry: true },
      { trigger: { role: 'stop_loss', state: 'triggered' } },
      { trigger: { role: 'stop_loss', state: 'failed' } },
      { trigger: { role: 'take_profit', state: 'waiting' } },
      { symbol: 'ETH-PERP' },
      { side: 'buy' },
      { reduceOnly: false },
    ];
    expect(not.map(is)).toEqual(not.map(() => false));
  });
});
