/**
 * The venue has many servers. One can lag by seconds or stand still for minutes, so an older answer can come after a newer one.
 * Every numbered test here failed before the repairs.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
const offsetTo = (instant: string | number, plusMs = 0): number => new Date(instant).getTime() + plusMs - Date.now();
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** These questions are answered by servers that stand still at this moment of the venue's time. */
const standStill = (types: string[], offsetMs = 0) => world.set({ old: { types, standsAt: Date.now() + offsetMs } });
const catchUp = () => world.set({ old: null });
/** Everything the leader reads for a while. */
async function watch(leader: Person, deskId: string, ms: number, query = ''): Promise<FullStatement[]> {
  const seen: FullStatement[] = [];
  for (const end = Date.now() + ms; Date.now() < end; await pause(150)) seen.push(await leader.statement(deskId, query));
  return seen;
}
const addsUp = (leader: Person, deskId: string, orders: number): Promise<FullStatement> =>
  until(
    'the match',
    () => leader.statement(deskId),
    (s) => s.result === 'adds_up' && s.totals.orders === orders,
  );

describe('1. an old total is not a missing payment', () => {
  it('the total stands still for a second while a trade is paid: it adds up, and nothing is held against the desk', async () => {
    world = await World.open({ VENUE_LAG_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    await member.trade('one');
    await addsUp(leader, desk.id, 1);
    await standStill(['referral']);
    await member.trade('two');
    await pause(500);
    await catchUp();
    expect((await addsUp(leader, desk.id, 2)).recipients[0]!.check).toMatchObject({ difference: '0', differences: [] });
  });

  it('it stands still for longer: "not certain yet", and then it adds up', async () => {
    world = await World.open({ VENUE_LAG_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    await member.trade('one');
    await addsUp(leader, desk.id, 1);
    await standStill(['referral']);
    await member.trade('two');
    const seen = await watch(leader, desk.id, 2_500);
    expect(new Set(seen.map((s) => s.result))).toEqual(new Set(['pending']));
    await catchUp();
    await addsUp(leader, desk.id, 2);
  });

  it('a total that goes back is an old one', async () => {
    world = await World.open({ VENUE_LAG_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    const before = Date.now();
    await member.trade('one');
    await addsUp(leader, desk.id, 1);
    await world.set({ old: { types: ['referral'], standsAt: before } });
    const seen = await watch(leader, desk.id, 1_500);
    expect(seen.map((s) => s.result)).not.toContain('mismatch');
    await catchUp();
    await addsUp(leader, desk.id, 1);
  });

  it('a total that stays short is a missing payment all the same, only some minutes later', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await world.set({ underpayPercent: 100 });
    await member.trade('one');
    await world.set({ underpayPercent: 0 });
    expect((await watch(leader, desk.id, 1_000)).map((s) => s.result)).not.toContain('mismatch');
    await world.set({ clockOffsetMs: 120_000 });
    const s = await until(
      'the mismatch',
      () => leader.statement(desk.id),
      (x) => x.result === 'mismatch',
    );
    expect(s.recipients[0]!.check.difference).toBe('-0.25');
  });
});

describe('2. a list of trades is complete only when two looks agree, further apart than an answer can be old', () => {
  it('list, status and total stand still over midnight: the day is not closed without its last trade, and venue_read_at says so', async () => {
    // It stands still for 85 seconds, so this one runs with the real allowance for an old answer.
    world = await World.open({ VENUE_LAG_MS: '300000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight();
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await until(
      'knowing the open order',
      () => leader.statement(desk.id),
      (s) => s.venue_read_at !== null,
    );
    await world.set({ clockOffsetMs: offsetTo(start, DAY - 20_000) });
    await standStill([...LISTS, 'referral'], offsetTo(start, DAY - 20_000));
    await world.fill(resting.venueOrderId, '0.02');
    const happened = Date.now() + offsetTo(start, DAY - 20_000);
    await world.set({ clockOffsetMs: offsetTo(start, DAY + 65_000) });
    for (const s of await watch(leader, desk.id, 3_000, day(start))) {
      expect(s.state).toBe('open');
      expect(s.totals.orders === 0 && s.venue_read_at !== null && Date.parse(s.venue_read_at) > happened + 2_000).toBe(false);
    }
    await catchUp();
    await world.set({ clockOffsetMs: offsetTo(start, DAY + 400_000) });
    const closed = await until(
      'closing',
      () => leader.statement(desk.id, day(start)),
      (s) => s.state === 'closed',
    );
    expect(closed).toMatchObject({ version: 1, result: 'matched', totals: { orders: 1, earned: '0.25' } });
    expect(Date.parse(closed.venue_read_at!)).toBeGreaterThan(happened);
  });
});

describe('3. an order is never called gone, or open again, because of an old answer', () => {
  it('its answer is lost, and every list stands still for longer than two looks: it is never offered for a second try', async () => {
    world = await World.open({ VENUE_LAG_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    await member.trade('before');
    await addsUp(leader, desk.id, 1);
    await standStill(LISTS);
    await world.set({ answer: 'dropped', answerFor: 1 });
    const order = await member.trade('lost');
    await world.set({ clockOffsetMs: offsetTo(order.expiresAt, 5_000) });
    const seen = [];
    for (const end = Date.now() + 4_000; Date.now() < end; await pause(150)) seen.push(await member.order(order.id));
    expect(seen.filter((o) => o.mayRetryWithNewKey || o.state === 'not_placed')).toEqual([]);
    expect(seen.at(-1)).toMatchObject({ state: 'unconfirmed', notice: expect.stringContaining('do not place it again') });
    await catchUp();
    await until(
      'finding it',
      () => member.order(order.id),
      (o) => o.state === 'filled',
    );
    expect(await addsUp(leader, desk.id, 2)).toMatchObject({ totals: { earned: '0.5' } });
  });

  it('an order that never arrived is called not placed after two looks, further apart than an answer can be old', async () => {
    world = await World.open({ VENUE_LAG_MS: '5000' });
    const { member } = await world.desk();
    await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
    const order = await member.trade('lost');
    const [row] = await world.sql<{ id: string; expires_after: string }[]>`SELECT id, expires_after FROM partner_desk.order_intents`;
    await world.set({ clockOffsetMs: offsetTo(Number(row!.expires_after), 3_000) });
    const waiting = await until(
      'the wait',
      () => member.order(row!.id),
      (o) => o.state === 'unconfirmed',
    );
    expect(waiting).toMatchObject({ mayRetryWithNewKey: false, notice: expect.stringContaining('So we look twice, that far apart.') });
    const gone = await until(
      'certainty',
      () => member.order(row!.id),
      (o) => o.state === 'not_placed',
    );
    const [looks] = await world.sql`SELECT absent_ms - absent_since_ms AS apart FROM partner_desk.order_intents`;
    expect(Number(looks!.apart)).toBeGreaterThanOrEqual(5_000);
    expect(Date.parse(waiting.knownFrom!)).toBeGreaterThanOrEqual(Number(row!.expires_after) + 2_000 + 5_000);
    expect(gone.knownFrom).toBeNull();
    expect(gone.mayRetryWithNewKey).toBe(true);
    expect((await world.venueState()).orders).toEqual([]);
    expect(order.state).toBe('sent');
  });

  it('a status from before the end does not open a finished order again', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    const before = Date.now();
    await pause(50);
    // Its trades stay out of sight, so it is asked about again and again.
    await world.set({ old: { types: ['userFillsByTime', 'userFills'], standsAt: before } });
    await world.fill(resting.venueOrderId, '0.02');
    await until(
      'the end of it',
      () => member.order(resting.id),
      (o) => o.state === 'filled',
    );
    await world.set({ old: { types: LISTS, standsAt: before } });
    for (const end = Date.now() + 1_500; Date.now() < end; await pause(100)) expect((await member.order(resting.id)).state).toBe('filled');
  });
});
