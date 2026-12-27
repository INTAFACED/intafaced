/** What the seventh outside check found on 24 December 2026. Each test failed before the repairs. */
import { afterEach, describe, expect, it } from 'vitest';
import type { PrepareOrder } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { ApiError } from '../support/client.js';
import { browser, pageOf } from '../support/page.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
const ORDER: PrepareOrder = { coin: 'BTC', side: 'buy', size: '0.02', limitPrice: '50000', tif: 'Ioc', reduceOnly: false };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const orders = async (): Promise<number> => (await world.venueState()).orders.length;

describe('1. an order trades just before the closing reading, for as much as a trade of that day that was not paid', () => {
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  /**
   * Up to the moment just after the closing reading. The total is not read between the trade that is not paid and then. The lists stand
   * at a moment before the waiting order traded, by less than an answer can be old. The total does not.
   */
  async function toTheClosing(where: 'here' | 'in another desk') {
    world = await World.open({ TOTAL_READ_EVERY_MS: '3600000', CLOSE_AFTER_MS: '3600000', VENUE_LAG_MS: '300000' });
    const first = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + 2 * DAY;
    await at(first + 12 * HOUR);
    const { leader, desk, member } = await world.desk();
    const theirs = where === 'here' ? desk : await leader.createDesk('Second', [{ address: leader.address, share: 50_000 }]);
    const other = await world.member(theirs);
    const resting = await other.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await at(first + DAY - 5 * MINUTE);
    await world.set({ underpayPercent: 100 });
    const unpaid = await member.trade('unpaid');
    await world.set({ underpayPercent: 0 });
    await until(
      'the trade that is not paid',
      () => member.order(unpaid.id),
      (o) => o.fills.length === 1,
    );
    // The lists are read after midnight, and the total cannot be.
    await world.set({ failing: ['referral'] });
    await at(first + DAY + 45 * MINUTE);
    await until(
      'a first look after midnight',
      () => world.sql`SELECT 1 FROM partner_desk.accounts WHERE account = ${other.address} AND look_ms >= ${first + DAY + 44 * MINUTE}`,
      (rows) => rows.length === 1,
    );
    await at(first + DAY + 52 * MINUTE);
    await until(
      'the lists to agree up to midnight',
      () => world.sql`SELECT 1 FROM partner_desk.accounts WHERE account = ${other.address} AND agreed_to_ms >= ${first + DAY}`,
      (rows) => rows.length === 1,
    );
    const closing = first + DAY + HOUR;
    await at(closing - 30_000);
    await world.set({ failing: [], old: { types: LISTS, standsAt: closing - MINUTE } });
    await world.fill(resting.venueOrderId, '0.02');
    await at(closing + 30_000);
    const read = (): Promise<FullStatement> => leader.statement(desk.id, day(first));
    /** Lets the time go on until the day says this. */
    const goesOn = async (from: number, good: (s: FullStatement) => boolean, step = 3): Promise<{ s: FullStatement; minutes: number }> => {
      for (let minutes = from; minutes <= from + 30 * step; minutes += step) {
        await at(closing + minutes * MINUTE);
        // The wait until a closed day is worked out again goes by this PC's own clock. Where no look is set, none is made.
        await world.sql`UPDATE partner_desk.statement_checks SET next_at = now() WHERE next_at IS NOT NULL`;
        for (let n = 0; n < 4; n += 1) {
          const s = await read();
          if (good(s)) return { s, minutes };
          await pause(250);
        }
      }
      throw new Error(`not within ${30 * step} minutes: ${JSON.stringify(await read())}`);
    };
    return { read, goesOn };
  }

  it.each(['here', 'in another desk'] as const)(
    'the order is %s: the day is not closed before its trade is known, and then it says what is missing',
    async (where) => {
      const { read, goesOn } = await toTheClosing(where);
      for (let n = 0; n < 10; n += 1) {
        const s = await read();
        expect(s).toMatchObject({ state: 'open' });
        expect(s.result).not.toBe('matched');
        await pause(200);
      }
      // The lists go on, well within the time that an answer can be old.
      await world.set({ old: null });
      const { s, minutes } = await goesOn(2, (x) => x.state === 'closed');
      expect(s).toMatchObject({ version: 1, result: 'mismatch', totals: { orders: 1, earned: '0.25' } });
      expect(s.recipients[0]!.check.differences).toMatchObject([{ kind: 'less', amount: '0.25' }]);
      process.stdout.write(`CLOSED ${minutes} minutes after it could at the earliest\n`);
      expect(minutes).toBeLessThan(60);
    },
    200_000,
  );

  it('a server stands still for longer than we allow for: the trade that comes late wakes the day up, although it is dated after midnight', async () => {
    const { goesOn } = await toTheClosing('here');
    // Two looks agree on a list that is too old. That is the one thing we assume does not happen.
    const { s: wrong, minutes } = await goesOn(2, (x) => x.state === 'closed');
    expect(wrong).toMatchObject({ version: 1, result: 'matched' });
    await world.set({ old: null });
    // Here the total is only read once an hour, and a difference needs two readings.
    const { s: right } = await goesOn(minutes + 3, (x) => x.version === 2, 10);
    expect(right).toMatchObject({ result: 'mismatch' });
    expect(right.recipients[0]!.check.differences).toMatchObject([{ kind: 'less', amount: '0.25' }]);
  }, 200_000);
});

describe('2. two tabs of one member', () => {
  /** Tab B has an order at Hyperliquid whose answer got lost. */
  async function twoTabs() {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const shared = browser();
    const [a, b] = [pageOf(member, shared), pageOf(member, shared)];
    return { leader, desk, member, shared, a, b };
  }
  const loseInB = async ({ b }: Awaited<ReturnType<typeof twoTabs>>) => {
    b.lose.push(/submit$/);
    await expect(b.page.place(ORDER)).rejects.toThrow('Failed to fetch');
    expect(await orders()).toBe(1);
  };

  it.each([
    ['a refusal for good', async () => world.give(world.builder, '50').then(() => pause(600)), /412/],
    ['no room just now', async () => world.set({ tooManyFor: 1, retryAfter: 60 }), /503/],
  ])('tab A was preparing and gets %s while tab B has an unclear order: that one stays, and no form opens', async (_what, spoil, code) => {
    const tabs = await twoTabs();
    const { a, b, shared, member } = tabs;
    // A stands in its question while B places: as in two tabs whose browser has no lock.
    await world.restart();
    await spoil();
    shared.busy = false;
    const refused = member.prepare('of-tab-a', { ...ORDER, limitPrice: '50001' });
    await expect(refused).rejects.toThrow(code);
    await world.give(world.builder, '1000');
    await world.set({ tooManyFor: 0 });
    await world.restart();
    await loseInB(tabs);
    const [entry] = [...shared.kept.values()];
    await spoil();
    // Whatever A is refused now, it cannot touch what B still has to find out.
    const answer = await a.page.place({ ...ORDER, limitPrice: '50001' }).catch((e: unknown) => e as Error);
    if (answer instanceof Error || answer === null) expect(shared.kept.get(entry!.key)).toEqual(entry);
    else expect(answer.id).toBe(entry!.id);
    expect(await orders()).toBe(1);
    // An answer about it goes away only once somebody has read it.
    if (!(answer instanceof Error) && answer !== null) a.page.told(answer);
    expect(b.page.unclear() === null).toBe(!(answer instanceof Error) && answer !== null);
  });

  it('both press at the same moment: one places, the other one is told so, and nothing is overwritten', async () => {
    const { a, b, shared } = await twoTabs();
    b.lose.push(/submit$/);
    const [one, two] = await Promise.allSettled([b.page.place(ORDER), a.page.place({ ...ORDER, limitPrice: '50001' })]);
    expect(one).toMatchObject({ status: 'rejected', reason: { message: 'Failed to fetch' } });
    expect(two).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('Another tab') } });
    expect(await orders()).toBe(1);
    expect(shared.kept.size).toBe(1);
    // A asks now, sees the order of B, and only then another one can go out.
    const first = await a.page.place({ ...ORDER, limitPrice: '50001' });
    expect(first).toMatchObject({ state: 'filled', limitPrice: '50000' });
    a.page.told(first!);
    expect(await orders()).toBe(1);
    expect(await a.page.place({ ...ORDER, limitPrice: '50001' })).toMatchObject({ state: 'filled', limitPrice: '50001' });
    expect(await orders()).toBe(2);
  });

  it('each order keeps an entry of its own: clearing one leaves the other, and no new one is placed before both are clear', async () => {
    const { a, b, shared, member } = await twoTabs();
    // Without a lock two orders can be under way at once.
    const [first, second] = [await member.trade('first', ORDER), await member.trade('second', ORDER)];
    for (const o of [first, second]) shared.kept.set(`key-${o.id}`, { key: `key-${o.id}`, order: ORDER, id: o.id });
    expect(await a.page.ask()).toMatchObject({ id: first.id });
    a.page.told(first);
    expect(b.page.unclear()).toMatchObject({ id: second.id });
    expect(await b.page.place({ ...ORDER, limitPrice: '50001' })).toMatchObject({ id: second.id });
    expect(await orders()).toBe(2);
    b.page.told(second);
    expect(a.page.unclear()).toBeNull();
  });
});

describe('3 and 4. the service says when a member may place another order without knowing', () => {
  /** An order that filled, whose answer got lost, and that no list shows. */
  async function lost() {
    world = await World.open();
    const { member } = await world.desk();
    const p = await member.prepare('lost', ORDER);
    // The lists go on and never show it. The position does.
    await world.set({ blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders'], hideFills: 1, answer: 'dropped', answerFor: 1 });
    await member.submit(p.order.id, await member.sign(p));
    return { member, read: () => member.order(p.order.id) };
  }

  it('Hyperliquid answers and contradicts itself: then, and with the reason. As soon as it shows the order, never again', async () => {
    const { member, read } = await lost();
    expect(await read()).toMatchObject({ inDoubt: true, contradiction: null });
    await world.set({ clockOffsetMs: 2 * MINUTE });
    const seen = await until(
      'the contradiction',
      async () => (await pause(200), read()),
      (o) => o.contradiction !== null,
    );
    expect(seen).toMatchObject({ state: 'unconfirmed', inDoubt: true, knownFrom: null, mayRetryWithNewKey: false });
    expect(seen.contradiction).toMatch(/your position there does not fit without it\. So it may have been filled/);
    expect(seen.notice).toBe(seen.contradiction);
    // The page asks nobody's clock. It shows what stands there.
    const { page, kept } = pageOf(member);
    expect(page.see([seen])).toBeNull();
    expect(kept()).toBeNull();
    await world.set({ blind: [], hideFills: 0 });
    expect(await until('the order', read, (o) => o.state === 'filled')).toMatchObject({
      inDoubt: false,
      contradiction: null,
      knownFrom: null,
    });
  });

  it('Hyperliquid cannot be reached: that is what it says, since when, and there is no choice', async () => {
    const { read } = await lost();
    await world.set({ failing: [...LISTS, 'exchangeStatus', 'clearinghouseState', 'webData2'] });
    // As after some minutes without an answer.
    await world.sql`UPDATE partner_desk.order_intents SET checked_at = now() - interval '4 minutes', submitted_ms = submitted_ms - 240000`;
    for (let n = 0; n < 5; n += 1) {
      const o = await read();
      expect(o).toMatchObject({ inDoubt: true, contradiction: null, knownFrom: null, mayRetryWithNewKey: false });
      expect(o.notice).toMatch(/^We have not been able to ask Hyperliquid about this order since \d\d:\d\d UTC\. It may have been filled/);
      await pause(200);
    }
    await world.set({ failing: [], blind: [] });
    expect(await until('the order', read, (o) => o.state === 'filled')).toMatchObject({ inDoubt: false });
  });
});

it('an approval that is confirmed and cannot be read just now: nobody says what Hyperliquid holds', async () => {
  world = await World.open();
  const leader = await world.person('0');
  const desk = await leader.createDesk('Held', [{ address: leader.address, share: 50_000 }]);
  const member = await world.person();
  const { approval } = await member.join(desk.id, desk.inviteCode);
  expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed', detail: null });
  await world.set({ failing: ['maxBuilderFee'] });
  const again = await member.approve(desk.id, approval!).catch((e: ApiError) => e);
  expect(again).toMatchObject({ state: 'confirmed', detail: expect.stringContaining('could not be read just now') });
});
