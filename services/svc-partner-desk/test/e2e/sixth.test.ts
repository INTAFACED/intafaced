/** What the sixth outside check found on 24 December 2026. Each test failed before the repairs. */
import { afterEach, describe, expect, it } from 'vitest';
import type { OrderView, PrepareOrder } from '@intafaced/partner-desk-contract';
import { inDoubt } from '../../page/last-order.js';
import { CONDITION, CONDITION_EXCEPT, type ApiError, type Person } from '../support/client.js';
import { pageOf } from '../support/page.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;
const HOUR = 60 * MINUTE;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
const ORDER: PrepareOrder = { coin: 'BTC', side: 'buy', size: '0.02', limitPrice: '50000', tif: 'Ioc', reduceOnly: false };
const SAID = /nothing was sent/i;
const orders = async (): Promise<number> => (await world.venueState()).orders.length;

/** Everything that can refuse a request between the first try and the next one. */
const SPOILED: [string, (w: World, member: Person, leader: Person, deskId: string) => Promise<unknown>][] = [
  ['Hyperliquid asks us to wait', (w, m) => w.set({ tooManyFor: 1, retryAfter: 60 }).then(() => m.prepare('another').catch(() => null))],
  [
    'Hyperliquid answers nothing',
    (w) => w.set({ failing: ['exchangeStatus', 'clearinghouseState', 'meta', 'maxBuilderFee', 'userAbstraction'] }),
  ],
  ['the member has left the desk', (_w, m, _l, id) => m.leave(id)],
  ['the leader changed who gets paid', (_w, _m, l, id) => l.newSplit(id, [{ address: l.address, share: 40_000 }])],
  ['the approval was taken back', (w, m) => w.set({ approve: { user: m.address, builder: w.builder, max: 0 }, clockOffsetMs: 6 * MINUTE })],
  ['the fee account is too small', (w) => w.give(w.builder, '50').then(() => new Promise((r) => setTimeout(r, 600)))],
  ['the member has no money left', (w, m) => w.give(m.address, '0')],
  [
    'the last requests were all refused',
    async (w, m) => {
      await w.set({ approve: { user: m.address, builder: w.builder, max: 0 } });
      for (let n = 0; n < 4; n += 1) await m.trade(`refused-${n}`).catch(() => null);
    },
  ],
  ['the order has run out', (w) => w.set({ clockOffsetMs: 10 * MINUTE })],
];

describe('1. an order that is at Hyperliquid, and whose answer got lost', () => {
  it.each(SPOILED)('asked again while %s: it is shown, and nobody says that nothing was sent', async (_what, spoil) => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const p = await member.prepare('first', ORDER);
    const signature = await member.sign(p);
    // The order fills, the answer to it gets lost on the way to us, and no list shows it yet.
    await world.set({ blind: LISTS, answer: 'dropped', answerFor: 1 });
    await member.submit(p.order.id, signature);
    expect(await orders()).toBe(1);
    // What the service remembers of this member is gone, as after 30 seconds. So it would have to ask again who they are.
    await world.restart();
    await spoil(world, member, leader, desk.id);
    const before = await orders();
    for (const again of [() => member.prepare('first', ORDER).then((x) => x.order), () => member.submit(p.order.id, signature)]) {
      const order = await again().catch((e: unknown) => String(e));
      expect(order).toMatchObject({ id: p.order.id });
      expect((order as OrderView).state).not.toBe('prepared');
      expect(JSON.stringify(order)).not.toMatch(SAID);
    }
    expect(await orders()).toBe(before);
  });

  it.each(SPOILED)('on the page, while %s: no other order is offered, and none is placed', async (_what, spoil) => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const { page, lose, kept } = pageOf(member);
    await world.set({ blind: LISTS, answer: 'dropped', answerFor: 1 });
    // Our own answer to the member gets lost as well.
    lose.push(/submit$/);
    await expect(page.place(ORDER)).rejects.toThrow('Failed to fetch');
    expect(await orders()).toBe(1);
    expect(kept()).toMatchObject({ id: expect.any(String) });
    // What the service remembers of this member is gone, as after 30 seconds. So it would have to ask again who they are.
    await world.restart();
    await spoil(world, member, leader, desk.id);
    const before = await orders();
    for (let n = 0; n < 3; n += 1) {
      // The member changes the price and presses the button again.
      const answer = await page.place({ ...ORDER, limitPrice: `5000${n + 1}` }).catch((e: unknown) => e as Error);
      expect(answer).not.toBeInstanceOf(Error);
      expect(JSON.stringify(answer)).not.toMatch(SAID);
      expect(await orders()).toBe(before);
      // It stood on the screen. Only one whose end is clear goes away by that.
      page.told(answer as OrderView);
      if (kept() === null) break;
      expect(inDoubt(answer as OrderView)).toBe(true);
      expect(page.unclear()).not.toBeNull();
    }
  });

  it('on the page: only an answer that shows this order clears it, and then the next one can be placed', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const { page, lose, kept } = pageOf(member);
    lose.push(/submit$/);
    await expect(page.place(ORDER)).rejects.toThrow('Failed to fetch');
    // No answer at all, a session that ended, and refusals: it stays unclear.
    for (const n of [1, 2]) {
      lose.push(/orders\/[^/]+$/);
      await expect(page.ask()).rejects.toThrow('Failed to fetch');
      expect(kept(), `after question ${n}`).toMatchObject({ id: expect.any(String) });
    }
    const answer = await page.ask();
    expect(answer).toMatchObject({ state: 'filled' });
    // Also a clear answer has to be read before another one can go out.
    expect(await page.place({ ...ORDER, limitPrice: '50001' })).toMatchObject({ id: answer!.id });
    expect(await orders()).toBe(1);
    page.told(answer!);
    expect(kept()).toBeNull();
    expect(await page.place({ ...ORDER, limitPrice: '50001' })).toMatchObject({ state: 'filled' });
    expect(await orders()).toBe(2);
  });

  it('on the page: refused at the first try, nothing was sent, and the same order goes out once with the next try', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const { page, kept } = pageOf(member);
    await member.trade('before', ORDER);
    await world.set({ tooManyFor: 1, retryAfter: 2 });
    await expect(page.place(ORDER)).rejects.toThrow(SAID);
    await expect(page.place(ORDER)).rejects.toThrow(/asked us to wait \d+ seconds\. Nothing was sent\.$/);
    expect(page.unclear()).toBeNull();
    expect(kept()).toBeNull();
    await pause(2_200);
    expect(await page.place(ORDER)).toMatchObject({ state: 'filled' });
    expect(await world.sql`SELECT 1 FROM partner_desk.order_intents WHERE idempotency_key LIKE 'page-%'`).toHaveLength(1);
    expect(await orders()).toBe(2);
  });

  it('an approval that was sent before is never called unsent, whatever refuses the next try', async () => {
    world = await World.open();
    const leader = await world.person('0');
    const desk = await leader.createDesk('Approval', [{ address: leader.address, share: 50_000 }]);
    const member = await world.person();
    const { approval } = await member.join(desk.id, desk.inviteCode);
    await world.set({ tooManyFor: 1, retryAfter: 2 });
    await member.prepare('uses-up-the-429').catch(() => null);
    // Nothing of it has left yet.
    await expect(member.approve(desk.id, approval!)).rejects.toMatchObject({ message: expect.stringMatching(SAID) });
    await pause(2_200);
    await world.set({ failing: ['maxBuilderFee'] });
    const before = 'was sent before, and it is not known yet whether Hyperliquid took it';
    await expect(member.approve(desk.id, approval!)).rejects.toMatchObject({ message: expect.stringContaining(before) });
    await world.set({ tooManyFor: 1, retryAfter: 2 });
    await member.get('/v1/me');
    for (let n = 0; n < 2; n += 1) {
      const said = await member.approve(desk.id, approval!).catch((e: ApiError) => e.message);
      expect(said).toContain(before);
      expect(said).not.toMatch(SAID);
    }
    await world.set({ failing: [] });
    await pause(2_200);
    expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed' });
  });
});

describe('2. an order just before midnight is never listed, and nothing is read before the first reading of the next day', () => {
  const first = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  it.each([
    ['everything is paid', { lost: 0, next: 0 }],
    ['the trade after midnight is not paid', { lost: 0, next: 100 }],
    ['the order that is never listed is not paid', { lost: 100, next: 0 }],
  ])(
    '%s: the next day is never called matched, it names the account, and the days after it match',
    async (_what, unpaid) => {
      world = await World.open({ TOTAL_READ_EVERY_MS: '600000', CLOSE_AFTER_MS: '3600000' });
      const start = first();
      await at(start + 9 * HOUR);
      const { leader, desk, member } = await world.desk();
      const other = await world.member(desk);
      // It waits in the book, so the lists are read every day.
      await other.trade('resting', { tif: 'Gtc', limitPrice: '40000' });
      await at(start + DAY - 15 * MINUTE);
      await leader.statement(desk.id);
      // Some minutes before the next reading is due: on a busy PC the steps up to midnight take a while.
      await at(start + DAY - 9 * MINUTE);
      await world.set({ hideFills: 1, underpayPercent: unpaid.lost });
      const lost = await member.trade('lost');
      await world.set({ hideFills: 0, underpayPercent: 0 });
      await until(
        'its missing trade to be noted',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${lost.id} AND unlisted_since_ms IS NOT NULL`,
        (rows) => rows.length === 1,
      );
      await at(start + DAY + 2 * MINUTE);
      // With one, that money would be in it, and the next day would rightly match.
      const between = await world.sql`
        SELECT 1 FROM partner_desk.accrual_readings r JOIN partner_desk.order_intents o ON o.id = ${lost.id}
        WHERE r.read_started > o.submitted_ms AND r.read_started < ${start + DAY}`;
      expect(between, 'readings between this order and midnight').toEqual([]);
      await world.set({ underpayPercent: unpaid.next });
      const next = await other.trade('after-midnight');
      await world.set({ underpayPercent: 0 });
      await until(
        'the trade after midnight',
        () => other.order(next.id),
        (o) => o.fills.length === 1,
      );
      for (const minutes of [5, 15]) {
        await at(start + DAY + minutes * MINUTE);
        await leader.statement(desk.id);
      }
      const sizes = { orderId: lost.id, coin: 'BTC', venueSize: '0.02', listedSize: '0', at: expect.any(String) };
      const named = [{ account: member.address, orders: 1, since: expect.any(String), named: [sizes] }];
      for (const n of [1, 2, 3]) {
        if (n > 1) {
          await at(start + n * DAY + 12 * HOUR);
          const o = await other.trade(`day-${n}`);
          await until(
            `the trade of day ${n}`,
            () => other.order(o.id),
            (x) => x.fills.length === 1,
          );
        }
        for (const seconds of [0, 10, 20]) {
          await at(start + (n + 1) * DAY + 2 * HOUR + seconds * 1_000);
          await leader.statement(desk.id);
        }
        const s = await until(
          `day ${n}`,
          async () => {
            await pause(400);
            return leader.statement(desk.id, day(start + n * DAY));
          },
          (x) => (n === 1 ? x.venue_read_at !== null && Date.parse(x.venue_read_at) > start + 2 * DAY : x.state === 'closed'),
        );
        if (n === 1) {
          expect(s).toMatchObject({ state: 'open', result: 'pending', unsureOrders: named });
          expect(s.recipients[0]!.check).toMatchObject({ result: 'pending', othersPaid: false });
          expect(s.recipients[0]!.check.reason).toContain('has never listed all trades of an order');
          // The leader reads that it is not closed, and no number yet. Whose order it is stays in the service.
          expect(await leader.statementAsLeader(desk.id, day(start + n * DAY))).toMatchObject({
            state: 'open',
            result: null,
            earned: null,
          });
          const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(start + n * DAY)}&format=csv`);
          expect([csv.includes(member.address), csv.includes(lost.id)]).toEqual([false, false]);
        } else expect(s).toMatchObject({ result: 'matched', unsureOrders: [], warnings: [] });
      }
    },
    200_000,
  );

  it('an order of another desk that pays the same address is not listed yet: it cannot hide a payment that is missing here', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const second = await leader.createDesk('Second', [{ address: leader.address, share: 50_000 }]);
    const elsewhere = await world.member(second);
    await leader.statement(desk.id);
    await world.set({ hideFills: 1 });
    expect(await elsewhere.trade('hidden')).toMatchObject({ state: 'filled', fills: [] });
    await world.set({ hideFills: 0, underpayPercent: 100 });
    await member.trade('unpaid');
    await world.set({ underpayPercent: 0 });
    // Long enough for any difference to be said.
    for (const seconds of [20, 40, 60]) {
      await world.set({ clockOffsetMs: seconds * 1_000 });
      const s = await leader.statement(desk.id);
      expect(['adds_up', 'matched']).not.toContain(s.result);
      expect(['adds_up', 'matched']).not.toContain(s.recipients[0]!.check.result);
    }
  });
});

describe('2b. a reduce-only order whose size nobody can explain, and a trade of the same size that is not paid', () => {
  const start = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  it.each([
    ['in this desk', 'here'],
    ['in another desk of the same leader', 'same leader'],
    ['in a desk of somebody else that pays the same address', 'somebody else'],
  ])(
    '%s: the day matches with the exception and names the order, the day after matches without it',
    async (_what, where) => {
      world = await World.open({ TOTAL_READ_EVERY_MS: '1000', CLOSE_AFTER_MS: '3600000' });
      const first = start();
      await at(first + 9 * HOUR);
      const { leader, desk, member } = await world.desk();
      const share = [{ address: leader.address, share: 50_000 }];
      const theirs =
        where === 'here' ? desk : await (where === 'same leader' ? leader : await world.person('0')).createDesk('Another desk', share);
      const closer = await world.member(theirs);
      await closer.trade('open');
      await member.trade('resting', { tif: 'Gtc', limitPrice: '40000' });
      await world.sawMoney(leader, desk.id, '0.25');
      await at(first + 12 * HOUR);
      await world.set({ hideFills: 1 });
      const close = await closer.trade('close', { side: 'sell', reduceOnly: true });
      expect(close).toMatchObject({ state: 'filled', fills: [] });
      await world.set({ hideFills: 0, underpayPercent: 100 });
      await member.trade('unpaid');
      await world.set({ underpayPercent: 0 });
      await at(first + 15 * HOUR);
      await until(
        'being unsure',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${close.id} AND size_unsure`,
        (rows) => rows.length === 1,
      );
      const known = where !== 'somebody else';
      const sizes = { coin: 'BTC', venueSize: '0.02', listedSize: '0', at: expect.any(String) };
      const own =
        where === 'here'
          ? [{ account: closer.address, orders: 1, since: expect.any(String), named: [{ orderId: close.id, ...sizes }] }]
          : [];
      const others =
        where === 'here'
          ? []
          : [{ address: leader.address, account: known ? closer.address : null, orderId: known ? close.id : null, ...sizes }];
      await at(first + DAY + 2 * HOUR);
      const closed = await until(
        'the day',
        () => leader.statement(desk.id, day(first)),
        (s) => s.state === 'closed',
      );
      // The sums do agree. What that proves is said with the exception, in the statement and beside the address, on the page and in the file.
      expect(closed).toMatchObject({ result: 'matched', unsureOrders: own, unsureOrdersOfOtherDesks: others });
      expect(closed.meaning).toBe(`The exchange credited exactly what the trades add up to. ${CONDITION_EXCEPT}`);
      expect(closed.recipients[0]!.check).toMatchObject({ result: 'matched', difference: '0', othersPaid: false });
      expect(closed.recipients[0]!.check.reason).toContain(CONDITION_EXCEPT);
      const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(first)}&format=csv`);
      // The leader's file says that there is an exception. Whose order it is stays in the service.
      expect(csv).toContain('One exception: we could not rule out that something was traded');
      expect([csv.includes(closer.address), csv.includes(close.id)]).toEqual([false, false]);

      await at(first + DAY + 12 * HOUR);
      await member.trade('next-day');
      await pause(1_500);
      await at(first + 2 * DAY + 2 * HOUR);
      const after = await until(
        'the day after',
        () => leader.statement(desk.id, day(first + DAY)),
        (s) => s.state === 'closed',
      );
      expect(after).toMatchObject({ result: 'matched', unsureOrders: [], unsureOrdersOfOtherDesks: [] });
      expect(after.meaning).toBe(`The exchange credited exactly what the trades add up to. ${CONDITION}`);
      expect(after.recipients[0]!.check.reason).not.toContain('except');
    },
    200_000,
  );
});

describe('3 and 5. what we know of an approval', () => {
  it('an old server repeats the old maximum after a new approval: nobody is refused because of it', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const approve = (max: number) => world.set({ approve: { user: member.address, builder: world.builder, max } });
    await approve(0);
    expect((await member.trade('refused')).state).toBe('rejected');
    await expect(member.trade('known')).rejects.toMatchObject({ code: 'approval.too_low' });
    await approve(50);
    await pause(5_100);
    await world.set({ oldMaximums: 1 });
    expect((await member.trade('again')).state).toBe('filled');
  });

  it('a refusal that rests on a number of a few seconds ago says so, for the approval and for the fee account', async () => {
    world = await World.open({ FEE_ACCOUNT_KEPT_MS: '30000' });
    const { member } = await world.desk();
    const soon = expect.stringContaining('read a few seconds ago at most. If you have just changed it, try again in 5 seconds');
    await world.set({ approve: { user: member.address, builder: world.builder, max: 0 } });
    await member.trade('refused');
    await expect(member.trade('known')).rejects.toMatchObject({ code: 'approval.too_low', message: soon });
    await world.set({ approve: { user: member.address, builder: world.builder, max: 50 } });
    await world.give(world.builder, '50');
    await world.restart();
    await pause(5_100);
    await expect(member.trade('small')).rejects.toMatchObject({ code: 'builder.below_minimum', message: soon });
  });

  it('after Hyperliquid refused an order for it, the leader reads from the next full hour on that the fee is not signed', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const now = await world.venueTime();
    const hour = (n: number) => world.set({ clockOffsetMs: now - (now % HOUR) + n * HOUR + MINUTE - Date.now() });
    const seen = async () => (await leader.desk(desk.id)).members[0];
    await hour(2);
    await until('the member', seen, (m) => m?.feeSigned === true);
    // So that the approval was read just now, and the next order goes out by that number.
    expect((await member.trade('filled')).state).toBe('filled');
    await world.set({ approve: { user: member.address, builder: world.builder, max: 0 } });
    expect((await member.trade('refused')).state).toBe('rejected');
    // What members do is told by the hour, so that nobody can watch a wallet. By then it was read again by itself.
    expect(await seen()).toMatchObject({ feeSigned: true });
    await until(
      'the new number',
      () => world.sql`SELECT 1 FROM partner_desk.members WHERE venue_max_read_ms IS NOT NULL AND venue_max_tenths_bp = 0`,
      (rows) => rows.length === 1,
    );
    await hour(3);
    await until('the next hour', seen, (m) => m?.feeSigned === false);
  });

  it('a trade that arrives without the fee has the approval read again before the next order', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('paid');
    await world.set({ withoutFee: true, approve: { user: member.address, builder: world.builder, max: 0 } });
    const free = await member.trade('free');
    expect(free).toMatchObject({ state: 'filled', appFee: '0', feeAsAgreed: false });
    await expect(member.trade('next')).rejects.toMatchObject({ code: 'approval.too_low' });
    const { ordersWithoutAgreedFee } = await leader.statement(desk.id);
    expect(ordersWithoutAgreedFee).toMatchObject([{ orderId: free.id, account: member.address, agreedFee: '0.5', chargedFee: '0' }]);
  });
});

describe('6. an answer that is only `null`', () => {
  it.each(['exchangeStatus', 'meta', 'clearinghouseState', 'maxBuilderFee', 'userAbstraction', 'orderStatus', 'extraAgents', 'referral'])(
    'to "%s" is a named refusal like any other answer that cannot be read, and nothing is lost by it',
    async (type) => {
      world = await World.open();
      const { leader, desk } = await world.desk();
      const member = await world.member(desk);
      await world.restart();
      await world.set({ nulls: [type], clockOffsetMs: 6 * MINUTE });
      const said = await member.trade('null').then(
        () => null,
        (e: unknown) => e as ApiError,
      );
      if (said) {
        expect(said).toMatchObject({ status: 503, code: 'venue.unavailable' });
        expect(said.message).toMatch(/Hyperliquid answered something that we cannot read\. .*Nothing was sent\.$/);
      }
      await leader.get(`/v1/desks/${desk.id}`);
      await leader.statement(desk.id).catch((e: ApiError) => expect(e.status).toBe(503));
      await member.get('/v1/me');
      await world.set({ nulls: [] });
      expect((await member.trade('null')).state).toBe('filled');
      expect(await orders()).toBe(1);
    },
  );
});
