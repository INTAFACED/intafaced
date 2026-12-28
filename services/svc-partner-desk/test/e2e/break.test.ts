/**
 * The faults a fresh agent found on 22 December 2026, each as the situation that showed it. Numbers are those of the report
 * we were given. Every test here from 1 to 8 failed before the repairs.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ApprovalRequest, DeskView, Terms } from '@intafaced/partner-desk-contract';
import { splitSignature } from '@intafaced/venue-hyperliquid';
import { type ApiError, type Person, addressOf, call, newWallet, signTyped, SO_FAR } from '../support/client.js';
import { throughout, until } from '@intafaced/feature-test-kit';
import { BLIND, checked, DAY, offsetTo, TWO_LOOKS_SOON } from '../support/break.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const HOUR = 3_600_000;
const addRewards = (address: string, amount: string) => call(world.venueUrl, 'POST', '/_fake/user', { address, addRewards: amount });
const CLOSES_LATE = { CLOSE_AFTER_MS: String(3 * HOUR) };
const HIGH_FEE = { PARTNER_DESK_APP_FEE_TENTHS_BP: '100' };
beforeAll(() => World.startAhead({}, [CLOSES_LATE, TWO_LOOKS_SOON, HIGH_FEE]));
afterAll(() => World.endAhead());
const refusedWith = (code: string) => expect.objectContaining({ code });

describe('5. closing a day', () => {
  const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const queryOf = (from: number) =>
    `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
  const query = queryOf(midnight);

  it("the next day's fee is already in the venue's total, but its trade is not known here yet: the day waits, and then matches", async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('today');
    await checked(leader, desk.id);
    // Past midnight, and before the day can close: it does that by itself.
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 5_000) });
    await world.set({ answer: 'dropped', answerFor: 1, blind: [...BLIND] });
    expect((await member.trade('tomorrow')).state).toBe('sent');
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 65_000) });
    const early = await leader.statement(desk.id, query);
    expect(early.state).toBe('open');
    expect(early.result).not.toBe('mismatch');
    await world.set({ blind: [] });
    const closed = await until(
      'closing',
      () => leader.statement(desk.id, query),
      (s) => s.state === 'closed',
    );
    expect(closed).toMatchObject({ result: 'matched', version: 1, totals: { orders: 1, earned: '0.25' } });
  });

  // Catches: a day that names an order it has nothing to do with, so its leader reads of an exception that is none; the judge's own tests see
  // one address at a time and never what the whole statement names.
  it('an order from just after midnight that pays somebody else is no exception to the day before, and is named in its own', async () => {
    world = await World.open(CLOSES_LATE);
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.02' });
    await checked(leader, desk.id);
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 5_000) });
    const other = addressOf(newWallet());
    await world.give(other, '0');
    await leader.newSplit(desk.id, [{ address: other, share: 50_000 }]);
    await member.acceptSplit(desk.id, 2);
    await world.set({ hideFills: 1 });
    const close = await member.trade('close', { side: 'sell', reduceOnly: true });
    expect(close).toMatchObject({ state: 'filled', fills: [] });
    await world.set({ hideFills: 0, clockOffsetMs: offsetTo(midnight, DAY + 2 * HOUR) });
    await until(
      'being unsure',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${close.id} AND size_unsure`,
      (rows) => rows.length === 1,
    );
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 4 * HOUR) });
    const closed = await until(
      'closing',
      () => leader.statement(desk.id, query),
      (s) => s.state === 'closed',
    );
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' }, unsureOrders: [], warnings: [] });
    expect((await leader.statementAsLeader(desk.id, query)).words).not.toContain('One exception');
    const own = await leader.statement(desk.id, queryOf(midnight + DAY));
    expect(own.unsureOrders).toMatchObject([{ account: member.address, named: [{ orderId: close.id }] }]);
  });

  it('a closed statement that was wrong gets a new version, and the old one stays readable', async () => {
    world = await World.open(TWO_LOOKS_SOON);
    const { leader, desk, member } = await world.desk();
    await member.trade('seen');
    const other = await world.member(desk);
    const hidden = await world.filledButGivenUp(other, 'hidden');
    await world.sawMoney(leader, desk.id, '0.5');
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 65_000) });
    await until(
      'giving up',
      () => other.order(hidden.id),
      (o) => o.state === 'not_placed',
    );
    // The venue credits a trade it shows nowhere: with what can be known, that is money without a trade.
    const wrong = await until(
      'closing',
      () => leader.statement(desk.id, query),
      (s) => s.state === 'closed',
    );
    expect(wrong).toMatchObject({ version: 1, result: 'mismatch', totals: { orders: 1 } });
    expect(wrong.recipients[0]!.check.differences).toMatchObject([{ kind: 'more', amount: '0.25' }]);
    await world.goOn();
    const right = await until(
      'the new version',
      () => leader.statement(desk.id, query),
      (s) => s.version === 2,
    );
    expect(right).toMatchObject({ state: 'closed', result: 'matched', totals: { orders: 2, earned: '0.5' } });
    expect(right.recipients[0]!.check).toMatchObject({ difference: '0', differences: [] });
    expect(right.versions.map((v) => [v.version, v.result])).toEqual([
      [1, 'mismatch'],
      [2, 'matched'],
    ]);
    expect(await leader.statement(desk.id, `${query}&version=1`)).toMatchObject({ version: 1, result: 'mismatch', totals: wrong.totals });

    // The leader reads the new sum and that something came late. Which trade it was, whose and when, stands in no version.
    const [before, after] = [await leader.statementAsLeader(desk.id, `${query}&version=1`), await leader.statementAsLeader(desk.id, query)];
    expect([before.earned, before.words.includes('rounded sums'), after.earned]).toEqual(['0.25', true, '0.5']);
    expect(after.words).toMatch(/^Version 2: something turned up at Hyperliquid after this had closed/);
    for (const name of [hidden.id, hidden.cloid, other.address.slice(2, 12), right.fills[1]!.tradeId])
      expect(JSON.stringify([before, after])).not.toContain(name);
    // The day's two ends and `closedAt` are full hours by right, and so can be the trade's own second. They are checked by themselves, and that second is looked for in all the rest.
    const [from, to] = [midnight, midnight + DAY].map((ms) => new Date(ms).toISOString());
    for (const { versions, ...said } of [before, after]) {
      expect(said).toMatchObject({ from, to, period: `${from}/${to}` });
      for (const { closedAt } of versions) expect(closedAt).toMatch(/T\d\d:00:00\.000Z$/);
      const rest = { ...said, from: '', to: '', period: '', versions: versions.map((v) => ({ ...v, closedAt: '' })) };
      expect(JSON.stringify(rest)).not.toContain(right.fills[1]!.at.slice(11, 19));
    }
    expect((await leader.desk(desk.id)).earned).toMatchObject({ total: '0.5', closedDays: 1 });
  });
});

it('6. other income can cover a missing payment exactly: the sum is right, and next to it stands that others pay this address too', async () => {
  world = await World.open();
  const leader = await world.person('0');
  await addRewards(leader.address, '10');
  const desk = await leader.createDesk('Used address', [{ address: leader.address, share: 50_000 }]);
  const member = await world.member(desk);
  await world.set({ underpayPercent: 100 });
  await member.trade('unpaid');
  await addRewards(leader.address, '0.25');
  const s = await until(
    'the reading',
    () => leader.statement(desk.id),
    (x) => x.recipients[0]!.check.creditedByVenue === '0.25' && x.recipients[0]!.check.earned === '0.25',
  );
  expect(s.recipients[0]!.check).toMatchObject({ result: 'adds_up', earned: '0.25', difference: '0', othersPaid: true });
  // What that proves is only said when the day is closed: see `proof.test.ts`.
  expect(s.recipients[0]!.check.reason).toBe(SO_FAR);
});

describe('7. a changed split needs the member’s yes', () => {
  it('no order carries it before that; the refusal shows old and new; no new signature while the maximum stays', async () => {
    world = await World.open();
    const leader = await world.person('0');
    const desk = await leader.createDesk('Night desk', [{ address: leader.address, share: 20_000 }]);
    const member = await world.member(desk);
    const other = addressOf(newWallet());
    await world.give(other, '0');
    await leader.newSplit(desk.id, [{ address: other, share: 80_000 }]);

    const refusal = (await member.prepare('k').catch((e: unknown) => e)) as ApiError;
    expect(refusal.code).toBe('split.not_accepted');
    const { accepted, current } = refusal.details as Record<'accepted' | 'current', { version: number; terms: Terms }>;
    expect([accepted.version, accepted.terms.recipients[0]!.address]).toEqual([1, leader.address]);
    expect([current.version, current.terms.recipients[0]!.address]).toEqual([2, other]);
    const me = await member.get<{ memberOf: { splitVersion: number }; termsToAccept: { version: number } }>('/v1/me');
    expect([me.memberOf.splitVersion, me.termsToAccept.version]).toEqual([1, 2]);
    expect((await world.venueState()).orderMessages).toBe(0);

    await expect(member.acceptSplit(desk.id, 1)).rejects.toEqual(refusedWith('invite.terms_changed'));
    expect(await member.acceptSplit(desk.id, 2)).toMatchObject({ splitVersion: 2, approval: null });
    expect(await member.trade('k')).toMatchObject({ splitVersion: 2, paid: [{ address: other, amount: '0.4' }, { amount: '0.1' }] });
  });

  it('a higher fee does need a new signature', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    world.settings.PARTNER_DESK_APP_FEE_TENTHS_BP = '60';
    await world.restart();
    await leader.newSplit(desk.id, [{ address: leader.address, share: 50_000 }]);
    const { approval } = await member.acceptSplit(desk.id, 2);
    expect(approval!.maximumFeePercent).toBe('0.06%');
    await expect(member.prepare('k')).rejects.toEqual(refusedWith('approval.too_low'));
    expect((await member.approve(desk.id, approval!)).state).toBe('confirmed');
    expect((await member.trade('k')).appFee).toBe('0.6');
  });
});

describe('the address that receives the fee has changed', () => {
  /** A member who signed for the old address, in a desk whose newest terms name another one. */
  async function moved() {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const [old, next] = [world.builder, addressOf(newWallet())];
    await world.give(next, '1000');
    world.settings.PARTNER_DESK_BUILDER_ADDRESS = next;
    await world.restart();
    await leader.newSplit(desk.id, [{ address: leader.address, share: 50_000 }]);
    const held = async () =>
      Promise.all(
        [old, next].map((builder) =>
          call<number>(world.venueUrl, 'POST', '/info', { type: 'maxBuilderFee', user: member.address, builder }),
        ),
      );
    const end = async () => {
      const { approval } = await member.leave(desk.id);
      expect((await member.approve(desk.id, approval!)).state).toBe('confirmed');
      return approval!.builder;
    };
    return { desk, member, old, next, held, end };
  }

  it('whoever leaves without a yes to it ends the permission they gave, not one they never gave', async () => {
    const { held, end, old } = await moved();
    expect(await held()).toEqual([50, 0]);
    expect(await end()).toBe(old);
    expect(await held()).toEqual([0, 0]);
  });

  it('the same after a yes that they never signed', async () => {
    const { desk, member, held, end, old } = await moved();
    expect((await member.acceptSplit(desk.id, 2)).approval).not.toBeNull();
    expect(await end()).toBe(old);
    expect(await held()).toEqual([0, 0]);
  });

  /** The same member after they signed for the new address too, so that both hold one. */
  async function both() {
    const all = await moved();
    const { approval } = await all.member.acceptSplit(all.desk.id, 2);
    expect((await all.member.approve(all.desk.id, approval!)).state).toBe('confirmed');
    expect(await all.held()).toEqual([50, 50]);
    const waits = async () => (await all.member.get<{ approvalStillToSign: ApprovalRequest | null }>('/v1/me')).approvalStillToSign;
    return { ...all, waits };
  }

  it('after a signed yes both hold one: the newer ends first, and asking again ends the older', async () => {
    const { held, end, old, next } = await both();
    expect([await end(), await end()]).toEqual([next, old]);
    expect(await held()).toEqual([0, 0]);
  });

  it('the end of the older one waits for a signature by itself, until it is done', async () => {
    const { desk, member, held, end, old, waits } = await both();
    await end();
    expect(await waits()).toMatchObject({ kind: 'withdraw', builder: old, deskId: desk.id, maximumFeePercent: '0%' });
    // The page asks for a fresh one when somebody presses its button.
    expect(await end()).toBe(old);
    expect(await waits()).toBeNull();
    expect(await held()).toEqual([0, 0]);
    expect((await member.get<{ memberOf: unknown }>('/v1/me')).memberOf).toBeNull();
  });

  it('it can be signed as it waits', async () => {
    const { desk, member, held, end, waits } = await both();
    await end();
    expect((await member.approve(desk.id, (await waits())!)).state).toBe('confirmed');
    expect(await held()).toEqual([0, 0]);
    expect(await waits()).toBeNull();
  });

  it('whoever joins again first signs for the new address alone, and ends both when they leave', async () => {
    const { desk, member, held, end, old, next, waits } = await both();
    await end();
    const { approval } = await member.join(desk.id, desk.inviteCode);
    expect(await waits()).toMatchObject({ kind: 'approve', builder: next });
    expect((await member.approve(desk.id, approval!)).state).toBe('confirmed');
    expect(await waits()).toBeNull();
    expect([await end(), await end()]).toEqual([next, old]);
    expect(await held()).toEqual([0, 0]);
  });
});

describe('8. nobody holds up anybody else', () => {
  it('a desk whose total cannot be read does not stop another desk from closing', async () => {
    world = await World.open();
    const first = await world.desk();
    const second = await world.desk();
    await first.member.trade('a');
    await second.member.trade('b');
    await Promise.all([checked(first.leader, first.desk.id), checked(second.leader, second.desk.id)]);
    const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 65_000), failing: [`referral ${first.leader.address}`] });
    // Both are only started here, or by the service itself a moment before; it has to finish them on its own, the failing one first.
    for (const d of [first, second])
      await world.sql`
        INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state, started_at)
        VALUES (${d.desk.id}, ${`${new Date(midnight).toISOString()}/${new Date(midnight + DAY).toISOString()}`}, ${midnight}, ${midnight + DAY}, 'closing',
                now() - make_interval(secs => ${d === first ? 10 : 5}))
        ON CONFLICT (desk_id, period, version) DO UPDATE SET started_at = EXCLUDED.started_at WHERE statements.state = 'closing'`;
    const state = async (id: string) =>
      (await world.sql`SELECT state FROM partner_desk.statements WHERE desk_id = ${id}`)[0]!.state as string;
    await until(
      'the healthy desk',
      () => state(second.desk.id),
      (s) => s === 'closed',
    );
    expect(await state(first.desk.id)).toBe('closing');
    await world.set({ failing: [] });
    await until(
      'the other one',
      () => state(first.desk.id),
      (s) => s === 'closed',
    );
  });

  it('one member cannot prepare without end, and asking again and again does not ask the venue again and again', async () => {
    world = await World.open({ MAX_PREPARED_ORDERS: '5', ORDER_READ_GAP_MS: '2000', SYNC_EVERY_MS: '600000' });
    const { member } = await world.desk();
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await member.prepare(`p${i}`));
    await expect(member.prepare('one-more')).rejects.toEqual(refusedWith('order.too_many_prepared'));
    const before = (await world.venueState()).requests.length;
    for (let i = 0; i < 20; i++) await member.order(made[0]!.order.id);
    expect((await world.venueState()).requests.length - before).toBeLessThan(25);
  });

  it('one account that asks for more than there is gets refused, and another one still trades', async () => {
    world = await World.open({
      VENUE_WEIGHT_PER_MINUTE: '1100',
      MAX_PREPARED_ORDERS: '5',
      STATEMENT_READ_GAP_MS: '0',
      // As often as a real service: the fast settings of these tests would use up the shared room by themselves.
      SYNC_EVERY_MS: '5000',
      TOTAL_READ_EVERY_MS: '60000',
    });
    const { desk, member } = await world.desk();
    const other = await world.member(desk);
    await other.trade('there');
    // Its own share, or what all who do not trade have together: whichever ends first. They are the same size.
    const REFUSED = ['account.too_many_requests', 'venue.unavailable'];
    const greedy: string[] = [];
    for (let i = 0; i < 40 && !greedy.some((code) => REFUSED.includes(code)); i++)
      greedy.push(
        // Each one asks Hyperliquid about its payee.
        await member.createDesk(`Desk ${i}`, [{ address: member.address, share: 1 }]).then(
          () => 'ok',
          (e: ApiError) => e.code,
        ),
      );
    expect(greedy[0]).toBe('ok');
    expect(REFUSED).toContain(greedy.at(-1));
    expect((await other.trade('mine')).state).toBe('filled');
  });

  it('429 is obeyed: nothing at all is asked until Retry-After has passed', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ tooManyFor: 1, retryAfter: 3 });
    await member.prepare('k').catch(() => undefined);
    await until(
      'the 429',
      () => world.venueState(),
      (v) => v.requests.length > 0,
    );
    const heldFrom = (await world.venueState()).requests.at(-1)!.at;
    await expect(member.prepare('k2')).rejects.toEqual(refusedWith('venue.unavailable'));
    const after = async () => (await world.venueState()).requests.filter((r) => r.at > heldFrom + 100);
    expect((await throughout(1_500, after)).flat()).toEqual([]);
    await until('the exchange to be asked again', after, (asked) => asked.length > 0);
    expect((await member.trade('k')).state).toBe('filled');
  });
});

describe('venue_reached says whether the statement is up to date', () => {
  const failing = (...people: Person[]) => world.set({ failing: people.map((p) => `referral ${p.address}`) });

  it('an open statement: false with the warning while the venue cannot be asked, true again after', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('a');
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', venue_reached: true, warnings: [] });
    await failing(leader);
    const reached = (yes: boolean) =>
      until(
        `venue_reached ${yes}`,
        () => leader.statement(desk.id),
        (s) => s.venue_reached === yes,
      );
    expect(await reached(false)).toMatchObject({ state: 'open', warnings: [expect.stringContaining('could not be asked')] });
    await failing();
    expect((await reached(true)).warnings).toEqual([]);
  });

  it('a closed statement keeps what was true when it was closed', async () => {
    // The service looks for days to close once a minute here, so the one below closes during the outage, when its leader asks.
    world = await World.open({ TOTAL_READ_EVERY_MS: '60000' });
    const [known, unknown] = [await world.desk(), await world.desk()];
    await Promise.all([known.member.trade('a'), unknown.member.trade('b')]);
    await Promise.all([checked(known.leader, known.desk.id), checked(unknown.leader, unknown.desk.id)]);
    const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const [today, tomorrow] = [0, 1].map((n) => new Date(midnight + n * DAY).toISOString().slice(0, 10));
    const day = `?from=${today}&to=${tomorrow}`;
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 65_000) });
    // Everything the day needs is read here, before the venue goes away.
    await until(
      'a reading after the day',
      () => known.leader.statement(known.desk.id),
      (s) => Date.parse(s.recipients[0]!.check.to ?? '') > midnight + DAY,
    );
    await failing(known.leader, unknown.leader);
    await until(
      'the outage to be noticed',
      () => known.leader.statement(known.desk.id),
      (s) => !s.venue_reached,
    );
    const closed = await known.leader.statement(known.desk.id, day);
    expect(closed).toMatchObject({ state: 'closed', result: 'matched', venue_reached: false });
    // The other desk's day is not known in full, so it stays open and says so.
    expect(await unknown.leader.statement(unknown.desk.id, day)).toMatchObject({ state: 'open', venue_reached: false });
    await failing();
    expect(
      await until(
        'closing',
        () => unknown.leader.statement(unknown.desk.id, day),
        (s) => s.state === 'closed',
      ),
    ).toMatchObject({ result: 'matched', venue_reached: true });
    expect(await known.leader.statement(known.desk.id, day)).toEqual(closed);
  });
});

describe('9 to 11', () => {
  it('9. a lower maximum the venue never took is not "confirmed", and the member is told what Hyperliquid holds', async () => {
    world = await World.open(HIGH_FEE);
    const { desk, member, leader } = await world.desk();
    await member.leave(desk.id);
    world.settings.PARTNER_DESK_APP_FEE_TENTHS_BP = '50';
    await world.restart();
    const cheaper: DeskView = await leader.createDesk('Cheaper', [{ address: leader.address, share: 50_000 }]);
    const { approval } = await member.join(cheaper.id, cheaper.inviteCode);
    await world.set({ loseApprovals: true });
    const lost = await member.approve(cheaper.id, approval!);
    expect(lost).toMatchObject({
      state: 'unknown',
      heldMaximumFeePercent: '0.1%',
      detail: expect.stringContaining('still holds a maximum of 0.1%'),
    });
    await world.set({ loseApprovals: false });
    expect(await member.approve(cheaper.id, approval!)).toMatchObject({ state: 'confirmed', heldMaximumFeePercent: '0.05%' });
  });

  it('10. an order sent without the agreed fee is shown as that, and the statement is not "matched"', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('honest');
    const p = await member.prepare('stripped');
    const { actionHash, l1TypedData } = await import('@intafaced/venue-hyperliquid');
    const { builder: _builder, ...action } = JSON.parse(p.actionJson) as Record<string, never>;
    const typed = l1TypedData(actionHash(action, null, BigInt(p.nonce), BigInt(p.expiresAfter)));
    const body = {
      action,
      nonce: Number(p.nonce),
      signature: splitSignature(await signTyped(member.agent, typed)),
      vaultAddress: null,
      expiresAfter: Number(p.expiresAfter),
    };
    await call(world.venueUrl, 'POST', '/exchange', body);
    const order = await until(
      'its fill',
      () => member.order(p.order.id),
      (o) => o.fills.length === 1,
    );
    expect(order).toMatchObject({ appFee: '0', feeAsAgreed: false });
    const s = await until(
      'the reading',
      () => leader.statement(desk.id),
      (x) => x.recipients[0]!.check.result !== 'pending' && x.ordersWithFillsToCome === 0,
    );
    expect(s).toMatchObject({
      result: 'fee_missing',
      ordersWithoutAgreedFee: [{ account: member.address, orderId: p.order.id, volume: '1000', agreedFee: '0.5', chargedFee: '0' }],
    });
    expect(s.recipients[0]!.check.result).toBe('adds_up');
  });

  it('11. only test networks are signed for, and only days in the life of the desk are kept', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    for (const walletChainId of [1, 42_161, 999_999]) {
      await expect(member.post(`/v1/desks/${desk.id}/members/me/leave`, { walletChainId })).rejects.toEqual(
        refusedWith('wallet.not_a_test_network'),
      );
      await expect(
        member.post(`/v1/desks/${desk.id}/members`, { inviteCode: desk.inviteCode, splitVersion: 1, walletChainId }),
      ).rejects.toEqual(refusedWith('wallet.not_a_test_network'));
    }
    for (const q of [
      '?from=0000-01-01&to=0000-01-02',
      '?from=-010000-01-01T00:00:00Z&to=-009999-01-01T00:00:00Z',
      '?from=2020-01-01&to=2020-01-02',
      '?from=2026-02-30',
    ])
      await expect(leader.statement(desk.id, q)).rejects.toEqual(refusedWith('statement.period_invalid'));
    // A period of odd length is worked out when asked, and kept nowhere.
    await world.set({ clockOffsetMs: 5 * DAY });
    const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
    expect((await leader.statement(desk.id, `?from=${day(0)}&to=${day(3)}`)).state).toBe('open');
    expect(await world.sql`SELECT 1 FROM partner_desk.statements`).toHaveLength(0);
  });
});

it('12. signing out ends the session at the server too', async () => {
  world = await World.open();
  const person = await world.person('0');
  await person.get('/v1/me');
  await person.post('/v1/session/end', {});
  await expect(person.get('/v1/me')).rejects.toEqual(refusedWith('session.required'));
});
