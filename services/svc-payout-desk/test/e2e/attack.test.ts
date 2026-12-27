import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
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
import { joinOwnerSignatures, safeTypedData } from '../../src/chain/desk.js';
import { CHAIN } from '../../src/chain/network.js';
import { localAccount } from '../support/local-chain.js';
import { compile } from '../support/solidity.js';
import { codeOf, usdc, World, type Person, type TestFirm } from '../support/world.js';

/** Ways to break the desk around the contract that need a real chain: a Safe with its own code, and a wallet contract that is a trap. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(async () => {
  await w?.stop();
});
// A test that failed must not leave its server to the next one.
afterEach(async () => {
  await w.tidy();
});
const stranger = localAccount(4);
/** Only ever for longer than the desk remembers something. A slow computer makes it longer still, which changes nothing. */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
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

describe('a Safe changes how many owners must sign', () => {
  const threshold = (firm: TestFirm, n: number) =>
    w.chain.client.setStorageAt({ address: firm.wallet, index: 4, value: toHex(n, { size: 32 }) });

  // Catches: a Safe asks for more signatures than were given, nobody is asked again, and the payout stands still (project-state#5738);
  // the network of the ordinary tests has no Safe.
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

  // Catches: an owner who was removed from the Safe still finishes a sign-in (project-state#5738); the network of the ordinary tests has
  // no Safe.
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
});

describe('one firm against everybody', () => {
  // Catches: one owner alone takes over the desk of a whole Safe (project-state#5738); the network of the ordinary tests has no Safe.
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
  // Catches: a wallet contract makes our server call an address inside our network (project-state#5738); the ordinary tests have no
  // wallet with code of its own.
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
});
