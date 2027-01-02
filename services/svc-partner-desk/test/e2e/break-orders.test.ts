/** The first four of the faults in break.test.ts: orders and fills that the exchange shows late, wrong or not at all. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { OrderView } from '@intafaced/partner-desk-contract';
import { throughout, until } from '@intafaced/feature-test-kit';
import { BLIND, checked, DAY, offsetTo, TWO_LOOKS_SOON } from '../support/break.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const TWO_LOOKS_FAR_APART = { VENUE_LAG_MS: '8000' };
const SHORT_PAGES = { HL_FILLS_PAGE: '3' };
beforeAll(() => World.startAhead({}, [TWO_LOOKS_FAR_APART, TWO_LOOKS_SOON, SHORT_PAGES, SHORT_PAGES]));
afterAll(() => World.endAhead());

describe('1. "not placed" needs proof', () => {
  /** The order fills at the venue, its answer is lost, and the venue then does not show it. */
  async function filledButHidden(blind: string[], settings: Record<string, string> = {}) {
    world = await World.open(settings);
    const { leader, desk, member } = await world.desk();
    await world.set({ answer: 'dropped', answerFor: 1, blind: [...BLIND] });
    const order = await member.trade('k');
    expect(order.state).toBe('sent');
    // The leader looks right then: the money is there, and nothing shows a trade.
    await world.sawMoney(leader, desk.id, '0.25');
    await world.set({ blind, clockOffsetMs: offsetTo(order.expiresAt, 10_000) });
    return { leader, desk, member, order };
  }
  /** The same, and nothing at all speaks for the order: see `World.filledButGivenUp`. */
  async function filledWithoutASign(settings: Record<string, string> = {}) {
    world = await World.open(settings);
    const { leader, desk, member } = await world.desk();
    const order = await world.filledButGivenUp(member, 'k');
    await world.sawMoney(leader, desk.id, '0.25');
    await world.set({ clockOffsetMs: offsetTo(order.expiresAt, 10_000) });
    return { leader, desk, member, order };
  }

  it.each([
    ['its fills', ['orderStatus', 'frontendOpenOrders', 'historicalOrders']],
    ['its order history', ['orderStatus', 'frontendOpenOrders', 'userFillsByTime', 'userFills']],
  ])('a filled order that only %s still show is never offered for a retry', async (_where, blind) => {
    const { leader, desk, member, order } = await filledButHidden(blind);
    const seen: OrderView[] = [];
    await until(
      'finding it',
      async () => {
        const o = await member.order(order.id);
        seen.push(o);
        return o;
      },
      (o) => o.state === 'filled',
    );
    expect(seen.filter((o) => o.mayRetryWithNewKey)).toEqual([]);
    await world.set({ blind: [] });
    const s = await checked(leader, desk.id);
    expect(s).toMatchObject({ result: 'adds_up', totals: { orders: 1, earned: '0.25' } });
    expect(s.recipients[0]!.check).toMatchObject({ difference: '0', differences: [] });
  });

  it('one full look is not enough: it is "unconfirmed" first, and a second look later finds it', async () => {
    const { member, order } = await filledWithoutASign(TWO_LOOKS_FAR_APART);
    const waiting = await until(
      'the first look',
      () => member.order(order.id),
      (o) => o.state === 'unconfirmed',
    );
    expect(waiting).toMatchObject({ mayRetryWithNewKey: false, notice: expect.stringContaining('do not place it again') });
    // The member reads until when it takes.
    expect(waiting.notice).toMatch(/We can tell you from about \d\d:\d\d UTC on\./);
    expect(waiting.knownFrom).toEqual(expect.any(String));
    await until(
      'the look to be noted',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE absent_since_ms IS NOT NULL`,
      (rows) => rows.length === 1,
    );
    await world.goOn();
    expect(
      await until(
        'finding it',
        () => member.order(order.id),
        (o) => o.state === 'not_placed' || o.appFee !== '0',
      ),
    ).toMatchObject({ state: 'filled', appFee: '0.5' });
  });

  it('given up by mistake: when its fill turns up, the order is taken back, the member is told, and the money is right', async () => {
    const { leader, desk, member, order } = await filledWithoutASign(TWO_LOOKS_SOON);
    const gone = await until(
      'giving up',
      () => member.order(order.id),
      (o) => o.state === 'not_placed',
    );
    expect(gone.mayRetryWithNewKey).toBe(true);
    await world.set({ old: null, blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders'] });
    const back = await until(
      'taking it back',
      () => member.order(order.id),
      (o) => o.state === 'filled',
    );
    expect(back).toMatchObject({ mayRetryWithNewKey: false, appFee: '0.5', notice: expect.stringContaining('That was wrong') });
    await world.set({ blind: [] });
    const s = await checked(leader, desk.id);
    expect(s).toMatchObject({ result: 'adds_up', totals: { orders: 1, earned: '0.25' } });
    expect(s.recipients[0]!.check).toMatchObject({ difference: '0', differences: [] });
  });

  // Catches: an order that waits in the book offered for a retry, because the lists of waiting orders ended before it came.
  it.each([
    ['the overall view ends after 2,000', { webData2: 2_000 }],
    ['both detailed lists end early', { webData2: 2_000, frontendOpenOrders: 2_000 }],
  ])('%s, and the order that waits is number 2,101: it is found, and never offered for a retry', async (_what, endsAfter) => {
    world = await World.open(TWO_LOOKS_SOON);
    const { member } = await world.desk();
    await world.set({ answer: 'dropped', answerFor: 1, blind: ['orderStatus', 'historicalOrders'], waitingElsewhere: 2_100, endsAfter });
    const order = await member.trade('k', { tif: 'Gtc', limitPrice: '40000' });
    expect(order.state).toBe('sent');
    await world.set({ clockOffsetMs: offsetTo(order.expiresAt, 10_000) });
    const found = await until(
      'an end of the search',
      () => member.order(order.id),
      (o) => o.state === 'not_placed' || o.state === 'open',
    );
    expect(found).toMatchObject({ state: 'open', mayRetryWithNewKey: false });
  });
});

describe('2. many fills in one millisecond', () => {
  it('a page full of one millisecond holds nothing back: later fills are read, and the statement adds up', async () => {
    world = await World.open(SHORT_PAGES);
    const { leader, desk, member } = await world.desk();
    await world.set({ pieces: 5, fillsPage: 3 });
    const first = await member.trade('five-at-once');
    // A moment later at the exchange: none of the next trades falls into the same millisecond.
    await world.set({ pieces: 1, clockOffsetMs: 1_000 });
    const second = await member.trade('later');
    await until(
      'all of the first',
      () => member.order(first.id),
      (o) => o.fills.length === 5,
    );
    await until(
      'the second',
      () => member.order(second.id),
      (o) => o.fills.length === 1,
    );
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 2, earned: '0.5' }, warnings: [] });
  });

  it('more than the venue ever hands out: later fills are still read, and the statement says it is not complete and does not close', async () => {
    world = await World.open(SHORT_PAGES);
    const { leader, desk, member } = await world.desk();
    await world.set({ pieces: 9, fillsPage: 3 });
    const first = await member.trade('nine-at-once');
    // A moment later at the exchange: none of the next trades falls into the same millisecond.
    await world.set({ pieces: 1, clockOffsetMs: 1_000 });
    const second = await member.trade('later');
    await until(
      'the second',
      () => member.order(second.id),
      (o) => o.fills.length === 1,
    );
    expect((await member.order(first.id)).fills.length).toBeLessThan(9);
    const day = new Date().toISOString().slice(0, 10);
    await world.set({ clockOffsetMs: offsetTo(`${day}T00:00:00Z`, DAY + 65_000) });
    const next = new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);
    const s = await leader.statement(desk.id, `?from=${day}&to=${next}`);
    expect(s).toMatchObject({
      state: 'open',
      ordersWithFillsToCome: 1,
      ordersMissingTrades: 1,
      ordersNeverShown: 0,
      warnings: [expect.stringContaining('not complete')],
    });
    expect(['pending', 'mismatch']).toContain(s.result);
  });
});

describe('3. a reduce-only order whose fills come late', () => {
  it('is not settled without them, however long it takes', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.02' });
    await world.set({ blind: ['userFillsByTime', 'userFills'] });
    const close = await member.trade('close', { side: 'sell', size: '0.02', reduceOnly: true });
    expect(close.state).toBe('filled');
    // Its money is already there, and no list shows the trade.
    await world.sawMoney(leader, desk.id, '0.5');
    await world.set({ clockOffsetMs: 60_000 });
    const settled = await throughout(1_500, () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE settled AND id = ${close.id}`);
    expect(settled.flat()).toEqual([]);
    // Two hours on it is called unsure, never complete, and it is still looked for.
    await world.set({ clockOffsetMs: 2 * 3_600_000 });
    await until(
      'being unsure',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE size_unsure AND NOT settled`,
      (r) => r.length === 1,
    );
    // It does not hold back the time up to which the trades are here. So it is said whom that concerns.
    expect((await leader.statement(desk.id)).unsureOrders).toEqual([
      {
        account: member.address,
        orders: 1,
        since: expect.any(String),
        named: [{ orderId: close.id, coin: 'BTC', at: expect.any(String), venueSize: '0.02', listedSize: '0' }],
      },
    ]);
    await world.set({ blind: [] });
    await until(
      'its fill',
      () => member.order(close.id),
      (o) => o.fills.length === 1 && o.appFee === '0.5',
    );
    const s = await checked(leader, desk.id);
    expect(s).toMatchObject({ result: 'adds_up', totals: { orders: 2, earned: '0.5' }, warnings: [], unsureOrders: [] });
  });

  it('is complete when the venue really cut it down to the position', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.02' });
    const cut = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
    expect(cut).toMatchObject({ state: 'filled', filledSize: '0.02' });
    expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', ordersWithFillsToCome: 0 });
  });
});

it("4. a fill stamped before its order's own time is read", async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await world.set({ fillsStampedEarlyMs: 200 });
  const order = await member.trade('k');
  await until(
    'its fill',
    () => member.order(order.id),
    (o) => o.fills.length === 1,
  );
  expect(await checked(leader, desk.id)).toMatchObject({ result: 'adds_up', totals: { orders: 1, earned: '0.25' } });
});
