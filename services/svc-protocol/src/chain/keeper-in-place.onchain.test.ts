import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createTestClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  http,
  isHex,
  keccak256,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients } from '../../scripts/dev-chain.js';
import { deployedCodeMatches, loadArtifact } from './artifacts.js';
import { renewKeeper, SAME_STORAGE } from './keeper-in-place.js';
import firstOne from './account-keeper-first.json' with { type: 'json' };
import secondOne from './account-keeper-second.json' with { type: 'json' };

const chainUp = await devChainReachable();
const safeCode = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  'factory' | 'singleton' | 'fallbackHandler',
  { address: Address; code: Hex }
>;
const parts = [safeCode.factory, safeCode.singleton, safeCode.fallbackHandler] as const;
const codeOf = ({ bytecode }: { bytecode: string }): Hex => (isHex(bytecode) ? bytecode : '0x');

describe.skipIf(!chainUp && !devChainRequired()).each([
  ['the first', codeOf(firstOne), false],
  ['the second', codeOf(secondOne), true],
] as const)('protected accounts on a practice network that were made with %s contract', (_, first, hadAllowances) => {
  const now = loadArtifact('AccountKeeper');
  const { abi, bytecode } = now;
  const coin = loadArtifact('TestToken');
  const people = Array.from({ length: 7 }, () => privateKeyToAccount(generatePrivateKey()));
  const [owner, daily, heir, app, ...friends] = people as [
    PrivateKeyAccount,
    PrivateKeyAccount,
    PrivateKeyAccount,
    PrivateKeyAccount,
    ...PrivateKeyAccount[],
  ];
  const args = [...parts.map((one) => one.address), { slow: 60n, recovery: 90n, appeal: 60n, overrule: 150n, silence: 120n, notice: 100n }];
  let clients: Awaited<ReturnType<typeof devSuiteClients>>;
  let keeper: Address;
  let usd: Address;
  let safe: Address;

  const tester = () => createTestClient({ mode: 'anvil', transport: custom(clients.publicClient) });
  const deploy = async (of: { abi: typeof abi; bytecode: Hex }, with_: readonly unknown[]): Promise<Address> => {
    const { publicClient, walletClient } = clients;
    const hash = await walletClient.deployContract({ ...of, args: with_, account: walletClient.account!, chain: walletClient.chain });
    return (await publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const read = (functionName: string, ...of: unknown[]) =>
    clients.publicClient.readContract({ address: keeper, abi, functionName, args: of });
  const held = (who: Address) => clients.publicClient.readContract({ address: usd, abi: coin.abi, functionName: 'balanceOf', args: [who] });
  const send = async (by: PrivateKeyAccount, functionName: string, ...of: unknown[]): Promise<boolean> => {
    const wallet = createWalletClient({ account: by, chain: clients.walletClient.chain, transport: http(devRpcUrl()) });
    const data = encodeFunctionData({ abi, functionName, args: of });
    const hash = await wallet.sendTransaction({ to: keeper, data, gas: 2_000_000n, account: by, chain: wallet.chain });
    return (await clients.publicClient.waitForTransactionReceipt({ hash })).status === 'success';
  };
  /** Without `gifts`, which the first contract doesn't have. */
  const everything = async () => ({
    ...((await read('accountOf', safe)) as { owner: Address }),
    gifts: null,
    limit: await read('limitOf', safe, usd),
    cap: await read('capOf', safe, usd, app.address),
    left: await read('leftToday', safe, usd, app.address),
    held: await read('heldBy', owner.address),
    safe: await held(safe),
    waits: await Promise.all(
      ['slowWait', 'recoveryWait', 'appealWait', 'overruleWait', 'minSilence', 'heirNotice'].map((one) => read(one)),
    ),
  });

  beforeAll(async () => {
    if (!chainUp) throw new Error(`REQUIRE_EVM_CHAIN=1 but no RPC at ${devRpcUrl()}`);
    clients = await devSuiteClients(import.meta.url);
    for (const { address, code } of parts) await tester().setCode({ address, bytecode: code });
    for (const one of people) await tester().setBalance({ address: one.address, value: 10n ** 18n });
    keeper = await deploy({ abi, bytecode: first }, args);
    usd = await deploy(coin, ['TEST USD', 'TESTUSD', 6]);
    const guardians = friends.map((one) => one.address).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
    const start = {
      daily: daily.address,
      heir: heir.address,
      silence: 120,
      guardians,
      threshold: 2,
      overrule: 0,
      tokens: [usd],
      limits: [{ perDay: 500n, perPayee: 400n }],
    };
    expect(await send(owner, 'make', start, 0n)).toBe(true);
    [safe] = (await read('heldBy', owner.address)) as [Address];
    const { walletClient, publicClient } = clients;
    const minted = await walletClient.writeContract({
      address: usd,
      abi: coin.abi,
      functionName: 'mint',
      args: [safe, 10_000n],
      account: walletClient.account!,
      chain: walletClient.chain,
    });
    await publicClient.waitForTransactionReceipt({ hash: minted });
    expect(await send(daily, 'pay', safe, usd, app.address, 120n)).toBe(true);
    expect(await send(owner, 'setCap', safe, usd, app.address, 300n)).toBe(true);
    expect(await send(owner, 'paySlowly', safe, usd, app.address, 7_000n)).toBe(true);
  });

  // Catches: a newer contract that reads an older account wrongly. People on the beta would lose their limits, their friends, or what is in there.
  it('keep their owner, limits, friends, what was paid and what waits, and take allowances from then on', async () => {
    const was = await everything();
    expect(was).toMatchObject({
      owner: owner.address,
      daily: daily.address,
      heir: heir.address,
      threshold: 2,
      safe: 9_880n,
      left: 180n,
      cap: [300n, true],
    });
    if (!hadAllowances) await expect(read('allowancesOf', safe)).rejects.toThrow();
    expect(SAME_STORAGE.has(keccak256(first))).toBe(true);

    const at = { address: keeper, madeWith: keccak256(first), args };
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, at)).toBe(true);
    expect(deployedCodeMatches(now, await clients.publicClient.getCode({ address: keeper }))).toBe(true);
    expect(await everything()).toEqual(was);
    expect(await read('allowancesOf', safe)).toEqual([]);
    expect(await read('accountOf', safe)).toMatchObject({ gifts: 0n });

    // From now on paying says that somebody is there, and so does the everyday wallet by itself.
    const seen = async () => ((await read('accountOf', safe)) as { lastSeen: number }).lastSeen;
    await tester().increaseTime({ seconds: 5 });
    const before = await seen();
    expect(await send(daily, 'alive', safe)).toBe(true);
    expect(await seen()).toBeGreaterThan(before);

    // What was paid before still counts today, and what was asked for before goes out once, after its wait.
    expect(await send(daily, 'pay', safe, usd, app.address, 181n)).toBe(false);
    expect(await send(daily, 'pay', safe, usd, app.address, 80n)).toBe(true);
    await tester().increaseTime({ seconds: 61 });
    await tester().mine({ blocks: 1 });
    expect(await send(owner, 'paySlowly', safe, usd, app.address, 7_000n)).toBe(true);
    expect(await held(app.address)).toBe(7_200n);

    const { timestamp } = await clients.publicClient.getBlock();
    const terms = { token: usd, perDay: 50n, total: 90n, until: Number(timestamp) + 3_600, payees: [] };
    expect(await send(owner, 'allow', safe, app.address, terms)).toBe(true);
    expect(await send(app, 'pay', safe, usd, app.address, 51n)).toBe(false);
    expect(await send(app, 'pay', safe, usd, app.address, 50n)).toBe(true);
    expect(await send(owner, 'stopAll', safe)).toBe(true);
    for (const one of [app, daily]) expect(await send(one, 'pay', safe, usd, app.address, 1n)).toBe(false);
    expect([await held(app.address), await held(safe)]).toEqual([7_250n, 2_750n]);
    expect((await everything()).owner).toBe(owner.address);
  }, 60_000);

  it('a contract that nobody named stays as it is', async () => {
    const was = await clients.publicClient.getCode({ address: keeper });
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, { address: keeper, madeWith: keccak256('0x01'), args })).toBe(false);
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, { address: zeroAddress, madeWith: keccak256(first), args })).toBe(
      false,
    );
    expect(await clients.publicClient.getCode({ address: keeper })).toBe(was);
  });
});
