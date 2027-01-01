import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import {
  createTestClient,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  parseEther,
  parseTransaction,
  toHex,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type TransactionSerialized,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { devChain, devChainReachable, devChainRequired, devRpcUrl, devSuiteClients } from '../../scripts/dev-chain.js';
import { storySeeds } from '../../../../tooling/vitest/seeds.mjs';
import type { EmbeddedWalletRow } from '../embedded-wallet/embedded.js';
import { walletNodeSender, walletSendsAgain } from '../embedded-wallet/node-send.js';
import { PostgresSendStore, signedOf } from '../embedded-wallet/sends.js';
import { whatLeaves } from '../embedded-wallet/what-leaves.js';
import type { MayLeave } from '../embedded-wallet/while-paused.js';
import { keeperClient } from './look.js';
import { postgresSendNotes } from './sends.js';
import { nobody, numbers, StoryNet, type Numbers } from './story-net.testkit.js';
import { memoryVouches } from './story-people.testkit.js';
import { protectedAccountUse } from './use.js';
import { keeperPlaces, SAFE_CODE_HASHES } from './where.js';

// The chain of these stories is on this machine, and no list of test networks knows it.
vi.mock('@intafaced/contracts/made-wallet-networks', () => ({ madeWalletSendsOn: (chainId: number) => chainId === 31337 }));
/**
 * One payment goes once. Past every page: whoever has the signed bytes hands them in, from two devices at once, while a freeze or a stop begins, while the
 * network turns a payment down and then takes that very block back. Our service is as it is, with its own database. Both keys are played: the main key of a
 * protected account, and the wallet that we made. What is true is worked out here, from what reached the network and what is in its blocks.
 */
const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
type Parts = Record<keyof typeof SAFE_CODE_HASHES, { address: Address; code: Hex }>;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Parts;
const DATABASE = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const WAITS = { slow: 60n, recovery: 90n, appeal: 70n, overrule: 150n, silence: 120n, notice: 100n };
const DOLLAR = 1_000_000n;
/** So many blocks on it, and none of ours calls it back. */
const DEEP = 3n;

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);
const hasDatabase = await postgresAvailable(DATABASE);
if (!hasDatabase && devChainRequired()) throw new Error(`no Postgres answered at ${DATABASE}`);
const chain = devChain(rpcUrl);
const SERVICE_NODE = `${rpcUrl.replace(/\/$/, '')}/?twice`;
const realFetch = globalThis.fetch;
const tester = () => createTestClient({ mode: 'anvil', chain, transport: http(rpcUrl, { fetchFn: realFetch }) });
const TWICE = storySeeds({
  count: Number(process.env.TWICE ?? 6),
  from: process.env.SEED,
  // These are played every time, beside the new ones.
  failed: [32_273_570_704],
  about: ['services/svc-protocol/src/keeper', 'services/svc-protocol/src/embedded-wallet'],
});
const met = new Map<string, number>();
const count = (what: string): void => void met.set(what, (met.get(what) ?? 0) + 1);
const signedBy = (raw: Hex) => raw as TransactionSerialized & Hex;

type By = 'main key' | 'wallet';
/** What reached the network from us. */
interface Went {
  readonly n: number;
  readonly by: By;
  readonly raw: Hex;
  readonly hash: Hex;
  readonly nonce: number;
  readonly what: string;
  /** Those that did the same under another number and could still go in when this one went. */
  readonly beside: Went[];
}
interface Signed {
  readonly by: By;
  readonly raw: Hex;
  readonly what: string;
  /** The press, for the wallet: our service opens and closes it. */
  readonly id: string;
  /** Somebody read that it went nowhere, and what they read. */
  no: string | null;
  /** The numbers under which the same had gone in already when they first handed this one in. Null: they haven't yet. */
  paidBefore: Set<number> | null;
}

class Twice {
  readonly log: string[] = [];
  private readonly net: StoryNet;
  private readonly user: string;
  private readonly went: Went[] = [];
  private readonly signed: Signed[] = [];
  private isFrozen = false;
  private isStopped = false;
  /** At the question after so many, before it is answered. */
  private next: { left: number; does: () => void } | null = null;
  /** What svc-money took off the limit of the day, and for which number of the wallet. */
  private counted: { readonly to: string; readonly units: bigint }[] = [];
  private keys!: {
    readonly main: PrivateKeyAccount;
    readonly wallet: PrivateKeyAccount;
    readonly thirsty: PrivateKeyAccount;
    readonly shop: Address;
  };
  private account!: Address;
  private readonly services: {
    use: ReturnType<typeof protectedAccountUse>;
    send: ReturnType<typeof walletNodeSender>;
    again: () => ReturnType<typeof walletSendsAgain>;
  }[] = [];
  private readonly presses: PostgresSendStore;
  constructor(
    private readonly r: Numbers,
    private readonly at: { readonly keeper: Address; readonly coin: Address },
    private readonly db: ReturnType<typeof createDb>,
    seed: number,
  ) {
    this.user = `77777777-7777-4777-8777-${seed.toString(16).padStart(12, '0').slice(-12)}`;
    this.presses = new PostgresSendStore(db.sql);
    this.net = new StoryNet({ url: rpcUrl, chainId: chain.id, ...at, r, trouble: r.one([0, 0.5, 1]) });
    vi.stubGlobal('fetch', (to: string | URL, how?: RequestInit) =>
      String(to) === SERVICE_NODE ? this.net.node(String(how?.body)) : realFetch(to, how),
    );
  }
  private say = (what: string): void => void this.log.push(what);
  private asks(): void {
    if (this.next && (this.next.left -= 1) <= 0) {
      const { does } = this.next;
      this.next = null;
      does();
    }
  }
  /** One of our two services: they share the database and nothing else. */
  private service() {
    const { at, db, net, user } = this;
    const held = async () => {
      await net.later(this.r.whole(0, 3));
      this.asks();
      return this.isFrozen ? ('frozen' as const) : null;
    };
    const pays = whatLeaves({
      door: {
        ask: async ({ send }) => {
          this.asks();
          if (this.isStopped) return { no: 'off', left: null, again: null };
          if (send !== null) this.counted.push({ to: send.to ?? '', units: BigInt(String(send.amount ?? 0).split('.')[0] ?? '0') });
          return { no: null, left: null, again: null };
        },
      },
      dollars: { chainId: chain.id, token: at.coin.toLowerCase() },
      own: { trading: [], spending: null, savings: null },
      keeperOn: () => at.keeper,
    });
    const staysHere: MayLeave = async (who, act) => (await held()) ?? (await pays(who, act));
    const row: EmbeddedWalletRow = {
      userId: user,
      idempotencyKey: `wallet:embedded:${user}`,
      provider: 'turnkey',
      providerWalletId: 'its wallet',
      address: this.keys.wallet.address,
      test: false,
      createdAt: new Date(0),
    };
    const nodes = {
      walletOf: async () => row,
      nodes: () => ({ kind: 'set' as const, urls: new Map([[chain.id, SERVICE_NODE]]) }),
      sends: this.presses,
      staysHere,
    };
    return {
      use: protectedAccountUse({
        places: keeperPlaces({ keepers: new Map([[chain.id, at.keeper]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set([at.coin]) }),
        open: () => keeperClient(SERVICE_NODE),
        since: async () => null,
        whileFrozen: { heldFor: held, isHeld: async () => this.isFrozen, protects: async () => false, getsThrough: async () => false },
        paysNobody: async () => false,
        whichWallet: { against: async () => null },
        sends: postgresSendNotes(db.sql),
        vouches: memoryVouches(),
        mayHandIn: () => true,
      }),
      send: walletNodeSender({
        ...nodes,
        counted: async () => undefined,
        keeperOn: () => at.keeper,
        isOwnKey: async () => false,
        mayHandIn: () => true,
      }),
      again: () => walletSendsAgain(nodes),
    };
  }
  private async key(): Promise<PrivateKeyAccount> {
    const one = privateKeyToAccount(toHex(Uint8Array.from({ length: 32 }, () => this.r.whole(1, 255))));
    await tester().setBalance({ address: one.address, value: parseEther('10') });
    return one;
  }
  private fees = (more: bigint) => ({ gas: 900_000n, maxFeePerGas: 3_000_000_000n + more, maxPriorityFeePerGas: 1n + more });
  /** What others do, straight at the network. */
  private async does(by: PrivateKeyAccount, to: Address, data: Hex, tip = 1n): Promise<Hex> {
    const nonce = await this.net.reader.getTransactionCount({ address: by.address, blockTag: 'pending' });
    const raw = await by.signTransaction({ type: 'eip1559', chainId: chain.id, to, data, nonce, ...this.fees(tip), gas: 3_000_000n });
    expect(await this.net.give(raw)).toBeNull();
    return keccak256(raw);
  }
  private onCoin = (functionName: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi: token.abi, functionName, args });
  private onKeeper = (functionName: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi, functionName, args });
  private fills = async (): Promise<void> => {
    const { coin } = this.at;
    for (const to of [this.account, this.keys.wallet.address])
      await this.does(this.keys.thirsty, coin, this.onCoin('mint', [to, 5_000n * DOLLAR]));
    await this.net.settled();
  };

  /** Who there is, what they have, and our two services. */
  private async begins(): Promise<void> {
    const { net, at } = this;
    this.keys = { main: await this.key(), wallet: await this.key(), thirsty: await this.key(), shop: (await this.key()).address };
    const { main, wallet, thirsty } = this.keys;
    const limit = { perDay: 1_000_000n * DOLLAR, perPayee: 1_000_000n * DOLLAR };
    // Somebody else may take out of both: that is what turns a payment down without a word from anybody here.
    const start = {
      daily: thirsty.address,
      heir: nobody,
      silence: 0,
      guardians: [],
      threshold: 0,
      overrule: 0,
      tokens: [at.coin],
      limits: [limit],
    };
    await this.does(main, at.keeper, this.onKeeper('make', [start, 1n]));
    await net.settled();
    await net.walk();
    this.account = getAddress(String(net.facts.flatMap(({ told }) => told).find(({ name }) => name === 'Made')?.args.safe));
    await this.does(wallet, at.coin, this.onCoin('approve', [thirsty.address, 10n ** 30n]));
    await this.fills();
    await net.blocksOn(4);
    this.services.push(this.service(), this.service());
    net.tap = (raw) => this.reaches(raw);
  }
  async run(): Promise<void> {
    const { r, net } = this;
    await this.begins();
    this.say(`trouble ${net.deps.trouble}`);
    const moves: readonly (readonly [string, number, () => Promise<void>])[] = [
      ['pays', 8, () => this.pays()],
      ['the same bytes once more', 2, () => this.oldOnce()],
      ['pays, and is turned down', 3, () => this.turnedDown()],
      ['blocks are taken back', 4, () => this.back()],
      ['a freeze begins or ends', 2, async () => void (this.isFrozen = !this.isFrozen)],
      ['payments stop or go', 1, async () => void (this.isStopped = !this.isStopped)],
      ['what was on its way arrives', 2, async () => void (await net.arrive())],
      ['blocks go by', 3, async () => void (await net.blocksOn(r.whole(1, 4)))],
      ['our service puts it in again', 2, async () => void (await this.again())],
      ['money comes in', 1, () => this.fills()],
    ];
    const all = moves.flatMap((one) => Array.from({ length: one[1] }, () => one));
    for (let n = 0; n < 24; n += 1) {
      const [what, , go] = r.one(all);
      this.say(`${n}. ${what} [block ${(await net.head()).block}${this.isFrozen ? ', frozen' : ''}${this.isStopped ? ', stopped' : ''}]`);
      count(what);
      net.quiet = r.maybe(0.4);
      if (what !== 'blocks are taken back') await net.remember();
      await go();
      await net.settled();
    }
    // Everything that anybody still has arrives, and then the blocks say what happened.
    [this.isFrozen, this.isStopped, net.quiet] = [false, false, true];
    await this.fills();
    await net.arrive();
    await net.settled();
    await net.blocksOn(5);
    await this.judge();
    for (const by of ['main key', 'wallet'] as const) await this.last(by);
    await this.judge();
  }

  /** Whatever a key can do here, it is one of a few things, so that the same one is wanted often. */
  private wants(by: By, dollars = this.r.one([7n, 7n, 11n])): { readonly to: Address; readonly data: Hex; readonly what: string } {
    const units = dollars * DOLLAR;
    const { shop } = this.keys;
    return by === 'main key'
      ? {
          to: this.at.keeper,
          data: this.onKeeper('pay', [this.account, this.at.coin, shop, units]),
          what: `the main key pays ${units / DOLLAR}`,
        }
      : { to: this.at.coin, data: this.onCoin('transfer', [shop, units]), what: `the wallet pays ${units / DOLLAR}` };
  }
  private async signs(by: By, { to, data, what }: { to: Address; data: Hex; what: string }, under?: number): Promise<Signed | null> {
    const { net, r } = this;
    const key = by === 'wallet' ? this.keys.wallet : this.keys.main;
    let nonce = under ?? (await net.reader.getTransactionCount({ address: key.address, blockTag: r.maybe(0.7) ? 'pending' : 'latest' }));
    if (under === undefined && by === 'main key' && r.maybe(0.7)) {
      const page = await r
        .one(this.services)
        .use.check(this.user, { chainId: chain.id, from: key.address, data })
        .catch(() => null);
      if (page?.is !== 'good') {
        this.say(`   the page says ${page === null ? 'nothing' : `no: ${page.why}`}`);
        return null;
      }
      ({ nonce } = page);
    }
    const raw = await key.signTransaction({
      type: 'eip1559',
      chainId: chain.id,
      to,
      data,
      nonce,
      // Never the same offer twice: two payments of one amount would be the very same bytes, and nobody could tell the one that was refused.
      ...this.fees(BigInt(this.signed.length * 10_000 + r.whole(1, 9_999))),
    });
    const one: Signed = { by, raw, what: `${what} with number ${nonce}`, id: crypto.randomUUID(), no: null, paidBefore: null };
    if (by === 'wallet')
      await this.presses.open({ id: one.id, wallet: key.address, chainId: chain.id, nonce, call: signedOf(signedBy(raw), chain.id).call });
    this.signed.push(one);
    return one;
  }
  /** One device hands it in, and hears what it hears. */
  private async hands(one: Signed): Promise<string> {
    const { send, use } = this.r.one(this.services);
    const before = this.counted.length;
    await this.net.later(this.r.whole(0, 4));
    const said = await (
      one.by === 'main key'
        ? use.send(this.user, { chainId: chain.id, signed: one.raw })
        : send(this.user, { id: one.id, chainId: chain.id, signed: one.raw })
    ).then(
      () => 'in',
      (err: unknown) => {
        // A word of ours, or no answer. Only the first says that nothing was sent.
        const code = err instanceof Error ? (Reflect.get(err, 'code') ?? Reflect.get(Object(err.cause), 'code')) : null;
        return typeof code === 'string' && /[._]/.test(code) ? code : 'no answer';
      },
    );
    this.say(`   ${one.what}: ${said} (${keccak256(one.raw).slice(2, 8)})`);
    count(`${one.by}: ${said}`);
    if (said === 'in') {
      expect(one.no, `${one.what} went in, and somebody had read that it doesn’t go: ${one.no}`).toBeNull();
      return said;
    }
    if (said !== 'no answer' && !/down|unavailable/.test(said) && one.by === 'wallet') {
      this.later.push(() => (one.no = said));
      // What doesn't go takes nothing of a limit.
      if (/twice|closed/.test(said) && !this.isBusy)
        expect(this.counted.length, `${one.what}: ${said}, and svc-money counted it`).toBe(before);
    }
    return said;
  }
  /** What somebody read counts from the moment that every device has its answer. */
  private later: (() => void)[] = [];
  private isBusy = false;
  private async both(one: Signed, devices: number): Promise<void> {
    if (this.r.maybe(0.35)) {
      const isFreeze = this.r.maybe(0.7);
      this.next = {
        left: this.r.whole(1, 4),
        does: () => {
          if (isFreeze) this.isFrozen = !this.isFrozen;
          else this.isStopped = !this.isStopped;
          this.say(
            `   ${isFreeze ? (this.isFrozen ? 'frozen now' : 'not frozen any more') : this.isStopped ? 'payments stopped now' : 'payments go again'}`,
          );
        },
      };
    }
    this.isBusy = devices > 1;
    const all = await this.handsAtOnce(one, devices);
    this.isBusy = false;
    this.next = null;
    // With two at once one can go in while the other hears no. Then it went.
    const heard = this.later.splice(0);
    if (heard.length === 0 || this.went.some(({ raw }) => raw === one.raw)) return;
    // One of them had no answer, so what the other reads says nothing of it. Before a page says that nothing was sent, it closes the press and hears that.
    if (all.includes('no answer') && (await this.isOut(one)))
      return count('no answer beside a no, and the page is told that it may be out');
    for (const does of heard) does();
  }
  private async handsAtOnce(one: Signed, devices: number): Promise<string[]> {
    one.paidBefore ??= await this.inAlready(one);
    return Promise.all(Array.from({ length: devices }, () => this.hands(one)));
  }
  /** The other numbers of the same payment that are in a block now. */
  private async inAlready({ raw, what }: Signed): Promise<Set<number>> {
    const { nonce = 0 } = parseTransaction(signedBy(raw));
    const same = this.went.filter((x) => x.what === what.replace(/ with number.*/, '') && x.nonce !== nonce);
    const done = await Promise.all(same.map(async (x) => ((await this.isIn(x.hash)) === 'done' ? [x.nonce] : [])));
    return new Set(done.flat());
  }
  private async isOut({ id, raw }: Signed): Promise<boolean> {
    const { nonce, call } = signedOf(signedBy(raw), chain.id);
    return (await this.presses.close({ id, wallet: this.keys.wallet.address, chainId: chain.id, nonce, call })).isOut;
  }
  private async pays(by: By = this.r.one(['main key', 'wallet'])): Promise<void> {
    const one = await this.signs(by, this.wants(by));
    if (one) await this.both(one, this.r.one([1, 1, 2, 3]));
  }
  private async oldOnce(): Promise<void> {
    if (this.signed.length > 0) await this.both(this.r.one(this.signed.slice(-4)), this.r.one([1, 2]));
  }
  /** Right before it somebody else empties the place, in the same block. */
  private async turnedDown(): Promise<void> {
    const { net, at } = this;
    const by = this.r.one(['main key', 'wallet'] as const);
    const place = by === 'wallet' ? this.keys.wallet.address : this.account;
    const has = await net.holds(place);
    if (has === 0n) return;
    await net.stand();
    const data =
      by === 'wallet'
        ? this.onCoin('transferFrom', [place, this.keys.thirsty.address, has])
        : this.onKeeper('pay', [place, at.coin, this.keys.thirsty.address, has]);
    await this.does(this.keys.thirsty, by === 'wallet' ? at.coin : at.keeper, data, 2_000_000_000n);
    await this.pays(by);
    await net.go();
    await net.settled();
    const last = this.went.at(-1);
    if (last && (await this.isIn(last.hash)) === 'failed') {
      count('turned down in the newest block');
      this.say('   and it is turned down');
      if (this.r.maybe(0.5)) await this.back();
    }
    // They press the same again, as whoever reads that it failed would.
    if (this.r.maybe(0.7)) await this.pays(by);
  }
  private async back(): Promise<void> {
    const many = await this.net.takeBack();
    this.say(`   ${many} blocks were taken back`);
    if (many > 0) count('blocks were taken back');
  }
  private async again(): Promise<void> {
    // A service asks the network for one wallet only once in a while. Here much more time goes by between two looks than the clock shows.
    const said = await this.r
      .one(this.services)
      .again()({ userId: this.user, sid: 'story' }, { chainId: chain.id, wallet: this.keys.wallet.address })
      .catch(() => null);
    if (said && said.wentIn > 0) this.say(`   ${said.wentIn} went in again`);
  }

  // ---- what is true
  private reading: Promise<unknown> = Promise.resolve();
  /** Our service gives this to a node now. */
  private reaches(raw: Hex): void {
    const hash = keccak256(raw);
    if (this.went.some((one) => one.hash === hash)) return;
    const its = this.signed.find((one) => one.raw === raw);
    if (!its) throw new Error('our service handed in what nobody signed');
    const { nonce = 0 } = parseTransaction(signedBy(raw));
    const what = its.what.replace(/ with number.*/, '');
    const one: Went = { n: this.went.length, by: its.by, raw, hash, nonce, what, beside: [] };
    // Signed anew under a number that the same payment had already, it takes that one's place, and there are no more payments than before.
    const isInItsPlace = this.went.some((x) => this.inOnePlace(x, one));
    const others = isInItsPlace ? [] : this.went.filter((x) => x.what === what && x.nonce !== nonce);
    this.went.push(one);
    this.say(`   ${its.what} reaches the network (${hash.slice(2, 8)})`);
    // Both before and after: only one that could still go in at each of the two was open while ours decided.
    this.reading = Promise.all([this.reading, ...others.map(async (x) => void ((await this.isOpen(x)) && one.beside.push(x)))]);
  }
  private async isIn(hash: Hex): Promise<'done' | 'failed' | null> {
    const receipt = await this.net.reader.getTransactionReceipt({ hash }).catch(() => null);
    return receipt === null ? null : receipt.status === 'success' ? 'done' : 'failed';
  }
  private inOnePlace = (a: Went, b: Went): boolean => a.by === b.by && a.nonce === b.nonce && a.what === b.what;
  /** Whether it can still go in: it isn't in a block, or was turned down in one that can still be taken back. */
  private async isOpen(one: Went): Promise<boolean> {
    const { nonce, by } = one;
    const { reader } = this.net;
    const { block } = await this.net.head();
    // Signed anew under the same number it is the same payment: whichever of them is in, it was paid, and the others can only take its place.
    const same = this.went.filter((x) => this.inOnePlace(x, one));
    for (const { hash } of same) if ((await this.isIn(hash)) === 'done') return false;
    const address = by === 'wallet' ? this.keys.wallet.address : this.keys.main.address;
    const used = block > DEEP ? await reader.getTransactionCount({ address, blockNumber: block - DEEP }) : 0;
    return used <= nonce;
  }
  private async judge(): Promise<void> {
    await this.reading;
    for (const one of this.went) {
      if ((await this.isIn(one.hash)) !== 'done') continue;
      // Whoever pays the same again with their main key after the first was in wants both, also if a freeze first turned the second away and the network
      // took the first one's block back in between. They hand in what they signed for a second payment, and it was judged when it came.
      const wanted = one.by === 'main key' ? this.signed.find(({ raw }) => raw === one.raw)?.paidBefore : null;
      // Whichever of those that were signed for the other number is there, it was paid beside this one.
      for (const other of this.went.filter((x) => wanted?.has(x.nonce) !== true && one.beside.some((y) => this.inOnePlace(x, y))))
        expect(
          await this.isIn(other.hash),
          `${one.what} went twice: number ${other.nonce} could still go in when number ${one.nonce} was let go, and both are in the chain`,
        ).not.toBe('done');
    }
    for (const one of this.signed)
      if (one.no)
        expect(
          this.went.some(({ raw }) => raw === one.raw),
          `${one.what}: they read ${one.no}, and it reached the network`,
        ).toBe(false);
    count(`${this.went.filter(({ beside }) => beside.length > 0).length} let go beside one like it`);
  }
  // ---- two without any dice, for what counts as one payment that went twice
  /**
   * They pay, and press the same again on two devices: after the first was in and while everything is frozen, or before any block had the first. Then the
   * network loses the first one's block, and both are on their way side by side.
   */
  private async twoAlike(first: 'was in' | 'was out'): Promise<Signed> {
    const { net } = this;
    await this.begins();
    const what = this.wants('main key', 7n);
    const mark = await net.mark();
    const nonce = await net.reader.getTransactionCount({ address: this.keys.main.address });
    const [one, two] = [await this.signs('main key', what, nonce), await this.signs('main key', what, nonce + 1)];
    if (!one || !two) throw new Error('nothing was signed');
    if (first === 'was out') await net.stand();
    expect(await this.handsAtOnce(one, 1)).toEqual(['in']);
    if (first === 'was in') {
      await net.settled();
      this.isFrozen = true;
    }
    expect(await this.handsAtOnce(two, 2), 'the second one waits').not.toContain('in');
    this.isFrozen = false;
    await net.go();
    await net.settled();
    expect(await this.isIn(keccak256(one.raw))).toBe('done');
    expect(await net.forget(mark, this.keys.main.address)).toEqual([one.raw]);
    return two;
  }
  private async bothLand(): Promise<void> {
    for (const { raw } of this.signed) await this.net.give(raw);
    await this.net.settled();
    await this.net.blocksOn(5);
    for (const { raw, what } of this.signed) expect(await this.isIn(keccak256(raw)), what).toBe('done');
    await this.reading;
    expect(this.went.at(-1)?.beside, 'the first could still go in when the second went').toHaveLength(1);
  }
  /** The second was ordered when the first was in: they wanted two, and our service lets it out when it comes again. */
  async wantsBoth(): Promise<void> {
    const two = await this.twoAlike('was in');
    expect(await this.handsAtOnce(two, 1)).toEqual(['in']);
    await this.bothLand();
    await this.judge();
  }
  /** The second was pressed while the first was still out. Our service never lets it out, so here somebody does who forgot why it was refused. */
  async wantedOne(): Promise<void> {
    const two = await this.twoAlike('was out');
    this.reaches(two.raw);
    await this.bothLand();
    await expect(this.judge()).rejects.toThrow('went twice');
  }

  private async stillOut(by: By): Promise<Signed | null> {
    const address = by === 'wallet' ? this.keys.wallet.address : this.keys.main.address;
    const next = await this.net.reader.getTransactionCount({ address });
    const same = this.signed.filter((x) => x.by === by && parseTransaction(signedBy(x.raw)).nonce === next);
    return same.findLast(({ raw }) => this.went.some((x) => x.raw === raw)) ?? null;
  }
  /** After all of it their money still comes out. */
  private async last(by: By): Promise<void> {
    const { net } = this;
    const { shop } = this.keys;
    let isIn = false;
    for (let n = 0; n < 5 && !isIn; n += 1) {
      // Something that took money out can land late, and what the network lost goes in again as soon as they open the app.
      await this.fills();
      await this.again();
      await net.settled();
      const before = await net.holds(shop);
      // A page that reads "still out" hands the very same one in again, and signs nothing new beside it.
      // The very same payment is held for some minutes after our service put one like it in again. Another one never has to wait for that.
      const one = (await this.signs(by, this.wants(by, n === 0 ? undefined : 13n + BigInt(n)))) ?? (await this.stillOut(by));
      if (one) await this.hands(one);
      await net.settled();
      await net.blocksOn(4);
      isIn = one !== null && (await this.isIn(keccak256(one.raw))) === 'done' && (await net.holds(shop)) > before;
    }
    expect(isIn, `the ${by} can’t pay any more`).toBe(true);
    count(`the ${by} still pays`);
  }
}

describe.skipIf(!reachable || !hasDatabase)('random stories of one payment that goes once', () => {
  let at: { keeper: Address; coin: Address };
  let before: Hex;
  let each: Hex;
  const db = createDb({ url: DATABASE, schema: 'protocol', max: 6 }, {});
  beforeAll(async () => {
    await assertTestDatabase(db.sql, 'svc-protocol twice.test');
    await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    before = await tester().snapshot();
    for (const { address, code } of [parts.factory, parts.singleton, parts.fallbackHandler])
      await tester().setCode({ address, bytecode: code });
    const clients = await devSuiteClients(import.meta.url, rpcUrl);
    const deploy = async (artifact: { abi: typeof abi; bytecode: Hex }, args: readonly unknown[]) => {
      const account = clients.walletClient.account;
      if (!account) throw new Error('nobody deploys');
      const hash = await clients.walletClient.deployContract({ ...artifact, args, account, chain });
      return getAddress(String((await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress));
    };
    const { factory, singleton, fallbackHandler } = parts;
    const keeper = await deploy({ abi, bytecode }, [factory.address, singleton.address, fallbackHandler.address, WAITS]);
    at = { keeper, coin: await deploy(token, ['Test dollars', 'USDT', 6]) };
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllGlobals();
    await tester().setAutomine(true);
    await tester().revert({ id: before });
    await db.close();
    const all = [...met].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([what, n]) => `${n} ${what}`);
    if (process.env.STORY) appendFileSync(process.env.STORY, `${all.join('\n')}\n`);
  });
  const nothingWaits = () => tester().request<{ Parameters?: undefined; ReturnType: null }>({ method: 'anvil_dropAllTransactions' });
  const clean = async (): Promise<void> => {
    await nothingWaits();
    await db.sql`DELETE FROM protocol.main_key_sends WHERE chain_id = ${chain.id}`;
    await db.sql`DELETE FROM protocol.wallet_sends WHERE chain_id = ${chain.id}`;
  };
  beforeEach(async () => {
    await clean();
    each = await tester().snapshot();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await tester().setAutomine(true);
    await tester().revert({ id: each });
    await clean();
  });

  // Catches: an order for a second payment called a double one, and a payment that goes out on its second try passing as one that was wanted.
  it.each(['wantsBoth', 'wantedOne'] as const)(
    'two alike: %s',
    async (which) => {
      const story = new Twice(numbers(1), at, db, 1);
      await story[which]();
    },
    60_000,
  );

  // Catches: a second one let go while the first can still land, because its block was taken back, another device had handed it in, or a freeze refused only one of the two.
  it.each(TWICE)(
    'seed %i: one payment goes once, and what was refused never goes',
    async (seed) => {
      const story = new Twice(numbers(seed), at, db, seed);
      try {
        await story.run();
        if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      }
    },
    120_000,
  );
});
