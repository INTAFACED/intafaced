import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET, WeightBudget, boxBudgetBeside, type VenueWeightBudget } from './budget.js';

const NOW = Date.parse('2026-12-05T00:00:00.000Z');

function setup(budget: Partial<VenueWeightBudget> = {}) {
  let nowMs = NOW;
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
    for (let i = 0; i < 3; i += 1) expect((await b.admit('person', '0xa', { weight: 20 })).ok).toBe(true);
    expect(await b.admit('person', '0xa', { weight: 20 })).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
    expect((await b.admit('order', '0xa', { weight: 20 })).ok).toBe(true);
    expect(await b.admit('order', '0xa', { weight: 20 })).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
    expect((await b.admit('background', null, { weight: 20 })).ok).toBe(true);
    expect(b.used()).toBe(100);
  });

  // Catches: a figure for the room that is left that counts what a page can't have, so that a walk opens a page whose reads are then refused.
  it('says what a page could still ask for, and a page that asks for that much gets it', async () => {
    const b = new WeightBudget({ ...BOX_WEIGHT_BUDGET, waitMs: 0 }, () => new Date(NOW));
    expect(b.left()).toBe(750);
    await b.admit('background', null, { weight: 200 });
    await b.admit('person', '0xa', { weight: 300 });
    expect(b.left()).toBe(350);
    expect((await b.admit('person', '0xb', { weight: 351 })).ok).toBe(false);
    expect((await b.admit('person', '0xb', { weight: 350 })).ok).toBe(true);
    expect(b.left()).toBe(0);
  });

  // Catches: people who get in on a busy minute and leave no room for somebody who wants out: the close, the cancel and the stop waited with them.
  it('keeps room for an exit that no other order can use, and an exit may use what is left of theirs', async () => {
    const b = new WeightBudget({ ...BOX_WEIGHT_BUDGET, waitMs: 0 }, () => new Date(NOW));
    for (const lane of ['person', 'order'] as const) for (let i = 0; i < 200; i += 1) await b.admit(lane, `0x${lane}${i}`, { weight: 10 });
    expect(await b.admit('order', '0xa', { weight: 1 })).toMatchObject({ ok: false, refusal: { reason: 'box_limit' } });
    const closes = [];
    for (const who of ['0xa', '0xb', '0xc', '0xd']) {
      const reads = [];
      for (const weight of [20, 20, 2]) reads.push((await b.admit('exit', who, { weight })).ok);
      closes.push(reads.every(Boolean));
    }
    expect(closes).toEqual([true, true, true, false]);
  });

  // Catches: twenty people who trade all day and a hundred pages beside them: the fifteenth close of a minute waits behind somebody's history.
  it('keeps for exits and for other orders what they needed lately, not only what is set, and never everything', async () => {
    const { b, tick } = setup({
      limit: 1_000,
      background: 100,
      backgroundFloor: 0,
      orderFloor: 20,
      exitFloor: 50,
      perAccount: 900,
      waitMs: 0,
    });
    for (let i = 0; i < 60; i += 1) await b.admit('exit', '0xa', { weight: 5 });
    for (let i = 0; i < 20; i += 1) await b.admit('order', '0xa', { weight: 5 });
    tick(60_000);
    const pages = async () => {
      while ((await b.admit('person', '0xb', { weight: 10 })).ok);
      return b.used({ lane: 'person' });
    };
    expect(await pages()).toBe(1_000 - 300 - 100);
    for (let i = 0; i < 60; i += 1) expect((await b.admit('exit', '0xa', { weight: 5 })).ok).toBe(true);
    for (let i = 0; i < 20; i += 1) expect((await b.admit('order', '0xa', { weight: 5 })).ok).toBe(true);
    // Nobody trades any more: after ten minutes only what is set is kept.
    tick(660_000);
    expect(await pages()).toBe(1_000 - 50 - 20);
    tick(60_000);
    for (let i = 0; i < 180; i += 1) await b.admit('exit', '0xa', { weight: 5 });
    tick(60_000);
    expect(await pages()).toBeGreaterThanOrEqual(600);
  });

  // Catches: a balance that gets old because somebody's history took the last of the minute.
  it('lets a list of what somebody did wait until the balances and positions of all pages have theirs', async () => {
    const { b, tick } = setup({ limit: 1_000, background: 100, backgroundFloor: 0, perAccount: 900, waitMs: 0 });
    for (let i = 0; i < 100; i += 1) await b.admit('person', `0x${i}`, { weight: 2 });
    tick(60_000);
    const lists = [];
    for (let i = 0; i < 20; i += 1) lists.push(b.admitList('person', '0xb', { weight: 100, most: 100 }));
    for (const list of lists) (await list).done();
    expect(b.used()).toBe(800);
    for (let i = 0; i < 100; i += 1) expect((await b.admit('person', `0x${i}`, { weight: 2 })).ok).toBe(true);
  });

  // Catches: two of our services at one address that together ask for more than it has, so that the exchange shuts both out.
  it('leaves others at the same address their room, keeps every floor, and refuses a setting it could not work with', async () => {
    for (const nobody of [undefined, '', ' ', '0']) expect(boxBudgetBeside(nobody)).toEqual(BOX_WEIGHT_BUDGET);
    const beside = boxBudgetBeside('500');
    expect(beside).toEqual({ ...BOX_WEIGHT_BUDGET, limit: 700 });
    const b = new WeightBudget({ ...beside, waitMs: 0 }, () => new Date(NOW));
    for (const lane of ['person', 'order', 'watch', 'background', 'exit'] as const)
      for (let i = 0; i < 200; i += 1) await b.admit(lane, `0x${lane}${i}`, { weight: 10 });
    expect(b.used()).toBe(700);
    expect(b.used({ lane: 'exit' })).toBeGreaterThanOrEqual(150);
    for (const wrong of ['501', '-1', '1.5', 'all']) expect(() => boxBudgetBeside(wrong), wrong).toThrow('HL_OTHERS_WEIGHT_PER_MINUTE');
  });

  // Catches: an order refused for what its own account's open screens read, or one account's orders taking everyone's room; both answer a well-typed refusal, and the random test has one account only.
  it("an order's read is not held to the share the same account's page has spent, and still can't take everyone's room", async () => {
    const { b } = setup({ backgroundFloor: 0, orderFloor: 10, perAccount: 30, waitMs: 0 });
    expect((await b.admit('person', '0xb', { weight: 5 })).ok).toBe(true);
    expect((await b.admit('person', '0xa', { weight: 40 })).ok).toBe(true);
    expect(await b.admit('person', '0xa', { weight: 10 })).toMatchObject({ ok: false, refusal: { reason: 'account_share_spent' } });
    expect((await b.admit('order', '0xa', { weight: 40 })).ok).toBe(true);
    expect(await b.admit('order', '0xa', { weight: 15 })).toMatchObject({ ok: false, refusal: { reason: 'account_share_spent' } });
    expect((await b.admit('order', '0xb', { weight: 15 })).ok).toBe(true);
  });

  // Catches: somebody's next look at an order refused, because a history that only waits made their share smaller (#19626).
  it("a list that waits for others takes nothing from anybody's share", async () => {
    const b = new WeightBudget(
      BOX_WEIGHT_BUDGET,
      () => new Date(NOW),
      () => new Promise(() => {}),
    );
    for (let i = 0; i < 34; i += 1) expect((await b.admit('order', '0xa', { weight: 20 })).ok).toBe(true);
    const lists = [];
    for (const user of ['0xa', '0xa', '0xa']) lists.push(b.admitList('person', user, { weight: 20, most: 120 }));
    const share = b.share('0xa', 'order');
    void b.admitList('background', '0xb', { weight: 20, most: 120 });
    void b.admitList('person', '0xc', { weight: 20, most: 120 });
    await Promise.resolve();
    expect(b.share('0xa', 'order')).toBe(share);
    expect((await b.admit('order', '0xa', { weight: 2 })).ok).toBe(true);
  });

  // Catches: the margin watch refused because page reads or other jobs spent its room, so a warning near liquidation comes
  // hours late (#17180), or the watch taking more than its own; types see one more number, and the cases above have no watch.
  it('the margin watch has its own room while everybody else has spent theirs, and no more than that', async () => {
    const { b, tick } = setup({ background: 40, watch: 10, perAccount: 70, waitMs: 0 });
    for (const lane of ['background', 'person'] as const) while ((await b.admit(lane, lane === 'person' ? '0xa' : null, { weight: 2 })).ok);
    expect(b.used()).toBe(90);
    for (let i = 0; i < 5; i += 1) expect((await b.admit('watch', '0xb', { weight: 2 })).ok).toBe(true);
    expect(await b.admit('watch', '0xb', { weight: 2 })).toMatchObject({ ok: false, refusal: { reason: 'background_share_spent' } });
    tick(60_000);
    for (let i = 0; i < 5; i += 1) expect((await b.admit('watch', '0xb', { weight: 2 })).ok).toBe(true);
    expect((await b.admit('watch', '0xb', { weight: 2 })).ok).toBe(false);
  });
});
