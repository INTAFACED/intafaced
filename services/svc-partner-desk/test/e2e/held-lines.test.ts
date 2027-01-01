/**
 * Single lines that keep a day's pay right and that no whole journey reaches: two answers of the exchange that come in an unlucky order, or a
 * second copy of the service that writes in between (#19356). The service is stopped, and its own functions work on rows made for the purpose.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/money-math';
import { until } from '@intafaced/feature-test-kit';
import { Waits, type Context } from '../../src/context.js';
import { CLOCK_MARGIN_MS } from '../../src/domain/judge.js';
import type { Finding } from '../../src/domain/look.js';
import { concludeAgain, settleAccount, storePage, type OrderRow } from '../../src/domain/settle.js';
import { statement } from '../../src/domain/statement.js';
import { readEnv, type StopPoint } from '../../src/env.js';
import { VenueClient, type VenueFill } from '../../src/venue/client.js';
import { addressOf, newWallet, type Person } from '../support/client.js';
import { World } from '../support/world.js';

const LAG = 300_000;
const DAY = 86_400_000;
/** One member for each test that makes up its rows, with two orders that the exchange never saw. */
const OF_THEIR_OWN = 6;

let world: World;
let members: Person[] = [];
/** A day at three desks: with trades at one that nobody disturbs and at one that a late trade does, and without any at one that changed who is paid. */
let quiet: Desk, stirred: Desk, changed: Desk;
let [firstPaid, nowPaid] = ['', ''];
interface Desk {
  id: string;
  created_ms: string;
}
const rowOf = async (id: string): Promise<Desk> =>
  (await world.sql<Desk[]>`SELECT id, created_ms FROM partner_desk.desks WHERE id = ${id}`)[0]!;

beforeAll(async () => {
  world = await World.open();
  const filled = async (member: Person, key: string) => {
    const { id } = await member.trade(key);
    await until(
      'its trades',
      () => member.order(id),
      (o) => o.fills.length > 0 && o.state === 'filled',
    );
  };
  const [one, two, three, crowd] = [await world.desk(), await world.desk(), await world.desk(), await world.desk()];
  for (const { member } of [one, two]) await filled(member, 'of-the-day');
  [firstPaid, nowPaid] = [three.leader.address, addressOf(newWallet())];
  await world.give(nowPaid, '1');
  await three.leader.newSplit(three.desk.id, [{ address: nowPaid, share: 50_000 }]);
  for (let n = 0; n < OF_THEIR_OWN; n++) members.push(await world.member(crowd.desk));
  await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
  for (const member of members) for (const key of ['a', 'b']) await member.trade(key);
  await world.stop();
  await world.set({ answerFor: 0 });
  [quiet, stirred, changed] = [await rowOf(one.desk.id), await rowOf(two.desk.id), await rowOf(three.desk.id)];
});
afterAll(() => world?.close());

/** A stand-in that has only what these functions ask for. Each field it has is checked. */
const part = <T>(held: Partial<T>): T => held as T;
/** The rows of the next member, and a pretend exchange that says what a test wants. */
async function rows() {
  const account = members.pop()?.address;
  if (account === undefined) throw new Error('there are more tests than members: raise OF_THEIR_OWN');
  await world.sql`UPDATE partner_desk.accounts SET agreed_to_ms = NULL, look_ms = NULL WHERE account = ${account}`;
  const all = () => world.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE account = ${account} ORDER BY idempotency_key`;
  const ids = (await all()).map((o) => o.id);
  const order = async (n: 0 | 1) => (await all())[n]!;
  const is = (n: 0 | 1, fields: Record<string, unknown>) =>
    world.sql`UPDATE partner_desk.order_intents SET ${world.sql({ contradiction: null, absent_since_ms: null, ...fields })} WHERE id = ${ids[n]!}`;
  const says = { now: 0, heldAt: 0, position: '0', fills: [] as VenueFill[] };
  const ctx = part<Context>({
    sql: world.sql,
    env: part<Context['env']>({
      VENUE_LAG_MS: LAG,
      LOOK_AGAIN_MS: 60_000,
      DEEP_READ_MS: 60_000,
      ORDER_GONE_MARGIN_MS: 2_000,
      ORDER_LOOK_GAP_MS: 600,
      HL_FILLS_PAGE: 2_000,
    }),
    accountWaits: new Waits(1, 1),
    warn: () => undefined,
    stopPoint: async () => undefined,
    venue: part<Context['venue']>({
      stopwatch: async () => ({ at: says.now, latest: () => says.now }),
      about: () => says.now,
      roomy: () => true,
      order: async () => null,
      fills: async () => says.fills,
      positions: async () => ({ at: says.heldAt, of: () => parseAmount(says.position) }),
      forgetBuilder: () => undefined,
    }),
  });
  const look = async (now: number, heldAt = now) => {
    [says.now, says.heldAt] = [now, heldAt];
    await settleAccount(ctx, account, true);
  };
  const agreed = async () => {
    const [row] = await world.sql<{ to: string | null }[]>`SELECT agreed_to_ms AS to FROM partner_desk.accounts WHERE account = ${account}`;
    return row!.to === null ? null : Number(row!.to);
  };
  const numbered = async (sql = world.sql) => Number((await sql<{ no: string }[]>`SELECT nextval('partner_desk.look_no') AS no`)[0]!.no);
  const seenNo = async (tid: string) =>
    Number(
      (await world.sql<{ no: string }[]>`SELECT seen_no AS no FROM partner_desk.fills WHERE account = ${account} AND tid = ${tid}`)[0]!.no,
    );
  return { account, ctx, says, order, is, look, agreed, numbered, seenNo };
}
let trades = 0;
const tradeOf = (order: OrderRow, time: number, { from = '0', size = '0.02' } = {}): VenueFill => {
  const [start, much] = [parseAmount(from), parseAmount(size)];
  return {
    time,
    coin: order.coin,
    tid: String((trades += 1)),
    oid: order.venue_order_id!,
    cloid: order.cloid,
    side: order.side,
    price: parseAmount('50000'),
    size: much,
    fee: parseAmount('1'),
    builderFee: parseAmount('0.5'),
    feeToken: 'USDC',
    startPosition: start,
    closesPosition: order.side === 'sell' && start === much,
  };
};

// Catches: two lists from the same stale server, a second apart, are taken for proof that every trade is here.
it('two looks only agree when they are as far apart as an answer can be old', async () => {
  const { is, look, agreed, order } = await rows();
  await is(0, { state: 'open', venue_order_id: '9001' });
  await is(1, { settled: true });
  const first = Number((await order(0)).prepared_ms) + 1_000_000;
  await look(first);
  await look(first + LAG - 1);
  expect(await agreed()).toBeNull();
  await look(first + LAG);
  expect(await agreed()).toBe(first - CLOCK_MARGIN_MS);
});

/** An order that closed 0.02, of which the exchange names 0.03, and all trades join up from before it to now. */
async function shrunk() {
  const it = await rows();
  const { prepared_ms } = await it.order(0);
  const sent = Number(prepared_ms) + 10;
  const over = sent + 1_000;
  await it.is(0, {
    ...{
      state: 'filled',
      venue_order_id: '9002',
      side: 'sell',
      size: '0.03',
      filled_size: '0.03',
      venue_filled: '0.03',
      reduce_only: true,
    },
    ...{ position_before: '0.02', position_before_ms: sent, submitted_ms: sent, finished_ms: over, answered_size: null },
  });
  it.says.fills = [tradeOf(await it.order(0), sent + 5, { from: '0.02' })];
  return { ...it, over, joined: async () => (await it.order(0)).joined_ms !== null };
}

// Catches: a missing trade of this order and one of the other cancel each other out, and the day closes without either.
it('a closing order isn’t complete while another one of its market still misses trades', async () => {
  const { is, look, joined, over } = await shrunk();
  await is(1, { state: 'canceled', venue_order_id: '9003', filled_size: '0.02', venue_filled: '0.02' });
  await look(over + 1_000);
  expect(await joined()).toBe(false);
  await is(1, { settled: true });
  await look(over + 2_000);
  expect(await joined()).toBe(true);
});

// Catches: an old position that agrees with an old list, both from before the order's last trade.
it('only a position from after the end of an order proves its trades', async () => {
  const { is, look, joined, over } = await shrunk();
  await is(1, { settled: true });
  await look(over + 1_000, over - 1);
  expect(await joined()).toBe(false);
  await look(over + 2_000, over);
  expect(await joined()).toBe(true);
});

// Catches: a look that ended late, or one that saw nothing, opens a day again that had its answer.
it('up to when an order is known to be absent never goes back', async () => {
  const { ctx, is, order } = await rows();
  await is(0, { state: 'not_placed', settled: true, absent_ms: 5_000 });
  const ends = async (finding: Finding, began: number) => {
    await concludeAgain(ctx, { order: await order(0), firstHalf: { began }, finding });
    return Number((await order(0)).absent_ms);
  };
  expect(await ends({ kind: 'absent' }, 4_000)).toBe(5_000);
  expect(await ends({ kind: 'against', why: 'hole' }, 6_000)).toBe(5_000);
  expect(await ends({ kind: 'absent' }, 7_000)).toBe(7_000);
});

// Catches: money that a total already holds is waited for once more, so a right day is called wrong.
it('a total that was read after a trade happened is never taken for one from before it', async () => {
  const { ctx, account, is, order, numbered, seenNo } = await rows();
  // The exchange's own answer said that all of it traded. Its trade is listed only after the total was read.
  const answered = await numbered();
  await is(0, { state: 'filled', venue_order_id: '9004', answered_no: answered, answered_size: '0.02', filled_size: '0.02' });
  const total = await numbered();
  const known = tradeOf(await order(0), Number((await order(0)).prepared_ms) + 20);
  await storePage(ctx, { account, page: [known], seenMs: known.time });
  expect(await seenNo(known.tid)).toBe(answered);
  expect(answered).toBeLessThan(total);

  // Without such an answer: the list was read, and another copy holds the account up before it can be stored. The total is read meanwhile.
  await is(1, { state: 'open', venue_order_id: '9005' });
  const late = tradeOf(await order(1), known.time + 1);
  const other = world.connection();
  let storing: Promise<unknown> = Promise.resolve();
  let between = 0;
  await other.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`partner_desk.orders:${account}`}, 0))`;
    storing = storePage(ctx, { account, page: [late], seenMs: late.time });
    await until(
      'it to wait',
      () => world.sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
      (waits) => waits.length > 0,
    );
    between = await numbered();
  });
  await storing;
  await other.end();
  expect(await seenNo(late.tid)).toBeLessThan(between);
});

// Catches: a day that goes on being called complete after a trade of it turned up late.
it('a late trade takes back up to when everything was here, and a new one doesn’t', async () => {
  const { ctx, account, is, order, agreed } = await rows();
  await is(0, { state: 'open', venue_order_id: '9006' });
  const at = Number((await order(0)).prepared_ms) + 10_000;
  await world.sql`UPDATE partner_desk.accounts SET agreed_to_ms = ${at} WHERE account = ${account}`;
  const comes = async (time: number) => {
    await storePage(ctx, { account, page: [tradeOf(await order(0), time, { size: '0.001' })], seenMs: time });
    return agreed();
  };
  expect(await comes(at + 1)).toBe(at);
  expect(await comes(at - 50)).toBe(at - 51);
});

/** The service's own context, on the pretend exchange, with a hand at the points where a kill test would stop it. */
function itself(at: (point: StopPoint) => Promise<void> = async () => undefined): Context {
  const env = readEnv({
    ...{
      APP_ENV: 'test',
      HTTP_PORT: '1',
      DATABASE_POOL_MAX: '4',
      DATABASE_URL: world.databaseUrl,
      HL_API_URL: world.venueUrl,
      PARTNER_DESK_BUILDER_ADDRESS: world.builder,
    },
    ...{ PARTNER_DESK_APP_FEE_TENTHS_BP: '50', PARTNER_DESK_LEADER_SHARE_MAX: '80000', VENUE_WEIGHT_PER_MINUTE: '1000000' },
    ...{ VENUE_LAG_MS: '4000', CLOSE_AFTER_MS: '60000', STATEMENT_READ_GAP_MS: '0', TOTAL_READ_EVERY_MS: '200', DEEP_READ_MS: '1500' },
  });
  return {
    sql: world.sql,
    env,
    venue: new VenueClient(world.venueUrl, { weightPerMinute: 1_000_000, lagMs: env.VENUE_LAG_MS }),
    accountWaits: new Waits(200, 60_000),
    warn: () => undefined,
    stopPoint: at,
  };
}

// Catches: money that came to whoever was paid until noon is never looked at, because no trade of ours names them and the leader has changed who is paid.
it('a statement names and reads everybody who was paid in its time, also those of an older split', async () => {
  const ctx = itself();
  const readings = async () =>
    Number(
      (await world.sql<{ n: string }[]>`SELECT count(*) AS n FROM partner_desk.accrual_readings WHERE recipient = ${firstPaid}`)[0]!.n,
    );
  const before = await readings();
  const view = await statement(ctx, changed, {});
  expect(view.recipients.map((r) => r.address).sort()).toEqual([firstPaid, nowPaid].sort());
  expect(await readings()).toBe(before + 1);
});

// Catches: a day that closes on a count from before a trade that came while it was made.
it('a day doesn’t close on a count that a late trade has overtaken', async () => {
  let comes = true;
  // What `storePage` leaves behind for a late trade, in the moment between the count and the close.
  const ctx = itself(async (point) => {
    if (point === 'statement_computed' && comes)
      await world.sql`UPDATE partner_desk.statement_checks SET stirred = stirred + 1 WHERE desk_id = ${stirred.id}`;
  });
  const start = Math.floor(Number(quiet.created_ms) / DAY) * DAY;
  const dayOf = { from: new Date(start).toISOString().slice(0, 10), to: new Date(start + DAY).toISOString().slice(0, 10) };
  await world.set({ clockOffsetMs: start + DAY + 65_000 - Date.now() });
  const closes = async (desk: Desk) => (await statement(ctx, desk, dayOf)).state;
  await until('the day to close where nothing comes', async () => [await closes(stirred), await closes(quiet)], {
    good: ([, state]) => state === 'closed',
    seconds: 60,
  });
  for (let n = 0; n < 3; n++) expect(await closes(stirred)).toBe('open');
  comes = false;
  await until('the other one', () => closes(stirred), { good: (state) => state === 'closed', seconds: 60 });
});
