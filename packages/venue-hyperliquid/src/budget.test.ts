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

  // Catches: twenty people who trade all day and a hundred pages beside them: the fifteenth close of a minute waits behind somebody's page. And the
  // other way round: a third of the minute that lies idle for orders while pages get nothing.
  it('always keeps a quarter of what exits and other orders needed lately, however much they already had', async () => {
    const { b, tick } = setup({
      limit: 1_000,
      background: 100,
      backgroundFloor: 0,
      orderFloor: 20,
      exitFloor: 50,
      perAccount: 900,
      waitMs: 0,
    });
    const press = async (lane: 'exit' | 'order', times: number) => {
      for (let i = 0; i < times; i += 1) expect((await b.admit(lane, '0xa', { weight: 5 })).ok).toBe(true);
    };
    const pages = async () => {
      while ((await b.admit('person', '0xb', { weight: 5 })).ok);
      return b.used({ lane: 'person' });
    };
    await press('exit', 60);
    await press('order', 20);
    expect(await pages()).toBe(1_000 - 400 - 62 - 20 - 3);
    await press('exit', 12);
    await press('order', 4);
    tick(60_000);
    expect(await pages()).toBe(1_000 - 77 - 25 - 3);
    // Nobody trades any more: after ten minutes only what is set is kept.
    tick(660_000);
    expect(await pages()).toBe(1_000 - 50 - 20);
  });

  // Catches: a balance that gets old because somebody's history took the last of the minute.
  it('lets a list of what somebody did wait until the balances and positions of all pages have theirs', async () => {
    const { b, tick } = setup({ limit: 1_000, background: 100, backgroundFloor: 0, perAccount: 900, waitMs: 0 });
    for (let i = 0; i < 100; i += 1) await b.admit('person', `0x${i}`, { weight: 2 });
    tick(60_000);
    const lists = [];
    for (let i = 0; i < 20; i += 1) lists.push(b.admitList('person', '0xb', { weight: 100, most: 100 }));
    for (const list of lists) (await list).done();
    expect(b.used()).toBe(900);
    for (let i = 0; i < 30; i += 1) expect((await b.admit('person', `0x${i}`, { weight: 2 })).ok).toBe(true);
  });

  // Catches: a first order that waits eight seconds and is then refused, because pages take every point that gets free before it.
  it('gives pages nothing while an order waits for room', async () => {
    const { b, tick } = setup({ orderFloor: 20, perAccount: 60, backgroundFloor: 0, background: 10, waitMs: 0 });
    for (let i = 0; i < 40; i += 1) {
      await b.admit('person', `0x${i}`, { weight: 2 });
      tick(1_000);
    }
    expect((await b.admit('order', '0xa', { weight: 20 })).ok).toBe(true);
    expect((await b.admit('order', '0xa', { weight: 20 })).ok).toBe(false);
    let waitedS = 0;
    for (tick(20_000); !(await b.admit('order', '0xa', { weight: 20 })).ok; waitedS += 1) {
      for (let i = 0; i < 5; i += 1) expect((await b.admit('person', `0xp${i}`, { weight: 2 })).ok).toBe(false);
      tick(1_000);
    }
    expect(waitedS).toBeLessThanOrEqual(10);
    tick(10_000);
    expect((await b.admit('person', '0xp', { weight: 2 })).ok).toBe(true);
  });

  // Catches: a list of 20 that never fits, because every point that gets free goes to a balance of 2 that somebody asked for since.
  it('gives what gets free to whoever has asked longest, also when it weighs more, and to histories after everybody', async () => {
    const { b, tick } = setup({ limit: 100, background: 10, backgroundFloor: 0, perAccount: 100, waitMs: 0 });
    const from = NOW;
    const asks = async (key: string, weight: number, { sinceMs, isLater = false }: { sinceMs: number; isLater?: boolean }) =>
      (await b.admit('person', `0x${key}`, { weight, place: { key, sinceMs, isLater } })).ok;
    for (let i = 0; i < 50; i += 1) {
      await asks(`early${i}`, 2, { sinceMs: from });
      tick(1_000);
    }
    tick(2_000);
    const got: string[] = [];
    for (let i = 0; i < 180; i += 1) {
      const now = NOW + 52_000 + i * 1_000;
      if (await asks('history', 20, { sinceMs: from, isLater: true })) got.push('history');
      if (i % 4 === 0 && (await asks('small', 2, { sinceMs: now }))) got.push('small');
      if (!got.includes('list') && (await asks('list', 20, { sinceMs: NOW + 52_000 }))) got.push('list');
      tick(1_000);
    }
    expect(got[0]).toBe('list');
    expect(got.filter((one) => one === 'small').length).toBeGreaterThan(5);
    expect(got.indexOf('history')).toBeGreaterThan(got.indexOf('small'));
  });

  // Catches: twenty first balances that wait together, and somebody's history takes the room that was getting free for them.
  it('gives a history nothing that those in front still need together, however many they are', async () => {
    const { b, tick } = setup({ limit: 400, background: 10, backgroundFloor: 0, perAccount: 400, waitMs: 0 });
    const asks = async (key: string, weight: number, isLater = false) =>
      (await b.admit('person', `0x${key}`, { weight, place: { key, sinceMs: NOW, isLater } })).ok;
    expect(await asks('first', 200)).toBe(true);
    tick(30_000);
    expect(await asks('second', 200)).toBe(true);
    tick(27_000);
    for (let i = 0; i < 10; i += 1) expect(await asks(`list${i}`, 20)).toBe(false);
    tick(3_000);
    expect(await asks('history', 20, true)).toBe(false);
    expect(await asks('list0', 20)).toBe(true);
  });

  // Catches: our own jobs reading three hundred points of lists a minute, while somebody waits for their first balance.
  it('gives our own jobs only what is kept for them while a page waits, and not for a history', async () => {
    const { b, tick } = setup({ limit: 400, background: 200, backgroundFloor: 40, perAccount: 360, waitMs: 0 });
    const asks = async (key: string, weight: number, isLater: boolean) =>
      (await b.admit('person', `0x${key}`, { weight, place: { key, sinceMs: NOW, isLater } })).ok;
    const jobs = async () => {
      const before = b.used({ lane: 'background' });
      while ((await b.admit('background', null, { weight: 20 })).ok);
      return b.used({ lane: 'background' }) - before;
    };
    expect(await asks('full', 340, false)).toBe(true);
    tick(59_000);
    expect(await asks('balance', 40, false)).toBe(false);
    tick(1_000);
    expect(await jobs()).toBe(40);
    tick(5_000);
    expect(await asks('history', 390, true)).toBe(false);
    expect(await jobs()).toBe(160);
  });

  // Catches: a slow exchange that counts a question ten seconds after it was asked, so that its next minute goes over and it turns away a close.
  it('counts a question for a minute from its answer', async () => {
    const { b, tick } = setup({ perAccount: 80, background: 20 });
    const slow = await b.admit('person', '0xa', { weight: 20 });
    await b.admit('person', '0xb', { weight: 2 });
    tick(10_000);
    if (slow.ok) b.settle(slow.entry, 20);
    tick(55_000);
    expect(b.used()).toBe(20);
    tick(10_000);
    expect(b.used()).toBe(0);
  });

  // Catches: a place that is kept for a page that was closed, so that room lies idle.
  it('keeps no place for one that no longer asks', async () => {
    const { b, tick } = setup({ limit: 100, background: 10, backgroundFloor: 0, perAccount: 100, waitMs: 0 });
    const asks = async (key: string, weight: number, sinceMs: number) =>
      (await b.admit('person', `0x${key}`, { weight, place: { key, sinceMs, isLater: false } })).ok;
    expect(await asks('full', 90, NOW)).toBe(true);
    expect(await asks('gone', 20, NOW)).toBe(false);
    expect(await asks('small', 2, NOW + 1)).toBe(false);
    tick(5_000);
    expect(await asks('small', 2, NOW + 1)).toBe(true);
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
    // What one of our own jobs reads comes from the room that is kept for those, so a share can only get larger by it.
    expect(b.share('0xa', 'order')).toBeGreaterThanOrEqual(share);
    expect((await b.admit('order', '0xa', { weight: 2 })).ok).toBe(true);
  });

  // Catches: newcomers who all come at once using up the minute, so that nobody else's balance can be read for the rest of it.
  it('newcomers leave room for what changes on the screens of those who are there', async () => {
    const { b } = setup({ limit: 1_000, backgroundFloor: 0, background: 10, perAccount: 1_000, waitMs: 0 });
    const asks = async (key: string, weight: number, isShown: boolean) =>
      (await b.admit('person', `0x${key}`, { weight, place: { key, sinceMs: NOW, isLater: false, isShown } })).ok;
    for (let i = 0; i < 20; i += 1) expect(await asks(`here${i}`, 4, true)).toBe(true);
    let came = 0;
    while (await asks(`new${came}`, 20, false)) came += 1;
    expect(came).toBe(44);
    for (let i = 0; i < 10; i += 1) expect(await asks(`here${i}`, 4, true)).toBe(true);
  });

  // Catches: a tenth of every minute lying idle while balances get old, and a job of ours that gets no room once pages have learned to use it.
  it('pages use what our own jobs left idle for ten minutes, and give it back in the minute in which a job asks for it', async () => {
    const { b, tick } = setup({ limit: 1_000, background: 300, backgroundFloor: 100, perAccount: 900, waitMs: 0 });
    const fill = async () => {
      let got = 0;
      while ((await b.admit('person', `0x${got}`, { weight: 2 })).ok) got += 2;
      return got;
    };
    expect(await fill()).toBe(900);
    tick(600_000);
    expect(await fill()).toBe(980);
    expect((await b.admit('background', null, { weight: 20 })).ok).toBe(true);
    expect((await b.admit('background', null, { weight: 60 })).ok).toBe(false);
    tick(60_000);
    expect(await fill()).toBe(920);
    expect((await b.admit('background', null, { weight: 60 })).ok).toBe(true);
  });

  // Catches: a close that waits for seconds because pages used the room our own jobs left idle, and a press still left all of it to them.
  it('a close, a cancel, a stop and an order find room however much of it pages took that our own jobs left idle', async () => {
    const { b, tick } = setup({
      limit: 1_000,
      background: 300,
      backgroundFloor: 100,
      exitFloor: 40,
      orderFloor: 20,
      perAccount: 800,
      waitMs: 0,
    });
    tick(600_000);
    for (let i = 0; (await b.admit('person', `0x${i}`, { weight: 2 })).ok; i += 1);
    for (let i = 0; i < 5; i += 1) expect((await b.admit('exit', '0xa', { weight: 2 })).ok).toBe(true);
    for (let i = 0; i < 5; i += 1) expect((await b.admit('exit', '0xa', { weight: 6 })).ok).toBe(true);
    expect((await b.admit('order', '0xa', { weight: 20 })).ok).toBe(true);
  });

  // Catches: everybody's balance half a minute old after every full hour, because histories had just filled the minute in which all are read again.
  it('histories leave room around the full hour for the money of whoever is paid then, and for nobody where nobody is', async () => {
    const histories = async (weighs: number, atMs: number) => {
      const { b, tick } = setup({ limit: 1_000, backgroundFloor: 0, perAccount: 900, waitMs: 0 });
      b.beforeTheHour(() => weighs);
      tick(atMs);
      const place = { key: 'past', sinceMs: NOW, isLater: true };
      let got = 0;
      while ((await b.admit('person', `0x${got}`, { weight: 20, place })).ok) got += 20;
      return got;
    };
    const before = 3_600_000 - 30_000;
    const all = await histories(0, before);
    expect(await histories(200, before)).toBeLessThanOrEqual(all - 180);
    expect(await histories(200, 3_600_000 + 10_000)).toBeLessThanOrEqual(all - 180);
    expect(await histories(200, 1_800_000)).toBe(all);
    expect(await histories(5_000, before)).toBeGreaterThanOrEqual(680);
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
