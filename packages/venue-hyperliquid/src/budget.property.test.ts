import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WeightBudget, type VenueLane, type VenueWeightBudget } from './budget.js';

const WINDOW_MS = 60_000;
const T0 = Date.parse('2026-12-05T00:00:00.000Z');

const budgets: fc.Arbitrary<VenueWeightBudget> = fc
  .record({
    limit: fc.integer({ min: 40, max: 1_200 }),
    floorPart: fc.double({ min: 0, max: 0.5, noNaN: true }),
    orderPart: fc.double({ min: 0, max: 0.4, noNaN: true }),
  })
  .chain(({ limit, floorPart, orderPart }) => {
    const backgroundFloor = Math.floor(limit * floorPart);
    const orderFloor = Math.floor(limit * orderPart);
    return fc.record({
      limit: fc.constant(limit),
      backgroundFloor: fc.constant(backgroundFloor),
      background: fc.integer({ min: Math.max(1, backgroundFloor), max: limit }),
      orderFloor: fc.constant(orderFloor),
      perAccount: fc.integer({ min: 1, max: limit - backgroundFloor - orderFloor }),
      waitMs: fc.constant(0),
    });
  });

const reads = fc.array(
  fc.record({
    lane: fc.constantFrom('person' as const, 'person' as const, 'order' as const, 'background' as const),
    weight: fc.integer({ min: 1, max: 60 }),
    afterMs: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 25_000 })),
    upper: fc.boolean(),
  }),
  { minLength: 1, maxLength: 40 },
);

describe('the box venue weight budget, one person alone on the box (#13849)', () => {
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
        let spent: { atMs: number; weight: number; lane: VenueLane }[] = [];
        for (const step of steps) {
          nowMs += step.afterMs;
          spent = spent.filter((s) => s.atMs > nowMs - WINDOW_MS);
          const total = spent.reduce((a, s) => a + s.weight, 0);
          const usedBy = (lane: VenueLane) => spent.filter((s) => s.lane === lane).reduce((a, s) => a + s.weight, 0);
          const user = step.lane !== 'background' ? (step.upper ? '0xDE5C' : '0xde5c') : null;
          const got = await b.admit(step.lane, user, step.weight);
          if (step.lane !== 'background') {
            const keptForOrders = step.lane === 'person' ? Math.max(0, budget.orderFloor - usedBy('order')) : 0;
            const room = budget.limit - Math.max(0, budget.backgroundFloor - usedBy('background')) - keptForOrders;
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
