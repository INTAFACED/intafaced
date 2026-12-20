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
  it('a background read goes only inside its cap, and never waits', async () => {
    const { b } = setup();
    for (let i = 0; i < 3; i += 1) expect((await b.admit('background', null, 20)).ok).toBe(true);
    const refused = await b.admit('background', null, 20);
    expect(refused).toMatchObject({ ok: false, refusal: { reason: 'background_share_spent' } });
    expect(b.used({ lane: 'background' })).toBe(60);
  });

  it("one account's person reads stop at its share while another account reads; the other's still go", async () => {
    const { b } = setup({ waitMs: 0 });
    expect((await b.admit('person', '0xb', 20)).ok).toBe(true);
    expect((await b.admit('person', '0xA', 20)).ok).toBe(true);
    expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(await b.admit('person', '0xa', 20)).toMatchObject({ ok: false, refusal: { reason: 'account_share_spent' } });
    expect((await b.admit('person', '0xb', 20)).ok).toBe(true);
  });

  it("J-derivatives-03 #1: one person alone on the box spends the persons' whole room, past perAccount (#13849)", async () => {
    const { b } = setup({ waitMs: 0 });
    expect((await b.admit('background', null, 20)).ok).toBe(true);
    for (let i = 0; i < 4; i += 1) expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(b.used({ user: '0xa' })).toBe(80);
    expect(b.share('0xa')).toBe(100);
  });

  it('once a second account waits for room, the first is held to its half', async () => {
    let nowMs = Date.parse('2026-12-05T00:00:00.000Z');
    const sleeping: Array<{ ms: number; wake: () => void }> = [];
    const b = new WeightBudget(
      { limit: 100, background: 60, backgroundFloor: 20, orderFloor: 0, perAccount: 30, waitMs: 5_000 },
      () => new Date(nowMs),
      (ms) => new Promise<void>((wake) => sleeping.push({ ms, wake })),
    );
    expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    nowMs += 10_000;
    for (let i = 0; i < 3; i += 1) expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(b.share('0xa')).toBe(80);
    nowMs += 47_000;
    const waiting = b.admit('person', '0xb', 20);
    await Promise.resolve();
    expect(sleeping.map((s) => s.ms)).toEqual([3_000]);
    expect(b.share('0xa')).toBe(40);
    nowMs += 3_000;
    sleeping.shift()!.wake();
    expect((await waiting).ok).toBe(true);
    expect(b.used({ user: '0xa' })).toBe(60);
    expect(b.share('0xa')).toBe(40);
  });

  it("a person's read past the box's limit waits for room, then goes", async () => {
    const { b, tick } = setup();
    expect((await b.admit('person', '0x0', 20)).ok).toBe(true);
    tick(10_000);
    for (let i = 1; i < 4; i += 1) expect((await b.admit('person', `0x${i}`, 20)).ok).toBe(true);
    tick(47_000);
    const read = await b.admit('person', '0x9', 20);
    expect(read.ok).toBe(true);
    expect(b.used()).toBe(80);
  });

  it("a person's read that cannot get room within its wait is refused without a send", async () => {
    const { b } = setup({ waitMs: 1_000 });
    for (let i = 0; i < 4; i += 1) await b.admit('person', `0x${i}`, 20);
    expect(await b.admit('person', '0x9', 20)).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
  });

  it('persons leave background its floor, and background above its floor leaves persons as much spare', async () => {
    const { b } = setup({ waitMs: 0 });
    for (let i = 0; i < 4; i += 1) expect((await b.admit('person', `0x${i}`, 20)).ok).toBe(true);
    expect((await b.admit('person', '0x9', 20)).ok).toBe(false);
    expect((await b.admit('background', null, 20)).ok).toBe(true);
    const { b: idle } = setup({ waitMs: 0 });
    for (let i = 0; i < 3; i += 1) expect((await idle.admit('background', null, 20)).ok).toBe(true);
    expect((await idle.admit('person', '0x1', 20)).ok).toBe(true);
    expect((await idle.admit('background', null, 20)).ok).toBe(false);
  });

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

  it('an answer heavier than its base counts what it weighed', async () => {
    const { b } = setup();
    const read = await b.admit('person', '0xa', 20);
    if (!read.ok) throw new Error('refused');
    b.settle(read.entry, 27);
    expect(b.used({ user: '0xa' })).toBe(27);
  });

  it('refuses a budget that could not hold', () => {
    expect(() => setup({ background: 200 })).toThrow(/backgroundFloor <= background <= limit/);
    expect(() => setup({ perAccount: 90 })).toThrow(/perAccount <= limit - backgroundFloor - orderFloor/);
    expect(() => setup({ orderFloor: 40 })).toThrow(/perAccount <= limit - backgroundFloor - orderFloor/);
  });
});
