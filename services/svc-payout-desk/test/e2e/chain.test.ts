import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Payout } from '@intafaced/payout-desk-contract';
import { parseAbi, type Address } from 'viem';
import { TOKEN } from '../../src/chain/network.js';
import { localAccount } from '../support/local-chain.js';
import { RpcProxy } from '../support/rpc-proxy.js';
import { codeOf, usdc, World, type Person, type TestFirm } from '../support/world.js';

/** The chain and the node doing what chains and nodes do. Payments are counted on the chain. */
let w: World;
let proxy: RpcProxy;
beforeAll(async () => {
  // So deep that no test here reaches a final block by accident.
  w = await World.create(inject('postgres'), { finalAfter: 200 });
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
const relayer = localAccount(0);
const viaProxy = (env: Record<string, string> = {}) => w.start({ env: { PAYOUT_DESK_RPC_URL: proxy.url, ...env } });

async function onlyOnce(firm: TestFirm, people: readonly Person[]): Promise<void> {
  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
  expect((await w.takenFrom(firm)).length).toBe(1);
}
async function approved(firm: TestFirm, people: readonly Person[]): Promise<Payout> {
  const asked = await w.asked(firm, people);
  await w.approveAll(firm, asked);
  return asked;
}
/** Stops automatic blocks while `work` runs. */
async function held<T>(work: () => Promise<T>): Promise<T> {
  await w.chain.client.setAutomine(false);
  try {
    return await work();
  } finally {
    await w.chain.client.setAutomine(true);
  }
}
const pending = () => w.until('a waiting transaction', async () => (await w.chain.client.getTxpoolStatus()).pending > 0, { mine: false });

describe('a reorganisation', () => {
  it('drops a payout that was only seen: it goes back, lands again, and is paid once', async () => {
    await w.start({ env: { PAYOUT_DESK_PAID_AFTER_SECONDS: '7' } });
    const firm = await w.newFirm();
    const people = w.people(10);
    const { client } = w.chain;
    await client.mine({ blocks: 10 });
    const before = await client.snapshot();
    const asked = await approved(firm, people);
    await w.untilState(firm, asked.id, 'seen', { mine: false });
    // Back to before the payout, and on along another branch without it.
    await client.revert({ id: before });
    await client.setNextBlockTimestamp({ timestamp: (await client.getBlock()).timestamp + 5n });
    await client.mine({ blocks: 4 });
    expect((await w.received()).has(people[0]!.address)).toBe(false);
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    expect(w.events(firm, 'payout.reopened')).toEqual([]);
    expect((await w.statement(firm, asked.id)).check.matches).toBe(true);
    await w.kill();
  });

  it('deeper than we count: the firm is told, and everybody is still paid once', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(5);
    const { client } = w.chain;
    await client.mine({ blocks: 5 });
    // The scanner must remember a block from before the split.
    await w.caughtUp();
    const before = await client.snapshot();
    const asked = await approved(firm, people);
    await w.untilState(firm, asked.id, 'paid');
    await w.kill();
    await client.revert({ id: before });
    await client.setNextBlockTimestamp({ timestamp: (await client.getBlock()).timestamp + 7n });
    await client.mine({ blocks: 30 });
    await w.start();
    await w.until('told that it is open again', async () => w.events(firm, 'payout.reopened')[0]);
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    await w.until('told again', async () => w.events(firm, 'payout.paid').length === 2);
    await w.kill();
  });
});

describe('a replaced transaction', () => {
  it('ours, with a higher fee: only one of the two lands', async () => {
    await w.start({ env: { PAYOUT_DESK_RELAY_BUMP_SECONDS: '1' } });
    const firm = await w.newFirm();
    const people = w.people(4);
    const asked = await held(async () => {
      const payout = await approved(firm, people);
      await w.until(
        'a second version',
        async () => {
          const [row] = await w.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM relay_transactions t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${payout.id}`;
          return row!.n >= 2;
        },
        { mine: false },
      );
      return payout;
    });
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    await w.kill();
  });

  it('by something else from the same account: it is sent again under the next number, and paid once', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(4);
    const asked = await held(async () => {
      const payout = await approved(firm, people);
      await pending();
      const { client } = w.chain;
      const nonce = await client.getTransactionCount({ address: relayer.address, blockTag: 'latest' });
      const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
      await client.sendTransaction({ account: relayer, to: relayer.address, value: 0n, nonce, ...fees });
      await client.mine({ blocks: 1 });
      expect((await w.received()).has(people[0]!.address)).toBe(false);
      return payout;
    });
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    // Somebody else has our account: that is said.
    expect(w.server.output.split('relayer_account_shared').length).toBe(2);
    expect((await w.ok('GET', '/ready')).relayerAccountShared).toBe(true);
    await w.kill();
  });

  it('by the firm itself, a moment before ours: ours fails, and the payout counts once', async () => {
    await w.start();
    const firm = await w.newFirm();
    const people = w.people(4);
    const asked = await held(async () => {
      const payout = await approved(firm, people);
      await pending();
      const call = await w.ok('GET', `/v1/payouts/${payout.id}/transaction`, { key: firm.key });
      const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
      await w.chain.client.sendTransaction({ account: localAccount(4), to: call.to, data: call.data, gas: 1_000_000n, ...fees });
      await w.chain.client.mine({ blocks: 1 });
      return payout;
    });
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    expect((await w.statement(firm, asked.id)).networkCostPaidBy).toBe(localAccount(4).address);
    await w.until('ours to be closed', async () => {
      const rows =
        await w.sql`SELECT 1 FROM relay_status t JOIN relay_jobs j ON j.id = t.job_id WHERE j.payout_id = ${asked.id} AND t.status IN ('open', 'mined')`;
      return rows.length === 0;
    });
    await w.kill();
  });
});

describe('the money', () => {
  it('is spent between the approval and our transaction: nothing moves, it says so, and pays once there is enough', async () => {
    await w.start();
    const people = w.people(3);
    const total = people.reduce((all, p) => all + usdc(p.amount), 0n);
    const firm = await w.newFirm('one', total);
    const { client } = w.chain;
    await client.setBalance({ address: firm.wallet, value: 10n ** 18n });
    const asked = await held(async () => {
      const payout = await approved(firm, people);
      await pending();
      const fees = { maxPriorityFeePerGas: 10n ** 12n, maxFeePerGas: 2n * 10n ** 12n };
      const abi = parseAbi(['function transfer(address to, uint256 value) returns (bool)']);
      const args = [localAccount(7).address, 1n] as const;
      await client.writeContract({
        account: firm.signers[0]!,
        address: TOKEN,
        abi,
        functionName: 'transfer',
        args,
        gas: 100_000n,
        ...fees,
      });
      await client.mine({ blocks: 1 });
      return payout;
    });
    const waiting = await w.until('the reason', async () => {
      const payout = await w.payout(firm, asked.id);
      return payout.state === 'approved' && payout.note?.includes('does not hold enough') && payout;
    });
    expect(waiting.outcome).toBe('open');
    expect((await w.received()).has(people[0]!.address)).toBe(false);
    await w.chain.mint(firm.wallet, 1n);
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    await w.kill();
  });
});

describe('a node that cannot be trusted', () => {
  it('leaves a payout out of the logs: the receipt and the contract still show it', async () => {
    // Without our relayer nobody holds a receipt. Then the contract itself is asked before the payout is called expired.
    for (const relays of [true, false]) {
      proxy.rule = (call) => (call.method === 'eth_getLogs' ? 'empty' : undefined);
      await w.start({ relayer: relays, env: { PAYOUT_DESK_RPC_URL: proxy.url, PAYOUT_DESK_APPROVAL_SECONDS: '600' } });
      const firm = await w.newFirm();
      const people = w.people(2);
      const asked = await approved(firm, people);
      if (!relays) {
        const call = await w.ok('GET', `/v1/payouts/${asked.id}/transaction`, { key: firm.key });
        await w.chain.client.sendTransaction({ account: localAccount(4), to: call.to as Address, data: call.data });
        await w.chain.client.mine({ blocks: 1 });
        await w.chain.client.increaseTime({ seconds: 700 });
        await w.finalize();
        await w.until('the contract to be asked', async () => w.server.output.includes('the contract says paid'));
        expect((await w.payout(firm, asked.id)).state).not.toBe('expired');
        proxy.rule = () => undefined;
      }
      await w.untilState(firm, asked.id, 'paid');
      await onlyOnce(firm, people);
      expect(w.events(firm, 'payout.expired')).toEqual([]);
      await w.kill();
    }
  });

  it('takes our transaction and answers with an error: it is not sent as a second one', async () => {
    await viaProxy();
    const firm = await w.newFirm();
    const people = w.people(3);
    let lost = 0;
    proxy.rule = (call) => (call.method === 'eth_sendRawTransaction' && lost++ < 3 ? 'lose the answer' : undefined);
    const asked = await approved(firm, people);
    await w.untilState(firm, asked.id, 'paid');
    expect(lost).toBeGreaterThan(0);
    await onlyOnce(firm, people);
    await w.kill();
  });

  it('is down for a while: nothing is concluded from that, and it goes on afterwards', async () => {
    await viaProxy({ PAYOUT_DESK_APPROVAL_SECONDS: '3600' });
    const firm = await w.newFirm();
    const people = w.people(3);
    const asked = await w.asked(firm, people);
    const body = await w.approvalBody(asked, firm.signers[0]!);
    proxy.rule = () => 'fail';
    const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
    // The signature of an ordinary wallet is checked here and needs no node. Everything else waits.
    expect((await w.ok('POST', path, { body })).payout.state).toBe('approved');
    // The page still opens. What the wallet holds is remembered for a few seconds, and then it cannot say it any more.
    await w.until('the page without the balance', async () => (await w.approvalOf(asked)).walletHolds === null, { mine: false });
    const change = await w.call('POST', `/v1/payouts/${asked.id}/list`, {
      key: firm.key,
      body: { version: 1, list: { lines: w.people(1) } },
    });
    expect(change.body.error?.code).toBe('payout_desk.chain_unavailable');
    const got = await w.received();
    expect(people.filter((p) => got.has(p.address))).toEqual([]);
    proxy.rule = () => undefined;
    await w.untilState(firm, asked.id, 'paid');
    await onlyOnce(firm, people);
    await w.kill();
  });
});
