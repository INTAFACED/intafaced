/**
 * What the second fresh agent found on 23 December 2026, each as the situation that showed it. Every test here from 1 to 13
 * failed before the repairs. The numbers are those of its report.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { InviteView } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { type ApiError, type Person, addressOf, call, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders'];
const DAY = 86_400_000;
/** Past midnight, and past the time by which a trade may carry a stamp from before it. */
const CLOSED = DAY + 65_000;
const offsetTo = (instant: string | number, plusMs = 0): number => new Date(instant).getTime() + plusMs - Date.now();
const refusedWith = (code: string) => expect.objectContaining({ code });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const checked = (leader: Person, deskId: string): Promise<FullStatement> =>
  until(
    'the check',
    () => leader.statement(deskId),
    (s) => s.result !== 'pending',
  );
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number, plus = 0): string =>
  `?from=${new Date(from + plus * DAY).toISOString().slice(0, 10)}&to=${new Date(from + (plus + 1) * DAY).toISOString().slice(0, 10)}`;
const closing = (leader: Person, deskId: string, query: string, version = 1): Promise<FullStatement> =>
  until(
    `version ${version} of ${query}`,
    () => leader.statement(deskId, query),
    (s) => s.state === 'closed' && s.version >= version,
  );

describe('1. an address that an older split paid', () => {
  it('is looked at too: its missing trade is seen, and the day is right in the end', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    const second = addressOf(newWallet());
    await world.give(second, '0');
    const hidden = await world.filledButGivenUp(member, 'hidden');
    await world.sawMoney(leader, desk.id, '0.25');
    await world.set({ clockOffsetMs: offsetTo(hidden.expiresAt, 5_000) });
    await until(
      'giving up',
      () => member.order(hidden.id),
      (o) => o.state === 'not_placed',
    );
    await leader.newSplit(desk.id, [{ address: second, share: 50_000 }]);
    const open = await leader.statement(desk.id);
    expect(['pending', 'mismatch']).toContain(open.result);
    expect(open.recipients.map((r) => r.address)).toEqual([second, leader.address]);

    await world.set({ clockOffsetMs: offsetTo(start, CLOSED) });
    const wrong = await closing(leader, desk.id, day(start));
    expect(wrong).toMatchObject({ result: 'mismatch', totals: { orders: 0 } });
    expect(wrong.recipients.find((r) => r.address === leader.address)!.check).toMatchObject({
      difference: '0.25',
      differences: [{ kind: 'more', amount: '0.25' }],
    });
    await world.goOn();
    const right = await closing(leader, desk.id, day(start), 2);
    expect(right).toMatchObject({
      result: 'matched',
      totals: { orders: 1, earned: '0.25' },
      venue_reached: null,
      venue_asked: 'not_asked',
    });
    expect(right.recipients.find((r) => r.address === leader.address)!.check).toMatchObject({
      difference: '0',
      differences: [],
    });
  });
});

describe('2. a fill that closes the position proves nothing about the fills before it', () => {
  it('a hole in the middle keeps the order open, and the day is neither matched nor closed', async () => {
    world = await World.open({ HL_FILLS_PAGE: '3' });
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.0018' });
    await checked(leader, desk.id);
    await world.set({ pieces: 9, fillsPage: 3 });
    const order = await member.trade('close', { side: 'sell', size: '0.0018', reduceOnly: true });
    expect(order.fills).toHaveLength(6);
    await leader.statement(desk.id);
    const start = midnight();
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED) });
    await pause(1_500);
    const s = await leader.statement(desk.id, day(start));
    expect(s).toMatchObject({
      state: 'open',
      ordersWithFillsToCome: 1,
      warnings: [expect.stringContaining('not complete')],
    });
    expect(['pending', 'mismatch']).toContain(s.result);
    // As soon as the venue hands out the rest, everything is right.
    await world.set({ fillsPage: 2000 });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.045' } });
  });

  it('9. a reduce-only order without any fills is not "matched", even below a cent, and right once they are shown', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.0004' });
    await checked(leader, desk.id);
    await world.set({ blind: ['userFillsByTime', 'userFills'] });
    const order = await member.trade('close', { side: 'sell', size: '0.0004', reduceOnly: true });
    const start = midnight();
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED) });
    await until(
      'being unsure',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND size_unsure`,
      (rows) => rows.length === 1,
    );
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'mismatch', totals: { orders: 1 } });
    await world.set({ blind: [] });
    const right = await closing(leader, desk.id, day(start), 2);
    expect(right).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.01' } });
  });

  it('11. cut down by the venue, answer lost and no status shown: complete, because the whole position is accounted for', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('open');
    await checked(leader, desk.id);
    await world.set({ answer: 'dropped', answerFor: 1, blind: [...LISTS], pieces: 3 });
    const order = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
    expect(
      await until(
        'the end of it',
        () => member.order(order.id),
        (o) => o.state === 'filled',
      ),
    ).toMatchObject({ filledSize: '0.02' });
    // It takes a second look, a little later.
    await until(
      'the proof',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND settled`,
      (rows) => rows.length === 1,
    );
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 2, earned: '0.5' } });
  });
});

describe('3. a difference belongs to the time in which it came', () => {
  it('money from elsewhere is a difference of its own day; the next day says that others pay too', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await member.trade('day-1');
    await checked(leader, desk.id);
    await world.addRewards(leader.address, '10');
    await world.set({ clockOffsetMs: offsetTo(start, DAY - 60_000) });
    await leader.statement(desk.id);
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED), underpayPercent: 100 });
    await member.trade('day-2');
    await world.addRewards(leader.address, '0.25');
    await world.set({ clockOffsetMs: offsetTo(start, DAY + CLOSED), underpayPercent: 0 });
    const second = await closing(leader, desk.id, day(start, 1));
    expect(second.recipients[0]!.check).toMatchObject({ result: 'matched', earned: '0.25', difference: '0', othersPaid: true });
    expect(second.recipients[0]!.check.reason).toContain('Others have paid this address');
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'mismatch' });
  });

  it('1% missing from one trade is seen that day, and not held against the next one', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await world.set({ underpayPercent: 1 });
    await member.trade('day-1');
    await checked(leader, desk.id);
    await world.set({ underpayPercent: 0, clockOffsetMs: offsetTo(start, CLOSED) });
    expect((await closing(leader, desk.id, day(start))).recipients[0]!.check).toMatchObject({ result: 'mismatch', difference: '-0.0025' });
    await member.trade('day-2');
    await world.set({ clockOffsetMs: offsetTo(start, DAY + CLOSED) });
    expect((await closing(leader, desk.id, day(start, 1))).recipients[0]!.check).toMatchObject({
      result: 'matched',
      difference: '0',
      differences: [],
      othersPaid: false,
    });
  });
});

describe('4. the maximum on the page is the maximum at Hyperliquid', () => {
  it('accepting never drops a lower approval; no order goes out above it', async () => {
    world = await World.open({ PARTNER_DESK_APP_FEE_TENTHS_BP: '100' });
    const { desk: dear, member, leader } = await world.desk();
    await member.leave(dear.id);
    world.settings.PARTNER_DESK_APP_FEE_TENTHS_BP = '50';
    await world.restart();
    const cheap = await leader.createDesk('Cheaper', [{ address: leader.address, share: 50_000 }]);
    const { approval } = await member.join(cheap.id, cheap.inviteCode);
    await world.set({ loseApprovals: true });
    expect((await member.approve(cheap.id, approval!)).state).toBe('unknown');
    await world.set({ loseApprovals: false });

    const again = await member.acceptSplit(cheap.id, cheap.split.version);
    expect(again.approval).toMatchObject({ kind: 'approve', maximumFeePercent: '0.05%' });
    expect(await member.get('/v1/me')).toMatchObject({ approvalNeeded: true, memberOf: { terms: { maximumFeePercent: '0.05%' } } });
    await expect(member.trade('above')).rejects.toEqual(refusedWith('approval.too_high'));
    expect(await member.approve(cheap.id, again.approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0.05%' });
    expect((await member.trade('right')).state).toBe('filled');
  });

  it('14. a refused zero-fee approval still waits to be signed, and a fresh one ends the fee', async () => {
    world = await World.open();
    const { desk, member } = await world.desk();
    const { approval } = await member.leave(desk.id);
    await world.sql`UPDATE partner_desk.fee_approvals SET state = 'rejected' WHERE id = ${approval!.approvalId}`;
    expect(await member.get('/v1/me')).toMatchObject({ approvalStillToSign: { kind: 'withdraw', deskId: desk.id } });
    const fresh = await member.leave(desk.id);
    expect(await member.approve(desk.id, fresh.approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0%' });
    expect(await member.get('/v1/me')).toMatchObject({ approvalStillToSign: null });
  });
});

describe('5. free wallets cannot stop trading, with the real request limit', () => {
  const nobody = () => Array.from({ length: 3 }, () => ({ address: addressOf(newWallet()), share: 1000 }));

  it('four new wallets, then one alone, ask for as much as they can: a member still prepares and places', async () => {
    world = await World.open({}, true);
    const { member } = await world.desk();
    const refusals: string[] = [];
    const attack = (who: Person) => who.createDesk('no', nobody()).catch((e: ApiError) => refusals.push(e.code));
    for (const who of await Promise.all([1, 2, 3, 4].map(() => world.person('0')))) await attack(who);
    expect((await member.trade('during')).state).toBe('filled');
    await world.restart();
    const alone = await world.person('0');
    for (let i = 0; i < 12; i += 1) await attack(alone);
    expect(refusals.filter((code) => code !== 'split.recipient_not_on_venue').length).toBeGreaterThan(5);
    expect((await member.trade('after')).state).toBe('filled');
  });

  it('a wallet without an account at Hyperliquid gets nothing that costs us requests', async () => {
    world = await World.open();
    const { desk } = await world.desk();
    const stranger = await (await world.person('0')).with(newWallet()).signIn();
    await expect(stranger.createDesk('no', nobody())).rejects.toEqual(refusedWith('account.not_on_venue'));
    // They can join before they have paid in anything. The dear question about them is asked once, however often they ask.
    for (let n = 0; n < 5; n += 1) {
      expect((await stranger.join(desk.id, desk.inviteCode)).approval).toBeNull();
      expect(await stranger.get('/v1/me')).toMatchObject({ needsDeposit: true });
    }
    const { requests } = await world.venueState();
    expect(requests.filter((r) => r.user === stranger.address && r.type === 'userRole')).toHaveLength(1);
  });
});

it('6. an order that was given up and rests in the book is found when it trades, however late', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await world.set({ answer: 'dropped', answerFor: 1, blind: [...LISTS] });
  const order = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
  await world.set({ clockOffsetMs: offsetTo(order.expiresAt, 5_000) });
  await until(
    'giving up',
    () => member.order(order.id),
    (o) => o.state === 'not_placed',
  );
  await world.set({ clockOffsetMs: offsetTo(order.expiresAt, 120_000), blind: [...LISTS] });
  await world.fill(String((await world.venueState()).orders[0]!.oid), '0.02');
  const found = await until(
    'finding it',
    () => member.order(order.id),
    (o) => o.state === 'filled',
  );
  expect(found).toMatchObject({ filledSize: '0.02', notice: expect.stringContaining('That was wrong') });
  expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 1, earned: '0.25' } });
});

describe('7. venue_reached is about this answer', () => {
  it('a stored read says so, with its time; closing without the venue warns; an older version says it does not know', async () => {
    world = await World.open({ STATEMENT_READ_GAP_MS: '30000' });
    const { leader, desk, member } = await world.desk();
    await member.trade('a');
    const first = await leader.statement(desk.id);
    expect(first).toMatchObject({ venue_reached: true, venue_asked: 'now' });
    await world.set({ failing: [`referral ${leader.address}`] });
    const stored = await leader.statement(desk.id);
    expect(stored).toMatchObject({ venue_asked: 'stored', venue_read_at: expect.any(String) });
    expect(Date.parse(stored.venue_read_at!)).toBeLessThan(Date.parse(stored.to));
    // Nothing at all can be asked: that is seen within a second, also between two reads.
    await world.set({ failing: ['exchangeStatus'] });
    await pause(1_100);
    expect(await leader.statement(desk.id)).toMatchObject({
      venue_reached: false,
      warnings: [expect.stringContaining('could not be asked')],
    });

    const start = midnight();
    world.settings.STATEMENT_READ_GAP_MS = '0';
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED), failing: [`referral ${leader.address}`] });
    await world.restart();
    expect(await leader.statement(desk.id, day(start))).toMatchObject({
      state: 'open',
      venue_reached: false,
      warnings: [expect.stringContaining('could not be asked')],
    });
    await world.set({ failing: [] });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'matched', venue_reached: true, venue_asked: 'now' });
    await world.sql`
      INSERT INTO partner_desk.statements (desk_id, period, version, from_ms, to_ms, state, result, body, closed_at)
      SELECT desk_id, period, 2, from_ms, to_ms, state, result, (body - 'venue_asked' - 'venue_read_at') || '{"venue_reached": true}', now() FROM partner_desk.statements`;
    expect(await leader.statement(desk.id, day(start))).toMatchObject({
      version: 2,
      venue_reached: null,
      venue_asked: null,
      venue_read_at: null,
    });
  });
});

describe('8. a trade that carries a time from before it happened', () => {
  it('3 seconds early, before the first reading: the first day still closes, matched', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await world.set({ fillsStampedEarlyMs: 3_000 });
    await member.trade('early');
    await checked(leader, desk.id);
    await world.set({ fillsStampedEarlyMs: 0, clockOffsetMs: offsetTo(start, CLOSED + 5_000) });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' } });
  });

  it('50 seconds early, just after a clean reading: never a difference, and it adds up with the next reading', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('one');
    await checked(leader, desk.id);
    await world.set({ clockOffsetMs: 200_000 });
    await leader.statement(desk.id);
    await world.set({ clockOffsetMs: 201_000, fillsStampedEarlyMs: 50_000 });
    await member.trade('early');
    const seen: FullStatement[] = [];
    await until(
      'the match',
      async () => {
        seen.push(await leader.statement(desk.id));
        return seen.at(-1)!;
      },
      (s) => s.result === 'adds_up' && s.totals.orders === 2,
    );
    expect(seen.map((s) => s.result)).not.toContain('mismatch');
  });
});

it('10. a part of a resting order that is shown 15 minutes late is still read', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await world.set({ staleOpenSize: true });
  const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
  await world.set({ fillsShownAfterMs: 900_000 });
  await world.fill(resting.venueOrderId, '0.005');
  // The total is read once a minute while an order waits. Here at least before and after each jump of the clock.
  await pause(1_500);
  await world.set({ clockOffsetMs: 720_000, fillsShownAfterMs: 0 });
  await pause(1_500);
  await member.trade('later');
  await pause(1_500);
  await world.set({ clockOffsetMs: 960_000 });
  const s = await until(
    'the late part',
    () => leader.statement(desk.id),
    (x) => x.result === 'adds_up' && x.totals.earned === '0.3125',
  );
  expect(s.totals.orders).toBe(2);
});

describe('12. nothing old decides', () => {
  it('the fee account is read again before an order goes out, when that was some time ago', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const p = await member.prepare('stale');
    const signature = await member.sign(p);
    await world.give(world.builder, '50');
    // `FEE_ACCOUNT_KEPT_MS` is half a second in these tests.
    await pause(600);
    await expect(member.submit(p.order.id, signature)).rejects.toEqual(refusedWith('builder.below_minimum'));
    expect((await world.venueState()).orderMessages).toBe(0);
    await world.give(world.builder, '1000');
    await pause(600);
    // Nothing was sent, so the same signed order still works.
    expect((await member.submit(p.order.id, signature)).state).toBe('filled');
  });

  it('a trade is in the totals and in the comparison, or in neither', async () => {
    world = await World.open({ STATEMENT_READ_GAP_MS: '3000' });
    const { leader, desk, member } = await world.desk();
    await leader.statement(desk.id);
    await world.set({ clockOffsetMs: 5_000 });
    await member.trade('ahead');
    for (let i = 0; i < 25; i += 1) {
      const s = await leader.statement(desk.id);
      if (s.recipients[0]!.check.earned === '0.25') expect(s.totals).toMatchObject({ orders: 1, earned: '0.25' });
      expect(s.fills).toHaveLength(s.totals.orders);
      await pause(200);
    }
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 1 } });
  });
});

it('with the real request limit, one member places at least five orders within a minute, and all are filled', async () => {
  world = await World.open({}, true);
  const { member } = await world.desk();
  const other = await world.member(
    (await world.sql`SELECT id, invite_code AS "inviteCode" FROM partner_desk.desks`)[0] as { id: string; inviteCode: string },
  );
  const began = Date.now();
  let placed = 0;
  for (; placed < 40 && Date.now() - began < 55_000; placed += 1) {
    const o = await member.trade(`n${placed}`).catch((e: ApiError) => e.code);
    if (typeof o === 'string') break;
    expect(o.state).toBe('filled');
  }
  process.stdout.write(`ORDERS one member placed ${placed} orders in ${Date.now() - began} ms before the limit
`);
  expect(placed).toBeGreaterThanOrEqual(5);
  expect((await other.trade('other')).state).toBe('filled');
}, 180_000);

it('working a closed day out again adds no version when nothing changed', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await world.set({ underpayPercent: 50 });
  await member.trade('a');
  await world.set({ underpayPercent: 0, clockOffsetMs: offsetTo(start, CLOSED) });
  await closing(leader, desk.id, day(start));
  await world.sql`UPDATE partner_desk.statement_checks SET next_at = now()`;
  await until(
    'another look',
    () => world.sql`SELECT 1 FROM partner_desk.statement_checks WHERE looks > 0`,
    (rows) => rows.length === 1,
  );
  expect((await leader.statement(desk.id, day(start))).versions).toMatchObject([{ version: 1, result: 'mismatch' }]);
});

it('13. the month in which a desk began can be closed', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await member.trade('a');
  await checked(leader, desk.id);
  const today = new Date();
  const [from, to] = [0, 1].map((n) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + n, 1)) as [number, number];
  await world.set({ clockOffsetMs: offsetTo(to, 65_000) });
  const query = `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(to).toISOString().slice(0, 10)}`;
  expect(await closing(leader, desk.id, query)).toMatchObject({
    result: 'matched',
    from: new Date(from).toISOString(),
    totals: { orders: 1 },
  });
});

it('the whole flow with the real defaults: every wait, cache and limit as a real service has them', async () => {
  world = await World.open({}, true);
  const { leader, desk, member } = await world.desk();
  const invite = await call<InviteView>(world.serviceUrl, 'GET', `/v1/invites/${desk.inviteCode}`);
  expect(invite.terms.recipients).toMatchObject([{ address: leader.address, sharePercent: '50%' }]);
  for (const key of ['a', 'b', 'c']) expect((await member.trade(key)).state).toBe('filled');
  const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
  expect(resting.state).toBe('open');
  await world.fill(resting.venueOrderId, '0.01');
  const s = await until(
    'the match',
    async () => {
      await pause(4_000);
      return leader.statement(desk.id);
    },
    (x) => x.result === 'adds_up' && x.totals.orders === 4,
  );
  expect(s).toMatchObject({ totals: { orders: 4, earned: '0.875' }, warnings: [] });
  const rejected = (await world.venueState()).requests.filter((r) => Date.now() - r.at < 60_000).length;
  expect(rejected).toBeLessThan(1_200);
}, 180_000);
