import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import type { Chain } from '../../src/chain/chain.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { changeList, createPayout, withdraw } from '../../src/domain/payouts.js';
import { payoutView, receiptView } from '../../src/store/views.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/**
 * A payment that the logs left out, on a chain that never rests. Base makes five blocks a second, a node takes 150 ms for an answer, and the
 * other loop reads the newest blocks every two seconds, also while this one is still looking.
 */
const ANSWER_MS = 150;
const BLOCK_MS = 200;
const ROUND_MS = 2_000;
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const FIRM = addressOf(1);
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${10 + n}`, reference: `person-${n}` });
/** Milliseconds since the start, by the questions alone, so that every run is the same. */
let clock = 0;
let nextRound = 0;
let searching = false;
async function passes(ms: number): Promise<void> {
  const before = clock;
  clock += ms;
  for (let n = Math.floor(clock / BLOCK_MS) - Math.floor(before / BLOCK_MS); n > 0; n--) chain.mine();
  if (clock < nextRound) return;
  nextRound = clock + ROUND_MS;
  searching = false;
  await readChain(app);
  searching = true;
}
/** One turn of the search, and the time until the next one. */
async function search(): Promise<void> {
  searching = true;
  await searchMissing(app).catch((err: unknown) => {
    if (!/other_branch/.test(String(err))) throw err;
  });
  await passes(ROUND_MS);
  searching = false;
  await sql`UPDATE payouts SET search_after = now()`;
}
const looking = async (id: string) =>
  (await sql<{ from: bigint | null }[]>`SELECT search_from AS from FROM payouts WHERE id = ${id}`)[0]!.from;

/**
 * Paid by somebody else, in a block 15 ranges after the approval was asked for. The other loop reads every block twice, and both times the
 * logs leave it out. Only when they are asked for this very payout they show it.
 */
/** No question shows it, not even the one for this very payout. */
let nowhere = false;
async function paidAndNotShown(): Promise<{ id: string; block: number }> {
  const { id, call } = await approved(app, holder, [line(1)]);
  const readRange = chain.readRange as Chain['readRange'];
  Object.assign(chain, {
    readRange: async (...[from, to, { ours, only }]: Parameters<Chain['readRange']>) => {
      const all = await readRange(from, to, { ours });
      return only && !nowhere ? all : all && [];
    },
  });
  chain.pass(15 * chain.logRange);
  chain.stranger(call, 'somebody');
  const block = chain.blocks.length - 1;
  chain.pass(FINAL_AFTER * 5);
  await readChain(app);
  await expect(withdraw(app, holder, id)).rejects.toMatchObject({ code: 'payout_desk.not_possible_now' });
  expect(await looking(id)).not.toBeNull();
  return { id, block };
}
beforeEach(async () => {
  const relayer = privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as Address;
  chain = new SimChain(relayer);
  app = simApp(sql, chain, relayer, 100_000);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  chain.pace = () => (chain.blocks.length % 5 === 0 ? 1n : 0n);
  [clock, nextRound, searching] = [0, ROUND_MS, false];
  nowhere = false;
  chain.between = async () => {
    if (searching) await passes(ANSWER_MS);
  };
});

it('a payment 15 ranges in is found at the first try, although the other loop goes on all the time', async () => {
  const { id } = await paidAndNotShown();
  let tries = 0;
  while ((await looking(id)) !== null && tries < 20) {
    await search();
    tries++;
  }
  expect({ tries, state: (await payoutOf(sql, id)).state }).toEqual({ tries: 1, state: 'paid' });
});

it('the chain drops it while it is looked for: the search ends with the word of the contract, and nobody is called paid', async () => {
  const { id, block } = await paidAndNotShown();
  chain.reorganise(chain.blocks.length - block);
  let tries = 0;
  while ((await looking(id)) !== null && tries < 20) {
    await search();
    tries++;
  }
  expect(await sql`SELECT 1 FROM landings`).toHaveLength(0);
  expect((await payoutOf(sql, id)).state).toBe('approved');
  expect(tries).toBeLessThanOrEqual(2);
});

it('its block is replaced between the find and writing it down: it is not written down', async () => {
  const { id, block } = await paidAndNotShown();
  let dropped = false;
  // The last question before that is the one for the contract's word.
  const paidAt = chain.paidAt;
  chain.paidAt = async (...args) => {
    const answer = await paidAt(...args);
    if (searching && !dropped) {
      dropped = true;
      chain.reorganise(chain.blocks.length - block);
      chain.pass(3);
      searching = false;
      await readChain(app);
      searching = true;
    }
    return answer;
  };
  await search();
  expect(dropped).toBe(true);
  expect(await sql`SELECT 1 FROM landings`).toHaveLength(0);
  expect((await payoutOf(sql, id)).state).toBe('approved');
  expect(await sql`SELECT 1 FROM webhook_events WHERE type = 'payout.paid'`).toHaveLength(0);
  for (let i = 0; i < 3 && (await looking(id)) !== null; i++) await search();
  expect(await looking(id)).toBeNull();
});

it('nobody answers for the contract at the end of the search: it is asked again, and nothing older is searched', async () => {
  const { id, block } = await paidAndNotShown();
  chain.reorganise(chain.blocks.length - block);
  const { paidAt } = chain;
  chain.paidAt = () => Promise.reject(new Error('503'));
  const before = await looking(id);
  for (let i = 0; i < 4; i++) await search();
  expect(await looking(id)).toBeGreaterThanOrEqual(before!);
  chain.paidAt = paidAt;
  for (let i = 0; i < 2; i++) await search();
  expect(await looking(id)).toBeNull();
});

it('no node shows it at all: the firm, the person and whoever runs the desk are told so, nobody is paid again, and another node ends it', async () => {
  nowhere = true;
  const named: string[] = [];
  const warn = (data: object, message: string) => /payment_not_found/.test(message) && named.push((data as { payout: string }).payout);
  Object.assign(app, { log: { info: () => undefined, warn } });
  const { id } = await paidAndNotShown();
  const note = async () => (await payoutView(app, await payoutOf(sql, id))).note;
  expect(await note()).toBe('The network already has this payout. We are looking it up.');
  for (let i = 0; i < 12; i++) await search();
  expect(await note()).toContain('Do not pay these people again');
  // It goes on searching, and says it once a day.
  expect(named).toEqual([id]);
  await sql`UPDATE payouts SET not_found_at = now() - interval '25 hours'`;
  for (let i = 0; i < 12; i++) await search();
  expect(named).toEqual([id, id]);
  expect(await looking(id)).not.toBeNull();
  // The person is not told that nothing was paid.
  const [link] = await sql<{ code: string }[]>`SELECT code FROM payout_lines WHERE payout_id = ${id}`;
  expect(await receiptView(app, link!.code)).toMatchObject({ state: 'seen', final: false, transaction: null });
  // Nothing of it can be sent, changed, withdrawn or paid with another list, also when every approval has ended long ago.
  chain.time(200_000);
  chain.pass(FINAL_AFTER * 5);
  await readChain(app);
  await search();
  expect(await payoutOf(sql, id)).toMatchObject({ waiting_for: 'paid_and_not_found', final: false });
  expect((await sql`SELECT wanted FROM relay_jobs`)[0]).toEqual({ wanted: false });
  await expect(withdraw(app, holder, id)).rejects.toMatchObject({ code: 'payout_desk.not_possible_now' });
  await expect(changeList(app, { holder, id, input: { version: 1, list: { lines: [line(1)] } } })).rejects.toMatchObject({
    code: 'payout_desk.not_possible_now',
  });
  const again = await createPayout(app, {
    holder,
    keyed: { key: 'again', hash: 'again' },
    input: { title: 'Again', list: { lines: [line(1)] } },
  });
  expect((await sql`SELECT errors FROM payout_versions WHERE payout_id = ${again}`)[0]).toEqual({ errors: 1 });
  // Another node, or the same one in good health.
  nowhere = false;
  for (let i = 0; i < 12 && (await looking(id)) !== null; i++) await search();
  expect(await looking(id)).toBeNull();
  expect((await payoutOf(sql, id)).state).toBe('paid');
  expect((await receiptView(app, link!.code)).state).toBe('paid');
  expect((await sql`SELECT not_found_at FROM payouts WHERE id = ${id}`)[0]).toEqual({ not_found_at: null });
});
