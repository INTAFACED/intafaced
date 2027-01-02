import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  http,
  keccak256,
  parseAbiItem,
  parseEther,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { keeperPlaces, SAFE_CODE_HASHES } from './where.js';
import { ProtectedAccountWarnings, watchedChain, type Warning } from './warnings.js';
import { keeperClient } from './look.js';
import { ownAccount } from './own-account.js';
import { protectedAccountUse } from './use.js';
import type { Recovery, Vouch } from './vouch.js';
import { memorySendNotes } from './sends.testkit.js';
import { whichWallet } from './which-wallet.js';
import { whileFrozen } from './while-frozen.js';
import { MemoryFollowStore } from './warnings.testkit.js';
import {
  devChain,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  type DevChainClients,
} from '../../scripts/dev-chain.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);

const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
type Part = keyof typeof SAFE_CODE_HASHES;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  Part,
  { address: Address; code: Hex }
>;

/** Short waits. The rules between them are the contract's own. */
const WAITS = { slow: 60n, agreed: 20n, recovery: 90n, appeal: 70n, overrule: 150n, silence: 120n, notice: 100n, key: 100_000n };
/** What a guardian's wallet shows and signs. */
const RECOVER = {
  Recover: [
    { name: 'account', type: 'address' },
    { name: 'newOwner', type: 'address' },
    { name: 'overrules', type: 'bool' },
    { name: 'claim', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;
const STAND = {
  StandWithOwner: [
    { name: 'account', type: 'address' },
    { name: 'claim', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

const ALICE = '11111111-1111-4111-8111-111111111111';
function memoryVouches() {
  const kept: { for: string; vouch: Vouch }[] = [];
  const name = (r: Recovery) => JSON.stringify(r);
  return {
    add: async (recovery: Recovery, vouch: Vouch) => (kept.push({ for: name(recovery), vouch }), true),
    of: async (recovery: Recovery) => kept.filter((one) => one.for === name(recovery)).map((one) => one.vouch),
    asking: async () => [],
  };
}

describe.skipIf(!reachable)('a protected account on a chain, with real keys', () => {
  let clients: DevChainClients;
  let keeper: Address;
  let coin: Address;
  let safe: Address;
  let friends: PrivateKeyAccount[];
  let owner: PrivateKeyAccount;
  let daily: PrivateKeyAccount;
  let fresh: PrivateKeyAccount;
  let start: Record<string, unknown>;
  const shop = privateKeyToAccount(generatePrivateKey()).address;
  const thief = privateKeyToAccount(generatePrivateKey()).address;

  const chain = devChain(rpcUrl);
  const tester = () => createTestClient({ mode: 'anvil', chain, transport: http(rpcUrl) });
  const call = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args });
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    clients.publicClient.readContract({ address: keeper, abi, functionName, args }) as Promise<T>;
  const held = (who: Address) =>
    clients.publicClient.readContract({ address: coin, abi: token.abi, functionName: 'balanceOf', args: [who] }) as Promise<bigint>;
  /** Sends it as a transaction and says whether the chain took it. The gas is given, so that a refusal is mined as well. */
  async function send(by: PrivateKeyAccount, data: Hex, to: Address = keeper): Promise<boolean> {
    const wallet = createWalletClient({ account: by, chain, transport: http(rpcUrl) });
    const hash = await wallet.sendTransaction({ to, data, gas: 1_500_000n, account: by, chain });
    return (await clients.publicClient.waitForTransactionReceipt({ hash })).status === 'success';
  }
  const store = new MemoryFollowStore();
  let sends = memorySendNotes();
  let frozen = false;
  /** Under which name each hand-in was counted for the hour. */
  const counted: string[] = [];
  const using = () =>
    protectedAccountUse({
      places: keeperPlaces({ keepers: new Map([[chain.id, keeper]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set() }),
      open: () => keeperClient(rpcUrl),
      since: (chainId, account) => store.since(chainId, account),
      vouches: memoryVouches(),
      mayHandIn: (who) => (counted.push(who), true),
      whileFrozen: whileFrozen({
        freeze: { frozen: async () => frozen },
        stop: { stopped: async () => false },
        peopleOf: async () => takers,
      }),
      paysNobody: async () => false,
      whichWallet: whichWallet({ made: async () => [daily.address, ...more], all: async () => [daily.address, ...more] }),
      sends,
    });
  /** Who is known to have the wallet that takes something with an allowance. */
  let takers: readonly string[] = [];
  /** What else we made with them later on. */
  const more: Address[] = [];
  const look = () => using().look({ chainId: chain.id, account: safe, tokens: [coin] });
  /** The way the app sends: tried first, signed on the person's own device, and handed in here. */
  async function handedIn(by: PrivateKeyAccount, data: Hex): Promise<string> {
    const use = using();
    const check = await use.check(ALICE, { chainId: chain.id, from: by.address, data });
    if (check.is === 'refused') return check.why === 'over limit' ? `${check.why} ${check.left}` : check.why;
    const signed = await by.signTransaction({
      type: 'eip1559',
      chainId: chain.id,
      to: keeper,
      data,
      nonce: check.nonce,
      gas: BigInt(check.gas),
      maxFeePerGas: BigInt(check.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(check.maxPriorityFeePerGas),
    });
    const { hash } = await use.send(ALICE, { chainId: chain.id, signed });
    // The same one again is the same one.
    expect(await use.send(ALICE, { chainId: chain.id, signed })).toEqual({ hash });
    await clients.publicClient.waitForTransactionReceipt({ hash: hash as Hex });
    return (await use.landed({ chainId: chain.id, hash })).state;
  }
  const later = async (seconds: bigint) => {
    await tester().increaseTime({ seconds: Number(seconds) });
    await tester().mine({ blocks: 1 });
  };

  // The other tests share this chain, and their signatures run out by its clock: it goes back to where it was.
  let before: Hex;
  afterAll(async () => {
    await tester().revert({ id: before });
  });
  beforeAll(async () => {
    before = await tester().snapshot();
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    for (const part of Object.keys(SAFE_CODE_HASHES) as Part[]) {
      expect(keccak256(parts[part].code), part).toBe(SAFE_CODE_HASHES[part]);
      await tester().setCode({ address: parts[part].address, bytecode: parts[part].code });
    }
    const deploy = async (artifact: { abi: typeof abi; bytecode: Hex }, args: readonly unknown[]) => {
      const hash = await clients.walletClient.deployContract({ ...artifact, args, account: clients.walletClient.account!, chain });
      return getAddress((await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress!);
    };
    keeper = await deploy({ abi, bytecode }, [parts.factory.address, parts.singleton.address, parts.fallbackHandler.address, WAITS]);
    coin = await deploy(token, ['Test dollars', 'USDT', 6]);
    const person = () => privateKeyToAccount(generatePrivateKey());
    [owner, daily, fresh] = [person(), person(), person()];
    friends = [person(), person(), person()].sort((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1));
    for (const one of [owner, daily, fresh, ...friends]) await tester().setBalance({ address: one.address, value: parseEther('1') });
    start = {
      daily: daily.address,
      heir: zeroAddress,
      silence: 0,
      guardians: friends.map((one) => one.address),
      threshold: 2,
      overrule: 3,
      tokens: [coin],
      limits: [{ perDay: 100n, perPayee: 60n }],
    };
    expect(await send(owner, call('make', [start, 1n]))).toBe(true);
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
      chain,
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });
  }

  // Catches: the contract, the keys a wallet really has and the text a guardian signs not fitting together on a chain, which the Foundry tests can't see.
  it('is found at its address, with the waits it was given', async () => {
    const waits = { slow: 60, agreed: 20, recovery: 90, appeal: 70, overrule: 150, silence: 120, notice: 100, key: 100_000 };
    const look = (at: Address) => keeperPlaces({ keepers: new Map([[chain.id, at]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set() })();
    expect(await look(keeper)).toEqual([{ state: 'ready', chainId: chain.id, keeper, waits, dollars: [], lets: ['heir'] }]);
    expect(await look(coin)).toEqual([{ state: 'other_code', chainId: chain.id }]);
  });

  it('hands in nothing that takes money out while its owner has frozen everything, and all that makes it safer', async () => {
    const pays = call('pay', [safe, coin, shop, 1n]);
    // The stories after this one begin where they always did.
    const here = await tester().snapshot();
    const limit = (perDay: bigint) => call('setLimit', [safe, coin, { perDay, perPayee: 60n }]);
    frozen = true;
    expect(await handedIn(daily, pays)).toBe('frozen');
    expect(await handedIn(owner, limit(101n))).toBe('frozen');
    // As much as before is no more, by what the contract itself says.
    expect(await handedIn(owner, limit(100n))).toBe('done');
    expect(await handedIn(owner, call('stop', [safe, 0n, [], []]))).toBe('done');
    expect(await handedIn(owner, call('setDaily', [safe, zeroAddress]))).toBe('done');
    // The contract knows nothing of our freeze: only what was switched off there holds whoever goes past us.
    expect(await send(daily, pays)).toBe(false);
    expect(await handedIn(owner, call('setDaily', [safe, daily.address]))).toBe('frozen');
    frozen = false;
    expect(await handedIn(owner, call('setDaily', [safe, daily.address]))).toBe('done');
    expect(await held(safe)).toBe(10_000n);
    await tester().revert({ id: here });
  });

  // Catches: a payment that runs out of gas, because it was read before a border of three hours and went out after it. Through an allowance it writes most.
  it('pays with the gas that was read three hours before', async () => {
    const here = await tester().snapshot();
    // Whoever has the allowance uses it with a wallet that we made, as in the app.
    more.push(fresh.address);
    takers = [ALICE];
    try {
      const { timestamp } = await clients.publicClient.getBlock();
      const terms = { token: coin, perDay: 50n, total: 90n, until: Number(timestamp) + 86_400, payees: [] };
      expect(await send(owner, call('allow', [safe, fresh.address, terms]))).toBe(true);
      const pays = call('pay', [safe, coin, shop, 1n]);
      for (const by of [daily, fresh]) {
        // From just after one border, so that both payments before the next one stand in the same piece.
        const now = (await clients.publicClient.getBlock()).timestamp;
        await later(10_800n - (now % 10_800n) + 5n);
        expect(await send(by, pays)).toBe(true);
        const check = await using().check(ALICE, { chainId: chain.id, from: by.address, data: pays });
        if (check.is === 'refused') throw new Error(check.why);
        await later(10_800n);
        const wallet = createWalletClient({ account: by, chain, transport: http(rpcUrl) });
        const hash = await wallet.sendTransaction({ to: keeper, data: pays, gas: BigInt(check.gas), account: by, chain });
        const { status, gasUsed } = await clients.publicClient.waitForTransactionReceipt({ hash });
        expect([status, gasUsed <= BigInt(check.gas)]).toEqual(['success', true]);
      }
    } finally {
      more.pop();
      takers = [];
      await tester().revert({ id: here });
    }
  });

  /** Whether money sent there stays with whoever showed this key. */
  const staysWith = (key: PrivateKeyAccount, to: Address) =>
    ownAccount({ keyOf: async () => key.address.toLowerCase(), at: () => ({ client: keeperClient(rpcUrl), keeper }) })(ALICE, {
      chainId: chain.id,
      to: to.toLowerCase(),
    });

  /** One key and a network that puts nothing into a block until it is told to, and forgets what somebody drops. */
  describe('while nothing gets into a block', () => {
    let here: Hex;
    beforeEach(async () => {
      sends = memorySendNotes();
      here = await tester().snapshot();
      await tester().setAutomine(false);
    });
    afterEach(async () => {
      sends = memorySendNotes();
      await tester().dropAllTransactions();
      await tester().setAutomine(true);
      await tester().revert({ id: here });
    });
    const FIVE = () => call('pay', [safe, coin, shop, 5n]);
    const SEVEN = () => call('pay', [safe, coin, shop, 7n]);
    const ALIVE = () => call('alive', [safe]);
    const STOP = () => call('stop', [safe, 0n, [], []]);
    const block = () => tester().mine({ blocks: 1 });
    type Press = { raw: Hex; hash: Hex; nonce: number; fee: bigint };
    /** Looked at, signed and handed in, or what our service says against it. A new device each time: nothing here remembers anything. */
    async function press(data: Hex): Promise<Press | string> {
      const use = using();
      const check = await use.check(ALICE, { chainId: chain.id, from: owner.address, data });
      if (check.is === 'refused') return check.why;
      const fee = BigInt(check.maxFeePerGas);
      const raw = await signs(data, check.nonce, fee, BigInt(check.maxPriorityFeePerGas));
      return use.send(ALICE, { chainId: chain.id, signed: raw }).then(
        ({ hash }) => ({ raw, hash: hash as Hex, nonce: check.nonce, fee }),
        (err: Error) => err.message.split(':')[0]!,
      );
    }
    const signs = (data: Hex, nonce: number, maxFeePerGas: bigint, maxPriorityFeePerGas: bigint) =>
      owner.signTransaction({
        type: 'eip1559',
        chainId: chain.id,
        to: keeper,
        data,
        nonce,
        gas: 900_000n,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });
    const goes = async (data: Hex): Promise<Press> => {
      const out = await press(data);
      if (typeof out === 'string') throw new Error(out);
      return out;
    };
    const forgets = async (...all: Press[]) => {
      for (const one of all) await tester().dropTransaction({ hash: one.hash });
    };
    /** What somebody else's node still had comes back, where its number is still free. */
    const comesBack = (one: Press) => clients.publicClient.sendRawTransaction({ serializedTransaction: one.raw }).catch(() => null);
    const got = async (before: bigint) => (await held(shop)) - before;

    // Catches: a payment that goes twice, because the network forgot it together with what was before it and nobody remembered that it had been handed in.
    it.each([
      ['on another device', false],
      ['after a sign of life went first', true],
    ])('pays once when the network forgot two in a row and the same is confirmed again %s', async (_, alive) => {
      const shopHad = await held(shop);
      const [first, pays] = [await goes(SEVEN()), await goes(FIVE())];
      expect(pays.nonce).toBe(first.nonce + 1);
      await forgets(first, pays);
      if (alive) await forgets(await goes(ALIVE()));
      // With the lower number both could go in.
      expect(await press(FIVE())).toBe('still out');
      const past = await signs(FIVE(), first.nonce, pays.fee, 1n);
      await expect(using().send(ALICE, { chainId: chain.id, signed: past })).rejects.toThrow('protocol.protected_account_still_out');
      // Something else takes that number, and then the same payment takes its old one: of the two only one can go in.
      expect((await goes(ALIVE())).nonce).toBe(first.nonce);
      expect((await goes(FIVE())).nonce).toBe(pays.nonce);
      await comesBack(pays);
      await comesBack(first);
      await block();
      await block();
      expect(await got(shopHad)).toBe(5n);
    });
    it('sends a single forgotten one again at once, and what is through already a second time when they ask for it', async () => {
      const shopHad = await held(shop);
      const pays = await goes(FIVE());
      await forgets(pays);
      expect((await goes(FIVE())).nonce).toBe(pays.nonce);
      await comesBack(pays);
      await block();
      expect(await got(shopHad)).toBe(5n);
      expect((await goes(FIVE())).nonce).toBe(pays.nonce + 1);
      await block();
      expect(await got(shopHad)).toBe(10n);
    });

    // Catches: a stop that lines up behind a payment that hangs, and one that hangs itself and can't be made faster.
    it.each([
      ['a stop', STOP],
      ['a sign of life', ALIVE],
    ])('lets %s take the place of a payment that hangs, and be made faster itself', async (_, urgent) => {
      const shopHad = await held(shop);
      const [pays, next] = [await goes(FIVE()), await goes(SEVEN())];
      const one = await goes(urgent());
      expect([one.nonce, one.fee > pays.fee]).toEqual([pays.nonce, true]);
      const two = await goes(urgent());
      expect([two.nonce, two.fee > one.fee]).toEqual([pays.nonce, true]);
      // The page that sent the payment hands it in again for as long as nobody sees it. It doesn't push the stop out.
      await forgets(two);
      await expect(using().send(ALICE, { chainId: chain.id, signed: pays.raw })).rejects.toThrow('protocol.protected_account_gave_way');
      expect((await goes(urgent())).nonce).toBe(pays.nonce);
      await comesBack(next);
      // What gave way doesn't go out a second time under another number, for as long as a block can still be replaced.
      expect(await press(FIVE())).toBe('still out');
      await block();
      expect(await press(FIVE())).toBe('still out');
      expect(await got(shopHad)).toBe(7n);
      await tester().mine({ blocks: 4 });
      expect((await goes(FIVE())).nonce).toBe(next.nonce + 1);
    });
    it('raises the fee until it takes the place of one that nobody here knows', async () => {
      const { nonce, fee } = await goes(ALIVE());
      await tester().dropAllTransactions();
      sends.forget(
        { chainId: chain.id, signer: owner.address },
        (await sends.from({ chainId: chain.id, signer: owner.address }, nonce)).at(-1)!.hash,
      );
      await clients.publicClient.sendRawTransaction({ serializedTransaction: await signs(FIVE(), nonce, fee * 3n, fee * 3n) });
      const shopHad = await held(shop);
      expect(await press(STOP())).toBe('protocol.protected_account_fee_too_low');
      expect((await goes(STOP())).nonce).toBe(nonce);
      await block();
      expect(await got(shopHad)).toBe(0n);
      // However many payments somebody handed in within the hour, a stop is counted apart from them.
      await goes(FIVE());
      expect(counted.slice(-2)).toEqual([`${ALICE} urgent`, ALICE]);
    });
    it('sends a stop although nobody can read what went before it, and nothing else', async () => {
      const away = () => Promise.reject(new Error('away'));
      sends = { note: away, from: away, forget: away, tooLow: away };
      await expect(press(FIVE())).rejects.toThrow('protocol.protected_account_unavailable');
      const past = await signs(FIVE(), await clients.publicClient.getTransactionCount({ address: owner.address }), 3_000_000_000n, 1n);
      await expect(using().send(ALICE, { chainId: chain.id, signed: past })).rejects.toThrow('protocol.protected_account_call_refused');
      expect((await goes(STOP())).hash).toMatch(/^0x/);
    });
  });

  it('is back in its owner’s hands after a lost key, and a stolen daily key never spent more than the limit', async () => {
    const pay = (to: Address, amount: bigint) => call('pay', [safe, coin, to, amount]);
    const said: Warning[] = [];
    const warnings = new ProtectedAccountWarnings({
      places: keeperPlaces({ keepers: new Map([[chain.id, keeper]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set() }),
      store,
      open: () => watchedChain(rpcUrl),
      walletsOf: async () => [daily.address, fresh.address],
      publish: async (warning) => void said.push(warning),
      onError: (err) => {
        throw err;
      },
      own: null,
    });
    await warnings.follow(ALICE, { chainId: chain.id, account: safe });
    // What ends somebody's part in it is read too, though nothing is said of it.
    const { block } = await watchedChain(rpcUrl).head();
    const names = (await watchedChain(rpcUrl).logs(keeper, 0n, block)).map((one) => one.name);
    expect(names).toEqual(expect.arrayContaining(['GuardiansSet', 'HeirSet', 'DailySet']));

    // Neither what the everyday wallet holds nor the contract itself is an account of theirs.
    expect(await Promise.all([safe, daily.address, keeper, shop].map((to) => staysWith(owner, to)))).toEqual([true, false, false, false]);
    expect(await Promise.all([daily, friends[0]!].map((key) => staysWith(key, safe)))).toEqual([false, false]);

    // The thief has the daily key.
    expect(await send(daily, pay(thief, 61n))).toBe(false);
    expect(await send(daily, pay(thief, 60n))).toBe(true);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect(await send(daily, pay(shop, 41n))).toBe(false);
    expect(await send(daily, pay(shop, 40n))).toBe(true);
    expect(await send(daily, call('paySlowly', [safe, coin, thief, 9_000n]))).toBe(false);
    expect(await send(daily, call('stop', [safe, 0n, [], []]))).toBe(false);
    expect(await held(safe)).toBe(9_900n);

    // The owner's key was used for something big right before it got lost.
    const theft = call('paySlowly', [safe, coin, thief, 9_000n]);
    expect(await send(owner, theft)).toBe(true);

    // Two friends sign what their wallets show them. The new key hands it in and pays for it.
    const { claims: claim } = await read<{ claims: bigint }>('accountOf', [safe]);
    const deadline = (await clients.publicClient.getBlock()).timestamp + 3_600n;
    const typed = {
      domain: { name: 'INTAFACED protected account', version: '1', chainId: chain.id, verifyingContract: keeper },
      types: RECOVER,
      primaryType: 'Recover',
      message: { account: safe, newOwner: fresh.address, overrules: false, claim, deadline },
    } as const;
    expect(hashTypedData(typed)).toBe(await read('recoverDigest', [safe, fresh.address, false, deadline]));
    const [a, b] = [friends[0]!, friends[1]!];
    const signatures = [await a.signTypedData(typed), await b.signTypedData(typed)];
    const recover = call('recover', [safe, fresh.address, false, deadline, [a.address, b.address], signatures]);
    const alone = call('recover', [safe, fresh.address, false, deadline, [a.address], signatures.slice(0, 1)]);
    expect(await send(fresh, alone)).toBe(false);
    expect(await send(fresh, recover)).toBe(true);
    expect(await send(fresh, recover)).toBe(false);
    // From here on it is open whose it is, and nothing leaves.
    expect((await look()).state).toMatchObject({ next: { owner: fresh.address, byGuardians: true, overrules: false }, stand: 1 });
    expect((await look()).state?.disputedUntil).toBeGreaterThan(0);
    await later(26n * 3_600n);
    expect(await handedIn(daily, pay(shop, 1n))).toBe('disputed');
    // The new key says what counts from now on, and the friends stay the ones they were.
    const mine = call('take', [safe, { ...start, daily: zeroAddress, tokens: [], limits: [] }]);
    expect(await send(fresh, call('accept', [safe]))).toBe(false);
    expect(await send(owner, mine)).toBe(false);
    expect(await send(fresh, mine)).toBe(true);

    // Whoever follows the account was told of each step, and not of an ordinary payment.
    await warnings.tick();
    expect(said.map((one) => one.warning)).toEqual(['payment_asked', 'owner_named', 'owner_changed']);

    // Every old limit is gone, and every old right is dead, and the new key works.
    for (const old of [theft, pay(thief, 1n), call('alive', [safe])]) expect(await send(owner, old)).toBe(false);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect((await read<{ owner: Address }>('accountOf', [safe])).owner).toBe(fresh.address);
    expect([await staysWith(owner, safe), await staysWith(fresh, safe)]).toEqual([false, true]);
    const home = call('paySlowly', [safe, coin, fresh.address, 9_900n]);
    expect(await send(fresh, home)).toBe(true);
    await later(WAITS.slow);
    expect(await send(fresh, home)).toBe(true);
    expect([await held(thief), await held(shop), await held(fresh.address), await held(safe)]).toEqual([60n, 40n, 9_900n, 0n]);
  }, 90_000);

  // Catches: what the app shows and hands on not being what the contract holds. It goes on with the account of the story above.
  it('shows what the contract holds, hands on what was signed, and collects only what guardians sign', async () => {
    const use = using();
    const story = await look();
    expect(story.whole).toBe(true);
    expect(story.state).toMatchObject({ owner: fresh.address, daily: null, threshold: 2, overrule: 3, heir: null, next: null });
    expect(story.state).toMatchObject({ disputedUntil: null, stand: 1, claim: '4' });
    expect(story.tokens.find((one) => one.token === coin)).toMatchObject({ perDay: '0', perPayee: '0', left: '0' });
    expect(story.waiting).toEqual([]);
    // The app compares these with the wallet's: of one block that isn't the payment's own, money would count twice or not at all.
    const { block } = await clients.publicClient
      .getTransactionReceipt({ hash: story.changes[0]!.tx as Hex })
      .then((one) => ({ block: one.blockNumber }));
    expect(story.changes[0]!.block).toBe(Number(block));
    expect(story.block).toBeGreaterThanOrEqual(Number(block));
    expect(story.changes.map((one) => one.what)).toEqual([
      'paid',
      'asked',
      'daily',
      'heir',
      'guardians',
      'taken',
      'cleared',
      'named',
      'asked',
      'paid',
      'paid',
      'limit',
      'daily',
      'heir',
      'guardians',
      'made',
    ]);
    expect(await use.held({ chainId: chain.id, owner: fresh.address })).toEqual({ accounts: [safe] });
    expect(await use.held({ chainId: chain.id, owner: owner.address })).toEqual({ accounts: [] });

    await give(safe, 1_000n);
    const limit = call('setLimit', [safe, coin, { perDay: 100n, perPayee: 60n }]);
    expect(await handedIn(fresh, limit)).toBe('done');
    await later(WAITS.slow);
    expect(await handedIn(fresh, limit)).toBe('done');
    // Catches: the lost phone that goes on paying after the friends brought the owner back. Nobody named its wallet again, so it gets nothing, though there
    // is a limit and money within it.
    expect(await send(daily, call('pay', [safe, coin, daily.address, 1n]))).toBe(false);
    const key = privateKeyToAccount(generatePrivateKey());
    await tester().setBalance({ address: key.address, value: parseEther('1') });
    expect(await handedIn(fresh, call('setDaily', [safe, key.address]))).toBe('brought wallet');
    more.push(key.address);
    expect(await handedIn(owner, call('setDaily', [safe, key.address]))).toBe('not yours');
    expect(await handedIn(fresh, call('setDaily', [safe, key.address]))).toBe('done');
    // What the everyday key has left is counted out of the contract's own memory, and what it tells one address is never more.
    const seen = await look();
    const held0 = seen.tokens.find((one) => one.token === coin);
    // Catches: a payment that lies there and isn't told, or told with another block. The app would count it twice until the exchange says that it arrived.
    expect(seen.came).toMatchObject({ tokens: [coin] });
    const [given] = await clients.publicClient.getLogs({
      address: coin,
      event: parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)'),
      args: { from: zeroAddress, to: safe },
      fromBlock: BigInt(story.block!) + 1n,
    });
    expect(seen.came!.all.at(-1)).toMatchObject({ token: coin, from: zeroAddress, amount: '1000' });
    expect(seen.came!.all.at(-1)).toMatchObject({ tx: given!.transactionHash, block: Number(given!.blockNumber) });
    expect(seen.came!.since).toBeLessThanOrEqual(seen.came!.all[0]!.at);
    expect(held0).toMatchObject({ symbol: 'USDT', decimals: 6, holds: '1000', perDay: '100', perPayee: '60', caps: [] });
    await later(27n * 3_600n);
    expect(await handedIn(key, call('pay', [safe, coin, shop, 61n]))).toBe('over limit 60');
    expect(await handedIn(key, call('pay', [safe, coin, shop, 25n]))).toBe('done');
    expect((await look()).tokens.find((one) => one.token === coin)).toMatchObject({ holds: '975', left: '75' });
    expect(await read('leftToday', [safe, coin, thief])).toBe(60n);
    // What was paid hours ago still counts.
    await later(20n * 3_600n);
    expect((await look()).tokens.find((one) => one.token === coin)?.left).toBe('75');
    expect(await handedIn(key, call('pay', [safe, coin, thief, 60n]))).toBe('done');
    expect((await look()).tokens.find((one) => one.token === coin)?.left).toBe('15');
    expect(await read('leftToday', [safe, coin, privateKeyToAccount(generatePrivateKey()).address])).toBe(15n);

    // A raise and a cap wait, and lowering the limit voids both.
    const raise = call('setLimit', [safe, coin, { perDay: 500n, perPayee: 60n }]);
    const cap = call('setCap', [safe, coin, shop, 90n]);
    expect([await handedIn(fresh, raise), await handedIn(fresh, cap), await handedIn(fresh, raise)]).toEqual(['done', 'done', 'too soon']);
    const both = (await look()).waiting;
    expect(both.map((one) => [one.call, one.asked])).toEqual([
      [raise, { what: 'limit', token: coin, perDay: '500', perPayee: '60' }],
      [cap, { what: 'cap', token: coin, payee: shop, perDay: '90' }],
    ]);
    expect(await handedIn(fresh, call('setLimit', [safe, coin, { perDay: 80n, perPayee: 60n }]))).toBe('done');
    expect((await look()).waiting).toEqual([]);
    expect(await handedIn(fresh, cap)).toBe('done');
    expect((await look()).waiting.map((one) => one.asked.what)).toEqual(['cap']);
    await later(WAITS.slow);
    expect(await handedIn(fresh, cap)).toBe('done');
    const after = await look();
    expect(after.waiting).toEqual([]);
    expect(after.tokens.find((one) => one.token === coin)?.caps).toEqual([{ payee: shop, perDay: '90' }]);
    // Catches: a friend who reads another time than the contract's, or agrees to what isn't shown. Whoever follows it hears of it.
    const big = call('paySlowly', [safe, coin, shop, 90n]);
    expect(await handedIn(fresh, big)).toBe('done');
    const [asked_] = (await look()).waiting;
    expect(asked_!.from - asked_!.since!).toBe(Number(WAITS.slow));
    expect(asked_).not.toHaveProperty('agreedBy');
    const yes = (by: PrivateKeyAccount) =>
      call('agree', [safe, asked_!.id, asked_!.call, by.address, BigInt(asked_!.since! + 3_600), '0x']);
    expect(await handedIn(fresh, yes(fresh))).toBe('not yours');
    const friend = friends[0]!;
    await tester().setBalance({ address: friend.address, value: parseEther('1') });
    expect(await handedIn(friend, yes(friend))).toBe('done');
    expect(await handedIn(friends[1]!, yes(friends[1]!))).toBe('not allowed');
    const { block: now } = await watchedChain(rpcUrl).head();
    expect((await watchedChain(rpcUrl).logs(keeper, 0n, now)).map((one) => one.name)).toContain('Agreed');
    expect((await look()).waiting).toEqual([
      { ...asked_, from: asked_!.since! + Number(WAITS.agreed), until: expect.any(Number), agreedBy: friend.address },
    ]);
    await later(WAITS.agreed);
    expect(await handedIn(fresh, big)).toBe('done');
    expect((await look()).waiting).toEqual([]);

    // An order that waits is void once it is stopped, and is not shown any more.
    expect(await handedIn(fresh, raise)).toBe('done');
    expect(await handedIn(fresh, call('stop', [safe, 0n, [], []]))).toBe('done');
    expect((await look()).waiting).toEqual([]);

    // Only what a guardian signs for exactly this is kept.
    const { claims } = await read<{ claims: bigint }>('accountOf', [safe]);
    const deadline = Number((await clients.publicClient.getBlock()).timestamp) + 3_600;
    const asked = { chainId: chain.id, account: safe, newOwner: key.address, overrules: false, deadline };
    const newOwner = privateKeyToAccount(generatePrivateKey());
    const recovery = { ...asked, newOwner: newOwner.address };
    const sign = (by: PrivateKeyAccount, more: { claim?: bigint; deadline?: number } = {}) =>
      by.signTypedData({
        domain: { name: 'INTAFACED protected account', version: '1', chainId: chain.id, verifyingContract: keeper },
        types: RECOVER,
        primaryType: 'Recover',
        message: {
          account: safe,
          newOwner: newOwner.address,
          overrules: false,
          claim: more.claim ?? claims,
          deadline: BigInt(more.deadline ?? deadline),
        },
      });
    const [a, b] = [friends[2]!, friends[0]!];
    const vouch = async (signer: Address, signature: Hex, into = recovery) =>
      use.vouch({ ...into, signer, signature }).then(
        (now) => now.signatures.map((one) => one.signer),
        (err: Error) => err.message.split(':')[0],
      );
    const NO = 'protocol.protected_account_not_a_guardian';
    expect(await vouch(key.address, await sign(key))).toBe(NO);
    expect(await vouch(a.address, await sign(b))).toBe(NO);
    expect(await vouch(a.address, await sign(a, { claim: claims + 1n }))).toBe(NO);
    expect(await vouch(a.address, await sign(a), { ...recovery, deadline: deadline + 1 })).toBe(NO);
    // Who signed for a claim that the main key can stop didn't sign for one that it can't.
    expect(await vouch(a.address, await sign(a), { ...recovery, overrules: true })).toBe(NO);
    const far = deadline + 8 * 86_400;
    expect(await vouch(a.address, await sign(a, { deadline: far }), { ...recovery, deadline: far })).toBe(NO);
    expect(await vouch(a.address, await sign(a))).toEqual([a.address]);
    expect(await vouch(b.address, await sign(b))).toEqual([b.address, a.address]);
    const { signatures, threshold } = await use.vouched(recovery);
    expect(threshold).toBe(2);
    await tester().setBalance({ address: newOwner.address, value: parseEther('1') });
    const recover = call('recover', [
      safe,
      newOwner.address,
      false,
      BigInt(deadline),
      signatures.map((one) => one.signer),
      signatures.map((one) => one.signature),
    ]);
    // Once they have run out by the network's own clock, the contract takes none, and nobody is told that enough have signed.
    const inTime = await tester().snapshot();
    await later(BigInt(deadline - (await look()).now));
    expect(await use.vouched(recovery)).toEqual({ claim: null, threshold: 2, signatures: [] });
    expect(await handedIn(newOwner, recover)).toBe('not allowed');
    await tester().revert({ id: inTime });
    expect(await handedIn(newOwner, recover)).toBe('done');
    expect((await look()).state?.next).toMatchObject({ owner: newOwner.address, byGuardians: true });
    expect(await handedIn(key, call('pay', [safe, coin, shop, 1n]))).toBe('disputed');
    // Used up: this claim is made, and nobody hands them in a second time.
    expect((await use.vouched(recovery)).signatures).toEqual([]);
  }, 90_000);

  // Catches: an owner whose key alone can't stop all guardians and who isn't told so, and a guardian who can't stand with the owner from the app.
  it('says when the main key alone can stop no more, and stops it with a guardian on the owner’s side', async () => {
    const use = using();
    expect(await handedIn(fresh, call('stop', [safe, 0n, [], []]))).toBe('done');
    const stopped = await look();
    expect(stopped.state).toMatchObject({ next: null });
    expect(stopped.changes[0]).toMatchObject({ what: 'stopped', until: stopped.state?.disputedUntil });
    expect(await handedIn(fresh, call('setDaily', [safe, zeroAddress]))).toBe('disputed');

    const newOwner = privateKeyToAccount(generatePrivateKey());
    await tester().setBalance({ address: newOwner.address, value: parseEther('1') });
    const domain = { name: 'INTAFACED protected account', version: '1', chainId: chain.id, verifyingContract: keeper };
    const deadline = Number((await clients.publicClient.getBlock()).timestamp) + 3_600;
    const claim = async () => BigInt((await look()).state?.claim ?? -1);
    const message = { account: safe, newOwner: newOwner.address, overrules: true, claim: await claim(), deadline: BigInt(deadline) };
    const asked = { chainId: chain.id, account: safe, newOwner: newOwner.address, overrules: true, deadline };
    for (const by of friends)
      await use.vouch({
        ...asked,
        signer: by.address,
        signature: await by.signTypedData({ domain, types: RECOVER, primaryType: 'Recover', message }),
      });
    const handOver = async (name: string, on: typeof asked) => {
      const { signatures } = await use.vouched(on);
      const both = [signatures.map((one) => one.signer), signatures.map((one) => one.signature)];
      return call(
        name,
        name === 'stop' ? [safe, BigInt(on.deadline), ...both] : [safe, on.newOwner, on.overrules, BigInt(on.deadline), ...both],
      );
    };
    expect(await handedIn(newOwner, await handOver('recover', asked))).toBe('done');
    expect((await look()).state?.next).toMatchObject({ owner: newOwner.address, overrules: true });
    expect(await handedIn(fresh, call('stop', [safe, 0n, [], []]))).toBe('disputed');

    // One of them sees the mistake. It is kept under the owner of now, and what they sign for it is nothing else.
    const one = friends[1]!;
    const standing = { ...asked, newOwner: fresh.address };
    const stands = { account: safe, claim: await claim(), deadline: BigInt(deadline) };
    const words = { domain, types: STAND, primaryType: 'StandWithOwner', message: stands } as const;
    const wrong = await one.signTypedData({
      domain,
      types: RECOVER,
      primaryType: 'Recover',
      message: { ...message, newOwner: fresh.address, claim: await claim() },
    });
    await expect(use.vouch({ ...standing, signer: one.address, signature: wrong })).rejects.toThrow('not_a_guardian');
    expect(await use.vouch({ ...standing, signer: one.address, signature: await one.signTypedData(words) })).toMatchObject({
      threshold: 1,
    });
    const together = await handOver('stop', standing);
    expect(await handedIn(newOwner, together)).toBe('not yours');
    expect(await handedIn(fresh, together)).toBe('done');
    // The others have a while to say more, and then the owner goes on.
    expect((await look()).state).toMatchObject({ next: null, owner: fresh.address });
    expect((await look()).state?.disputedUntil).toBeGreaterThan((await look()).now);
    expect((await look()).changes.slice(0, 3).map((change) => change.what)).toEqual(['stopped', 'named', 'stopped']);
    await later(WAITS.appeal);
    expect((await look()).state).toMatchObject({ disputedUntil: null });
    expect(await handedIn(fresh, call('setDaily', [safe, zeroAddress]))).toBe('done');
    const said: Warning['warning'][] = [];
    const warnings = new ProtectedAccountWarnings({
      places: keeperPlaces({ keepers: new Map([[chain.id, keeper]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set() }),
      store,
      open: () => watchedChain(rpcUrl),
      walletsOf: async () => [fresh.address],
      publish: async ({ warning }) => void said.push(warning),
      onError: (err) => {
        throw err;
      },
      own: null,
    });
    await warnings.tick();
    expect(said.slice(-4)).toEqual(['claim_stopped', 'owner_overruled', 'claim_stopped', 'daily_changed']);
  }, 90_000);

  it('hands on nothing but a signed call to our contract', async () => {
    const use = using();
    const good = {
      type: 'eip1559',
      chainId: chain.id,
      to: keeper,
      data: call('alive', [safe]),
      nonce: 0,
      gas: 100_000n,
      maxFeePerGas: 2n * 10n ** 9n,
    } as const;
    const refused = async (tx: Parameters<typeof daily.signTransaction>[0]) =>
      use.send(ALICE, { chainId: chain.id, signed: await daily.signTransaction(tx) }).then(
        () => 'sent',
        (err: Error) => err.message.replace('protocol.protected_account_call_refused: ', ''),
      );
    expect(await refused({ ...good, to: coin })).toBe('it goes somewhere else.');
    expect(await refused({ ...good, to: null })).toBe('it goes somewhere else.');
    expect(await refused({ ...good, value: 1n })).toBe('it carries coins, and the contract takes none.');
    expect(await refused({ ...good, chainId: 1 })).toBe('it is for another network.');
    expect(await refused({ ...good, gas: 6_000_000n })).toBe('its gas is out of bounds.');
    expect(await refused({ type: 'legacy', chainId: chain.id, to: keeper, data: good.data, nonce: 0, gas: 100_000n, gasPrice: 1n })).toBe(
      'only a transaction of type 2 is taken.',
    );
    const unsigned = await use.send(ALICE, { chainId: chain.id, signed: '0x02c0' }).catch((err: Error) => err.message);
    expect(unsigned).toContain('it can’t be read, or nobody signed it');
  });
});
