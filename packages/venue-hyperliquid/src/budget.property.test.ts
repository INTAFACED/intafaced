import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WeightBudget, type VenueWeightBudget } from './budget.js';

const budgets: fc.Arbitrary<VenueWeightBudget> = fc
  .integer({ min: 2, max: 2_000 })
  .chain((limit) => fc.tuple(fc.constant(limit), fc.integer({ min: 1, max: limit - 1 })))
  .chain(([limit, background]) => fc.tuple(fc.constant(limit), fc.constant(background), fc.integer({ min: 0, max: background })))
  .chain(([limit, background, backgroundFloor]) =>
    fc
      .integer({ min: 1, max: limit - backgroundFloor })
      .map((perAccount) => ({ limit, background, backgroundFloor, perAccount, waitMs: 0 })),
  );

const reads = fc.array(
  fc.record({
    lane: fc.constantFrom('person' as const, 'background' as const),
    weight: fc.integer({ min: 1, max: 400 }),
    afterMs: fc.integer({ min: 0, max: 30_000 }),
  }),
  { minLength: 1, maxLength: 40 },
);

describe('the box venue weight budget, one account alone (rate-limit-treated-as-empty, #13849)', () => {
  // Catches: a person alone on the box refused for "its share" while the persons' room still has space, so a lone desk's
  // Review or close is turned away as if the venue were down. Examples miss it because they fix one perAccount and stop
  // before it; only budgets where perAccount sits under the persons' room, reached by a run of reads, show the refusal.
  it("admits a lone account's read exactly when the box has room for it, never refusing it for its own share", async () => {
    await fc.assert(
      fc.asyncProperty(budgets, reads, async (budget, steps) => {
        let nowMs = Date.parse('2026-12-05T00:00:00.000Z');
        const b = new WeightBudget(
          budget,
          () => new Date(nowMs),
          async (ms) => void (nowMs += ms),
        );
        for (const step of steps) {
          nowMs += step.afterMs;
          if (step.lane === 'background') {
            await b.admit('background', null, step.weight);
            continue;
          }
          const kept = Math.max(0, budget.backgroundFloor - b.used({ lane: 'background' }));
          const fits = b.used() + step.weight <= budget.limit - kept;
          const read = await b.admit('person', '0xa', step.weight);
          expect(read.ok).toBe(fits);
          if (!read.ok) expect(read.refusal.reason).toBe('box_limit');
        }
      }),
      { numRuns: 300, includeErrorInReport: true },
    );
  });
});
