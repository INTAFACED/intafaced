import { parseAmount as a, ZERO } from '@intafaced/ledger-client/money';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { trailedPrice, trailFrom, trailOn, trailProblem } from './trail.js';
import { decodeVenueWire, encodeVenueWire } from './user-venue-wire.js';
import type { VenueTrail } from './user-venue.js';

const tick = a('0.01');
/** Walks a stop through these marks, and says where it stood after each. */
function walk(side: 'buy' | 'sell', trail: VenueTrail, marks: readonly string[]) {
  const [first, ...rest] = marks.map(a);
  let now = trailFrom({ side, trail, trigger: a('100'), worst: side === 'sell' ? a('90') : a('110'), mark: first!, tick })!;
  const stood = [now.trigger];
  for (const mark of rest) {
    now = trailOn({ side, trail: now.trail, trigger: now.trigger, worst: now.worst, mark, tick }) ?? now;
    stood.push(now.trigger);
  }
  return { now, stood };
}

describe('a stop that follows the price', () => {
  // Hyperliquid's own two tables ("Trailing stops", examples 1 and 2), row by row.
  it('stands where the exchange’s own examples say, for a long and for a short', () => {
    const long = walk('sell', { by: 'price', retracement: a('10') }, ['100', '110', '105', '120', '110']);
    expect(long.stood).toEqual(['90', '100', '100', '110', '110'].map(a));
    const short = walk('buy', { by: 'percent', retracement: a('10') }, ['100', '80', '86', '88']);
    expect(short.stood).toEqual(['110', '88', '88', '88'].map(a));
  });

  it('never goes back, never stands nearer than asked, and keeps its worst price as far beyond it', () => {
    const price = fc.integer({ min: 1_000, max: 10_000_000 }).map((n) => a(`${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`));
    fc.assert(
      fc.property(
        fc.constantFrom('buy' as const, 'sell' as const),
        fc.integer({ min: 1, max: 5_000 }).map((n) => a(`${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`)),
        fc.array(price, { minLength: 1, maxLength: 40 }),
        (side, percent, marks) => {
          const trail = { by: 'percent', retracement: percent } as const;
          let now = trailFrom({ side, trail, trigger: a('100'), worst: side === 'sell' ? a('90') : a('110'), mark: marks[0]!, tick });
          fc.pre(now !== null);
          for (const mark of marks.slice(1)) {
            const next = trailOn({ side, trail: now!.trail, trigger: now!.trigger, worst: now!.worst, mark, tick });
            if (next) expect(side === 'sell' ? next.trigger > now!.trigger : next.trigger < now!.trigger).toBe(true);
            now = next ?? now;
          }
          const best = marks.reduce((x, y) => ((side === 'sell') === x > y ? x : y));
          // Not one move of the price was missed: it stands where the best of them puts it.
          expect(now!.trigger).toBe(trailedPrice({ side, trail, best, tick }));
          expect(side === 'sell' ? now!.worst <= now!.trigger : now!.worst >= now!.trigger).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('says there is no such price instead of standing at zero', () => {
    const asked = { side: 'sell', trigger: a('1'), worst: a('0.9'), mark: a('100'), tick } as const;
    expect(trailFrom({ ...asked, trail: { by: 'price', retracement: a('100') } })).toBeNull();
    expect(trailFrom({ ...asked, trail: { by: 'price', retracement: a('99') } })?.trigger).toBe(a('1'));
  });

  it('takes only a whole question: a stop loss that only closes, at the market, a real distance behind', () => {
    const trigger = { price: a('90'), source: 'mark', role: 'stop_loss' } as const;
    const order = (trail: unknown, more = {}) => ({ type: 'market', reduceOnly: true, trigger: { ...trigger, trail, ...more } }) as never;
    expect(trailProblem(order({ by: 'percent', retracement: a('2') }))).toBeNull();
    expect(trailProblem(order(null))).toBeNull();
    for (const wrong of [
      order({ by: 'percent', retracement: a('100') }),
      order({ by: 'percent', retracement: ZERO }),
      order({ by: 'price', retracement: '2' }),
      order({ by: 'steps', retracement: a('2') }),
      order({ by: 'price', retracement: a('2'), watermark: a('999') }),
      order({ by: 'price', retracement: a('2') }, { role: 'take_profit' }),
    ])
      expect(trailProblem(wrong)).not.toBeNull();
  });

  it('keeps every digit between two services', () => {
    const trigger = { price: a('90'), trail: { by: 'price', retracement: a('0.000000000000000001'), watermark: a('123456789.123456789') } };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire({ trigger }))))).toEqual({ trigger });
    const waits = { trigger: { price: a('90'), trail: { by: 'percent', retracement: a('2'), watermark: null } } };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(waits))))).toEqual(waits);
  });
});
