/**
 * One order used to cost about 95 points of the 1,100 a minute that everybody here shares. Now only what protects an order is asked for
 * each one, and the rest some minutes later when much is going on. What that may not change stands here.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { OrderView } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { ApiError, type Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = async (type: string): Promise<number> => (await world.venueState()).requests.filter((r) => r.type === type).length;

/** External: Hyperliquid, "Rate limits and user limits". */
const LIGHT = ['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'exchangeStatus'];
const weightOf = (type: string): number => (type.startsWith('exchange ') ? 1 : type === 'userRole' ? 60 : LIGHT.includes(type) ? 2 : 20);

/**
 * Who signs with an API wallet for the first time costs one question about that wallet, from the room that all newcomers share. So of 50
 * who start in the same minute, only some get through, and the others are told when to try again.
 */
it.each([
  ['who have traded before: all go through', true],
  ['who all place their very first order: some have to try again, and nothing of theirs was sent', false],
])(
  '50 members place one order each within a minute, with the real request limit, %s. Everything adds up afterwards',
  async (_who, before) => {
    // Set up without a limit. From the restart on everything is as on a real server.
    const settings: Record<string, string> = { VENUE_WEIGHT_PER_MINUTE: '1000000', STATEMENT_READ_GAP_MS: '0', ORDER_READ_GAP_MS: '0' };
    world = await World.open(settings, true);
    const leader = await world.person('0');
    const desk = await leader.createDesk('Fifty', [{ address: leader.address, share: 50_000 }]);
    const members: Person[] = [];
    for (let n = 0; n < 50; n += 1) members.push(await world.member(desk));
    if (before) {
      for (const member of members) await member.trade('before');
      await until(
        'the trades from before',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE NOT settled`,
        (rows) => rows.length === 0,
      );
    }
    const earlier = before ? 50 : 0;
    for (const name of Object.keys(settings)) delete settings[name];
    await world.restart();
    // Nobody traded for a while, so nothing that we know is fresh.
    let offset = 10 * MINUTE;
    await world.set({ clockOffsetMs: offset });

    const began = Date.now();
    const refused: string[] = [];
    const orders = (
      await Promise.all(
        members.map(async (member, n): Promise<OrderView | null> => {
          await pause(n * 1_000);
          return member.trade('one').catch((e: unknown) => {
            refused.push(e instanceof ApiError ? e.message.replace(/^\d+ \S+: /, '').replace(/\d+/g, 'N') : String(e));
            return null;
          });
        }),
      )
    ).filter((o) => o !== null);
    const took = Date.now() - began;
    const waiting = orders.filter((o) => o.fills.length === 0);
    const { requests: sofar } = await world.venueState();
    const byType: Record<string, number> = {};
    for (const x of sofar) if (x.at >= began) byType[x.type] = (byType[x.type] ?? 0) + weightOf(x.type);
    process.stdout.write(
      `FIFTY placed ${orders.length}, refused ${refused.length} ${JSON.stringify([...new Set(refused)])} in ${Math.round(took / 1000)} s, trades listed later for ${waiting.length}; points ${JSON.stringify(byType)}\n`,
    );
    const sent = async () => (await world.sql`SELECT 1 FROM partner_desk.order_intents WHERE signed_body IS NOT NULL`).length;
    expect(orders.length + refused.length).toBe(50);
    if (before) expect(refused).toEqual([]);
    else {
      expect(orders.length).toBeGreaterThanOrEqual(8);
      expect(new Set(refused)).toEqual(new Set(['Many new wallets are asking at once. Try again in N seconds. Nothing was sent.']));
    }
    const total = earlier + orders.length;
    expect(await sent()).toBe(total);
    expect(orders.every((o) => o.state === 'filled')).toBe(true);
    // Whoever has to wait for the fee is told that.
    for (const o of waiting)
      expect(o.notice).toMatch(
        /^Hyperliquid says that 0\.02 of it traded\. The price, the fee and who got it show here within about \d+ minutes, or later when much is going on\.$/,
      );

    // Some minutes later all lists have been read, although much was going on.
    offset += 5 * MINUTE;
    await world.set({ clockOffsetMs: offset });
    const all = await until(
      'all trades',
      () =>
        world.sql<
          { late: string | null; n: number }[]
        >`SELECT max(seen_ms - filled_ms) AS late, count(*)::int AS n FROM partner_desk.fills`,
      { good: ([row]) => row!.n === total, seconds: 480 },
    );
    const readFrom = Date.now();
    const s = await until(
      'the sum',
      async (): Promise<FullStatement> => {
        await pause(2_000);
        return leader.statement(desk.id);
      },
      { good: (x) => x.result === 'adds_up' && x.totals.orders === total, seconds: 300 },
    );
    expect(s).toMatchObject({ totals: { orders: total, earned: String(total / 4) }, ordersWithFillsToCome: 0 });
    // Never more than the exchange allows, in any minute.
    const { requests } = await world.venueState();
    const spent = requests.map((r, n) => {
      let sum = 0;
      for (let i = n; i < requests.length && requests[i]!.at - r.at < MINUTE; i += 1)
        sum += requests[i]!.at >= began ? weightOf(requests[i]!.type) : 0;
      return sum;
    });
    process.stdout.write(
      `FIFTY the last trade was here after ${Math.round(Number(all[0]!.late) / 1000)} s of the exchange's time, the sum ${Math.round((Date.now() - readFrom) / 1000)} s later; most in a minute ${Math.max(...spent)} of 1200\n`,
    );
    expect(Math.max(...spent)).toBeLessThanOrEqual(1_200);
  },
  1_500_000,
);

it('no room at the last step: "nothing was sent" is true, nothing is stored, and the same signed order still works', async () => {
  const settings: Record<string, string> = { VENUE_WEIGHT_PER_MINUTE: '1000000' };
  world = await World.open(settings);
  const { desk, member } = await world.desk();
  const members = [member];
  while (members.length < 12) members.push(await world.member(desk));
  await Promise.all(members.map((m) => m.trade('before')));
  await until(
    'the trades from before',
    () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE NOT settled`,
    (rows) => rows.length === 0,
  );
  const signed: { m: Person; id: string; signature: string }[] = [];
  for (let n = 0; n < 5; n += 1)
    for (const m of members) {
      const p = await m.prepare(`n${n}`);
      signed.push({ m, id: p.order.id, signature: await m.sign(p) });
    }
  // Far too little for all of them at once.
  settings.VENUE_WEIGHT_PER_MINUTE = '300';
  await world.restart();
  const submit = ({ m, id, signature }: (typeof signed)[number]) =>
    m.submit(id, signature).then(
      (o) => o.state,
      (e: ApiError) => e.message,
    );
  // Everybody clicks twice at once. Both read the same. On a busy PC the first can be refused before the second arrives. That one is a new
  // attempt, and can be told another time to wait.
  const twice = await Promise.all(signed.map((x) => Promise.all([submit(x), submit(x)])));
  const anyWait = (answer: string) => answer.replace(/Try again in (a few|\d+) seconds\./, 'Try again later.');
  for (const [one, two] of twice) expect(anyWait(two)).toBe(anyWait(one));
  const went = twice.map(([one]) => one);
  const refused = signed.filter((_, n) => went[n]!.includes('Nothing was sent'));
  process.stdout.write(`ROOM ${went.filter((w) => w === 'filled').length} went, ${refused.length} refused
`);
  expect(refused.length).toBeGreaterThan(0);
  expect(went.filter((w) => w !== 'filled' && !w.includes('Nothing was sent'))).toEqual([]);
  expect(
    await world.sql`SELECT state FROM partner_desk.order_intents WHERE id = ANY (${refused.map((r) => r.id)}::uuid[]) AND state <> 'prepared'`,
  ).toEqual([]);
  expect((await world.venueState()).orderMessages).toBe(members.length + signed.length - refused.length);
  // With room for everything, and long after all of them have run out, still none of them is there.
  settings.VENUE_WEIGHT_PER_MINUTE = '1000000';
  await world.restart();
  for (const x of refused.slice(0, 3)) expect(await submit(x)).toBe('filled');
  await world.set({ clockOffsetMs: 10 * MINUTE });
  await until(
    'the rest to run out',
    () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE state = 'prepared'`,
    (rows) => rows.length === 0,
  );
  await pause(2_000);
  expect(await world.nothingWasSent()).toEqual([]);
  // The check itself notices one that is there. Of all that were sent at once it can be that none went through.
  const sent = refused[0]!;
  sent.m.toldNothingSent.set(sent.id, 'made up here');
  expect(await world.nothingWasSent()).toHaveLength(1);
  sent.m.toldNothingSent.delete(sent.id);
  expect((await world.venueState()).orderMessages).toBe(members.length + signed.length - refused.length + 3);
}, 200_000);

describe('what we know can be some minutes old', () => {
  it('a second order asks nothing again about the approval and the fee account', async () => {
    world = await World.open({ FEE_ACCOUNT_KEPT_MS: '30000' });
    const { member } = await world.desk();
    await member.trade('first');
    const before = [await count('maxBuilderFee'), await count('userAbstraction')];
    await member.trade('second');
    expect([await count('maxBuilderFee'), await count('userAbstraction')]).toEqual(before);
    await world.set({ clockOffsetMs: 6 * MINUTE });
    await member.trade('third');
    expect(await count('maxBuilderFee')).toBe(before[0]! + 1);
  });

  it('an approval that was sent and could not be read back is not called unsent, and the same one can be sent again', async () => {
    world = await World.open();
    const leader = await world.person('0');
    const desk = await leader.createDesk('Read back', [{ address: leader.address, share: 50_000 }]);
    const member = await world.person();
    const { approval } = await member.join(desk.id, desk.inviteCode);
    await world.set({ failing: ['maxBuilderFee'] });
    await expect(member.approve(desk.id, approval!)).rejects.toMatchObject({
      message: expect.stringMatching(
        /This approval was sent before, and it is not known yet whether Hyperliquid took it\. Send the same one again/,
      ),
    });
    await world.set({ failing: [] });
    expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0.05%' });
  });

  it('nobody is refused because of an old number: a new approval at Hyperliquid itself counts with the next order', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ approve: { user: member.address, builder: world.builder, max: 0 } });
    expect((await member.trade('refused')).state).toBe('rejected');
    await expect(member.trade('known')).rejects.toMatchObject({ code: 'approval.too_low' });
    await world.set({ approve: { user: member.address, builder: world.builder, max: 50 } });
    await pause(5_100);
    expect((await member.trade('again')).state).toBe('filled');
  });

  it('the fee account became too small within the thirty seconds: Hyperliquid refuses, and from then on we do', async () => {
    world = await World.open({ FEE_ACCOUNT_KEPT_MS: '30000' });
    const { member } = await world.desk();
    await member.trade('first');
    await world.give(world.builder, '50');
    expect(await member.trade('second')).toMatchObject({ state: 'rejected', appFee: '0' });
    await expect(member.trade('third')).rejects.toMatchObject({ code: 'builder.below_minimum' });
    await world.give(world.builder, '1000');
    await pause(5_100);
    expect((await member.trade('fourth')).state).toBe('filled');
  });

  it.each([
    [
      'an order above the approved maximum',
      async (member: Person) => world.set({ approve: { user: member.address, builder: world.builder, max: 0 } }),
    ],
    ['an order while the fee account is too small', async () => world.give(world.builder, '50')],
  ])('%s, if Hyperliquid took it without the fee: the statement says "fee missing"', async (_what, spoil) => {
    world = await World.open({ FEE_ACCOUNT_KEPT_MS: '30000' });
    const { leader, desk, member } = await world.desk();
    await member.trade('paid');
    await world.set({ withoutFee: true });
    await spoil(member);
    const order = await member.trade('free');
    expect(order).toMatchObject({ state: 'filled', appFee: '0', feeAsAgreed: false });
    const s = await until(
      'the sum',
      () => leader.statement(desk.id),
      (x) => x.result !== 'pending',
    );
    expect(s).toMatchObject({
      result: 'fee_missing',
      ordersWithoutAgreedFee: [{ orderId: order.id, account: member.address, chargedFee: '0' }],
    });
    expect(s.recipients[0]!.check.result).toBe('adds_up');
  });
});

it('an unsure order that is cleared up without a new trade: the closed day gets a new version that no longer names the account', async () => {
  // Its trades are all here, but whether they are all of them takes the position to say, and that cannot be read for a while.
  world = await World.open({ ORDER_LOOK_GAP_MS: '600000', TOTAL_READ_EVERY_MS: '1000' });
  const { leader, desk, member } = await world.desk();
  await member.trade('open');
  await world.set({ answer: 'dropped', answerFor: 1 });
  const order = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
  await world.set({ failing: ['clearinghouseState'] });
  await until(
    'its trade',
    () => member.order(order.id),
    (o) => o.fills.length === 1,
  );
  const start = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const DAY = 24 * 60 * MINUTE;
  const day = `?from=${new Date(start).toISOString().slice(0, 10)}&to=${new Date(start + DAY).toISOString().slice(0, 10)}`;
  await world.set({ clockOffsetMs: start + DAY + 180 * MINUTE - Date.now() });
  const first = await until(
    'the day to close',
    () => leader.statement(desk.id, day),
    (s) => s.state === 'closed',
  );
  const named = [{ account: member.address, orders: 1, since: expect.any(String), named: [expect.any(Object)] }];
  expect(first).toMatchObject({ version: 1, result: 'matched', totals: { orders: 2, earned: '0.5' }, unsureOrders: named });
  await world.set({ failing: [] });
  // Two looks at the position, `ORDER_LOOK_GAP_MS` apart, prove that nothing is missing.
  await until(
    'the first look',
    () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND (joined_ms IS NOT NULL OR settled)`,
    (rows) => rows.length === 1,
  );
  await world.set({ clockOffsetMs: start + DAY + 195 * MINUTE - Date.now() });
  const second = await until(
    'the new version',
    () => leader.statement(desk.id, day),
    (s) => s.version === 2,
  );
  expect(second).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.5' }, unsureOrders: [], warnings: [] });
  expect(await leader.statement(desk.id, `${day}&version=1`)).toMatchObject({ unsureOrders: named });
}, 200_000);

it.each([
  ['the total is read on the same day: the five days after it close and match', true],
  ['nothing is read until the next noon: that day stays open too, and the four after it match', false],
])(
  'one order that Hyperliquid never lists, its own day stays open and it is named; %s',
  async (_what, read) => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const DAY = 24 * 60 * MINUTE;
    const first = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
    const at = (n: number, hour: number) => world.set({ clockOffsetMs: first + n * DAY + hour * 60 * MINUTE - Date.now() });
    const day = (n: number) =>
      `?from=${new Date(first + n * DAY).toISOString().slice(0, 10)}&to=${new Date(first + (n + 1) * DAY).toISOString().slice(0, 10)}`;
    // Another member's order rests all the time, so lists are read every day.
    const other = await world.member(desk);
    await at(0, 9);
    await other.trade('resting', { tif: 'Gtc', limitPrice: '40000' });
    await at(0, 10);
    await world.set({ hideFills: 1 });
    const lost = await member.trade('never-listed');
    expect(lost).toMatchObject({ state: 'filled', fills: [] });
    await world.set({ hideFills: 0 });
    await until(
      'its missing trade to be noted',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${lost.id} AND unlisted_since_ms IS NOT NULL`,
      (rows) => rows.length === 1,
    );
    if (read)
      for (const hour of [11, 13]) {
        await at(0, hour);
        const from = first + hour * 60 * MINUTE;
        await until(
          'the total with its money',
          async () => {
            await leader.statement(desk.id);
            return world.sql`SELECT 1 FROM partner_desk.accrual_readings WHERE builder_rewards = '0.25' AND read_started >= ${from}`;
          },
          (rows) => rows.length > 0,
        );
      }
    for (const n of [1, 2, 3, 4, 5]) {
      await at(n, 12);
      await other.trade(`day-${n}`);
      // However busy this PC is: the total has to be read once after that trade. Otherwise this day has no reading of its own.
      await until(
        `a reading after the trade of day ${n}`,
        () => world.sql`SELECT 1 FROM partner_desk.accrual_readings WHERE begun_no > (SELECT max(seen_no) FROM partner_desk.fills)`,
        (rows) => rows.length > 0,
      );
      await at(n + 1, 2);
      if (n === 1 && !read) {
        const open = await until(
          'the day into which its money can fall',
          () => leader.statement(desk.id, day(n)),
          (s) => s.recipients[0]!.check.differences.length > 0,
        );
        expect(open).toMatchObject({ state: 'open', result: 'pending', totals: { orders: 1, earned: '0.25' }, ordersWithFillsToCome: 0 });
        expect(open.recipients[0]!.check).toMatchObject({ result: 'pending', difference: '0.25', othersPaid: false, next: null });
        expect(open.recipients[0]!.check.reason).toContain('Hyperliquid has never listed all trades of an order from that time');
        expect(open.unsureOrders).toEqual([{ account: member.address, orders: 1, since: expect.any(String), named: [expect.any(Object)] }]);
        continue;
      }
      const closed = await until(
        `day ${n}`,
        () => leader.statement(desk.id, day(n)),
        (s) => s.state === 'closed',
      );
      expect(closed).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' }, warnings: [], unsureOrders: [] });
      expect(closed.recipients[0]!.check).toMatchObject({ othersPaid: false, difference: '0' });
      expect(closed.recipients[0]!.check.reason).not.toContain('Others have paid');
      // The time up to which everything is here goes on for everybody else.
      expect(Date.parse(closed.venue_read_at!)).toBeGreaterThanOrEqual(first + (n + 1) * DAY);
    }
    const own = await leader.statement(desk.id, day(0));
    expect(own).toMatchObject({ state: 'open', result: 'pending', ordersWithFillsToCome: 1 });
    expect(own.unsureOrders).toEqual([{ account: member.address, orders: 1, since: expect.any(String), named: [expect.any(Object)] }]);
    expect(own.warnings).toEqual([expect.stringMatching(/^For 1 order\(s\) Hyperliquid has not listed all trades for more than a day\./)]);
  },
  300_000,
);
