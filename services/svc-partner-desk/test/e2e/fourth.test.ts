/**
 * What the fourth fresh agent found on 24 December 2026, each as the situation that showed it. The numbers are those of its report.
 * Its first two were about proving single trades. The service no longer claims that, so here stands what it says instead.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { OrderView } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { type Person, addressOf, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders'];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
/** The service asks for the time once a second, so it needs a second to see the jump. */
const clockAt = async (moment: number): Promise<void> => {
  await world.set({ clockOffsetMs: moment - Date.now() });
  await pause(1_100);
};
const closing = (leader: Person, deskId: string, start: number, version = 1): Promise<FullStatement> =>
  until(
    'the day to close',
    () => leader.statement(deskId, day(start)),
    (s) => s.state === 'closed' && s.version >= version,
  );
/** The rows of a file as RFC 4180 has them. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const [, quoted, bare, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
    rows.at(-1)!.push(quoted?.replaceAll('""', '"') ?? bare ?? '');
    if (end === '\r\n') rows.push([]);
    if (end === '') break;
  }
  return rows.filter((row) => row.length > 1);
}

describe('1 and 2. a trade that is not paid, a paid one of the same size, and later the same amount from elsewhere', () => {
  it.each([
    [2, 'matched', []],
    [30, 'mismatch', ['less', 'more']],
  ])('%s minutes later: %s', async (minutes, result, kinds) => {
    // The real allowance for an old answer: a missing payment is certain ten minutes after it.
    world = await World.open({ VENUE_LAG_MS: '300000', TOTAL_READ_EVERY_MS: '600000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    const ten = start + 10 * HOUR;
    await clockAt(ten);
    await leader.statement(desk.id);
    await world.set({ underpayPercent: 100 });
    const unpaid = await member.trade('unpaid');
    await world.set({ underpayPercent: 0 });
    await clockAt(ten + MINUTE);
    await leader.statement(desk.id);
    await member.trade('paid');
    // Nobody has to look: while money is missing, the service reads the total once a minute by itself.
    for (let n = 2; n <= minutes; n += 7) {
      await clockAt(ten + n * MINUTE);
      await pause(700);
    }
    await clockAt(ten + minutes * MINUTE);
    await world.addRewards(leader.address, '0.25');
    await clockAt(start + DAY + 3 * HOUR);
    // Money that came is certain when it is still there ten minutes later, and right after a start five more.
    await leader.statement(desk.id, day(start));
    await clockAt(start + DAY + 3 * HOUR + 17 * MINUTE);
    const closed = await closing(leader, desk.id, start);
    expect(closed).toMatchObject({ result, totals: { orders: 2, earned: '0.5' } });
    const { check } = closed.recipients[0]!;
    expect(check.differences.map((d) => d.kind)).toEqual(kinds);
    if (result === 'matched') expect(check.reason).toContain('as long as only INTAFACED pays this address');
    else {
      expect(check.differences[0]).toMatchObject({
        amount: '0.25',
        trades: expect.arrayContaining([expect.objectContaining({ orderId: unpaid.id })]),
      });
      expect(Date.parse(check.differences[0]!.by) - ten).toBeLessThan(30 * MINUTE);
    }
  });
});

describe('3. a filled order is never called "not placed" after one look', () => {
  it('no list shows it, and another trade brought the position back to where it was: it is never offered for a second try', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await world.set({ answer: 'dropped', answerFor: 1, blind: LISTS, hideFills: 1 });
    const lost = await member.trade('lost');
    expect((await member.trade('back', { side: 'sell' })).state).toBe('filled');
    await world.set({ clockOffsetMs: Date.parse(lost.expiresAt) + 70_000 - Date.now() });
    const seen: OrderView[] = [];
    // Three times as long as two looks take.
    for (const end = Date.now() + 14_000; Date.now() < end; await pause(250)) seen.push(await member.order(lost.id));
    expect(seen.filter((o) => o.mayRetryWithNewKey || o.state === 'not_placed')).toEqual([]);
    // By then the contradiction is older than any old answer can be, and the member reads what it is.
    expect(seen.at(-1)).toMatchObject({
      state: 'unconfirmed',
      inDoubt: true,
      mayRetryWithNewKey: false,
      notice: expect.stringMatching(/your position there does not fit without it\. So it may have been filled/),
    });
    await world.set({ blind: [] });
    await until(
      'finding it',
      () => member.order(lost.id),
      (o) => o.state === 'filled',
    );
    expect((await leader.statement(desk.id)).ordersWithFillsToCome).toBe(1);
  });

  it('the moment up to which it is known to be absent never goes back', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
    const order = await member.trade('never');
    await world.set({ clockOffsetMs: Date.parse(order.expiresAt) + 5_000 - Date.now() });
    await until(
      'giving up',
      () => member.order(order.id),
      (o) => o.state === 'not_placed',
    );
    const absent = async () => Number((await world.sql`SELECT absent_ms FROM partner_desk.order_intents`)[0]!.absent_ms);
    let last = await absent();
    for (const end = Date.now() + 4_000; Date.now() < end; await pause(100)) {
      const now = await absent();
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });
});

describe('4. venue_read_at', () => {
  it('stands before a trade that no list shows, however often it is asked, and its day is not closed', async () => {
    world = await World.open({ VENUE_LAG_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await clockAt(start + DAY - 5 * MINUTE);
    await leader.statement(desk.id);
    // Thirty seconds before midnight the lists, the status and the total stand still. Only the positions go on.
    await clockAt(start + DAY - 30_000);
    const standsAt = start + DAY - 30_000;
    await world.set({ old: { types: [...LISTS, 'userFillsByTime', 'userFills', 'referral'], standsAt } });
    await world.fill(resting.venueOrderId, '0.02');
    await member.trade('back', { side: 'sell' });
    const happened = (await world.venueState()).books[0]!.at;
    await clockAt(start + DAY + 25_000);
    for (const end = Date.now() + 3_000; Date.now() < end; await pause(200)) {
      const s = await leader.statement(desk.id, day(start));
      expect(s.state).toBe('open');
      expect(Date.parse(s.venue_read_at!)).toBeLessThan(happened);
    }
    await world.set({ old: null });
    await clockAt(start + DAY + 5 * MINUTE);
    const closed = await closing(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.5' } });
    expect(Date.parse(closed.venue_read_at!)).toBeGreaterThanOrEqual(start + DAY);
  });

  it('stands before a signed order in doubt, however much is read after it, and goes on when that is cleared up', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY + 10 * 60 * MINUTE;
    await clockAt(start);
    await member.trade('before');
    await clockAt(start + MINUTE);
    const p = await member.prepare('lost');
    await world.set({
      loseOrders: [(JSON.parse(p.actionJson) as { orders: { c: string }[] }).orders[0]!.c],
      // No look comes to its end, but the list of trades is read all the time.
      failing: [`historicalOrders ${member.address}`],
    });
    await member.submit(p.order.id, await member.sign(p));
    const [lost] = await world.sql<{ at: string }[]>`SELECT prepared_ms AS at FROM partner_desk.order_intents WHERE id = ${p.order.id}`;
    const upTo = async () => Date.parse((await leader.statement(desk.id)).venue_read_at!);
    for (let n = 2; n <= 40; n += 6) {
      await clockAt(start + n * MINUTE);
      await member.trade(`after-${n}`);
      for (const end = Date.now() + 1_500; Date.now() < end; await pause(200)) expect(await upTo()).toBeLessThan(Number(lost!.at));
    }
    await world.set({ failing: [] });
    await until(
      'certainty',
      () => member.order(p.order.id),
      (o) => o.state === 'not_placed',
    );
    await clockAt(start + 60 * MINUTE);
    await until('it going on', upTo, (at) => at > start + 40 * MINUTE);
  });
});

it('5. what an old database calls "matched" is worked out again, and the right answer stands beside it', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await world.set({ underpayPercent: 100 });
  await member.trade('unpaid');
  await world.set({ underpayPercent: 0 });
  await clockAt(start + DAY + 2 * HOUR);
  expect((await closing(leader, desk.id, start)).result).toBe('mismatch');
  // As an older service had stored it, for good.
  await world.sql`
    INSERT INTO partner_desk.statements (desk_id, period, version, from_ms, to_ms, state, result, body, closed_at)
    SELECT desk_id, period, 2, from_ms, to_ms, state, 'matched',
           jsonb_set(body - 'meaning' - 'unsureOrders', '{recipients,0,check}', (body #> '{recipients,0,check}') - 'differences' - 'othersPaid' - 'next'
             || '{"result": "matched", "proof": null, "difference": "0", "reason": "Hyperliquid credited every cent of the fees."}') || '{"result": "matched"}', now()
    FROM partner_desk.statements`;
  await world.sql`DELETE FROM partner_desk.statement_checks`;
  // And a new version of the service has every closed statement worked out again.
  await world.sql`
    INSERT INTO partner_desk.statement_checks (desk_id, period, from_ms, to_ms, next_at)
    SELECT DISTINCT desk_id, period, from_ms, to_ms, now() FROM partner_desk.statements WHERE state = 'closed'
    ON CONFLICT (desk_id, period) DO UPDATE SET next_at = now(), looks = 0`;
  const right = await closing(leader, desk.id, start, 3);
  expect(right.versions.map((v) => v.result)).toEqual(['mismatch', 'matched', 'mismatch']);
  const old = await leader.statement(desk.id, `${day(start)}&version=2`);
  expect(old).toMatchObject({ result: 'matched', meaning: expect.stringContaining('from before 24 December 2026') });
  // The condition stands beside it too, and the newer version is only named because there is one.
  expect(old.meaning).toContain('A newer version stands beside it');
  expect(old.recipients[0]!.check.reason).toBe(
    'Hyperliquid credited every cent of the fees. This proves each trade as long as only INTAFACED pays this address.',
  );
  expect(old).toMatchObject({ unsureOrders: null });
  expect(old.recipients[0]!.check).toMatchObject({ differences: [], othersPaid: null });
  await world.sql.begin(async (tx) => {
    await tx`DELETE FROM partner_desk.statement_checks`;
    await tx`ALTER TABLE partner_desk.statements DISABLE TRIGGER USER`;
    await tx`DELETE FROM partner_desk.statements WHERE version <> 2`;
    await tx`ALTER TABLE partner_desk.statements ENABLE TRIGGER USER`;
  });
  expect((await leader.statement(desk.id, day(start))).meaning).not.toContain('newer');
});

it('6. a new leader makes a desk with two payout addresses at the first try, with the real request limit', async () => {
  world = await World.open({}, true);
  const two = [addressOf(newWallet()), addressOf(newWallet())];
  for (const address of two) await world.give(address, '1');
  const leader = await world.person('100');
  const desk = await leader.createDesk(
    'Two addresses',
    two.map((address) => ({ address, share: 20_000 })),
  );
  expect(desk.terms.recipients.map((r) => r.address)).toEqual(two);
  // The same with their own wallet as one of them.
  const other = await world.person('100');
  await pause(61_000);
  await other.createDesk(
    'Own wallet',
    [other.address, two[0]!].map((address) => ({ address, share: 20_000 })),
  );
}, 180_000);

it('7. right after an approval a server still names the old maximum: it is asked again, and nothing is taken back', async () => {
  world = await World.open();
  const leader = await world.person('0');
  const desk = await leader.createDesk('Night desk', [{ address: leader.address, share: 50_000 }]);
  const member = await world.person();
  await member.approveAgent(world.venueUrl);
  const { approval } = await member.join(desk.id, desk.inviteCode);
  await world.set({ oldMaximums: 1 });
  expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0.05%' });
  // It is read again after five minutes, for the page and for the next order.
  await world.set({ oldMaximums: 2, clockOffsetMs: 6 * MINUTE });
  expect(await member.get('/v1/me')).toMatchObject({ approvalNeeded: false });
  await world.set({ oldMaximums: 2, clockOffsetMs: 12 * MINUTE });
  expect((await member.trade('at-once')).state).toBe('filled');
  const [row] = await world.sql`SELECT venue_max_tenths_bp AS held FROM partner_desk.members WHERE account = ${member.address}`;
  expect(row!.held).toBe(50);
});

it('8. every line of the file has as many cells as its first one, whatever stands in them', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await world.set({ underpayPercent: 10 });
  await member.trade('short');
  await clockAt(start + DAY + 2 * HOUR);
  expect((await closing(leader, desk.id, start)).result).toBe('mismatch');
  const rows = parseCsv(await leader.get<string>(`/v1/desks/${desk.id}/statement${day(start)}&format=csv`));
  expect(new Set(rows.map((row) => row.length))).toEqual(new Set([10]));
  const cell = (name: string) => rows[1]![rows[0]!.indexOf(name)];
  expect([cell('paid_to'), cell('earned'), cell('credited_by_hyperliquid'), cell('difference'), cell('result')]).toEqual([
    leader.address,
    '0.25',
    '0.225',
    '-0.025',
    'mismatch',
  ]);
  expect(cell('what_it_means')).toContain('0.025 USDC less than the trades add up to');
});
