/**
 * "Not placed" is what people act on: they place the order again. All servers of the venue can stand still for longer than we allow for,
 * and then every list agrees that the order is not there. But next to the positions the venue names its own time.
 * Every test marked with a number failed before the repairs, but for the six minutes: by then the second look is not due yet.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { OrderView } from '@intafaced/partner-desk-contract';
import { call, Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const ORDER = { side: 'buy', size: '0.02', limitPrice: '50000' } as const;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
/** Everything that says something about an account. Only the clock goes on. */
const ALL = [...LISTS, 'clearinghouseState', 'webData2', 'referral'];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const placed = async () => (await world.venueState()).orders.length;

/** The member's order, asked again and again for so long. */
async function watch(member: Person, id: string, ms: number): Promise<OrderView[]> {
  const seen: OrderView[] = [];
  for (const end = Date.now() + ms; Date.now() < end; await pause(150)) seen.push(await member.order(id));
  return seen;
}
const wouldPlaceAgain = (seen: readonly OrderView[]) => seen.filter((o) => o.mayRetryWithNewKey || o.state === 'not_placed');
/** Signed and sent, and the answer never comes back. `filled`: the venue has it all the same. */
async function lost(member: Person, filled: boolean, key = 'lost'): Promise<OrderView> {
  const p = await member.prepare(key, ORDER);
  await world.set(filled ? { answer: 'dropped', answerFor: 1 } : { answer: 'lost_before_handling', answerFor: 1_000_000 });
  return member.submit(p.order.id, await member.sign(p));
}

describe('every server stands still from just before the order on, and the answer is lost', () => {
  it.each([6, 8, 20])('1. for %i minutes, with the real allowance: never "not placed", and then it is found', async (minutes) => {
    world = await World.open({ VENUE_LAG_MS: String(5 * MINUTE) });
    const { member } = await world.desk();
    await world.set({ old: { types: ALL, standsAt: Date.now() - 1 } });
    const order = await lost(member, true);
    const seen: OrderView[] = [];
    // Up to two minutes of it are already gone when its time to be placed is over.
    for (let m = 2; m <= minutes; m += m < 8 ? 1 : 3) {
      await world.set({ clockOffsetMs: m * MINUTE });
      seen.push(...(await watch(member, order.id, 1_200)));
    }
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)).toMatchObject({ state: 'unconfirmed', inDoubt: true });
    await world.set({ old: null });
    expect(
      await until(
        'the order',
        () => member.order(order.id),
        (o) => o.state === 'filled',
      ),
    ).toMatchObject({ inDoubt: false });
    expect(await placed()).toBe(1);
  });

  it('2. and the clock of the venue stands still with them: our own goes on, and it is still never "not placed"', async () => {
    world = await World.open({ ORDER_TTL_MS: '5000' });
    const { member } = await world.desk();
    await world.set({ servers: [{ standsAt: Date.now() }] });
    const order = await lost(member, true);
    // Deadline, margin and two looks take about twelve seconds.
    const seen = await watch(member, order.id, 25_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    await world.set({ servers: [] });
    await until(
      'the order',
      () => member.order(order.id),
      (o) => o.state === 'filled',
    );
    expect(await placed()).toBe(1);
  });

  it('3. an order that never arrived: nothing is said while they stand still, and "not placed" when they go on', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ old: { types: ALL, standsAt: Date.now() - 1 } });
    const order = await lost(member, false);
    await world.set({ clockOffsetMs: 2 * MINUTE });
    expect(wouldPlaceAgain(await watch(member, order.id, 9_000))).toEqual([]);
    await world.set({ old: null });
    await until(
      'certainty',
      () => member.order(order.id),
      (o) => o.state === 'not_placed' && o.mayRetryWithNewKey,
    );
    expect(await placed()).toBe(0);
  });
});

describe('one server stands still, the others do not', () => {
  it('an order that filled: never "not placed", and found while that server still stands', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ servers: [0, { standsAt: Date.now() }] });
    const order = await lost(member, true);
    await world.set({ clockOffsetMs: 20 * MINUTE });
    const seen = await watch(member, order.id, 9_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)!.state).toBe('filled');
  });

  it('an order that filled, and every list comes from the one that stands: the positions of the others speak against it', async () => {
    world = await World.open();
    const { member } = await world.desk();
    await world.set({ old: { types: LISTS, standsAt: Date.now() - 1 }, servers: [0, { standsAt: Date.now() }] });
    const order = await lost(member, true);
    await world.set({ clockOffsetMs: 20 * MINUTE });
    const seen = await watch(member, order.id, 15_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)!.contradiction).toMatch(/your position there does not fit without it/);
    await world.set({ old: null, servers: [] });
    await until(
      'the order',
      () => member.order(order.id),
      (o) => o.state === 'filled',
    );
  });

  it.each([
    [
      'bought and sold by hand within the minute before',
      [
        ['buy', '0.02'],
        ['sell', '0.02'],
      ],
    ],
    [
      'the same three times',
      [
        ['buy', '0.02'],
        ['sell', '0.02'],
        ['buy', '0.02'],
        ['sell', '0.02'],
        ['buy', '0.02'],
        ['sell', '0.02'],
      ],
    ],
  ] as const)('11. an order that filled after the member had %s, and every list stands still: never "not placed"', async (_what, hands) => {
    world = await World.open();
    const { member } = await world.desk();
    for (const [side, size] of hands) await member.byHand(world.venueUrl, await world.venueTime(), side, size);
    const p = await member.prepare('k', ORDER);
    await world.set({ old: { types: LISTS, standsAt: await world.venueTime() }, answer: 'dropped', answerFor: 1 });
    await pause(5);
    const order = await member.submit(p.order.id, await member.sign(p));
    await world.set({ clockOffsetMs: 2 * MINUTE });
    const seen = await watch(member, order.id, 15_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)!.contradiction).toMatch(/your position there does not fit without it/);
    await world.set({ old: null });
    await until(
      'the order',
      () => member.order(order.id),
      (o) => o.state === 'filled',
    );
  });

  it('12. an order that never arrived, right after a trade by hand in 16 pieces: it is certain as soon as for anybody else', async () => {
    world = await World.open({ ORDER_TTL_MS: '5000' });
    const { member } = await world.desk();
    await world.set({ pieces: 16 });
    await member.byHand(world.venueUrl, await world.venueTime(), 'buy', '0.02');
    await world.set({ pieces: 1 });
    const order = await lost(member, false);
    const seen: OrderView[] = [];
    await until(
      'certainty',
      async () => {
        seen.push(await member.order(order.id));
        return seen.at(-1)!;
      },
      (o) => o.state === 'not_placed',
    );
    expect(seen.map((o) => o.contradiction).filter((c) => c !== null)).toEqual([]);
  });

  /** Bought long enough ago that the trade is not read again, and what a server says that stands still from before it. */
  async function boughtBefore() {
    world = await World.open();
    const { member } = await world.desk();
    const old = { old: { types: ['clearinghouseState'], standsAt: Date.now() } };
    const one = await member.trade('one');
    await until(
      'the trade',
      () => member.order(one.id),
      (o) => o.fills.length > 0,
    );
    await world.set({ clockOffsetMs: 60 * MINUTE });
    return { member, old };
  }
  const isGone = async (member: Person, id: string) => {
    await world.set({ clockOffsetMs: 62 * MINUTE });
    await until(
      'certainty',
      () => member.order(id),
      (o) => o.state === 'not_placed',
    );
    expect(await placed()).toBe(1);
  };

  it('4. while an order that never arrived is searched for, it names a position from long before: that is no sign of the order', async () => {
    const { member, old } = await boughtBefore();
    const order = await lost(member, false);
    await world.set(old);
    await watch(member, order.id, 2_000);
    await world.set({ old: null });
    await isGone(member, order.id);
  });

  it('5. what the account holds just before an order is not known: nothing is sent, and the same order goes out as soon as it is', async () => {
    const { member, old } = await boughtBefore();
    const p = await member.prepare('waits', ORDER);
    const signature = await member.sign(p);
    const refused = {
      code: 'venue.unavailable',
      message: expect.stringMatching(/You can also trade on Hyperliquid's own page\. Nothing was sent\.$/),
    };
    // An answer from long ago, and none at all.
    await world.set(old);
    await expect(member.submit(p.order.id, signature)).rejects.toMatchObject(refused);
    await world.set({ old: null, failing: [`clearinghouseState ${member.address}`] });
    await expect(member.submit(p.order.id, signature)).rejects.toMatchObject(refused);
    expect(await placed()).toBe(1);
    await world.set({ failing: [] });
    expect((await member.submit(p.order.id, signature)).state).toBe('filled');
    const [row] =
      await world.sql`SELECT count(*)::int AS n FROM partner_desk.order_intents WHERE signed_body IS NOT NULL AND position_before IS NULL`;
    expect(row!.n).toBe(0);
  });
});

describe('two orders of one account, the lists stand still, and the second one undoes what the first one did', () => {
  /** The answer to the first is lost, the second is answered. `unseen`: what the account held before the second is still the old position. */
  async function undone(unseen: boolean) {
    world = await World.open();
    const { member } = await world.desk();
    const standsAt = (await world.venueTime()) - 1;
    const p = await member.prepare('second', { ...ORDER, side: 'sell', limitPrice: '40000' });
    const signature = await member.sign(p);
    await world.set({ old: { types: unseen ? ALL : LISTS, standsAt } });
    const one = await member.prepare('first', ORDER);
    const signed = await member.sign(one);
    // Nothing is read about the account while the first one waits for its answer, but for what the second one needs.
    await world.set({ answer: 'dropped_late', answerFor: 1 });
    const waiting = member.submit(one.order.id, signed);
    await until('the first at the venue', placed, (n) => n === 1);
    expect(await member.submit(p.order.id, signature)).toMatchObject({ state: 'filled' });
    const first = await waiting;
    await world.set({ old: { types: LISTS, standsAt }, clockOffsetMs: 2 * MINUTE });
    const seen = await watch(member, first.id, 15_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    await world.set({ old: null });
    await until(
      'the first order',
      () => member.order(first.id),
      (o) => o.state === 'filled',
    );
    expect(await placed()).toBe(2);
    return seen.at(-1)!;
  }
  it('13. the position that was read for the second one shows the first one', async () => {
    expect((await undone(false)).contradiction).toMatch(/your position there does not fit without it/);
  });
  it('14. no position shows it, but the second one traded and no list shows that either: the lists are behind and prove nothing', async () => {
    expect(await undone(true)).toMatchObject({ state: 'unconfirmed', inDoubt: true, contradiction: null });
  });
});

describe('closing and ending the fee are always possible', () => {
  it.each([
    ['only names one from long ago', () => ({ old: { types: ['clearinghouseState'], standsAt: Date.now() - MINUTE } })],
    ['does not answer', (member: Person) => ({ failing: [`clearinghouseState ${member.address}`] })],
  ])('16. the exchange %s when asked what the account holds: closing goes out, everybody else waits', async (_what, trouble) => {
    world = await World.open();
    const { member } = await world.desk();
    expect((await member.trade('one')).state).toBe('filled');
    await world.set(trouble(member));
    await expect(member.trade('more')).rejects.toMatchObject({
      message: expect.stringContaining("You can also trade on Hyperliquid's own page."),
    });
    expect((await member.trade('close', { side: 'sell', size: '0.02', limitPrice: '40000', reduceOnly: true })).state).toBe('filled');
    expect(await placed()).toBe(2);
  });
  it('17. such an order whose answer is lost is never "not placed", also when it never arrived', async () => {
    world = await World.open({ ORDER_TTL_MS: '8000' });
    const { member } = await world.desk();
    expect((await member.trade('one')).state).toBe('filled');
    await world.set({
      old: { types: ['clearinghouseState'], standsAt: Date.now() - MINUTE },
      answer: 'lost_before_handling',
      answerFor: 1_000_000,
    });
    const close = await member.trade('close', { side: 'sell', size: '0.02', limitPrice: '40000', reduceOnly: true });
    await world.set({ old: null, clockOffsetMs: 2 * MINUTE });
    const seen = await watch(member, close.id, 15_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)!.contradiction).toMatch(/do not rule it out either/);
  });
  it('18. at the smallest share, and what the exchange says is old: ending the fee is sent, and what it holds is said', async () => {
    world = await World.open({ VENUE_WEIGHT_PER_MINUTE: '600' });
    const { desk, member } = await world.desk();
    await world.set({ old: { types: ['maxBuilderFee'], standsAt: Date.now() } });
    const { approval } = await member.leave(desk.id);
    expect(await member.approve(desk.id, approval!)).toMatchObject({ state: 'unknown', heldMaximumFeePercent: '0.05%' });
    // Sent, and the question after it would not fit into this minute any more: it is not sent again, and that is said.
    await world.set({ old: null });
    await expect(member.approve(desk.id, approval!)).rejects.toMatchObject({ message: expect.stringMatching(/Try again in \d+ seconds/) });
  });
});

describe('the API wallet that signed is approved for another account of the same person by now', () => {
  it('15. the order arrived there: it is not in the account that is looked at, and it is never "not placed"', async () => {
    world = await World.open({ ORDER_TTL_MS: '8000' });
    const { member, desk } = await world.desk();
    expect((await member.trade('one')).state).toBe('filled');
    const other = new Person(member.base, (await world.person()).wallet, member.agent);
    await other.signIn();
    await other.approveAgent(world.venueUrl);
    await other.joinAndApprove(desk);
    const order = await lost(member, true);
    await world.set({ clockOffsetMs: 2 * MINUTE });
    // It is where the wallet belongs now, and nowhere else.
    expect(await placed()).toBe(2);
    const seen = await watch(member, order.id, 20_000);
    expect(wouldPlaceAgain(seen)).toEqual([]);
    expect(seen.at(-1)).toMatchObject({ state: 'unconfirmed', inDoubt: true });
    expect(seen.at(-1)!.contradiction).toMatch(/trading key that signed this order belongs to another account at Hyperliquid now/);
  });
  it('and when it is still the same account, an order that never arrived is "not placed"', async () => {
    world = await World.open({ ORDER_TTL_MS: '8000' });
    const { member } = await world.desk();
    const order = await lost(member, false);
    await world.set({ clockOffsetMs: 2 * MINUTE });
    await until(
      'certainty',
      () => member.order(order.id),
      (o) => o.state === 'not_placed',
    );
  });
});

describe('an order in doubt does not use up the requests of everybody', () => {
  /** How often the long answers were asked for while the page asks about the order again and again. */
  async function longOnes(member: Person, id: string): Promise<Record<string, number>> {
    const from = Date.now();
    await watch(member, id, 20_000);
    const state = (await world.venueState()) as unknown as { requests: { type: string; at: number }[] };
    const count = (type: string) => state.requests.filter((r) => r.type === type && r.at >= from).length;
    return { webData2: count('webData2'), historicalOrders: count('historicalOrders'), frontendOpenOrders: count('frontendOpenOrders') };
  }

  it('6. what speaks against it is known: it is looked at again after a while, and not with every question', async () => {
    // Again after a fifth of it: twelve seconds.
    world = await World.open({ VENUE_LAG_MS: String(MINUTE) });
    const { member } = await world.desk();
    await world.set({ blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders'], fillsShownAfterMs: 60 * MINUTE });
    const order = await lost(member, true);
    await world.set({ clockOffsetMs: 2 * MINUTE });
    await until(
      'the first look',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE contradiction = 'position'`,
      (rows) => rows.length === 1,
    );
    const asked = await longOnes(member, order.id);
    expect(asked.webData2).toBeGreaterThan(0);
    for (const [type, n] of Object.entries(asked)) expect(n, type).toBeLessThanOrEqual(3);
  });

  it('7. all servers stand still: the two long lists are asked for every now and then, and not with every question', async () => {
    // Every now and then is twelve seconds here.
    world = await World.open({ VENUE_LAG_MS: String(MINUTE) });
    const { member } = await world.desk();
    await world.set({ old: { types: ALL, standsAt: Date.now() - 1 } });
    const order = await lost(member, true);
    await world.set({ clockOffsetMs: 2 * MINUTE });
    const asked = await longOnes(member, order.id);
    expect(asked.webData2).toBeGreaterThan(0);
    expect(asked.historicalOrders).toBeLessThanOrEqual(3);
    expect(asked.frontendOpenOrders).toBeLessThanOrEqual(3);
  });

  it('8. an account with long lists: they are read by the two looks and not in between, also when money comes that no trade explains', async () => {
    world = await World.open({ VENUE_LAG_MS: '20000' });
    const { leader, desk, member } = await world.desk();
    await world.set({ oldRows: 2_000, busyElsewhere: { users: [member.address], trades: 2_000, from: Date.now() - 3_000 } });
    const order = await lost(member, false);
    // One reading before anybody knows how long the list is.
    await pause(2_000);
    const from = Date.now();
    await world.set({ clockOffsetMs: 2 * MINUTE });
    await world.addRewards(leader.address, '1');
    await until(
      'certainty',
      async () => {
        await leader.statement(desk.id);
        return member.order(order.id);
      },
      (o) => o.state === 'not_placed',
    );
    const long = (await world.venueState()).requests.filter((r) => r.user === member.address && r.at >= from && r.points >= 100);
    expect(long.map((r) => r.type)).toEqual(['userFillsByTime', 'historicalOrders', 'userFillsByTime', 'historicalOrders']);
    // The first look counts from its end: from its last question on, at the earliest.
    const [row] = await world.sql<{ ended: string; began: string }[]>`
      SELECT absent_since_ms AS ended, absent_ms AS began FROM partner_desk.order_intents WHERE id = ${order.id}`;
    const last = (await world.venueState()).requests.filter((r) => r.user === member.address && r.type === 'frontendOpenOrders')[0]!.at;
    expect(Number(row!.ended)).toBeGreaterThanOrEqual(last + 2 * MINUTE);
    expect(Number(row!.began) - Number(row!.ended)).toBeGreaterThanOrEqual(20_000);
  });
});

describe('the lists stay behind, and only the overall view names the order', () => {
  /** An order that waits in the book. Its answer is lost, and no list ever shows it: they stand still from before it. */
  async function waits(settings: Record<string, string> = {}) {
    world = await World.open(settings);
    const { leader, desk, member } = await world.desk();
    const p = await member.prepare('waits', { ...ORDER, tif: 'Gtc', limitPrice: '49000' });
    await world.set({ old: { types: LISTS, standsAt: Date.now() - 1 }, blind: ['frontendOpenOrders'], answer: 'dropped', answerFor: 1 });
    const order = await member.submit(p.order.id, await member.sign(p));
    await world.set({ clockOffsetMs: 2 * MINUTE });
    return { leader, desk, member, order };
  }
  /** From now on the overall view shows open orders. The list of them has a server of its own, and that one still stands. */
  const viewShows = () => world.set({ blind: [] });
  const oid = async () => (await world.venueState()).orders[0]!.oid;

  it('9. one look without a trace, then the view names it, then it is cancelled: never "not placed", also after a restart', async () => {
    const { member, order } = await waits({ VENUE_LAG_MS: '8000' });
    await until(
      'the first look without a trace',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE absent_since_ms IS NOT NULL`,
      (rows) => rows.length === 1,
    );
    await viewShows();
    await until(
      'the order taken in',
      () => member.order(order.id),
      (o) => o.state === 'open' && o.venueOrderId !== null,
    );
    await call(world.venueUrl, 'POST', '/_fake/cancel', { oid: await oid() });
    const seen = await watch(member, order.id, 4_000);
    await world.restart();
    // Longer than two looks.
    seen.push(...(await watch(member, order.id, 25_000)));
    expect(wouldPlaceAgain(seen)).toEqual([]);
    await world.set({ old: null });
    await until(
      'its end',
      () => member.order(order.id),
      (o) => o.state === 'canceled' && !o.inDoubt,
    );
    expect(await placed()).toBe(1);
  });

  it('10. it was called "not placed" already, and the last search finds it in the view: it is taken back at once, and the member is told', async () => {
    const { member, order } = await waits();
    await until(
      'giving up',
      () => member.order(order.id),
      (o) => o.state === 'not_placed',
    );
    await viewShows();
    const back = await until(
      'taking it back',
      () => member.order(order.id),
      (o) => o.state === 'open',
    );
    expect(back).toMatchObject({
      mayRetryWithNewKey: false,
      notice: expect.stringContaining('We first said this order was not placed. That was wrong'),
    });
    expect(wouldPlaceAgain(await watch(member, order.id, 6_000))).toEqual([]);
  });
});
