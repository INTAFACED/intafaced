import { parseAmount as a } from '@intafaced/ledger-client/money';
import { describe, expect, it } from 'vitest';
import { closedBy, coverOfStops, standsAsExit, stopWorth, type CoveredTrade, type StandingExit } from './cover.js';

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

  // Catches: a stop a dollar before the liquidation told as protection, which a fill, a fee or its own slippage takes past it.
  it('counts no stop within a thousandth of the forced close', () => {
    const worth = (side: 'long' | 'short', trigger: string) => stopWorth({ side, end: a('54019') }, stop(trigger));
    expect(['54020', '54073.019', '54073.02'].map((at) => worth('long', at))).toEqual(['late', 'late', 'counts']);
    expect(['54018', '53964.981', '53964.98'].map((at) => worth('short', at))).toEqual(['late', 'late', 'counts']);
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

  // Catches: any change after which a screen or a notice calls a trade protected that isn't: a stop that doesn't count is counted, a part is counted twice,
  // or "the exchange doesn't say" passes for "in time". Every answer of the app and the service comes from here, so no other test would see it.
  it('never covers more than the trade, and calls nothing protected that one doubt is left about', () => {
    const SIZES = [0n, 1n, 4n, 9n, 20n];
    const one = SIZES.flatMap((size) =>
      [1n, 80n, 95n].flatMap((trigger) =>
        [{}, { limit: true }, { ours: true }].map((more): StandingExit => ({ size, trigger, limit: false, ...more })),
      ),
    );
    const sorted = (all: readonly StandingExit[]) => all.map((x) => `${x.trigger}:${x.size}:${x.limit}:${x.ours}`).sort();
    for (const side of ['long', 'short'] as const)
      for (const end of [80n, 'none', null] as const)
        for (const size of [1n, 5n, 13n])
          for (const first of one)
            for (const second of one) {
              const trade = { side, size, end };
              const { kind, covered, bare, parts, weak } = coverOfStops(trade, [first, second]);
              expect(covered + bare).toBe(size);
              expect(bare >= 0n && parts.every((part) => part.size > 0n)).toBe(true);
              expect(kind).toBe(bare === 0n ? 'whole' : covered === 0n ? 'none' : 'part');
              // What covers it rests at the exchange, closes at the market, and is known to come before the forced close.
              if (end === null) expect(covered).toBe(0n);
              for (const { exit } of parts) {
                expect(exit.limit || exit.ours === true).toBe(false);
                if (typeof end === 'bigint') expect(side === 'long' ? exit.trigger > end : exit.trigger < end).toBe(true);
              }
              // Every stop is told of once: it covers a part, it doesn't count, or those before it left nothing open.
              if (bare > 0n) expect(sorted([...parts, ...weak].map(({ exit }) => exit))).toEqual(sorted([first, second]));
              // One more stop never leaves more open, and it is the same answer whichever was read first.
              expect(covered >= coverOfStops(trade, [first]).covered).toBe(true);
              expect(coverOfStops(trade, [second, first]).covered).toBe(covered);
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
