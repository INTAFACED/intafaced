import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  hashTypedData,
  http,
  keccak256,
  parseEther,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);

const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
const SAFE_CODE_HASHES = {
  factory: '0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317',
  singleton: '0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff',
  fallbackHandler: '0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9',
} as const;
type Part = keyof typeof SAFE_CODE_HASHES;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  Part,
  { address: Address; code: Hex }
>;

/** Short waits, so that a whole recovery fits into a test. The rules between them are the contract's own. */
const WAITS = { slow: 5n, recovery: 12n, silence: 60n, notice: 30n };
/** What a guardian's wallet shows and signs. */
const RECOVER = {
  Recover: [
    { name: 'account', type: 'address' },
    { name: 'newOwner', type: 'address' },
    { name: 'round', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

describe.skipIf(!reachable)('a protected account on a chain, with real keys', () => {
  let clients: DevChainClients;
  let keeper: Address;
  let coin: Address;
  let safe: Address;
  let friends: PrivateKeyAccount[];
  let owner: PrivateKeyAccount;
  let daily: PrivateKeyAccount;
  let fresh: PrivateKeyAccount;
  const shop = privateKeyToAccount(generatePrivateKey()).address;
  const thief = privateKeyToAccount(generatePrivateKey()).address;

  const chain = () => clients.publicClient.chain;
  const tester = () => createTestClient({ mode: 'anvil', chain: chain(), transport: http(rpcUrl) });
  const call = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args });
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    clients.publicClient.readContract({ address: keeper, abi, functionName, args }) as Promise<T>;
  const held = (who: Address) =>
    clients.publicClient.readContract({ address: coin, abi: token.abi, functionName: 'balanceOf', args: [who] }) as Promise<bigint>;
  /** Sends it as a transaction and says whether the chain took it. The gas is given, so that a refusal is mined as well. */
  async function send(by: PrivateKeyAccount, data: Hex, to: Address = keeper): Promise<boolean> {
    const wallet = createWalletClient({ account: by, chain: chain(), transport: http(rpcUrl) });
    const hash = await wallet.sendTransaction({ to, data, gas: 1_500_000n });
    return (await clients.publicClient.waitForTransactionReceipt({ hash })).status === 'success';
  }
  /** Tries again until the chain's own clock lets it. */
  async function sendWhenRipe(by: PrivateKeyAccount, data: Hex, seconds: bigint): Promise<void> {
    for (const until = Date.now() + Number(seconds + 20n) * 1000; Date.now() < until; await new Promise((go) => setTimeout(go, 500)))
      if (await send(by, data)) return;
    throw new Error('it never became ripe');
  }

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    for (const part of Object.keys(SAFE_CODE_HASHES) as Part[]) {
      expect(keccak256(parts[part].code), part).toBe(SAFE_CODE_HASHES[part]);
      await tester().setCode({ address: parts[part].address, bytecode: parts[part].code });
    }
    const deploy = async (artifact: { abi: typeof abi; bytecode: Hex }, args: readonly unknown[]) => {
      const hash = await clients.walletClient.deployContract({ ...artifact, args, account: clients.walletClient.account!, chain: chain() });
      return (await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
    };
    keeper = await deploy({ abi, bytecode }, [
      parts.factory.address,
      parts.singleton.address,
      parts.fallbackHandler.address,
      WAITS.slow,
      WAITS.recovery,
      WAITS.silence,
      WAITS.notice,
    ]);
    coin = await deploy(token, ['Test dollars', 'USDT', 6]);
    const person = () => privateKeyToAccount(generatePrivateKey());
    [owner, daily, fresh] = [person(), person(), person()];
    friends = [person(), person(), person()].sort((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1));
    for (const one of [owner, daily, fresh, ...friends]) await tester().setBalance({ address: one.address, value: parseEther('1') });
    const start = {
      daily: daily.address,
      heir: zeroAddress,
      silence: 0,
      guardians: friends.map((one) => one.address),
      threshold: 2,
      tokens: [coin],
      limits: [{ perDay: 100n, perPayee: 60n }],
    };
    expect(await send(owner, call('make', [start]))).toBe(true);
    safe = (await read<Address[]>('heldBy', [owner.address]))[0]!;
    await give(safe, 10_000n);
  }, 60_000);

  async function give(to: Address, amount: bigint): Promise<void> {
    const hash = await clients.walletClient.writeContract({
      address: coin,
      abi: token.abi,
      functionName: 'mint',
      args: [to, amount],
      account: clients.walletClient.account!,
      chain: chain(),
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });
  }

  // Catches: the contract, the keys a wallet really has and the text a guardian signs not fitting together on a chain, which the Foundry tests can't see.
  it('is back in its owner’s hands after a lost key, and a stolen daily key never spent more than the limit', async () => {
    const pay = (to: Address, amount: bigint) => call('pay', [safe, coin, to, amount]);
    // The thief has the daily key.
    expect(await send(daily, pay(thief, 61n))).toBe(false);
    expect(await send(daily, pay(thief, 60n))).toBe(true);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect(await send(daily, pay(shop, 41n))).toBe(false);
    expect(await send(daily, pay(shop, 40n))).toBe(true);
    expect(await send(daily, call('paySlowly', [safe, coin, thief, 9_000n]))).toBe(false);
    expect(await send(daily, call('stop', [safe]))).toBe(false);
    expect(await held(safe)).toBe(9_900n);

    // The owner's key was used for something big right before it got lost.
    const theft = call('paySlowly', [safe, coin, thief, 9_000n]);
    expect(await send(owner, theft)).toBe(true);

    // Two friends sign what their wallets show them. The new key hands it in and pays for it.
    const { round } = await read<{ round: bigint }>('accountOf', [safe]);
    const deadline = (await clients.publicClient.getBlock()).timestamp + 3_600n;
    const typed = {
      domain: { name: 'INTAFACED protected account', version: '1', chainId: chain().id, verifyingContract: keeper },
      types: RECOVER,
      primaryType: 'Recover',
      message: { account: safe, newOwner: fresh.address, round, deadline },
    } as const;
    expect(hashTypedData(typed)).toBe(await read('recoverDigest', [safe, fresh.address, deadline]));
    const [a, b] = [friends[0]!, friends[1]!];
    const signatures = [await a.signTypedData(typed), await b.signTypedData(typed)];
    const recover = call('recover', [safe, fresh.address, deadline, [a.address, b.address], signatures]);
    const alone = call('recover', [safe, fresh.address, deadline, [a.address], signatures.slice(0, 1)]);
    expect(await send(fresh, alone)).toBe(false);
    expect(await send(fresh, recover)).toBe(true);
    expect(await send(fresh, recover)).toBe(false);
    expect(await send(fresh, call('take', [safe]))).toBe(false);
    await sendWhenRipe(fresh, call('take', [safe]), WAITS.recovery);

    // Every old right is dead, and the new key works.
    for (const old of [theft, pay(thief, 1n), call('alive', [safe])]) expect(await send(owner, old)).toBe(false);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect((await read<{ owner: Address }>('accountOf', [safe])).owner).toBe(fresh.address);
    const home = call('paySlowly', [safe, coin, fresh.address, 9_900n]);
    expect(await send(fresh, home)).toBe(true);
    await sendWhenRipe(fresh, home, WAITS.slow);
    expect([await held(thief), await held(shop), await held(fresh.address), await held(safe)]).toEqual([60n, 40n, 9_900n, 0n]);
  }, 90_000);
});
