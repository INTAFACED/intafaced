import { afterAll, beforeAll, expect, it } from 'vitest';
import { changeList, createPayout, versionOf } from '../../src/domain/payouts.js';
import { readChain } from '../../src/chain/scanner.js';
import { sha256 } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, SimChain } from '../support/sim-chain.js';
import { ask, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

let sql: Sql;
let stop: () => Promise<void>;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

it('a list is changed and changed back within one block: each time it is something new to sign, and no error', async () => {
  const chain = new SimChain(addressOf(9));
  chain.pass(30);
  const app = simApp(sql, chain, addressOf(9), 600);
  const holder = await simFirm(sql, addressOf(1));
  await readChain(app);
  const lines = [1, 2].map((n) => ({ address: addressOf(10 + n), amount: `${n}`, reference: `person-${n}` }));
  const id = await createPayout(app, { holder, keyed: { key: 'one', hash: sha256('one') }, input: { title: 'Sim', list: { lines } } });
  await ask(app, holder, id);
  await changeList(app, { holder, id, input: { version: 1, list: { lines: lines.slice(1) } } });
  await ask(app, holder, id);
  await changeList(app, { holder, id, input: { version: 2, list: { lines } } });
  // Before, the database refused this one, and the firm got an error 500.
  await ask(app, holder, id);
  const versions = await Promise.all([1, 2, 3].map((version) => versionOf(sql, id, version)));
  expect(new Set(versions.map((v) => v.authorization_nonce)).size).toBe(3);
  expect(versions[2]!.list_hash).toBe(versions[0]!.list_hash);

  // An approval lasts as long as it is set to now, however long an older one of the same payout still goes on.
  const shorter = { ...app, settings: { ...app.settings, approvalSeconds: 60 } };
  await changeList(app, { holder, id, input: { version: 3, list: { lines } } });
  await ask(shorter, holder, id);
  const [head] = await sql<{ head_time: bigint }[]>`SELECT head_time FROM scan_cursor`;
  expect((await versionOf(sql, id, 4)).valid_before).toBe(head!.head_time + 60n);
});
