import { describe, expect, it } from 'vitest';
import { WeightBudget, type VenueWeightBudget } from './budget.js';

/** The box's one venue weight budget (budget.ts), on a clock the test moves; a wait moves the clock by what it waits. */
function setup(budget: Partial<VenueWeightBudget> = {}) {
  let nowMs = Date.parse('2026-12-05T00:00:00.000Z');
  const b = new WeightBudget(
    { limit: 100, background: 60, backgroundFloor: 20, perAccount: 50, waitMs: 5_000, ...budget },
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
    // Background holds its floor, so all 80 left are the persons'; with nobody else reading, this desk's review goes.
    for (let i = 0; i < 4; i += 1) expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(b.used({ user: '0xa' })).toBe(80);
    expect(b.share('0xa')).toBe(100);
  });

  it('once a second account waits for room, the first is held to its half', async () => {
    let nowMs = Date.parse('2026-12-05T00:00:00.000Z');
    const sleeping: Array<{ ms: number; wake: () => void }> = [];
    const b = new WeightBudget(
      { limit: 100, background: 60, backgroundFloor: 20, perAccount: 30, waitMs: 5_000 },
      () => new Date(nowMs),
      (ms) => new Promise<void>((wake) => sleeping.push({ ms, wake })),
    );
    expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    nowMs += 10_000;
    for (let i = 0; i < 3; i += 1) expect((await b.admit('person', '0xa', 20)).ok).toBe(true);
    expect(b.share('0xa')).toBe(80);
    nowMs += 47_000;
    // 80 spent by 0xa, 20 kept for background's floor: 0xb waits 3 s for 0xa's first read to leave the window.
    const waiting = b.admit('person', '0xb', 20);
    await Promise.resolve();
    expect(sleeping.map((s) => s.ms)).toEqual([3_000]);
    expect(b.share('0xa')).toBe(40);
    nowMs += 3_000;
    sleeping.shift()!.wake();
    expect((await waiting).ok).toBe(true);
    // 0xb now reads too: 0xa, holding 60 of its last minute, is past its half, so the room 0xa's reads free goes to 0xb.
    expect(b.used({ user: '0xa' })).toBe(60);
    expect(b.share('0xa')).toBe(40);
  });

  it("a person's read past the box's limit waits for room, then goes", async () => {
    const { b, tick } = setup();
    expect((await b.admit('person', '0x0', 20)).ok).toBe(true);
    tick(10_000);
    for (let i = 1; i < 4; i += 1) expect((await b.admit('person', `0x${i}`, 20)).ok).toBe(true);
    tick(47_000);
    // 80 spent, 20 kept for background's floor: the next person read waits until the first 20 leave the window, 3 s on.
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
    // 80 of 100 spent by persons: the last 20 are background's floor.
    expect((await b.admit('person', '0x9', 20)).ok).toBe(false);
    expect((await b.admit('background', null, 20)).ok).toBe(true);
    const { b: idle } = setup({ waitMs: 0 });
    // On an idle box background goes to its cap of 60, but no further than the box less the spare kept for persons (80).
    for (let i = 0; i < 3; i += 1) expect((await idle.admit('background', null, 20)).ok).toBe(true);
    expect((await idle.admit('person', '0x1', 20)).ok).toBe(true);
    expect((await idle.admit('background', null, 20)).ok).toBe(false);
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
    expect(() => setup({ perAccount: 90 })).toThrow(/perAccount <= limit - backgroundFloor/);
  });
});
