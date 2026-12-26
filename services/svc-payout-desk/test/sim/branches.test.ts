import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { Lines } from '../../src/chain/line.js';
import { Relayer } from '../../src/chain/relayer.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { withdraw } from '../../src/domain/payouts.js';
import type { Sql } from '../../src/store/db.js';
import { payoutView, statement } from '../../src/store/views.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** Two nodes behind one address that are not on the same branch, one case at a time. seeds.test.ts mixes them with everything else. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
let relayer: Relayer;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const FIRM = addressOf(1);
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${10 + n}`, reference: `person-${n}` });
const claims = async () => (await sql`SELECT 1 FROM reference_claims`).length;
async function round(): Promise<void> {
  await readChain(app).catch((err) => {
    if (!/the node is busy|the node left out|other_branch/.test(String(err))) throw err;
  });
  await relayer.tick();
  await relayer.idle();
  await searchMissing(app).catch(() => undefined);
  await sql`UPDATE payouts SET search_after = now()`;
}
beforeEach(async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const address = account.address.toLowerCase() as Address;
  chain = new SimChain(address);
  app = simApp(sql, chain, address, 600);
  relayer = new Relayer(app, account);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
});

describe('one node is on a branch that is gone', () => {
  it('it says "not paid" and lists nothing: the payout does not end, its references stay taken, and then it is paid', async () => {
    const { id, call } = await approved(app, holder, [line(1), line(2)]);
    await readChain(app);
    // From here on the other node has a branch of its own. Somebody sends the approved call, and it lands on the real one.
    chain.reorganise(1, { grows: true });
    chain.stranger(call, 'kept');
    chain.time(700);
    chain.pass(FINAL_AFTER + 5);
    expect(chain.payments().length).toBe(2);
    // The real node gives the blocks. The other one is asked for the logs and for the contract's word.
    chain.which = (question) => question === 'logs' || question === 'state';
    for (let i = 0; i < 5; i++) {
      await round();
      chain.mine();
    }
    expect(chain.strayed).toBeGreaterThan(5);
    expect((await payoutOf(sql, id)).state).not.toBe('expired');
    expect(await claims()).toBe(2);
    chain.other = null;
    for (let i = 0; i < 5; i++) await round();
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
    expect(chain.payments().length).toBe(2);
  });

  it('it left a payment out of the logs both times: the contract refuses a second one, and that is enough to find the first', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    chain.fallBehind(0);
    chain.stranger(call, 'kept');
    chain.pass(FINAL_AFTER + 2);
    chain.which = (question) => question === 'logs';
    await readChain(app);
    expect((await payoutOf(sql, id)).state).toBe('approved');
    chain.other = null;
    for (let i = 0; i < 3; i++) {
      chain.mine();
      await round();
    }
    // The approval itself is good for a long time yet.
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
    expect(chain.payments().length).toBe(1);
  });

  it('the contract refuses because of a payment that the chain then drops: the payout is sent again, long before its approval ends', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    chain.stranger(call, 'kept');
    // Seen by the contract, and left out of the logs.
    chain.fallBehind(1);
    chain.which = (question) => question === 'logs';
    await sql`UPDATE relay_jobs SET refusal = 'already_paid_out'`;
    await readChain(app);
    expect(await sql`SELECT 1 FROM payouts WHERE search_from IS NOT NULL`).toHaveLength(1);
    chain.reorganise(1);
    for (let i = 0; i < 5; i++) {
      chain.mine();
      await round();
    }
    expect((await payoutOf(sql, id)).state).toBe('paid');
    expect(chain.payments().length).toBe(1);
  });

  it('it shows a payment that the chain has dropped: that does not count as paid', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    app.relayer = 'off';
    chain.stranger(call, 'kept');
    chain.reorganise(1, { grows: true });
    chain.which = (question) => question === 'logs' || question === 'receipt';
    for (let i = 0; i < 6; i++) {
      await readChain(app).catch((err) => expect(String(err)).toContain('other_branch'));
      chain.mine();
    }
    expect((await payoutOf(sql, id)).state).toBe('approved');
    expect((await sql`SELECT 1 FROM landings`).length).toBe(0);
  });

  it('it gives the newest block, on a branch without our final one: nothing is done, and it goes on with the next good answer', async () => {
    const before = await sql`SELECT * FROM scan_cursor`;
    const { id } = await approved(app, holder, [line(1)]);
    chain.reorganise(FINAL_AFTER + 3, { grows: true });
    // Here the roles are turned round: the real chain is the one that our final block is on.
    const real = chain.other!;
    chain.which = () => false;
    for (let i = 0; i < 5; i++) await round();
    expect(await sql`SELECT * FROM scan_cursor`).toEqual(before);
    expect(app).toMatchObject({ synced: false, stopped: null, strayHeads: 5 });
    expect((await sql`SELECT 1 FROM relay_transactions`).length).toBe(0);
    chain.blocks.splice(0, Infinity, ...real.blocks);
    chain.other = null;
    for (let i = 0; i < 5; i++) {
      chain.mine();
      await round();
    }
    expect(app).toMatchObject({ stopped: null, strayHeads: 0 });
    expect((await payoutOf(sql, id)).state).toBe('paid');
  });
});

describe('the server starts again and remembers no blocks, and one node is still on a branch that died long ago', () => {
  const forget = () => Object.assign(app, { lines: new Lines(chain.app), synced: false, syncedAt: 0 });

  it('it shows our transaction in a block below our final one, and confirms that block itself: nothing of it counts', async () => {
    const { id } = await approved(app, holder, [line(1)]);
    await round();
    expect(chain.payments().length).toBe(1);
    // The chain drops the block, and every trace of the transaction.
    chain.reorganise(1, { grows: true });
    for (let i = 0; i < 3; i++) {
      chain.pass(FINAL_AFTER);
      await readChain(app);
    }
    forget();
    chain.which = (question) => question === 'receipt' || question === 'old';
    for (let i = 0; i < 3; i++) {
      chain.mine();
      await readChain(app).catch((err) => expect(String(err)).toContain('other_branch'));
    }
    expect((await sql`SELECT 1 FROM relay_transactions WHERE settled OR block_number IS NOT NULL`).length).toBe(0);
    chain.other = null;
    await sql`UPDATE relay_transactions SET sent_at = NULL`;
    for (let i = 0; i < 4; i++) {
      await round();
      chain.mine();
    }
    expect(await sql`SELECT 1 FROM relay_transactions WHERE block_number IS NOT NULL`).toHaveLength(1);
    expect(chain.payments().length).toBe(1);
    expect((await payoutOf(sql, id)).state).toBe('paid');
  });

  it('a payment that is looked for in old logs: what it shows of that payment on its own branch is not taken', async () => {
    const { id, call } = await approved(app, holder, [line(1), line(2)]);
    await readChain(app);
    // On the branch that dies both were paid. On the real one USDC blocks the first, and that money comes back.
    chain.stranger(call, 'kept');
    chain.reorganise(1, { grows: true });
    chain.mine([{ kind: 'block', who: line(1).address }]);
    chain.stranger(call, 'kept');
    for (let i = 0; i < 3; i++) {
      chain.pass(FINAL_AFTER);
      await readChain(app);
    }
    // As if the logs had left it out all the time.
    await sql`DELETE FROM landings`;
    await sql`UPDATE payouts SET state = 'approved', final = false, search_from = 0, search_after = now()`;
    forget();
    chain.mine();
    await readChain(app);
    chain.which = (question) => question === 'logs' || question === 'receipt' || question === 'old';
    for (let i = 0; i < 3; i++) {
      await searchMissing(app).catch((err) => expect(String(err)).toMatch(/other_branch|the node is busy/));
      await sql`UPDATE payouts SET search_after = now()`;
    }
    expect((await sql`SELECT 1 FROM landings`).length).toBe(0);
    chain.other = null;
    await sql`UPDATE payouts SET search_from = 0`;
    await searchMissing(app);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
    expect([...(await sql`SELECT returned_people FROM landings`)]).toEqual([{ returned_people: 1 }]);
  });

  it('after a very long time away: the line starts at our own final block, and nothing counts before it is whole', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    const [before] = await sql<{ head_number: bigint }[]>`SELECT head_number FROM scan_cursor`;
    chain.stranger(call, 'kept');
    chain.reorganise(1, { grows: true });
    chain.pass(6_000);
    forget();
    // Logs, receipts and every old block come from the dead branch.
    chain.which = (question) => question === 'logs' || question === 'receipt' || question === 'old';
    for (let i = 0; i < 3; i++) await round();
    expect(app.synced).toBe(false);
    expect((await sql`SELECT 1 FROM landings`).length).toBe(0);
    // What we had read before is still there and may become final. Nothing after it.
    expect((await sql<{ final_number: bigint }[]>`SELECT final_number FROM scan_cursor`)[0]!.final_number).toBe(before!.head_number);
    expect(chain.payments()).toEqual([]);
    chain.other = null;
    for (let i = 0; i < 4; i++) {
      await round();
      chain.mine();
    }
    expect(app.synced).toBe(true);
    expect((await sql`SELECT 1 FROM landings`).length).toBe(0);
    expect((await payoutOf(sql, id)).state).toBe('expired');
  });
});

it('the very first start: the final block and the newest one must be on one line, or it does not begin', async () => {
  await sql`TRUNCATE scan_cursor, scan_checkpoints`;
  chain.pass(FINAL_AFTER);
  // The newest block comes from a node whose branch parted from the others before the final one.
  chain.reorganise(FINAL_AFTER + 10, { grows: true });
  const answers = [true, false];
  chain.which = (question) => question === 'past' || (question === 'block' && (answers.shift() ?? false));
  app = { ...app, lines: new Lines(chain.app) };
  await expect(readChain(app)).rejects.toThrow('payout_desk.no_first_block');
  expect((await sql`SELECT 1 FROM scan_cursor`).length).toBe(0);
  chain.other = null;
  await readChain(app);
  expect((await sql`SELECT 1 FROM scan_cursor`).length).toBe(1);
});

it('a node calls a block final that is not: nothing ends because of it, and the payout is paid once although the chain goes back', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  await readChain(app);
  // The approval ends, and at once the node says that this is final.
  chain.time(700);
  chain.pass(4);
  chain.hasty = () => 2;
  for (let i = 0; i < 3; i++) {
    chain.mine();
    await readChain(app);
  }
  expect(chain.hastened).toBe(3);
  expect((await payoutOf(sql, id)).state).not.toBe('expired');
  expect(await claims()).toBe(1);
  // The chain goes back to before the end, and somebody sends the call they kept.
  chain.reorganise(9);
  chain.stranger(call, 'kept');
  expect(chain.payments().length).toBe(1);
  chain.pass(3);
  await round();
  expect((await payoutOf(sql, id)).state).toBe('paid');
  expect(await claims()).toBe(1);
  // It cannot begin with such a block either.
  await sql`TRUNCATE scan_cursor, scan_checkpoints`;
  await expect(readChain({ ...app, lines: new Lines(chain.app) })).rejects.toThrow('payout_desk.no_first_block');
});

it('the block that was final is really gone: after ten rounds and five minutes everything stands still', async () => {
  await approved(app, holder, [line(1)]);
  chain.reorganise(FINAL_AFTER + 3);
  // However often: one node that is stuck can answer many times in a short while.
  for (let i = 0; i < 25; i++) await round();
  expect(app).toMatchObject({ stopped: null, synced: false, strayHeads: 25 });
  // And however long, when it was seen only a few times.
  Object.assign(app, { strayHeads: 8, strayedSince: Date.now() - 6 * 60_000 });
  await round();
  expect(app.stopped).toBeNull();
  await expect(readChain(app)).rejects.toThrow('payout_desk.final_block_replaced');
  chain.pass(3);
  await readChain(app);
  expect(app.stopped).toContain('payout_desk.final_block_replaced');
  await relayer.tick();
  expect(chain.payments()).toEqual([]);
  expect((await sql`SELECT 1 FROM relay_transactions`).length).toBe(0);
});

it('a node on a dead branch shows its receipt and its block to go with it: the statement does not call that proven', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  await readChain(app);
  chain.stranger(call, 'pay');
  chain.pass(3);
  await readChain(app);
  const check = async () => (await statement(app, await payoutOf(sql, id))).check.matches;
  expect(await check()).toBe(true);
  // The chain drops the payment. One node stays on the old branch, and answers everything but which block came before which.
  chain.reorganise(4, { grows: true });
  chain.pass(4);
  chain.which = (question) => question !== 'block' && question !== 'past';
  expect(await app.lines.prove(chain.blocks[5]!, chain.blocks.at(-1)!)).toBeTypeOf('object');
  expect(await check()).toBe(false);
  // Started again: this server has no line yet.
  app = { ...app, lines: new Lines(chain.app), synced: false, syncedAt: 0 };
  expect(await check()).toBeNull();
});

it('somebody has sent an approved payout and the logs do not show it: it cannot be withdrawn, and nobody is told that they were not paid', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  await readChain(app);
  chain.stranger(call, 'kept');
  const readRange = chain.readRange;
  chain.readRange = async () => [];
  chain.pass(3);
  await readChain(app);
  expect((await payoutOf(sql, id)).state).toBe('approved');
  await expect(withdraw(app, holder, id)).rejects.toMatchObject({ code: 'payout_desk.not_possible_now' });
  expect((await sql`SELECT 1 FROM payouts WHERE withdrawn_at IS NOT NULL`).length).toBe(0);
  chain.readRange = readRange;
  await searchMissing(app);
  expect((await payoutOf(sql, id)).state).toMatch(/seen|paid/);

  // Withdrawn in time, with a signature that is still alive: open, and not "not paid".
  const other = await approved(app, holder, [line(2)]);
  await withdraw(app, holder, other.id);
  const [seen] = (await payoutView(app, await payoutOf(sql, other.id))).lines;
  expect([(await payoutOf(sql, other.id)).state, seen!.state]).toEqual(['withdrawn', 'waiting']);
});
