/**
 * What the third fresh agent found on 23 December 2026, each as the situation that showed it. The numbered tests failed
 * before the repairs. The numbers are those of its report.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { ApiError, type Person, addressOf, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const CLOSED = DAY + 65_000;
const offsetTo = (instant: string | number, plusMs = 0): number => new Date(instant).getTime() + plusMs - Date.now();
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const closing = (leader: Person, deskId: string, query: string, good: (s: FullStatement) => boolean = () => true): Promise<FullStatement> =>
  until(
    `closing ${query}`,
    () => leader.statement(deskId, query),
    (s) => s.state === 'closed' && good(s),
  );
const checked = (leader: Person, deskId: string): Promise<FullStatement> =>
  until(
    'the check',
    () => leader.statement(deskId),
    (s) => s.result !== 'pending',
  );
const codeOf = (act: Promise<unknown>): Promise<string> =>
  act.then(
    () => 'ok',
    (e: unknown) => (e instanceof ApiError ? e.code : String(e)),
  );
const nobody = (n = 1) => Array.from({ length: n }, () => ({ address: addressOf(newWallet()), share: 1000 }));

describe('1. money from elsewhere, and right after it a trade that is not paid', () => {
  it.each([['a resting order'], ['an order that was prepared before the reading and sent after it']])(
    '25 seconds after a reading, %s: the sum is right, and the condition stands next to it',
    async (which) => {
      world = await World.open();
      const { leader, desk, member } = await world.desk();
      const start = midnight();
      const resting = which === 'a resting order' ? await member.trade('gtc', { tif: 'Gtc', limitPrice: '49000' }) : null;
      const prepared = resting ? null : await member.prepare('ioc');
      await world.set({ clockOffsetMs: 4_000 });
      await world.addRewards(leader.address, '0.25');
      await world.set({ clockOffsetMs: 5_000 });
      await leader.statement(desk.id);
      await world.set({ clockOffsetMs: 30_000, underpayPercent: 100 });
      if (resting) await world.fill(resting.venueOrderId, '0.02');
      else await member.submit(prepared!.order.id, await member.sign(prepared!));
      await world.set({ underpayPercent: 0, clockOffsetMs: offsetTo(start, CLOSED) });
      const closed = await closing(leader, desk.id, day(start));
      expect(closed.recipients[0]!.check).toMatchObject({ result: 'matched', difference: '0' });
      expect(closed.recipients[0]!.check.reason).toContain('as long as only INTAFACED pays this address');
      expect(closed.meaning).toContain('as long as only INTAFACED pays this address');
    },
  );
});

describe('2 and 5. when a shrunk closing order is complete', () => {
  it('2. the position grew after the order was sent, and the first part is shown late: it is waited for, and the day matches', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await member.trade('open');
    await checked(leader, desk.id);
    const order = await member.trade('close', { side: 'sell', size: '0.05', limitPrice: '51000', tif: 'Gtc', reduceOnly: true });
    await member.trade('more', { size: '0.01' });
    await world.set({ fillsShownAfterMs: 3_000 });
    await world.fill(order.venueOrderId, '0.01');
    await world.set({ fillsShownAfterMs: 0 });
    await world.fill(order.venueOrderId, '0.01');
    await world.fill(order.venueOrderId, '0.01');
    const seen: { settled: boolean; parts: number }[] = [];
    await until(
      'all three parts, and the end of it',
      async () => {
        const [row] = await world.sql<{ settled: boolean; parts: number }[]>`
          SELECT settled, (SELECT count(*)::int FROM partner_desk.fills f WHERE f.order_id = o.id) AS parts FROM partner_desk.order_intents o WHERE id = ${order.id}`;
        seen.push(row!);
        return row!;
      },
      (row) => row.settled,
    );
    expect(seen.filter((s) => s.settled && s.parts < 3)).toEqual([]);
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED) });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'matched', totals: { orders: 3, earned: '0.75' } });
  });

  it('the position shrank and grew again in between, and the first part is never shown: never called complete, never matched', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await member.trade('open');
    await checked(leader, desk.id);
    const order = await member.trade('close', { side: 'sell', size: '0.05', limitPrice: '51000', tif: 'Gtc', reduceOnly: true });
    await world.set({ hideFills: 1 });
    await world.fill(order.venueOrderId, '0.01');
    await member.trade('back', { size: '0.01' });
    await world.fill(order.venueOrderId, '0.01');
    await world.fill(order.venueOrderId, '0.01');
    // More than an hour later in any case, also when this runs shortly before midnight: so long an unexplained size is waited for.
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED + 3_700_000) });
    const closed = await closing(leader, desk.id, day(start));
    expect(closed).toMatchObject({ result: 'mismatch', totals: { orders: 3, earned: '0.625' } });
    expect(closed.recipients[0]!.check.differences).toMatchObject([{ kind: 'more', amount: '0.125' }]);
    const [row] = await world.sql`SELECT settled FROM partner_desk.order_intents WHERE id = ${order.id}`;
    expect(row!.settled).toBe(false);
  });

  it('5. the answer was lost: the trades themselves prove it, and the day matches', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    await member.trade('open');
    await checked(leader, desk.id);
    await world.set({ answer: 'dropped', answerFor: 1 });
    const order = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
    await until(
      'the end of it',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND settled`,
      (rows) => rows.length === 1,
    );
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED + 3_700_000) });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({
      result: 'matched',
      totals: { orders: 2, earned: '0.5' },
      warnings: [],
    });
  });

  it('a part that turns up after the order was called complete is still taken in', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('open');
    await checked(leader, desk.id);
    await world.set({ answer: 'dropped', answerFor: 1 });
    const order = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
    await until(
      'the end of it',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND settled AND look_again_at IS NOT NULL`,
      (rows) => rows.length === 1,
    );
    // As if one part had not been there yet.
    await world.sql.begin(async (tx) => {
      await tx`DELETE FROM partner_desk.fee_shares s USING partner_desk.fills f WHERE f.order_id = ${order.id} AND (s.account, s.filled_ms, s.coin, s.tid) = (f.account, f.filled_ms, f.coin, f.tid)`;
      await tx`DELETE FROM partner_desk.fills WHERE order_id = ${order.id}`;
    });
    await until(
      'taking it in',
      () => member.order(order.id),
      (o) => o.filledSize === '0.02',
    );
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 2 } });
  });
});

describe('3 and 4. requests that fail are paid by the one who makes them, with the real limit', () => {
  it('3. one account without money, then three at once, send orders with a wrong signer: a member still trades', async () => {
    world = await World.open({}, true);
    const { desk, member } = await world.desk();
    const poor: Person[] = [];
    // New members come one after another: their first look-up has a small room.
    for (let i = 0; i < 3; i += 1) poor.push(await world.member(desk, '1'));
    for (const p of poor) await world.give(p.address, '0');
    await world.restart();
    const attack = async (who: Person, key: string) => {
      const p = await who.prepare(key);
      const codes: string[] = [];
      for (let i = 0; i < 15; i += 1) codes.push(await codeOf(who.submit(p.order.id, await who.sign(p, newWallet()))));
      return codes;
    };
    const alone = await attack(poor[0]!, 'alone');
    expect(alone.filter((c) => c === 'order.signer_not_yours').length).toBeLessThanOrEqual(3);
    expect((await member.trade('one')).state).toBe('filled');
    await Promise.all(poor.map((p, i) => attack(p, `all-${i}`).catch(() => [])));
    expect((await member.trade('two')).state).toBe('filled');
  }, 240_000);

  it('4. one wallet that is nobody at Hyperliquid: others still join, leave and change their split', async () => {
    world = await World.open({}, true);
    const { leader, desk, member } = await world.desk();
    const second = await world.person('0');
    await world.restart();
    const stranger = await (await world.person('0')).with(newWallet()).signIn();
    const before = (await world.venueState()).requests.length;
    const codes: string[] = [];
    for (let i = 0; i < 15; i += 1) codes.push(await codeOf(stranger.createDesk(`no ${i}`, nobody())));
    expect(new Set(codes)).toEqual(new Set(['account.not_on_venue']));
    // Asking again costs next to nothing.
    const asked = (await world.venueState()).requests.slice(before);
    expect(asked.filter((r) => r.type === 'userRole')).toHaveLength(1);
    expect((await leader.newSplit(desk.id, [{ address: second.address, share: 50_000 }])).split.version).toBe(2);
    const joiner = await world.person('100');
    expect((await joiner.join(desk.id, desk.inviteCode)).splitVersion).toBe(2);
    const { approval } = await member.leave(desk.id);
    expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0%' });
  }, 240_000);

  it('leaving works when everything else is used up, and even when Hyperliquid cannot be asked', async () => {
    world = await World.open({ VENUE_WEIGHT_PER_MINUTE: '1100' });
    const { leader, desk, member } = await world.desk();
    // The service's own fast passes and one busy leader use up all that is shared.
    await until(
      'the shared room to be gone',
      () => codeOf(leader.newSplit(desk.id, [{ address: leader.address, share: 1000 }])),
      (code) => code === 'venue.unavailable' || code === 'account.too_many_requests',
    );
    const { approval } = await member.leave(desk.id);
    expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'confirmed' });
    await world.set({ failing: ['exchangeStatus'] });
    expect((await member.leave(desk.id)).approval!.kind).toBe('withdraw');
  });
});

describe('7. what the member reads', () => {
  it('an order that was never signed is not called one that may be at Hyperliquid', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const p = await member.prepare('never');
    await world.set({ clockOffsetMs: offsetTo(p.order.expiresAt, 5_000) });
    const o = await until(
      'the deadline',
      () => member.order(p.order.id),
      (x) => x.state === 'unconfirmed',
    );
    expect(o.notice).toContain('nothing was sent from here');
    expect(o.notice).not.toContain('do not place it again');
  });

  it('a maximum that was changed at Hyperliquid itself is shown, and has to be signed right', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ approve: { user: member.address, builder: world.builder, max: 100 } });
    // What is shown may be five minutes old, so it says from when it is.
    const before = await member.get<{ approvalNeeded: boolean; approvalHeld: { maximumFeePercent: string; readAt: string } }>('/v1/me');
    expect(before).toMatchObject({ approvalNeeded: false, approvalHeld: { maximumFeePercent: '0.05%' } });
    await world.set({ clockOffsetMs: 6 * 60_000 });
    // The service hears of this jump when it asks for the time again. On a busy PC that can take a while.
    const after = await until(
      'the new maximum',
      () => member.get<typeof before>('/v1/me'),
      (x) => x.approvalNeeded,
    );
    expect(after).toMatchObject({ approvalNeeded: true, approvalHeld: { maximumFeePercent: '0.1%' } });
    expect(Date.parse(after.approvalHeld.readAt) - Date.parse(before.approvalHeld.readAt)).toBeGreaterThan(5 * 60_000);
  });
});
