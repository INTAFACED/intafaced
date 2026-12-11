import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WeightBudget, type VenueWeightBudget } from './budget.js';

// One person alone on the box: a desk's own reads (review, close, stops) are refused only when the whole box has no room
// for them, never because that account spent a per-account share nobody else is asking for. A share refused while the
// box has room reaches the person as "venue down" on Review and Close.

const WINDOW_MS = 60_000;
const T0 = Date.parse('2026-12-05T00:00:00.000Z');

/** A budget that holds: 0 <= floor <= background <= limit, 0 < perAccount <= limit - floor, and no waiting. */
const budgets: fc.Arbitrary<VenueWeightBudget> = fc
  .record({ limit: fc.integer({ min: 40, max: 1_200 }), floorPart: fc.double({ min: 0, max: 0.5, noNaN: true }) })
  .chain(({ limit, floorPart }) => {
    const backgroundFloor = Math.floor(limit * floorPart);
    return fc.record({
      limit: fc.constant(limit),
      backgroundFloor: fc.constant(backgroundFloor),
      background: fc.integer({ min: Math.max(1, backgroundFloor), max: limit }),
      perAccount: fc.integer({ min: 1, max: limit - backgroundFloor }),
      waitMs: fc.constant(0),
    });
  });

/** One read: the desk's own (its address in any letter case) or a background job's, after some seconds. */
const reads = fc.array(
  fc.record({
    lane: fc.constantFrom('person' as const, 'person' as const, 'background' as const),
    weight: fc.integer({ min: 1, max: 60 }),
    afterMs: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 25_000 })),
    upper: fc.boolean(),
  }),
  { minLength: 1, maxLength: 40 },
);

describe('the box venue weight budget, one person alone on the box', () => {
  // Catches: a per-account cap applied to the only account reading, so its own desk is refused at that cap while the box
  // still has room; the reads it refuses go out as venue_down. Types and lint see a number compared with a number, and
  // the example cases fix one budget and one order of reads, so a share worked out wrong for another floor, another
  // background spend or a read leaving the window passes them.
  it('refuses its reads only when the box has no room for them, never for an account share nobody else wants', async () => {
    await fc.assert(
      fc.asyncProperty(budgets, reads, async (budget, steps) => {
        let nowMs = T0;
        let slept = false;
        const b = new WeightBudget(
          budget,
          () => new Date(nowMs),
          async () => {
            slept = true;
          },
        );
        // What the box spent in the window, kept here apart from the budget's own books.
        let spent: { atMs: number; weight: number; lane: 'person' | 'background' }[] = [];
        for (const step of steps) {
          nowMs += step.afterMs;
          spent = spent.filter((s) => s.atMs > nowMs - WINDOW_MS);
          const total = spent.reduce((a, s) => a + s.weight, 0);
          const backgroundUsed = spent.filter((s) => s.lane === 'background').reduce((a, s) => a + s.weight, 0);
          const user = step.lane === 'person' ? (step.upper ? '0xDE5C' : '0xde5c') : null;
          const got = await b.admit(step.lane, user, step.weight);
          if (step.lane === 'person') {
            const room = budget.limit - Math.max(0, budget.backgroundFloor - backgroundUsed);
            const fits = total + step.weight <= room;
            expect(got.ok).toBe(fits);
            if (!got.ok) expect(got.refusal.reason).toBe('box_limit');
          }
          if (got.ok) spent.push({ atMs: nowMs, weight: step.weight, lane: step.lane });
          expect(b.used()).toBe(spent.reduce((a, s) => a + s.weight, 0));
        }
        expect(slept).toBe(false);
      }),
      { includeErrorInReport: true },
    );
  });
});
