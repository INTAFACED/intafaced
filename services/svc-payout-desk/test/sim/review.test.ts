import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { Lines } from '../../src/chain/line.js';
import { Relayer } from '../../src/chain/relayer.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { createPayout, findPayout } from '../../src/domain/payouts.js';
import { newId, sha256 } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, ask, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** What somebody who had not written any of it found, done again. The first of the eight is in branches.test.ts. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
let relayer: Relayer;
let relayerAddress: Address;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());
afterEach(() => vi.restoreAllMocks());

const FIRM = addressOf(1);
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${10 + n}`, reference: `person-${n}` });
const cursor = async () => (await sql`SELECT * FROM scan_cursor`)[0]!;
beforeEach(async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  relayerAddress = account.address.toLowerCase() as Address;
  chain = new SimChain(relayerAddress);
  app = simApp(sql, chain, relayerAddress, 600);
  relayer = new Relayer(app, account);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
});

it('2: the search does not take a payment from a branch that the other loop has just walked, and that never became ours', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  await readChain(app);
  // The payment lands on a branch that dies. Our picture is that of the other one.
  chain.stranger(call, 'kept');
  chain.pass(4);
  chain.reorganise(6, { grows: true });
  await readChain(app);
  chain.mine();
  await readChain(app);
  const before = await cursor();
  // The dead branch is longer for a moment. The scan proves the way to its newest block, and then the node refuses the logs.
  chain.other!.blocks.push({ ...chain.other!.blocks.at(-1)!, ops: [], results: new Map() });
  const last = chain.other!.blocks.at(-2)!;
  Object.assign(chain.other!.blocks.at(-1)!, {
    number: last.number + 1n,
    parent: last.hash,
    hash: `0x${'ab'.repeat(32)}`,
    time: last.time + 2n,
  });
  chain.which = () => true;
  const readRange = chain.readRange;
  chain.readRange = () => Promise.reject(new Error('503'));
  await expect(readChain(app)).rejects.toThrow('503');
  chain.readRange = readRange;
  expect(await cursor()).toEqual(before);
  await sql`UPDATE payouts SET search_from = 0, search_after = now()`;
  await searchMissing(app).catch(() => undefined);
  expect(await sql`SELECT 1 FROM landings`).toHaveLength(0);
  expect((await payoutOf(sql, id)).state).toBe('approved');
  expect(await sql`SELECT 1 FROM webhook_events WHERE type = 'payout.paid'`).toHaveLength(0);
});

describe('3: a key that may only add lists', () => {
  const key = async (scope: 'prepare' | 'full'): Promise<KeyHolder> => {
    const keyId = newId();
    await sql`
      INSERT INTO firm_keys (id, firm_id, key_hash, ending, scope, made_by, expires_at)
      VALUES (${keyId}, ${holder.firmId}, ${sha256(keyId)}, 'last', ${scope}, ${FIRM}, now() + interval '1 day')`;
    return { ...holder, keyId, scope, onlyPrepare: scope === 'prepare', signedInBy: null };
  };
  const post = (by: KeyHolder) =>
    createPayout(app, {
      holder: by,
      keyed: { key: 'december', hash: sha256('same') },
      input: { title: 'Sim', list: { lines: [line(1)] } },
    });
  const maker = async (id: string) => (await sql<{ made_with: string }[]>`SELECT made_with FROM payouts WHERE id = ${id}`)[0]!.made_with;

  it('does not take over what a person or a full key made, however exactly it sends the same request', async () => {
    for (const by of [holder, await key('full')]) {
      await sql`DELETE FROM payout_lines`;
      await sql`DELETE FROM payout_versions`;
      await sql`DELETE FROM payouts`;
      const id = await post(by);
      const prepare = await key('prepare');
      await expect(post(prepare)).rejects.toMatchObject({ code: 'payout_desk.made_by_a_full_key' });
      expect(await maker(id)).toBe(by.keyId);
      await expect(findPayout(app, prepare, 'december')).rejects.toMatchObject({ code: 'payout_desk.made_by_a_full_key' });
      // Not even when that key is over.
      await sql`UPDATE firm_keys SET revoked_at = now() WHERE id = ${by.keyId}`;
      await expect(post(prepare)).rejects.toMatchObject({ code: 'payout_desk.made_by_a_full_key' });
      expect(await maker(id)).toBe(by.keyId);
    }
  });

  it('takes over from another one of its kind only when that one was revoked or has ended', async () => {
    const [one, two, three] = [await key('prepare'), await key('prepare'), await key('prepare')];
    const id = await post(one);
    expect(await post(two)).toBe(id);
    expect(await maker(id)).toBe(one.keyId);
    await sql`UPDATE firm_keys SET revoked_at = now() WHERE id = ${one.keyId}`;
    expect(await post(two)).toBe(id);
    expect(await maker(id)).toBe(two.keyId);
    await sql`UPDATE firm_keys SET expires_at = now() WHERE id = ${two.keyId}`;
    expect(await post(three)).toBe(id);
    expect(await maker(id)).toBe(three.keyId);
  });
});

describe('4: in doubt, and stopped', () => {
  it('one good answer ends the doubt, also when it brings nothing new', async () => {
    await readChain(app);
    app.strayHeads = 9;
    app.strayedSince = Date.now() - 600_000;
    // The same newest block as before.
    await readChain(app);
    expect(app.strayHeads).toBe(0);
  });

  it('when it has stopped, everything has: reading, new payouts, approvals, the relayer; and after a restart as well', async () => {
    const { id } = await approved(app, holder, [line(1)]);
    const waiting = await createPayout(app, {
      holder,
      keyed: { key: 'two', hash: 'two' },
      input: { title: 'Sim', list: { lines: [line(2)] } },
    });
    const good = [...chain.blocks];
    chain.reorganise(FINAL_AFTER + 3);
    chain.mine();
    app.strayHeads = 9;
    app.strayedSince = Date.now() - 600_000;
    await expect(readChain(app)).rejects.toThrow('payout_desk.final_block_replaced');
    // Everything is as it was again, and still nobody has looked.
    chain.blocks.splice(0, Infinity, ...good);
    chain.pass(5);
    const again = simApp(sql, chain, relayerAddress, 600);
    const before = await cursor();
    for (const server of [app, again]) {
      await readChain(server).catch(() => undefined);
      expect(server.stopped).toContain('final_block_replaced');
      expect(server.synced).toBe(false);
      await expect(
        createPayout(server, { holder, keyed: { key: 'new', hash: 'new' }, input: { title: 'Sim', list: { lines: [line(3)] } } }),
      ).rejects.toMatchObject({
        code: 'payout_desk.not_up_to_date',
      });
      await expect(ask(server, holder, waiting)).rejects.toMatchObject({ code: 'payout_desk.not_up_to_date' });
    }
    await relayer.tick();
    expect(chain.payments()).toEqual([]);
    expect(await cursor()).toEqual(before);
    // A person has looked.
    await sql`UPDATE scan_cursor SET stopped = NULL`;
    for (let i = 0; i < 4; i++) {
      await readChain(app);
      await relayer.tick();
      await relayer.idle();
      chain.mine();
    }
    expect(app.stopped).toBeNull();
    expect((await payoutOf(sql, id)).state).toBe('paid');
  });
});

it('6: what was walked already is kept when the way from a newer block fails at once', async () => {
  chain.keepsHashes = () => false;
  chain.pass(3_000);
  const long = new Lines(chain.app);
  const from = chain.blocks[1]!;
  let left = 2_500;
  chain.trouble = () => {
    if (left-- <= 0) throw new Error('the node is busy');
  };
  // Another node may still be able to say it at once, so the long way begins only with the third refusal.
  for (let i = 0; i < 2; i++) expect(await long.prove(from, chain.blocks.at(-1)!)).toBe('unknown');
  await expect(long.prove(from, chain.blocks.at(-1)!)).rejects.toThrow('busy');
  chain.pass(3);
  left = 1;
  await expect(long.prove(from, chain.blocks.at(-1)!)).rejects.toThrow('busy');
  // A block of another branch in between costs nothing either.
  chain.reorganise(1);
  left = 700;
  expect(await long.prove(from, chain.blocks.at(-1)!)).toBeTypeOf('object');
});

it('7: a node that stands still: not up to date by a real clock, and nothing can be approved, but no approval of the past is made', async () => {
  const id = await createPayout(app, { holder, keyed: { key: 'k', hash: 'k' }, input: { title: 'Sim', list: { lines: [line(1)] } } });
  const at = (seconds: number) => vi.spyOn(Date, 'now').mockReturnValue((Number(chain.blocks.at(-1)!.time) + seconds) * 1000);
  at(60);
  await readChain(app);
  expect(app.synced).toBe(true);
  at(7_200);
  app.syncedAt = 1;
  await readChain(app);
  expect(app).toMatchObject({ synced: false, syncedAt: 1 });
  await expect(ask(app, holder, id)).rejects.toMatchObject({ code: 'payout_desk.not_up_to_date' });
  chain.time(7_200);
  await readChain(app);
  expect(app.synced).toBe(true);
  await ask(app, holder, id);
  const [v] = await sql<{ valid_before: bigint }[]>`SELECT valid_before FROM payout_versions WHERE payout_id = ${id}`;
  expect(v!.valid_before).toBe(chain.blocks.at(-1)!.time + 600n);
});

it('7: an approval ends by the time of our own line, not by that of a node on another branch', async () => {
  const id = await createPayout(app, { holder, keyed: { key: 'k', hash: 'k' }, input: { title: 'Sim', list: { lines: [line(1)] } } });
  const ours = (await cursor()).head_time as bigint;
  chain.time(5_000);
  await ask(app, holder, id);
  const [v] = await sql<{ valid_before: bigint }[]>`SELECT valid_before FROM payout_versions WHERE payout_id = ${id}`;
  expect(v!.valid_before).toBe(ours + 600n);
});

it('a round that cannot be used says why, once a minute at most', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => void vi.useRealTimers());
  const said: string[] = [];
  Object.assign(app, { log: { info: ({ why }: { why?: string }) => why && said.push(why), warn: () => undefined } });
  await readChain(app);
  expect(said).toEqual([]);
  chain.fallBehind(3);
  chain.which = () => true;
  for (let i = 0; i < 5; i++) await readChain(app);
  expect(said).toEqual([expect.stringMatching(/^the node's newest block is \d+, and we have read up to \d+$/)]);
  vi.setSystemTime(Date.now() + 61_000);
  await readChain(app);
  expect(said).toHaveLength(2);
});

it('8: a newest block beside ours at the same height, or an older one, is no news: two servers on two branches do not take turns', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  chain.stranger(call, 'kept');
  chain.pass(4);
  await readChain(app);
  expect((await payoutOf(sql, id)).state).toBe('paid');
  const before = await cursor();
  const other = simApp(sql, chain, relayerAddress, 600);
  chain.reorganise(6, { grows: false });
  for (let i = 0; i < 5; i++) {
    chain.which = () => false;
    await readChain(other);
    chain.which = () => true;
    await readChain(app);
  }
  chain.fallBehind(3);
  await readChain(app);
  expect(await cursor()).toEqual(before);
  expect(await sql`SELECT 1 FROM webhook_events WHERE type = 'payout.reopened'`).toHaveLength(0);
});
