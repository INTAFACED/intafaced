import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Address } from 'viem';
import type { App } from '../../src/app.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { changeList, requestApproval } from '../../src/domain/payouts.js';
import type { Sql } from '../../src/store/db.js';
import { payoutView, statement } from '../../src/store/views.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/**
 * What a break test found. Nothing counts without its own proof: a block, that it is on the chain; a payout,
 * its entry there and the contract's word; "not paid", the contract's word at a block we know.
 */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const FIRM = addressOf(1);
const RELAYER = addressOf(2).toLowerCase() as Address;
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${10 + n}`, reference: `person-${n}` });
const claims = async () => (await sql`SELECT 1 FROM reference_claims`).length;
const told = async () => (await sql<{ type: string }[]>`SELECT type FROM webhook_events ORDER BY created_at`).map((e) => e.type);
/** One round. A node that refuses is no fault of ours. */
async function round(): Promise<void> {
  await readChain(app).catch((err) => {
    if (!/the node is busy|the node left out|other_branch/.test(String(err))) throw err;
  });
  await searchMissing(app).catch(() => undefined);
  await sql`UPDATE payouts SET search_after = now()`;
}
async function rounds(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    chain.mine();
    await round();
  }
}
beforeEach(async () => {
  chain = new SimChain(RELAYER);
  // The firm sends its payouts itself, or somebody does it for them.
  app = { ...simApp(sql, chain, RELAYER, 100_000), relayer: 'off' };
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
});

describe('a node takes no notice of which block it is asked about', () => {
  it('after a long pause it tells the past of its own dead branch: a payment there is never called paid', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    chain.stranger(call, 'on the dead branch');
    chain.reorganise(1, { grows: true });
    chain.pass(5_000);
    chain.other!.grows = false;
    chain.pass(8_000);
    chain.remembers = Infinity;
    const newest = () => chain.blocks.at(-1)!;
    const inReach = (of: string) => of === newest().hash;
    // It gives the logs, the receipts and the old blocks, and it is asked about the past from the blocks in the middle.
    chain.which = (question, of) =>
      question === 'logs' || question === 'receipt' || question === 'old' || (question === 'past' && !inReach(of!));
    chain.deaf = (question) => question === 'past';
    await rounds(6);
    expect(chain.payments()).toEqual([]);
    expect(chain.misheard).toBeGreaterThan(0);
    expect(await sql`SELECT 1 FROM landings`).toHaveLength(0);
    expect((await payoutOf(sql, id)).state).toBe('approved');
    expect(await told()).not.toContain('payout.paid');
    chain.other = null;
    chain.deaf = () => false;
    await rounds(4);
    expect(app).toMatchObject({ synced: true, stopped: null, strayHeads: 0 });
    // Now it is sent on the real chain, and people get their money.
    chain.stranger(call, 'on the real one');
    await rounds(FINAL_AFTER + 3);
    expect(chain.payments()).toHaveLength(1);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
  });

  it('its branch parted before our final block: the desk does not believe that its own final block is gone', async () => {
    // Its newest block is near enough to our final one for it to know that one's number, and beyond the end of our first jump.
    chain.strand(3, 8_000);
    chain.pass(14_000);
    chain.remembers = Infinity;
    chain.which = (question, of) => question === 'past' && of !== chain.blocks.at(-1)!.hash;
    chain.deaf = () => true;
    for (let i = 0; i < 5; i++) {
      await round();
      expect(app.strayHeads).toBe(0);
    }
    expect(app).toMatchObject({ synced: true, stopped: null });
  });

  it('it is behind, and says for its own old block that nothing was paid: the payout does not end, and its reference stays taken', async () => {
    Object.assign(app.settings, { approvalSeconds: 600 });
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    // It hears of no new block from here on. It gives the logs, of which it has none, and the contract's word.
    chain.fallBehind(0);
    chain.stranger(call, 'paid');
    chain.time(700);
    chain.pass(FINAL_AFTER + 5);
    chain.which = (question) => question === 'logs' || question === 'state';
    chain.deaf = (question) => question === 'state';
    await rounds(5);
    expect(chain.payments()).toHaveLength(1);
    // "Nothing was moved" would be untrue, and with a free reference the same person could be put into a new payout and be paid again.
    expect((await payoutOf(sql, id)).state).not.toBe('expired');
    expect(await claims()).toBe(1);
    chain.other = null;
    chain.deaf = () => false;
    await rounds(3);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
  });
});

it('the chain drops a payment that we had written down, and one node still shows its receipt: it is gone, and never becomes final', async () => {
  const { id, call } = await approved(app, holder, [line(1)]);
  await readChain(app);
  chain.stranger(call, 'on the dead branch');
  await readChain(app);
  expect((await payoutOf(sql, id)).state).toBe('seen');
  chain.reorganise(1, { grows: true });
  chain.which = (question) => question === 'receipt';
  await rounds(FINAL_AFTER + 5);
  expect(chain.payments()).toEqual([]);
  expect(await sql`SELECT 1 FROM landings`).toHaveLength(0);
  expect((await payoutOf(sql, id)).state).toBe('approved');
  expect(await told()).not.toContain('payout.paid');
});

describe('the logs and the contract', () => {
  /** The next answer about logs leaves everything out. */
  const leaveOut = (times: number) => {
    const { readRange } = chain;
    chain.readRange = async (...args) => {
      if ((await readRange(...args))!.length > 0 && times-- > 0) return [];
      return readRange(...args);
    };
  };

  it('the only reading after a pause left a payment out: the contract is asked, although the approval is good for a long time yet', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    chain.stranger(call, 'paid');
    chain.pass(3_000);
    leaveOut(1);
    await rounds(3);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
  });

  it('they leave it out all the time: the list cannot be changed and nothing is asked for again, also when the contract does not answer', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    chain.stranger(call, 'paid');
    leaveOut(Infinity);
    await rounds(4);
    const { version, state } = await payoutOf(sql, id);
    expect(state).toBe('approved');
    const change = () => changeList(app, { holder, id, input: { version, list: { lines: [line(2)] } } });
    chain.trouble = () => {
      throw new Error('the node is busy');
    };
    await expect(change()).rejects.toMatchObject({ code: 'payout_desk.chain_unavailable' });
    chain.trouble = () => undefined;
    await expect(change()).rejects.toMatchObject({ code: 'payout_desk.not_possible_now' });
    await sql`UPDATE payouts SET state = 'expired', search_from = NULL`;
    await expect(requestApproval(app, { holder, id, input: { version, acceptWarnings: 0 } })).rejects.toMatchObject({
      code: 'payout_desk.not_possible_now',
    });
    expect(await payoutOf(sql, id)).toMatchObject({ version, waiting_for: 'already_paid_out' });
  });

  it('the logs show a payment and the contract says at the same block that there was none: never paid, and it says why', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    await readChain(app);
    const { paidAt } = chain;
    chain.paidAt = async (...args) => ({ ...(await paidAt(...args)), paid: false });
    chain.remembers = 6;
    chain.stranger(call, 'paid');
    await rounds(FINAL_AFTER + 5);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'seen', final: false, waiting_for: 'contract_says_not_paid' });
    expect((await payoutView(app, await payoutOf(sql, id))).note).toContain('nothing is certain');
    expect((await statement(app, await payoutOf(sql, id))).check.matches).toBeNull();
    expect(await told()).not.toContain('payout.paid');
    chain.paidAt = paidAt;
    await rounds(1);
    // This node has forgotten what the contract was like at the final block, so its word is for the newest one, and that has to become final.
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: false });
    await rounds(FINAL_AFTER + 1);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'paid', final: true });
    expect((await told()).filter((t) => t !== 'payout.approved')).toEqual(['payout.paid', 'payout.final']);
  });

  it('the block of the contract\'s word is replaced and that of the payment is not: it is asked again, and nobody hears "reopened"', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    chain.stranger(call, 'paid');
    chain.pass(3);
    await readChain(app);
    const word = async () => (await sql<{ vouched_hash: string }[]>`SELECT vouched_hash FROM landings`)[0]!.vouched_hash;
    const before = await word();
    expect(before).toBe(chain.blocks.at(-1)!.hash);
    chain.reorganise(1);
    chain.mine();
    await readChain(app);
    expect(await word()).toBe(chain.blocks.at(-1)!.hash);
    expect((await payoutOf(sql, id)).state).toBe('paid');
    expect(await told()).not.toContain('payout.reopened');
  });
});

describe('what people are told', () => {
  it('the newest approval has ended and an older one has not: not "nothing was moved", and the older one can still pay', async () => {
    const { id, call } = await approved(app, holder, [line(1)]);
    Object.assign(app.settings, { approvalSeconds: 60 });
    await changeList(app, { holder, id, input: { version: 1, list: { lines: [line(1), line(2)] } } });
    await requestApproval(app, { holder, id, input: { version: 2, acceptWarnings: 0 } });
    chain.time(100);
    chain.pass(FINAL_AFTER + 2);
    await rounds(3);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'awaiting_approval', waiting_for: 'earlier_approval_open' });
    const view = await payoutView(app, await payoutOf(sql, id));
    expect(view.lines.map((l) => l.state)).toEqual(['waiting', 'waiting']);
    expect(view.note).toContain('an earlier approval of this payout still works');
    chain.stranger(call, 'the older one');
    await rounds(4);
    expect((await payoutOf(sql, id)).state).toBe('paid');
    expect(chain.payments()).toHaveLength(1);
  });

  it('while everything stands still nothing "matches", also for a payout that is final', async () => {
    const [one, two] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
    chain.stranger(one.call, 'one');
    chain.pass(FINAL_AFTER + 2);
    chain.stranger(two.call, 'two');
    chain.pass(3);
    await round();
    await rounds(FINAL_AFTER / 2);
    const matches = async () => [
      (await statement(app, await payoutOf(sql, one.id))).check.matches,
      (await statement(app, await payoutOf(sql, two.id))).check.matches,
    ];
    expect((await payoutOf(sql, one.id)).final).toBe(true);
    // Our own clock, so that nothing passes by itself.
    vi.useFakeTimers({ toFake: ['Date'], now: app.syncedAt });
    onTestFinished(() => void vi.useRealTimers());
    expect(await matches()).toEqual([true, true]);
    vi.setSystemTime(app.syncedAt + 31_000);
    expect(await matches()).toEqual([null, null]);
    vi.setSystemTime(app.syncedAt);
    await sql`UPDATE scan_cursor SET stopped = 'payout_desk.final_block_replaced'`;
    expect(await matches()).toEqual([null, null]);
  });
});

it('a node calls a very old block final: nothing before our own final one is asked for', async () => {
  await rounds(FINAL_AFTER + 5);
  const [{ final_number: ours }] = await sql<[{ final_number: bigint }]>`SELECT final_number FROM scan_cursor`;
  const { finalized, pastOf } = chain;
  chain.finalized = async () => chain.blocks[1]!;
  let lowest = ours;
  chain.pastOf = (of, numbers) => {
    for (const n of numbers) if (n < lowest) lowest = n;
    return pastOf(of, numbers);
  };
  await rounds(3);
  expect(app.synced).toBe(true);
  expect(lowest).toBe(ours);
  Object.assign(chain, { finalized, pastOf });
});

it('a node refuses the short way in words nobody knows: the long way, and not standing still for ever', async () => {
  chain.pastOf = () => Promise.reject(new Error('the node is busy: BlockOutOfRangeError: block height is 100 but requested was 1'));
  chain.pass(500);
  for (let i = 0; i < 4; i++) await round();
  expect(app.synced).toBe(true);
});
