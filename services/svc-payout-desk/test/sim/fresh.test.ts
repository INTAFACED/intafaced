import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { Relayer } from '../../src/chain/relayer.js';
import { readChain } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { readiness } from '../../src/readiness.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** A server that has just started has the database of the one before it and nothing else, and no new block comes. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let account: PrivateKeyAccount;
let holder: KeyHolder;
/** What the server before had read. */
let before: App;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());
beforeEach(async () => {
  account = privateKeyToAccount(generatePrivateKey());
  chain = new SimChain(account.address.toLowerCase() as Address);
  chain.automine = false;
  before = server();
  holder = await simFirm(sql, addressOf(1));
  chain.mine([{ kind: 'move', who: addressOf(1), units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
});
const server = (): App => simApp(sql, chain, account.address.toLowerCase() as Address, 100_000);
const payout = () => approved(before, holder, [{ address: addressOf(11), amount: '11', reference: 'one' }]);
const sent = async () => (await sql`SELECT 1 FROM relay_transactions`).length;
const cursor = async () =>
  (await sql<{ head: string; final: string }[]>`SELECT head_number::text AS head, final_number::text AS final FROM scan_cursor`)[0]!;
async function round(app: App, relayer: Relayer): Promise<void> {
  await readChain(app);
  await relayer.tick();
  await relayer.idle();
}

it('it sends what was approved, without waiting for a new block', async () => {
  await readChain(before);
  await readChain(before);
  const { id } = await payout();
  const newest = await cursor();
  const app = server();
  await round(app, new Relayer(app, account));
  expect(app.synced).toBe(true);
  expect(await readiness(app, 60_000)).toMatchObject({ ready: true, why: null });
  expect(await sent()).toBe(1);
  expect((await payoutOf(sql, id)).state).toBe('sending');
  expect(await cursor()).toEqual(newest);
});

it('the same when the newest block is our final one as well, so that there is nothing to finish', async () => {
  chain.finalAfter = 0;
  Object.assign(before.settings, { finalSeconds: 0, paidAfterSeconds: 0 });
  await readChain(before);
  const { head, final } = await cursor();
  expect([head, final]).toEqual([String(chain.blocks.length - 1), head]);
  const { id } = await payout();
  const app = server();
  Object.assign(app.settings, { finalSeconds: 0, paidAfterSeconds: 0 });
  await round(app, new Relayer(app, account));
  expect(app.synced).toBe(true);
  expect(await sent()).toBe(1);
  expect((await payoutOf(sql, id)).state).toBe('sending');
  expect(await cursor()).toEqual({ head, final });
});

it('the node cannot say which blocks came before the newest one: not ready, with a reason, nothing is sent, and the next round repairs it', async () => {
  // As far back as on Base. A shorter way is simply asked for block by block.
  chain.finalAfter = 150;
  chain.remembers = 1_000;
  chain.pass(200);
  await readChain(before);
  await readChain(before);
  await payout();
  const app = server();
  const relayer = new Relayer(app, account);
  const pastOf = chain.pastOf;
  chain.pastOf = async () => null;
  await round(app, relayer);
  expect(app.synced).toBe(false);
  const no = await readiness(app, 60_000);
  expect(no.ready).toBe(false);
  expect(no.why).toContain('it is not proven that block');
  expect(await sent()).toBe(0);
  // And when it does not answer at all, the reason has nothing of what it said.
  chain.pastOf = () => Promise.reject(new Error('https://node.example/the-secret-key does not answer'));
  await expect(round(app, relayer)).rejects.toThrow('does not answer');
  expect((await readiness(app, 60_000)).why).toBe('the node did not answer, or not in a way that could be used; the log says more');
  expect(await sent()).toBe(0);

  chain.pastOf = pastOf;
  await round(app, relayer);
  expect(await readiness(app, 60_000)).toMatchObject({ ready: true, why: null });
  expect(await sent()).toBe(1);
});
