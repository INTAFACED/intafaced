import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Payout } from '@intafaced/payout-desk-contract';
import {
  concat,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  hashMessage,
  http,
  pad,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from 'viem';
import { PAYOUT_DESK } from '../../src/chain/artifact.js';
import {
  authorizationNonce,
  firmTypedData,
  joinOwnerSignatures,
  listHash,
  payCall,
  safeTypedData,
  type PayLine,
} from '../../src/chain/desk.js';
import { CHAIN, TOKEN } from '../../src/chain/network.js';
import { localAccount } from '../support/local-chain.js';
import { RpcProxy } from '../support/rpc-proxy.js';
import { compile } from '../support/solidity.js';
import { codeOf, usdc, World, type Person, type TestFirm } from '../support/world.js';

/** Every way that somebody found to break the desk around the contract, done again. */
let w: World;
let proxy: RpcProxy;
beforeAll(async () => {
  // Deep enough for every reorganisation in here. What has to be final is made so with `finalize`.
  w = await World.create(inject('postgres'), { finalAfter: 120 });
  proxy = new RpcProxy(w.chain.url);
  await proxy.start();
});
beforeEach(() => {
  proxy.rule = () => undefined;
});
afterAll(async () => {
  await proxy?.stop();
  await w?.stop();
});
// A test that failed must not leave its server to the next one.
afterEach(async () => {
  await w.tidy();
});
const stranger = localAccount(4);
/** Only ever for longer than the desk remembers something. A slow computer makes it longer still, which changes nothing. */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const viaProxy = (env: Record<string, string> = {}) => w.start({ env: { PAYOUT_DESK_RPC_URL: proxy.url, ...env } });
async function onlyOnce(people: readonly Person[]): Promise<void> {
  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
}
async function deploy(code: Hex): Promise<Address> {
  const receipt = await w.chain.client.waitForTransactionReceipt({
    hash: await w.chain.client.sendTransaction({ data: code, to: null } as never),
  });
  return receipt.contractAddress!.toLowerCase() as Address;
}
/** A payout that the desk never made: signed by `firm` itself under the id of somebody's payout, ready for the contract. */
async function madeAlone(firm: TestFirm, id: Hex, lines: PayLine[]): Promise<Hex> {
  const terms = {
    contract: w.chain.contract,
    firm: firm.wallet,
    chainPayoutId: id,
    secondApprover: null,
    validBefore: (await w.chain.client.getBlock()).timestamp + 100_000n,
  };
  const total = lines.reduce((all, l) => all + l.units, 0n);
  return payCall(terms, {
    lines,
    firmSignature: await w.sign(firm.signers[0]!, firmTypedData(terms, authorizationNonce(terms, listHash(lines)), total)),
    secondSignature: '0x',
  });
}
const send = (data: Hex, to: Address = w.chain.contract) =>
  w.chain.client.sendTransaction({ account: stranger, to, data, gas: 3_000_000n });
const idOf = async (payout: Payout) => (await w.approvalOf(payout)).terms!.payout as Hex;
const someone = (): Address => `0x${randomBytes(20).toString('hex')}`;
/** Back to `before`, and on along another branch. The scanner has to walk back when the next server starts. */
async function otherBranch(before: Hex): Promise<void> {
  const { client } = w.chain;
  await client.revert({ id: before });
  await client.setNextBlockTimestamp({ timestamp: (await client.getBlock()).timestamp + 7n });
  await client.mine({ blocks: 30 });
}

describe("a firm uses its payout's number for another list", () => {
  it.each([
    ['the logs show it', false],
    ['the logs leave it out', true],
  ])('%s: that payout is over, and nobody else waits for it', async (_, hidden) => {
    await viaProxy({ PAYOUT_DESK_APPROVAL_SECONDS: '600' });
    if (hidden) proxy.rule = (call) => (call.method === 'eth_getLogs' ? 'empty' : undefined);
    const [hostile, honest] = [await w.newFirm(), await w.newFirm()];
    const people = w.people(2);
    const asked = [];
    for (let i = 0; i < 5; i++) asked.push(await w.asked(hostile, i === 0 ? people : w.people(1)));
    for (const payout of asked) await send(await madeAlone(hostile, await idOf(payout), [{ address: someone(), units: 1n }]));
    if (hidden) {
      await w.chain.client.mine({ blocks: 1 });
      await w.chain.client.increaseTime({ seconds: 700 });
    }
    await w.finalize();
    if (hidden) {
      await w.until('the search', async () => w.server.output.includes('the contract says paid'));
    }
    const good = await w.asked(honest, w.people(3));
    await w.approveAll(honest, good);
    await w.untilState(honest, good.id, 'paid');
    // While the logs leave it out those payouts cannot end, so this one waited for none of them.
    if (hidden) for (const payout of asked) expect((await w.payout(hostile, payout.id)).state).not.toBe('closed');
    proxy.rule = () => undefined;
    for (const payout of asked) {
      const over = await w.untilState(hostile, payout.id, 'closed');
      expect(over.outcome).toBe('never');
      expect(over.note).toContain('another list');
    }
    await w.until('told', async () => w.events(hostile, 'payout.closed').length === 5);
    expect((await w.received()).has(people[0]!.address)).toBe(false);
    // Nothing can be paid under these references any more, so they are free.
    expect((await w.create(hostile, people)).errors).toBe(0);
    await w.kill();
  });

  it('with the number of another firm: that firm is paid, and its statement is right even in the same transaction', async () => {
    await w.start({ relayer: false });
    const [victim, attacker] = [await w.newFirm(), await w.newFirm()];
    const people = w.people(3);
    const asked = await w.asked(victim, people);
    await w.approveAll(victim, asked);
    const real = await w.ok('GET', `/v1/payouts/${asked.id}/transaction`, { key: victim.key });
    const fake = await madeAlone(attacker, await idOf(asked), [{ address: someone(), units: 1n }]);
    const both = await deploy(
      compile(
        'Both',
        `pragma solidity 0.8.28; contract Both { function run(address to, bytes calldata a, bytes calldata b) external {
          (bool x,) = to.call(a); (bool y,) = to.call(b); require(x && y); } }`,
      ),
    );
    const abi = parseAbi(['function run(address to, bytes a, bytes b)']);
    await send(encodeFunctionData({ abi, functionName: 'run', args: [w.chain.contract, fake, real.data] }), both);
    await w.untilState(victim, asked.id, 'paid');
    expect((await w.statement(victim, asked.id)).check).toEqual({ matches: true, differences: [], transfersRead: 3 });
    await onlyOnce(people);
    await w.kill();
  });

  it('payouts that are not of this desk are not even looked up', async () => {
    await w.start();
    const known = await w.newFirm();
    await w.kill();
    // A firm of this desk, but with ids the desk never gave out.
    const looked = new Set<string>();
    proxy.rule = (call) => {
      if (call.method === 'eth_getTransactionReceipt') looked.add(String(call.params[0]));
      return undefined;
    };
    await viaProxy();
    const hashes = [];
    for (let i = 0; i < 5; i++)
      hashes.push(await send(await madeAlone(known, toHex(randomBytes(32)), [{ address: someone(), units: 1n }])));
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.approveAll(firm, asked);
    await w.untilState(firm, asked.id, 'paid');
    expect(looked.size).toBeGreaterThan(0);
    expect(hashes.filter((h) => looked.has(h))).toEqual([]);
    await w.kill();
  });
});

describe('a signature for an older list is still alive', () => {
  it('its references stay taken, and its people are warned about, however short the newer approval is', async () => {
    await w.start({ relayer: false, env: { PAYOUT_DESK_APPROVAL_SECONDS: '7200' } });
    const firm = await w.newFirm();
    const people = w.people(2);
    const bare = people.map(({ address, amount }) => ({ address, amount }));
    const first = await w.asked(firm, people);
    await w.approveAll(firm, first);
    const change = (version: number, lines: unknown) =>
      w.ok<Payout>('POST', `/v1/payouts/${first.id}/list`, { key: firm.key, body: { version, list: { lines } } });
    const changed = await change(1, w.people(1));
    // The newest version is a draft with other people, but the older one can still be paid.
    expect((await w.create(firm, bare)).problems.map((p) => p.code)).toEqual(['same_list_as_before', 'in_open_payout', 'in_open_payout']);
    expect((await w.create(firm, people)).errors).toBe(2);

    await w.kill();
    await w.start({ relayer: false, env: { PAYOUT_DESK_APPROVAL_SECONDS: '600' } });
    await w.request(firm, await change(changed.version, people));
    await w.chain.client.increaseTime({ seconds: 700 });
    await w.finalize();
    // The newest approval is over for good and the older one is not, so nobody says "nothing was moved".
    await w.until('that it says so', async () =>
      (await w.payout(firm, first.id)).note?.includes('an earlier approval of this payout still works'),
    );
    expect(await w.payout(firm, first.id)).toMatchObject({ state: 'awaiting_approval', outcome: 'open' });
    expect((await w.create(firm, people)).errors).toBe(2);
    expect((await w.create(firm, bare)).warnings).toBe(3);
    await w.chain.client.increaseTime({ seconds: 7_200 });
    await w.finalize();
    await w.until('the older one to end', async () => (await w.create(firm, people)).errors === 0);
    expect((await w.payout(firm, first.id)).state).toBe('expired');
    expect((await w.create(firm, bare)).warnings).toBe(0);
    await w.kill();
  });
});

describe('a reorganisation deeper than we count', () => {
  it('drops a transaction of ours that failed, and a later one: both numbers are used again, nobody is paid twice', async () => {
    await w.start();
    const [one, two] = [await w.newFirm(), await w.newFirm()];
    const lists = [w.people(3), w.people(3)];
    const { client } = w.chain;
    await client.mine({ blocks: 5 });
    await w.caughtUp();
    const before = await client.snapshot();
    // The firm is faster than we are, so ours fails and uses up its number.
    await client.setAutomine(false);
    const first = await w.asked(one, lists[0]!);
    await w.approveAll(one, first);
    await w.until('ours waiting', async () => (await client.getTxpoolStatus()).pending > 0, { mine: false });
    const call = await w.ok('GET', `/v1/payouts/${first.id}/transaction`, { key: one.key });
    const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
    await client.sendTransaction({ account: stranger, to: call.to, data: call.data, gas: 1_000_000n, ...fees });
    await client.mine({ blocks: 1 });
    await client.setAutomine(true);
    await w.untilState(one, first.id, 'paid');
    const failed = () => w.sql`SELECT 1 FROM relay_status WHERE status = 'reverted'`;
    await w.until('ours to be settled as failed', async () => (await failed()).length > 0);
    const second = await w.asked(two, lists[1]!);
    await w.approveAll(two, second);
    await w.untilState(two, second.id, 'paid');
    await w.kill();

    await otherBranch(before);
    expect((await w.received()).has(lists[0]![0]!.address)).toBe(false);
    await w.start();
    for (const [firm, id] of [
      [one, first.id],
      [two, second.id],
    ] as const) {
      await w.until('told that it is open again', async () => w.events(firm, 'payout.reopened')[0]);
      await w.untilState(firm, id, 'paid');
      await w.until('told that it is paid again', async () => w.events(firm, 'payout.paid').length === 2);
    }
    await onlyOnce(lists[0]!);
    await onlyOnce(lists[1]!);
    // And the desk goes on.
    const more = w.people(2);
    const third = await w.asked(one, more);
    await w.approveAll(one, third);
    await w.untilState(one, third.id, 'paid');
    await onlyOnce(more);
    await w.kill();
  });

  it('goes back to before the end of an approval: until the end is final nothing was given away, and it can still be paid', async () => {
    const env = { PAYOUT_DESK_APPROVAL_SECONDS: '3000' };
    await w.start({ env });
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.chain.client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await w.chain.client.snapshot();
    await w.chain.client.increaseTime({ seconds: 3_100 });
    const waiting = await w.until('the time to be over', async () => {
      const payout = await w.payout(firm, asked.id);
      return payout.note?.includes('time to approve and pay is over') && payout;
    });
    expect(waiting).toMatchObject({ state: 'awaiting_approval', final: false });
    expect((await w.create(firm, people)).errors).toBe(2);
    await w.kill();
    await otherBranch(before);
    await w.start({ env });
    await w.approveAll(firm, asked);
    await w.untilState(firm, asked.id, 'paid');
    expect(w.events(firm, 'payout.expired')).toEqual([]);
    await onlyOnce(people);
    await w.kill();
  });

  /** The tester's A: our transaction failed because the firm's wallet used the number for another list first. */
  it('cannot pay a reference twice: it stays taken until the end of the first payout is final', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(1);
    const { client } = w.chain;
    await client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await client.snapshot();
    const first = await w.asked(firm, people);
    const other = await madeAlone(firm, await idOf(first), [{ address: someone(), units: 1n }]);
    await client.setAutomine(false);
    await w.approveAll(firm, first);
    await w.until('ours waiting', async () => (await client.getTxpoolStatus()).pending > 0, { mine: false });
    const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
    await client.sendTransaction({ account: stranger, to: w.chain.contract, data: other, gas: 1_000_000n, ...fees });
    await client.mine({ blocks: 1 });
    await client.setAutomine(true);
    const waiting = await w.until('the reason', async () => {
      const payout = await w.payout(firm, first.id);
      return payout.note?.includes('another list') && payout;
    });
    expect(waiting.outcome).toBe('open');
    // Nobody can make the second payout that would pay this person again.
    const second = await w.create(firm, people);
    expect(second.problems.map((p) => p.code)).toContain('reference_already_used');
    expect(second.errors).toBe(1);
    await w.kill();
    await otherBranch(before);
    await w.start();
    // The request and the approval are older than the branch, so the first payout is simply paid.
    await w.untilState(firm, first.id, 'paid');
    await w.untilFinal(firm, first.id);
    expect((await w.create(firm, people)).errors).toBe(1);
    await onlyOnce(people);
    expect((await w.takenFrom(firm)).length).toBe(1);
    await w.kill();
  });

  /** The tester's B: the person came back because USDC blocked the address, and on the other branch it does not. */
  it('cannot pay somebody at two addresses: a retry waits until the first payout is final', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(2).map(({ address, amount }) => ({ address, amount }));
    const asked = await w.asked(firm, people);
    await w.chain.client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await w.chain.client.snapshot();
    await w.chain.block(people[0]!.address);
    await w.approveAll(firm, asked);
    expect((await w.untilState(firm, asked.id, 'paid')).result?.returnedPeople).toBe(1);
    const retry = () => w.call('POST', `/v1/payouts/${asked.id}/retry`, { key: firm.key });
    expect((await retry()).body.error?.code).toBe('payout_desk.not_possible_now');
    await w.kill();
    await otherBranch(before);
    await w.start();
    await w.until('paid on the other branch', async () => (await w.received()).has(people[0]!.address));
    await w.untilFinal(firm, asked.id);
    expect((await w.payout(firm, asked.id)).result?.returnedPeople).toBe(0);
    for (const p of people) expect((await w.received()).get(p.address)).toEqual([usdc(p.amount)]);
    // Everybody was paid on the other branch, so there is nobody to pay again.
    expect((await retry()).body.error?.code).toBe('payout_desk.nothing_came_back');
    await w.kill();
  });

  it('happens while the node does not show it: nothing is sent on an old picture, and both payouts are paid once', async () => {
    await viaProxy();
    const [one, two] = [await w.newFirm(), await w.newFirm()];
    const lists = [w.people(2), w.people(2)];
    const { client } = w.chain;
    await client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await client.snapshot();
    const first = await w.asked(one, lists[0]!);
    await w.approveAll(one, first);
    await w.untilState(one, first.id, 'paid');
    let [rounds, refused] = [0, 0];
    proxy.rule = (call) => {
      if (call.method !== 'eth_getBlockByNumber') return undefined;
      // Every round begins with this question.
      if (call.params[0] === 'finalized') rounds++;
      if (/^[a-z]+$/.test(String(call.params[0]))) return undefined;
      refused++;
      return 'fail';
    };
    await otherBranch(before);
    const second = await w.asked(two, lists[1]!);
    await w.approveAll(two, second);
    const since = rounds;
    await w.until('five more rounds', async () => rounds > since + 5, { mine: false });
    expect(refused).toBeGreaterThan(0);
    expect((await w.received()).has(lists[1]![0]!.address)).toBe(false);
    proxy.rule = () => undefined;
    await w.untilState(two, second.id, 'paid');
    await w.until('told that the first is open again', async () => w.events(one, 'payout.reopened')[0]);
    await w.untilState(one, first.id, 'paid');
    await onlyOnce(lists.flat());
    await w.kill();
  });

  it('moves a paid payout to another block between two looks, with another outcome: the firm is told at once', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.chain.client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await w.chain.client.snapshot();
    await w.chain.block(people[0]!.address);
    await w.approveAll(firm, asked);
    await w.untilState(firm, asked.id, 'paid');
    const call = await w.sql<{ data: Hex }[]>`SELECT data FROM relay_jobs WHERE payout_id = ${asked.id}`;
    await w.until('told', async () => w.events(firm, 'payout.paid')[0]);
    await w.kill();
    await w.chain.client.revert({ id: before });
    await send(call[0]!.data);
    await w.chain.client.mine({ blocks: 20 });
    await w.start();
    await w.until('told again', async () => w.events(firm, 'payout.paid').length === 2);
    expect(w.events(firm, 'payout.reopened').length).toBe(1);
    const results = w.events(firm, 'payout.paid').map((e) => e.data.payout.result.returnedPeople);
    expect(results).toEqual([1, 0]);
    expect((await w.payout(firm, asked.id)).final).toBe(false);
    await onlyOnce(people);
    await w.kill();
  });

  /** The tester's E. */
  it('drops a payout that was only seen while the server is down, and a shorter time counts afterwards: it is not left behind', async () => {
    const env = { PAYOUT_DESK_APPROVAL_SECONDS: '3000' };
    await w.start({ env: { ...env, PAYOUT_DESK_PAID_AFTER_SECONDS: '7' } });
    const firm = await w.newFirm();
    const people = w.people(2);
    await w.chain.client.mine({ blocks: 2 });
    await w.caughtUp();
    const before = await w.chain.client.snapshot();
    const asked = await w.asked(firm, people);
    await w.approveAll(firm, asked);
    await w.untilState(firm, asked.id, 'seen', { mine: false });
    await w.kill();
    await otherBranch(before);
    await w.chain.client.increaseTime({ seconds: 3_100 });
    await w.finalize();
    await w.start({ env: { ...env, PAYOUT_DESK_PAID_AFTER_SECONDS: '1' } });
    await w.untilState(firm, asked.id, 'expired');
    expect((await w.create(firm, people)).errors).toBe(0);
    await w.kill();
  });

  it('opens a failed transaction of a withdrawn payout: its number is used up by nothing, nobody is paid', async () => {
    await w.start();
    const people = w.people(2);
    const total = people.reduce((all, p) => all + usdc(p.amount), 0n);
    const [firm, other] = [await w.newFirm('one', total), await w.newFirm()];
    const { client } = w.chain;
    await client.setBalance({ address: firm.wallet, value: 10n ** 18n });
    await client.mine({ blocks: 5 });
    await w.caughtUp();
    const before = await client.snapshot();
    await client.setAutomine(false);
    const asked = await w.asked(firm, people);
    await w.approveAll(firm, asked);
    await w.until('ours waiting', async () => (await client.getTxpoolStatus()).pending > 0, { mine: false });
    const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
    const abi = parseAbi(['function transfer(address to, uint256 value) returns (bool)']);
    const args = [stranger.address, 1n] as const;
    await client.writeContract({ account: firm.signers[0]!, address: TOKEN, abi, functionName: 'transfer', args, gas: 100_000n, ...fees });
    await client.mine({ blocks: 1 });
    await client.setAutomine(true);
    const ours = () => w.sql<{ state: string; empty: boolean }[]>`
      SELECT t.status AS state, t.empty FROM relay_status t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id}`;
    await w.until('ours to have failed', async () => (await ours())[0]?.state === 'reverted');
    await w.untilState(firm, asked.id, 'approved');
    expect(await w.ok('POST', `/v1/payouts/${asked.id}/withdraw`, { key: firm.key })).toMatchObject({ state: 'withdrawn' });
    await w.kill();
    // On the other branch the money is still there, so the old transaction would work.
    await otherBranch(before);
    expect(await w.balance(firm.wallet)).toBe(total);
    await w.start();
    await w.until('the empty one', async () => (await ours()).some((t) => t.empty && t.state === 'succeeded'));
    const more = w.people(2);
    const good = await w.asked(other, more);
    await w.approveAll(other, good);
    await w.untilState(other, good.id, 'paid');
    await onlyOnce(more);
    expect(await w.balance(firm.wallet)).toBe(total);
    expect((await w.payout(firm, asked.id)).state).toBe('withdrawn');
    await w.kill();
  });

  it('was shown wrongly by a node on another branch: every block is read again when it is final, and the real one is found', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.approveAll(firm, asked);
    await w.untilState(firm, asked.id, 'paid');
    // What such a node would have made us write down.
    await w.sql`UPDATE landings SET block_hash = ${toHex(randomBytes(32))}, tx_hash = ${toHex(randomBytes(32))} WHERE payout_id = ${asked.id}`;
    await w.untilFinal(firm, asked.id);
    expect((await w.statement(firm, asked.id)).check.matches).toBe(true);
    await onlyOnce(people);
    expect((await w.takenFrom(firm)).length).toBe(1);
    await w.kill();
  });
});

describe('a Safe changes how many owners must sign', () => {
  const threshold = (firm: TestFirm, n: number) =>
    w.chain.client.setStorageAt({ address: firm.wallet, index: 4, value: toHex(n, { size: 32 }) });

  it('more, after everybody had signed: everybody approves again, and one alone is not enough', async () => {
    await w.start({ relayer: false });
    const firm = await w.newFirm('safe');
    await threshold(firm, 1);
    await pause(5_500);
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.approve(asked, firm.signers[0]!);
    expect((await w.payout(firm, asked.id)).state).toBe('approved');
    await threshold(firm, 2);
    await w.kill();
    await w.start();
    const waiting = await w.untilState(firm, asked.id, 'awaiting_approval');
    expect(waiting.approval).toMatchObject({ needed: 2 });
    expect(waiting.approval!.approvers.every((a) => a.approvedAt === null)).toBe(true);
    expect(waiting.note).toContain('Everybody has to approve again');
    expect((await w.approve(asked, firm.signers[1]!)).payout.state).toBe('awaiting_approval');
    await w.approve(asked, firm.signers[0]!);
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(people);
    await w.kill();
  });

  it('fewer, so that enough have signed already: one of them confirms again and it is paid', async () => {
    await w.start();
    const firm = await w.newFirm('safe');
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.approve(asked, firm.signers[0]!);
    expect((await w.payout(firm, asked.id)).state).toBe('awaiting_approval');
    await threshold(firm, 1);
    await pause(5_500);
    await w.approve(asked, firm.signers[0]!);
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(people);
    await w.kill();
  });
});

describe('a Safe removes an owner', () => {
  const abi = parseAbi([
    'function getOwners() view returns (address[])',
    'function removeOwner(address prevOwner, address owner, uint256 _threshold)',
    'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)',
  ]);
  const nobody = '0x0000000000000000000000000000000000000000';
  /** What the Safe itself does: a real transaction, sent by the owner who stays. Two signatures are needed before and after. */
  async function remove(firm: TestFirm, gone: Address, stays: PrivateKeyAccount): Promise<void> {
    const { client } = w.chain;
    const threshold = (count: number) => client.setStorageAt({ address: firm.wallet, index: 4, value: toHex(count, { size: 32 }) });
    const owners = await client.readContract({ address: firm.wallet, abi, functionName: 'getOwners' });
    const at = owners.findIndex((o) => o.toLowerCase() === gone.toLowerCase());
    const before = at === 0 ? '0x0000000000000000000000000000000000000001' : owners[at - 1]!;
    const data = encodeFunctionData({ abi, functionName: 'removeOwner', args: [before, gone, 1n] });
    await client.setBalance({ address: stays.address, value: 10n ** 18n });
    await threshold(1);
    // An owner who sends it does not have to sign it as well.
    const own = concat([pad(stays.address), pad('0x0'), '0x01']);
    const args = [firm.wallet, 0n, data, 0, 0n, 0n, 0n, nobody, nobody, own] as const;
    const hash = await client.writeContract({
      account: stays,
      address: firm.wallet,
      abi,
      functionName: 'execTransaction',
      args,
      gas: 300_000n,
    });
    expect((await client.waitForTransactionReceipt({ hash })).status).toBe('success');
    expect(await client.readContract({ address: firm.wallet, abi, functionName: 'getOwners' })).not.toContain(gone);
    await threshold(2);
  }

  it('that owner cannot finish a sign-in, change settings or approve, not even in the same second', async () => {
    await w.start();
    const firm = await w.newFirm('safe');
    const [gone, stays] = [firm.signers[0]!, firm.signers[1]!];
    const asked = await w.asked(firm, w.people(1));
    await w.approve(asked, stays);
    const approval = await w.approvalBody(asked, gone);
    const signIn = await w.signIn(gone, firm.wallet);
    const settings = { name: 'Mine', secondApprover: null, maxPerPerson: null, maxPerPayout: null };
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: gone.address, safe: firm.wallet, settings } });
    const change = { message, signature: await gone.signMessage({ message }) };
    await remove(firm, gone.address, stays);
    // Somebody opens the page, so that the desk has just looked at the Safe.
    await w.approvalOf(asked);
    expect((await w.call('POST', '/v1/firms', { body: { name: 'Mine', ...signIn } })).body.error?.code).toBe('payout_desk.sign_in_invalid');
    expect((await w.call('POST', '/v1/firm/settings', { body: change })).body.error?.code).toBe('payout_desk.sign_in_invalid');
    const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
    expect((await w.call('POST', path, { body: approval })).body.error?.code).toBe('payout_desk.not_an_approver');
    const row = await w.sql<{ state: string }[]>`SELECT state FROM payouts WHERE id = ${asked.id}`;
    expect(row[0]!.state).toBe('awaiting_approval');
    await w.kill();
  });

  it('no key ends because a node answers oddly about the Safe, or not at all', async () => {
    await viaProxy();
    const firm = await w.newFirm('safe');
    const { apiKey } = await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'full', revokeOthers: false } });
    const about = (call: { params: unknown[] }) =>
      JSON.stringify(call.params[0]).toLowerCase().includes(firm.wallet.slice(2).toLowerCase());
    for (const [method, fault] of [
      ['eth_getCode', 'nothing there'],
      ['eth_call', 'nothing there'],
      ['eth_call', 'odd error'],
      ['eth_call', 'fail'],
    ] as const) {
      let asked = 0;
      proxy.rule = (call) => (call.method === method && about(call) && ++asked ? fault : undefined);
      // Longer than the desk remembers a Safe, so that it really asks.
      await pause(5_500);
      for (const key of [firm.key, apiKey]) expect((await w.call('GET', '/v1/firm', { key })).status, `${method}: ${fault}`).toBe(200);
      expect(asked, `${method}: ${fault}`).toBeGreaterThan(0);
    }
    proxy.rule = () => undefined;
    await pause(5_500);
    for (const key of [firm.key, apiKey]) expect((await w.call('GET', '/v1/firm', { key })).status).toBe(200);
    expect((await w.sql`SELECT 1 FROM firm_keys WHERE firm_id = ${firm.id} AND revoked_at IS NOT NULL`).length).toBe(0);
    await w.kill();
  });

  it('the session and every key of that owner end, those of the others go on', async () => {
    await w.start();
    const firm = await w.newFirm('safe');
    const [gone, stays] = [firm.signers[0]!, firm.signers[1]!];
    const session = async (who: PrivateKeyAccount) =>
      (await w.ok('POST', '/v1/firms', { body: { name: 'x', ...(await w.signIn(who, firm.wallet)) } })).sessionKey as string;
    const key = async (from: string, scope: string) =>
      (await w.ok('POST', '/v1/keys', { key: from, body: { scope, revokeOthers: false } })).apiKey as string;
    const [theirs, others] = [await session(gone), await session(stays)];
    const lost = [theirs, firm.key, await key(theirs, 'full'), await key(theirs, 'prepare')];
    const kept = [others, await key(others, 'full'), await key(others, 'prepare')];
    const reads = async (k: string) => (await w.call('GET', '/v1/firm', { key: k })).status;
    for (const k of [...lost, ...kept]) expect(await reads(k)).toBe(200);
    await remove(firm, gone.address, stays);
    await pause(5_500);
    for (const k of kept) expect(await reads(k)).toBe(200);
    for (const k of lost) expect(await reads(k)).toBe(401);
    await w.kill();
  });
});

describe('one firm against everybody', () => {
  it('a wallet that says yes when asked and no on the chain: we wait longer each time and then stop paying for it', async () => {
    // After its first failure it waits for five minutes, the longest there is.
    await w.start({ env: { PAYOUT_DESK_RELAY_RETRY_SECONDS: '3600' } });
    const moody = await deploy(
      compile(
        'Moody',
        `pragma solidity 0.8.28; contract Moody { function isValidSignature(bytes32, bytes calldata) external view returns (bytes4) {
          return tx.gasprice == 0 ? bytes4(0x1626ba7e) : bytes4(0); } }`,
      ),
    );
    const signature = `0x${'11'.repeat(65)}` as Hex;
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: moody } });
    const { sessionKey: key, firm } = await w.ok('POST', '/v1/firms', { body: { name: 'Moody', message, signature } });
    await w.chain.mint(moody, usdc(1_000));
    const hostile = { id: firm.id, wallet: moody, signers: [], key, hook: '' };
    const asked = await w.asked(hostile, w.people(1));
    await w.ok('POST', `/v1/approvals/${codeOf(asked.approveUrl!)}`, { body: { version: 1, wallet: moody, signature } });
    const sent = () => w.sql`SELECT 1 FROM relay_transactions t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id}`;
    await w.until('the first failure', async () => (await w.payout(hostile, asked.id)).note !== null && (await sent()).length === 1);
    // Others are paid meanwhile, and not after it.
    const good = await w.newFirm();
    const people = w.people(2);
    const other = await w.asked(good, people);
    await w.approveAll(good, other);
    await w.untilState(good, other.id, 'paid');
    expect((await sent()).length).toBe(1);
    await w.kill();
    await w.sql`UPDATE relay_jobs SET next_try_at = now() WHERE payout_id = ${asked.id}`;
    await w.start();
    await w.until('that we stop', async () => (await w.payout(hostile, asked.id)).note?.includes('failed on the chain several times'));
    expect((await sent()).length).toBe(5);
    await w.kill();
  });

  it('a list cannot be changed without end', async () => {
    await w.start();
    const firm = await w.newFirm();
    const draft = await w.create(firm, w.people(1));
    await w.sql`UPDATE payouts SET version = 100 WHERE id = ${draft.id}`;
    await w.sql`INSERT INTO payout_versions SELECT payout_id, 100, people, total, list_hash, problems, errors, warnings FROM payout_versions WHERE payout_id = ${draft.id}`;
    const change = await w.call('POST', `/v1/payouts/${draft.id}/list`, {
      key: firm.key,
      body: { version: 100, list: { lines: w.people(1) } },
    });
    expect(change.body.error?.code).toBe('payout_desk.list_locked');
    await w.kill();
  });

  it('one owner of a Safe cannot take over a desk that the whole Safe opened', async () => {
    await w.start();
    const [owner, second] = [localAccount(2), localAccount(3)];
    const safe = await w.chain.newSafe([owner.address, second.address], 2);
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: safe } });
    const digest = safeTypedData(safe, hashMessage(message));
    const signatures = await Promise.all(
      [owner, second].map(async (o) => ({ approver: o.address, signature: await w.sign(o as never, digest) })),
    );
    await w.ok('POST', '/v1/firms', { body: { name: 'Whole Safe', message, signature: joinOwnerSignatures(signatures) } });
    const settings = { name: 'Mine', secondApprover: null, maxPerPerson: null, maxPerPayout: null };
    const alone = await w.ok('POST', '/v1/sign-in', { body: { wallet: owner.address, safe, settings } });
    const taken = await w.call('POST', '/v1/firm/settings', {
      body: { message: alone.message, signature: await owner.signMessage({ message: alone.message }) },
    });
    expect(taken.body.error?.code).toBe('payout_desk.sign_in_invalid');
    const session = await w.call('POST', '/v1/firms', { body: { name: 'Mine', ...(await w.signIn(owner as never, safe)) } });
    expect(session.body.error?.code).toBe('payout_desk.sign_in_invalid');
    await w.kill();
  });
});

describe('smaller holes', () => {
  /** The tester's D. */
  it('a signature that signs in cannot change settings, and one for settings sets exactly those and cannot sign in', async () => {
    await w.start();
    const firm = await w.newFirm('two');
    await w.settings(firm, { secondApprover: firm.signers[1]!.address, maxPerPerson: '50' });
    const settings = { name: 'x', secondApprover: null, maxPerPerson: null, maxPerPayout: null };
    const signIn = await w.signIn(firm.signers[0]!);
    const stolen = await w.call('POST', '/v1/firm/settings', { body: { ...signIn, ...settings } });
    expect(stolen.body.error?.code).toBe('payout_desk.sign_in_invalid');
    const wallet = firm.signers[0]!;
    const change = { ...settings, name: 'New name', secondApprover: firm.signers[1]!.address, maxPerPayout: '70' };
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: wallet.address, settings: change } });
    for (const part of ['Change the settings', firm.signers[1]!.address, '70 USDC', 'no limit of its own', '"New name"'])
      expect(message).toContain(part);
    const proof = { message, signature: await wallet.signMessage({ message }) };
    expect((await w.call('POST', '/v1/firms', { body: { name: 'x', ...proof } })).body.error?.code).toBe('payout_desk.sign_in_invalid');
    // What the request adds to it does not count.
    expect(await w.ok('POST', '/v1/firm/settings', { body: { ...proof, ...settings } })).toMatchObject(change);
    await w.kill();
  });

  /** The tester's F. */
  it('a payout whose time ends while our transaction waits: its number goes to an empty one, and nothing is raised for it', async () => {
    await w.start({ env: { PAYOUT_DESK_APPROVAL_SECONDS: '600', PAYOUT_DESK_RELAY_BUMP_SECONDS: '3600' } });
    const firm = await w.newFirm();
    const people = w.people(2);
    const { client } = w.chain;
    const asked = await w.asked(firm, people);
    await client.setAutomine(false);
    await w.approveAll(firm, asked);
    await w.until('ours waiting', async () => (await client.getTxpoolStatus()).pending > 0, { mine: false });
    const [ours] = await w.sql<{ tx_hash: Hex }[]>`
      SELECT t.tx_hash FROM relay_transactions t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id}`;
    await w.kill();
    await client.dropTransaction({ hash: ours!.tx_hash });
    await client.increaseTime({ seconds: 700 });
    await client.mine({ blocks: 1 });
    await client.setAutomine(true);
    // The next server finds it old enough for a higher fee and over at the same moment.
    await w.sql`UPDATE relay_transactions SET created_at = created_at - interval '1 hour' WHERE tx_hash = ${ours!.tx_hash}`;
    await w.start({ env: { PAYOUT_DESK_APPROVAL_SECONDS: '600', PAYOUT_DESK_RELAY_BUMP_SECONDS: '60' } });
    await w.until('the empty one', async () => {
      const rows = await w.sql<{ empty: boolean; status: string }[]>`
        SELECT t.empty, t.status FROM relay_status t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id}`;
      return rows.some((t) => t.empty && t.status === 'succeeded');
    });
    const sent = await w.sql`
      SELECT 1 FROM relay_transactions t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id} AND NOT t.empty`;
    expect(sent.length).toBe(1);
    await w.finalize();
    await w.untilState(firm, asked.id, 'expired');
    expect((await w.received()).has(people[0]!.address)).toBe(false);
    await w.kill();
  });

  it('this database refuses another payout contract, even one with the same code', async () => {
    await w.start();
    await w.kill();
    const other = await deploy(PAYOUT_DESK.creationCode);
    await expect(w.start({ env: { PAYOUT_DESK_CONTRACT: other } })).rejects.toThrow('payout_desk.contract_changed');
  });

  it('a wallet contract cannot send our server to an address of its choice', async () => {
    let hits = 0;
    const inside = createServer((_, res) => {
      hits++;
      res.end('{"data":"0x"}');
    });
    await new Promise<void>((resolve) => inside.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(inside.address() as AddressInfo).port}/`;
    const trap = await deploy(
      `${compile(
        'Trap',
        `pragma solidity 0.8.28; contract Trap { string u; constructor(string memory x) { u = x; }
          error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);
          fallback() external { string[] memory l = new string[](1); l[0] = u; revert OffchainLookup(address(this), l, "", 0x12345678, ""); } }`,
      )}${encodeAbiParameters([{ type: 'string' }], [url]).slice(2)}`,
    );
    // An ordinary client walks into it, so the trap works.
    const careless = createPublicClient({ chain: CHAIN, transport: http(w.chain.url) });
    const owners = { address: trap, abi: parseAbi(['function getOwners() view returns (address[])']), functionName: 'getOwners' } as const;
    await careless.readContract(owners).catch(() => undefined);
    expect(hits).toBeGreaterThan(0);
    hits = 0;
    await w.start();
    const reply = await w.call('POST', '/v1/sign-in', { body: { wallet: stranger.address, safe: trap } });
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expect(hits).toBe(0);
    inside.close();
    await w.kill();
  });

  it('the warning that an amount of a program can be read in two ways is still there when approval is asked for', async () => {
    await w.start();
    const firm = await w.newFirm();
    const body = { title: 'Two ways', list: { lines: [{ address: someone(), amount: '1.250' }] } };
    const made = await w.ok<Payout>('POST', '/v1/payouts', { key: firm.key, idempotencyKey: 'two-ways', body });
    expect(made.warnings).toBe(1);
    const ask = (acceptWarnings: number) =>
      w.call<Payout>('POST', `/v1/payouts/${made.id}/request`, { key: firm.key, body: { version: 1, acceptWarnings } });
    expect((await ask(0)).status).toBe(409);
    expect((await ask(1)).body.problems).toEqual(made.problems);
    await w.kill();
  });

  it('a withdrawn retry can be made again', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.chain.block(people[0]!.address);
    await w.approveAll(firm, asked);
    await w.untilFinal(firm, asked.id);
    const retry = () => w.ok<Payout>('POST', `/v1/payouts/${asked.id}/retry`, { key: firm.key });
    const first = await retry();
    expect((await retry()).id).toBe(first.id);
    await w.ok('POST', `/v1/payouts/${first.id}/withdraw`, { key: firm.key });
    const second = await retry();
    expect(second.id).not.toBe(first.id);
    expect((await w.payout(firm, asked.id)).retriedBy).toBe(second.id);
    await w.kill();
  });

  it('two approvals of one payout at two servers that both send: one payment', async () => {
    const [a, b] = [await w.start(), await w.start()];
    const firm = await w.newFirm('two');
    const people = w.people(5);
    const asked = await w.asked(firm, people);
    const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
    const bodies = await Promise.all(firm.signers.map((s) => w.approvalBody(asked, s)));
    await Promise.all([a, b].flatMap((server) => bodies.map((body) => w.ok('POST', path, { body, server }))));
    await w.untilState(firm, asked.id, 'paid');
    await w.chain.client.mine({ blocks: 10 });
    // Both have been past it: the same firm's next payout is paid.
    const next = await w.asked(firm, w.people(1));
    await w.approveAll(firm, next);
    await w.untilState(firm, next.id, 'paid');
    await onlyOnce(people);
    expect((await w.sql`SELECT 1 FROM relay_jobs WHERE payout_id = ${asked.id}`).length).toBe(1);
    const about = w.events(firm, 'payout.paid').filter((e) => e.data.payout.id === asked.id);
    expect(new Set(about.map((e) => e.id)).size).toBe(1);
    await w.kill(a);
    await w.kill(b);
  });
});
