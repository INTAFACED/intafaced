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
import thirdOne from './account-keeper-third.json' with { type: 'json' };
import fourthOne from './account-keeper-fourth.json' with { type: 'json' };

const chainUp = await devChainReachable();
const safeCode = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  'factory' | 'singleton' | 'fallbackHandler',
  { address: Address; code: Hex }
>;
const parts = [safeCode.factory, safeCode.singleton, safeCode.fallbackHandler] as const;
const codeOf = ({ bytecode }: { bytecode: string }): Hex => (isHex(bytecode) ? bytecode : '0x');

describe.skipIf(!chainUp && !devChainRequired()).each([
  ['the first', codeOf(firstOne), false, false],
  ['the second', codeOf(secondOne), true, false],
  ['the third', codeOf(thirdOne), true, false],
  ['the fourth', codeOf(fourthOne), true, true],
] as const)('protected accounts on a practice network that were made with %s contract', (_, first, hadAllowances, hadAgreed) => {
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
  const places = parts.map((one) => one.address);
  const waits = { recovery: 90n, appeal: 60n, overrule: 150n, silence: 120n, notice: 100n };
  /** The first three know one wait for all that gives more away, and no friend makes it shorter. None of them knows when the main key was last used. */
  const before = [...places, { slow: 60n, ...(hadAgreed ? { agreed: 20n } : {}), ...waits }];
  const args = [...places, { slow: 420n, agreed: 60n, ...waits, key: 900n }];
  const later = ['key', ...(hadAgreed ? [] : ['agreed'])];
  const abiBefore = abi.map((one) =>
    one.type !== 'constructor'
      ? one
      : {
          ...one,
          inputs: one.inputs.map((input) =>
            'components' in input ? { ...input, components: input.components.filter(({ name }) => !later.includes(name ?? '')) } : input,
          ),
        },
  );
  let clients: Awaited<ReturnType<typeof devSuiteClients>>;
  let keeper: Address;
  let usd: Address;
  let safe: Address;
  let old: Hex;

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
  /** An account as an earlier contract gives it: `keySeen` stands last, and none of them has it. */
  const accountAbi = abi.map((one) =>
    one.type !== 'function' || one.name !== 'accountOf'
      ? one
      : {
          ...one,
          outputs: one.outputs.map((output) =>
            'components' in output ? { ...output, components: output.components.filter(({ name }) => name !== 'keySeen') } : output,
          ),
        },
  );
  /** Without `gifts`, which the first contract doesn't have. */
  const everything = async () => ({
    ...((await clients.publicClient.readContract({ address: keeper, abi: accountAbi, functionName: 'accountOf', args: [safe] })) as {
      owner: Address;
    }),
    gifts: null,
    limit: await read('limitOf', safe, usd),
    cap: await read('capOf', safe, usd, app.address),
    left: await read('leftToday', safe, usd, app.address),
    held: await read('heldBy', owner.address),
    safe: await held(safe),
    waits: await Promise.all(['recoveryWait', 'appealWait', 'overruleWait', 'minSilence', 'heirNotice'].map((one) => read(one))),
  });

  beforeAll(async () => {
    if (!chainUp) throw new Error(`REQUIRE_EVM_CHAIN=1 but no RPC at ${devRpcUrl()}`);
    clients = await devSuiteClients(import.meta.url);
    for (const { address, code } of parts) await tester().setCode({ address, bytecode: code });
    for (const one of people) await tester().setBalance({ address: one.address, value: 10n ** 18n });
    keeper = await deploy({ abi: abiBefore, bytecode: first }, before);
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
    expect(await read('slowWait')).toBe(60n);

    old = (await clients.publicClient.getCode({ address: keeper }))!;
    const at = { address: keeper, madeWith: keccak256(first), args };
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, at)).toBe(true);
    expect(deployedCodeMatches(now, await clients.publicClient.getCode({ address: keeper }))).toBe(true);
    expect(await everything()).toEqual(was);
    expect([await read('slowWait'), await read('agreedWait')]).toEqual([420n, 60n]);
    expect(await read('allowancesOf', safe)).toEqual([]);
    expect(await read('accountOf', safe)).toMatchObject({ gifts: 0n, keySeen: 0 });

    // From now on paying says that somebody is there, and so does the everyday wallet by itself.
    const seen = async () => ((await read('accountOf', safe)) as { lastSeen: number }).lastSeen;
    await tester().increaseTime({ seconds: 5 });
    const before = await seen();
    expect(await send(daily, 'alive', safe)).toBe(true);
    expect(await seen()).toBeGreaterThan(before);

    // Nobody wrote down when the main key was last used, so the time begins with the first use of either key. After it the everyday wallet only pays.
    const first_ = await seen();
    expect(await read('accountOf', safe)).toMatchObject({ keySeen: first_ });
    const here = await tester().snapshot();
    await tester().increaseTime({ seconds: 901 });
    expect(await send(daily, 'pay', safe, usd, app.address, 1n)).toBe(true);
    expect(await seen()).toBe(first_);
    expect(await send(owner, 'alive', safe)).toBe(true);
    expect(await seen()).toBeGreaterThan(first_ + 900);
    await tester().revert({ id: here });

    // What was paid before still counts today, and what was asked for before goes out once, after the wait it was told then.
    expect(await send(daily, 'pay', safe, usd, app.address, 181n)).toBe(false);
    expect(await send(daily, 'pay', safe, usd, app.address, 80n)).toBe(true);
    await tester().increaseTime({ seconds: 61 });
    await tester().mine({ blocks: 1 });
    expect(await send(owner, 'paySlowly', safe, usd, app.address, 7_000n)).toBe(true);
    expect(await held(app.address)).toBe(7_200n);

    // What is asked from now on waits the long time, and the short one from the asking once a friend agrees.
    const call = encodeFunctionData({ abi, functionName: 'paySlowly', args: [safe, usd, app.address, 700n] });
    const pays = () => send(owner, 'paySlowly', safe, usd, app.address, 700n);
    expect(await pays()).toBe(true);
    const [asked] = await clients.publicClient.getContractEvents({ address: keeper, abi, eventName: 'Asked' });
    const id = asked?.topics[2];
    await tester().increaseTime({ seconds: 61 });
    await tester().mine({ blocks: 1 });
    expect(await pays()).toBe(false);
    const until = (await clients.publicClient.getBlock()).timestamp + 600n;
    for (const one of [owner, daily, heir]) expect(await send(one, 'agree', safe, id, call, one.address, until, '0x')).toBe(false);
    expect(await send(friends[0]!, 'agree', safe, id, call, friends[0]!.address, until, '0x')).toBe(true);
    expect(await pays()).toBe(true);
    expect(await held(app.address)).toBe(7_900n);

    const { timestamp } = await clients.publicClient.getBlock();
    const terms = { token: usd, perDay: 50n, total: 90n, until: Number(timestamp) + 3_600, payees: [] };
    expect(await send(owner, 'allow', safe, app.address, terms)).toBe(true);
    expect(await send(app, 'pay', safe, usd, app.address, 51n)).toBe(false);
    expect(await send(app, 'pay', safe, usd, app.address, 50n)).toBe(true);
    expect(await send(owner, 'stopAll', safe)).toBe(true);
    for (const one of [app, daily]) expect(await send(one, 'pay', safe, usd, app.address, 1n)).toBe(false);
    expect([await held(app.address), await held(safe)]).toEqual([7_950n, 2_050n]);
    expect((await everything()).owner).toBe(owner.address);
  }, 60_000);

  // Catches: a chain that stopped and went on from a copy made before the change. Its accounts stayed closed, because the record already named the new code.
  it('get the newest code again when the chain went back behind the change', async () => {
    const was = await everything();
    await tester().setCode({ address: keeper, bytecode: old });
    expect(deployedCodeMatches(now, await clients.publicClient.getCode({ address: keeper }))).toBe(false);
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, { address: keeper, madeWith: keccak256(bytecode), args })).toBe(true);
    expect(deployedCodeMatches(now, await clients.publicClient.getCode({ address: keeper }))).toBe(true);
    expect(await everything()).toEqual(was);
  });

  it('a contract that nobody named stays as it is', async () => {
    const was = await clients.publicClient.getCode({ address: keeper });
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, { address: keeper, madeWith: keccak256('0x01'), args })).toBe(false);
    expect(await renewKeeper(clients.publicClient, { abi, bytecode }, { address: zeroAddress, madeWith: keccak256(first), args })).toBe(
      false,
    );
    expect(await clients.publicClient.getCode({ address: keeper })).toBe(was);
  });
});
