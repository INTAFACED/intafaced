import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import type { App } from '../../src/app.js';
import { readChain } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, PAID_AFTER_SECONDS, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** Base makes five blocks a second, and not all of them take the same time. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const FIRM = addressOf(1);
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${n}`, reference: `person-${n}` });
const state = async (id: string) => (await payoutOf(sql, id)).state;
let questions = 0;
beforeEach(async () => {
  const relayer = privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as Address;
  chain = new SimChain(relayer);
  app = simApp(sql, chain, relayer, 100_000);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  chain.trouble = () => void questions++;
});

it('"paid" goes by the time of the blocks and not by their number: thirty blocks in one second are not old', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  chain.pace = () => 0n;
  chain.stranger(call, 'pay');
  for (let i = 0; i < 6; i++) {
    chain.pass(5);
    await readChain(app);
  }
  expect(await state(id)).toBe('seen');
  chain.time(PAID_AFTER_SECONDS - 1);
  await readChain(app);
  expect(await state(id)).toBe('seen');
  chain.time(1);
  await readChain(app);
  expect(await state(id)).toBe('paid');
});

it('after a pause the first round already says what is paid, although we have seen none of the blocks between', async () => {
  const [old, young] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
  chain.stranger(old.call, 'old');
  chain.pass(12);
  chain.stranger(young.call, 'young');
  await readChain(app);
  expect([await state(old.id), await state(young.id)]).toEqual(['paid', 'seen']);
});

it('a round asks a few questions, whether there was one new block since or five thousand', async () => {
  chain.pace = () => (chain.blocks.length % 5 === 0 ? 1n : 0n);
  const round = async (blocks: number) => {
    chain.pass(blocks);
    questions = 0;
    await readChain(app);
    expect((await sql`SELECT head_number FROM scan_cursor`)[0]!.head_number).toBe(BigInt(chain.blocks.length - 1));
    return questions;
  };
  await round(200);
  const few = [await round(1), await round(10), await round(10)];
  expect(Math.max(...few)).toBeLessThanOrEqual(14);
  // One for every 200 blocks of logs and one more for ten of those, each read once, and hardly anything for the blocks themselves.
  expect(await round(5_000)).toBeLessThanOrEqual(5_000 / 200 + 5_000 / 2_000 + 20);
});

it('away for longer than a block needs to become final: what was paid meanwhile is final at once, and told once', async () => {
  const [mine, open] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
  await readChain(app);
  chain.stranger(mine.call, 'pay');
  chain.pass(3_000);
  chain.stranger(open.call, 'pay');
  await readChain(app);
  expect([await payoutOf(sql, mine.id), await payoutOf(sql, open.id)]).toMatchObject([
    { state: 'paid', final: true },
    { state: 'seen', final: false },
  ]);
  const [cursor] = await sql`SELECT head_number, final_number FROM scan_cursor`;
  expect(cursor).toEqual({ head_number: BigInt(chain.blocks.length - 1), final_number: BigInt(chain.blocks.length - 1 - FINAL_AFTER) });
  const told = await sql<
    { type: string }[]
  >`SELECT type FROM webhook_events WHERE body::json -> 'data' -> 'payout' ->> 'id' = ${mine.id} ORDER BY type`;
  expect(told.map((t) => t.type)).toEqual(['payout.approved', 'payout.final', 'payout.paid']);
});

it('away, and the newest blocks we had are gone: a payment that was in them is not there any more, and one on the new branch is', async () => {
  const [gone, stays] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
  chain.pass(5);
  await readChain(app);
  chain.stranger(gone.call, 'on the old branch');
  await readChain(app);
  expect(await state(gone.id)).toBe('seen');
  chain.reorganise(3);
  chain.stranger(stays.call, 'on the new one');
  chain.pass(2_500);
  for (let i = 0; i < 3; i++) await readChain(app);
  expect([await state(stays.id), (await payoutOf(sql, stays.id)).final]).toEqual(['paid', true]);
  expect(await state(gone.id)).not.toMatch(/paid|seen/);
  expect((await sql`SELECT count(*)::int AS n FROM landings`)[0]!.n).toBe(1);
});
