import { describe, expect, it, type TestContext } from 'vitest';
import type { OrderView, PreparedOrderView } from '@intafaced/partner-desk-contract';
import { splitSignature } from '@intafaced/venue-hyperliquid';
import type { StopPoint } from '../../src/env.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

/** Every test has a world of its own, which ends with it. */
async function worldFor(test: Pick<TestContext, 'onTestFinished'>, settings: Record<string, string> = {}): Promise<World> {
  const world = await World.open(settings);
  test.onTestFinished(() => world.close());
  return world;
}

const finished = (o: OrderView): boolean => ['filled', 'canceled', 'rejected', 'not_placed'].includes(o.state);

/** One order at the venue, none missing here, each fill counted once, and a statement that adds up. */
async function expectExactlyOne(
  world: World,
  { leader, desk, member }: Awaited<ReturnType<World['desk']>>,
  orderId: string,
  { fills = 1 } = {},
): Promise<void> {
  const order = await until(
    'the order to finish',
    () => member.order(orderId),
    (o) => finished(o) && o.fills.length === fills,
  );
  expect(order.state).toBe('filled');
  const venue = await world.venueState();
  expect(venue.orders.map((o) => o.cloid)).toEqual([order.cloid]);
  expect(venue.fills).toHaveLength(fills);
  const statement = await until(
    'the check',
    () => leader.statement(desk.id),
    (s) => s.result !== 'pending',
  );
  expect(statement.result).toBe('adds_up');
  const kept = await world.sql<{ tid: string }[]>`SELECT tid::text FROM partner_desk.fills`;
  expect(kept.map((f) => f.tid).sort()).toEqual(venue.fills.map((f) => String(f.tid)).sort());
  expect(statement.fills).toHaveLength(venue.fills.length);
  expect(statement.recipients[0]).toMatchObject({ earned: '0.25', check: { creditedByVenue: '0.25', difference: '0' } });
  expect(await world.sql`SELECT 1 FROM partner_desk.order_intents`).toHaveLength(1);
}

/** Submits an order, waits until the service stops at the named point, and kills it there with SIGKILL. */
async function submitAndKill(world: World, member: Person, stop: StopPoint): Promise<{ prepared: PreparedOrderView; signature: string }> {
  // The service would place a signed order by itself in its next pass. Here it has to be dead before that.
  world.settings.SYNC_EVERY_MS = '60000';
  await world.restart(stop);
  delete world.settings.SYNC_EVERY_MS;
  const prepared = await member.prepare('k');
  const signature = await member.sign(prepared);
  const cutOff = member.submit(prepared.order.id, signature).then(
    () => 'answered',
    () => 'cut off',
  );
  await world.service.says(new RegExp(`STOPPED_AT ${stop}`));
  await world.service.kill();
  expect(await cutOff).toBe('cut off');
  return { prepared, signature };
}

/** The signed bytes go to the exchange, and not through the service. */
const sendByHand = async (world: World, p: PreparedOrderView, signature: string): Promise<unknown> => {
  const answer = await fetch(`${world.venueUrl}/exchange`, {
    method: 'POST',
    body: JSON.stringify({
      action: JSON.parse(p.actionJson),
      nonce: Number(p.nonce),
      signature: splitSignature(signature),
      vaultAddress: null,
      expiresAfter: Number(p.expiresAfter),
    }),
  });
  return answer.json();
};

/** The short run has two kills: an order that is at the venue and nobody here knows it, and one that never arrived. The long run has all. */
const SHORT = process.env.PARTNER_DESK_SHORT === '1';

// Side by side: most of the time each waits for its own service.
describe.concurrent('killed with SIGKILL while placing an order', () => {
  const POINTS: [StopPoint, number][] = [
    ['signed_stored', 0],
    ['sent_marked', 0],
    ['sent_not_stored', 1],
  ];
  it.for(POINTS.filter(([stop]) => !SHORT || stop === 'sent_not_stored'))(
    'at %s: exactly one order at the venue',
    async ([stop, atVenueWhenKilled], test) => {
      const world = await worldFor(test);
      const { leader, desk, member } = await world.desk();
      const { prepared, signature } = await submitAndKill(world, member, stop);
      expect((await world.venueState()).orders).toHaveLength(atVenueWhenKilled);
      await world.start();
      // The member does what anyone would do: asks again, with the same key and the same signature.
      const again = await member.prepare('k');
      expect([again.order.id, again.actionJson]).toEqual([prepared.order.id, prepared.actionJson]);
      await member.submit(prepared.order.id, signature);
      await expectExactlyOne(world, { leader, desk, member }, prepared.order.id);
    },
  );

  it.skipIf(SHORT)('at signed_stored, and the member never comes back: the service places it by itself', async (test) => {
    const world = await worldFor(test);
    const { member } = await world.desk();
    await submitAndKill(world, member, 'signed_stored');
    await world.start();
    await until(
      'the order',
      () => world.venueState(),
      (v) => v.orders.length === 1,
    );
  });

  it.skipIf(SHORT)(
    'at sent_not_stored, restarted only after the order has expired: the venue is asked, and the order is found',
    async (test) => {
      const world = await worldFor(test);
      const { leader, desk, member } = await world.desk();
      const { prepared } = await submitAndKill(world, member, 'sent_not_stored');
      await world.set({ clockOffsetMs: 600_000 });
      await world.start();
      // Nobody read the total for ten minutes right around the trade. The sums still say all there is to say.
      await expectExactlyOne(world, { leader, desk, member }, prepared.order.id);
    },
  );

  it('at sent_marked, restarted only after the order has expired: not placed, nothing at the venue, and a new key works', async (test) => {
    const world = await worldFor(test);
    const { leader, desk, member } = await world.desk();
    const { prepared, signature } = await submitAndKill(world, member, 'sent_marked');
    await world.set({ clockOffsetMs: 600_000 });
    // By the exchange's own clock it is too late: it refuses the very bytes that never arrived.
    expect(await sendByHand(world, prepared, signature)).toMatchObject({
      status: 'err',
      response: expect.stringContaining('Order expired'),
    });
    await world.start();
    // Two looks have to find nothing, further apart on the exchange's clock than an answer can be old. That clock jumps over the wait.
    await until(
      'the first look',
      () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${prepared.order.id} AND absent_since_ms IS NOT NULL`,
      (rows) => rows.length === 1,
    );
    await world.set({ clockOffsetMs: 610_000 });
    const gone = await until('giving up', () => member.order(prepared.order.id), finished);
    expect(gone).toMatchObject({ state: 'not_placed', mayRetryWithNewKey: true });
    expect((await world.venueState()).orders).toHaveLength(0);
    expect((await member.trade('k2')).state).toBe('filled');
    expect((await world.venueState()).orders).toHaveLength(1);
    const statement = await until(
      'the check',
      () => leader.statement(desk.id),
      (s) => s.result !== 'pending',
    );
    expect(statement).toMatchObject({ result: 'adds_up', totals: { orders: 1 } });
  });
});

describe.skipIf(SHORT)('killed while reading fills', () => {
  it.for<[StopPoint, number]>([
    ['fills_between_pages', 3],
    ['fills_inside_page', 0],
  ])('at %s: every fill is counted once', async ([stop, storedWhenKilled], test) => {
    const world = await worldFor(test, { HL_FILLS_PAGE: '3' });
    const { leader, desk, member } = await world.desk();
    await world.set({ pieces: 10, piecesApartMs: 1, fillsPage: 3 });
    const { prepared } = await submitAndKill(world, member, stop);
    expect(await world.sql`SELECT 1 FROM partner_desk.fills`).toHaveLength(storedWhenKilled);
    await world.start();
    await expectExactlyOne(world, { leader, desk, member }, prepared.order.id, { fills: 10 });
  });
});

describe.skipIf(SHORT)('killed while closing a statement', () => {
  it.for<StopPoint>(['statement_started', 'statement_computed'])(
    'at %s: one closed statement, finished without being asked again',
    async (stop, test) => {
      const world = await worldFor(test);
      const { leader, desk, member } = await world.desk();
      await member.trade('today');
      // The total is read as on any day. Here the clock jumps to the next day right after it.
      await until(
        'the check',
        () => leader.statement(desk.id),
        (s) => s.result === 'adds_up',
      );
      const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
      const [today, tomorrow] = [0, 1].map((n) => new Date(midnight + n * 86_400_000).toISOString().slice(0, 10));
      const query = `?from=${today}&to=${tomorrow}`;
      await world.restart(stop);
      await world.set({ clockOffsetMs: 86_400_000 });
      void leader.statement(desk.id, query).catch(() => undefined);
      await world.service.says(new RegExp(`STOPPED_AT ${stop}`));
      await world.service.kill();
      expect([...(await world.sql`SELECT state, body FROM partner_desk.statements`)]).toEqual([{ state: 'closing', body: null }]);
      await world.start();
      const rows = await until(
        'the closing',
        () => world.sql`SELECT state, result FROM partner_desk.statements`,
        (r) => r[0]?.state === 'closed',
      );
      expect([...rows]).toEqual([{ state: 'closed', result: 'matched' }]);
      expect(await leader.statement(desk.id, query)).toMatchObject({ state: 'closed', totals: { orders: 1, earned: '0.25' } });
    },
  );
});

describe.skipIf(SHORT)('the answer is lost, the process lives', () => {
  it.for<[string, Record<string, unknown>]>([
    ['the connection drops after the venue took the order', { answer: 'dropped', answerFor: 1 }],
    ['a gateway page comes back instead of an answer', { answer: 'html502', answerFor: 1 }],
    ['the message never arrives', { answer: 'lost_before_handling', answerFor: 1 }],
    [
      'the order is taken but unknown for a while, so the same bytes go out again',
      { answer: 'dropped', answerFor: 1, orderShownAfterMs: 1500 },
    ],
    [
      'the same, and the venue also refuses a repeated order id',
      { answer: 'dropped', answerFor: 1, orderShownAfterMs: 1500, refuseSameCloid: true },
    ],
  ])('%s: exactly one order', async ([_name, trouble], test) => {
    const world = await worldFor(test);
    const { leader, desk, member } = await world.desk();
    await world.set(trouble);
    const order = await member.trade('k');
    await expectExactlyOne(world, { leader, desk, member }, order.id);
  });

  it("nothing ever arrives: it stays 'sent' until the deadline has passed on the venue's clock, then it is not placed", async (test) => {
    const world = await worldFor(test);
    const { member } = await world.desk();
    await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
    const order = await member.trade('k');
    expect(order).toMatchObject({ state: 'sent', mayRetryWithNewKey: false });
    // Past the deadline, but inside the margin.
    await world.set({ clockOffsetMs: Date.parse(order.expiresAt) + 200 - Date.now() });
    expect(await member.order(order.id)).toMatchObject({ state: 'sent', mayRetryWithNewKey: false });
    const seen: OrderView[] = [];
    await until(
      'giving up',
      async () => {
        seen.push(await member.order(order.id));
        return seen.at(-1)!;
      },
      (o) => o.state === 'not_placed',
    );
    // Two looks, further apart than an answer can be old. No retry before that.
    expect(seen.some((o) => o.state === 'unconfirmed')).toBe(true);
    expect(seen.filter((o) => o.mayRetryWithNewKey).map((o) => o.state)).toEqual(['not_placed']);
    expect((await world.venueState()).orders).toHaveLength(0);
  });

  it("our clock is ten minutes ahead of the venue's: an order the venue may still take is not given up", async (test) => {
    const world = await worldFor(test);
    await world.set({ clockOffsetMs: -600_000 });
    // For the service the venue's clock never goes back, so it must not have read it before.
    await world.restart();
    const { leader, desk, member } = await world.desk();
    await world.set({ answer: 'dropped', answerFor: 1, orderShownAfterMs: 3000 });
    const order = await member.trade('k');
    await expectExactlyOne(world, { leader, desk, member }, order.id);
  });

  it('a member who sends the signed bytes to the venue themselves is still counted, once', async (test) => {
    const world = await worldFor(test);
    const { leader, desk, member } = await world.desk();
    const p = await member.prepare('k');
    const signature = await member.sign(p);
    await sendByHand(world, p, signature);
    await member.submit(p.order.id, signature);
    await expectExactlyOne(world, { leader, desk, member }, p.order.id);
  });
});
