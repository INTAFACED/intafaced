import { describe, expect, it } from 'vitest';
import { WeightBudget, type VenueWeightBudget } from './budget.js';

function setup(budget: Partial<VenueWeightBudget> = {}) {
  let nowMs = Date.parse('2026-12-05T00:00:00.000Z');
  const b = new WeightBudget(
    { limit: 100, background: 60, backgroundFloor: 20, orderFloor: 0, perAccount: 50, waitMs: 5_000, ...budget },
    () => new Date(nowMs),
    async (ms) => {
      nowMs += ms;
    },
  );
  return { b, tick: (ms: number) => (nowMs += ms) };
}

describe('the box venue weight budget', () => {
  // Catches: page refreshes that use up the whole minute, so a cancel or a close is refused and the old stop rests beside the new one; types see one more number and the other cases ask for one kind of read.
  it("an order's read goes when page reads have spent the persons' room, and page reads can't take what is kept for it", async () => {
    const { b } = setup({ orderFloor: 20, perAccount: 30, waitMs: 0 });
    for (let i = 0; i < 3; i += 1) expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(await b.admit('person', '0xa', 20)).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
    expect((await b.admit('order', '0xa', 20)).ok).toBe(true);
    expect(await b.admit('order', '0xa', 20)).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
    expect((await b.admit('background', null, 20)).ok).toBe(true);
    expect(b.used()).toBe(100);
  });

  // Catches: an order refused for what its own account's open screens read, or one account's orders taking everyone's room; both answer a well-typed refusal, and the random test has one account only.
  it("an order's read is not held to the share the same account's page has spent, and still can't take everyone's room", async () => {
    const { b } = setup({ backgroundFloor: 0, orderFloor: 10, perAccount: 30, waitMs: 0 });
    expect((await b.admit('person', '0xb', 5)).ok).toBe(true);
    expect((await b.admit('person', '0xa', 40)).ok).toBe(true);
    expect(await b.admit('person', '0xa', 10)).toMatchObject({ ok: false, refusal: { reason: 'account_share_spent' } });
    expect((await b.admit('order', '0xa', 40)).ok).toBe(true);
    expect(await b.admit('order', '0xa', 15)).toMatchObject({ ok: false, refusal: { reason: 'account_share_spent' } });
    expect((await b.admit('order', '0xb', 15)).ok).toBe(true);
  });
});
