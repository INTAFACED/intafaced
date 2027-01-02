import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import {
  createTestClient,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseEther,
  toHex,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { devChain, devChainReachable, devChainRequired, devRpcUrl, devSuiteClients } from '../../scripts/dev-chain.js';
import { storySeeds } from '../../../../tooling/vitest/seeds.mjs';
import { whatLeaves } from '../embedded-wallet/what-leaves.js';
import { keeperClient } from './look.js';
import { ownAccount, postgresOwnAccounts } from './own-account.js';
import { memorySendNotes } from './sends.testkit.js';
import { nobody, numbers, StoryNet, type Numbers } from './story-net.testkit.js';
import { memoryVouches } from './story-people.testkit.js';
import { protectedAccountUse } from './use.js';
import { postgresFollowStore } from './warnings.pg.js';
import { keyIsTyped, ProtectedAccountWarnings, watchedChain } from './warnings.js';
import { keeperPlaces, SAFE_CODE_HASHES } from './where.js';
import { whichWallet } from './which-wallet.js';

/**
 * Whose account it is. Two kinds of stories against the real contract, with our service as it is and its own database:
 * the list of accounts that somebody has, and who may take one over. What the judge calls true is worked out here, from what was signed, said and is in
 * the chain, and never by asking the code that it judges.
 */
const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
type Parts = Record<keyof typeof SAFE_CODE_HASHES, { address: Address; code: Hex }>;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Parts;
const URL_ = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const WAITS = { slow: 60n, agreed: 20n, recovery: 90n, appeal: 70n, overrule: 150n, silence: 120n, notice: 100n, key: 100_000n };
const HOUR = 3_600;
/** So late can what we handed in land, and nobody of ours takes it back. */
const LATEST = HOUR;

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);
const hasDatabase = await postgresAvailable(URL_);
if (!hasDatabase && devChainRequired()) throw new Error(`no Postgres answered at ${URL_}`);
const chain = devChain(rpcUrl);
const SERVICE_NODE = `${rpcUrl.replace(/\/$/, '')}/?whose`;
const realFetch = globalThis.fetch;
const tester = () => createTestClient({ mode: 'anvil', chain, transport: http(rpcUrl, { fetchFn: realFetch }) });
const of = (count: number, about: readonly string[]) => storySeeds({ count, from: process.env.SEED, failed: [], about: [...about] });
const LISTS = of(Number(process.env.LISTS ?? 6), ['services/svc-protocol/src/keeper', 'services/svc-protocol/src/embedded-wallet']);
const TAKES = of(Number(process.env.TAKES ?? 6), ['services/svc-protocol/src/keeper']);
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const met = new Map<string, number>();
const count = (what: string): void => void met.set(what, (met.get(what) ?? 0) + 1);

interface At {
  readonly keeper: Address;
  readonly coin: Address;
}
interface Settings {
  readonly daily?: Address;
  readonly heir?: Address;
  readonly guardians?: readonly Address[];
}
const settings = ({ daily = nobody, heir = nobody, guardians = [] }: Settings) => ({
  daily,
  heir,
  silence: heir === nobody ? 0 : Number(WAITS.silence),
  guardians: guardians.toSorted((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)),
  threshold: guardians.length > 0 ? 2 : 0,
  overrule: 0,
  tokens: [],
  limits: [],
});

/** The contract, the network and everybody's keys. */
abstract class Around {
  readonly log: string[] = [];
  protected readonly net: StoryNet;
  protected isAway = false;
  constructor(
    protected readonly r: Numbers,
    protected readonly at: At,
  ) {
    this.net = new StoryNet({ url: rpcUrl, chainId: chain.id, ...at, r, trouble: r.one([0, 0.3, 1]) });
    vi.stubGlobal('fetch', (to: string | URL, how?: RequestInit) => {
      if (String(to) !== SERVICE_NODE) return realFetch(to, how);
      return this.isAway ? Promise.reject(new TypeError('the network is away')) : this.net.node(String(how?.body));
    });
  }
  protected say = (what: string): void => void this.log.push(what);
  protected places = () =>
    keeperPlaces({ keepers: new Map([[chain.id, this.at.keeper]]), nodeOf: () => rpcUrl, dollarsOn: () => new Set([this.at.coin]) })();
  protected async key(): Promise<PrivateKeyAccount> {
    const one = privateKeyToAccount(toHex(Uint8Array.from({ length: 32 }, () => this.r.whole(1, 255))));
    await tester().setBalance({ address: one.address, value: parseEther('10') });
    return one;
  }
  protected async signs(by: PrivateKeyAccount, functionName: string, args: readonly unknown[]): Promise<Hex> {
    const nonce = await this.net.reader.getTransactionCount({ address: by.address, blockTag: 'pending' });
    const fees = { gas: 3_000_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1n };
    const data = encodeFunctionData({ abi, functionName, args });
    return by.signTransaction({ type: 'eip1559', chainId: chain.id, to: this.at.keeper, data, nonce, ...fees });
  }
  /** Straight at the contract, as anybody can. */
  protected async does(by: PrivateKeyAccount, functionName: string, args: readonly unknown[]): Promise<boolean> {
    expect(await this.net.give(await this.signs(by, functionName, args))).toBeNull();
    await this.net.settled();
    await this.net.walk();
    return this.net.facts.at(-1)?.ok ?? false;
  }
  protected async make(by: PrivateKeyAccount, with_: Settings): Promise<Address> {
    expect(await this.does(by, 'make', [settings(with_), BigInt(this.r.whole(1, 1_000_000))]), 'an account is made').toBe(true);
    return getAddress(String(this.net.facts.flatMap(({ told }) => told).findLast(({ name }) => name === 'Made')?.args.safe));
  }
  /** The friends bring it to another key. Their words go straight to the contract. */
  protected async claim(account: Address, to: Address, friends: readonly PrivateKeyAccount[]): Promise<boolean> {
    const deadline = BigInt((await this.net.head()).now + 6 * 24 * HOUR);
    const hash = (await this.net.read('recoverDigest', [account, to, false, deadline])) as Hex;
    const two = friends.slice(0, 2).toSorted((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1));
    const signatures = await Promise.all(two.map((one) => one.sign({ hash })));
    return this.does(two[0]!, 'recover', [account, to, false, deadline, two.map(({ address }) => address), signatures]);
  }
}

// ---- the list of accounts that somebody has
interface Who {
  readonly name: string;
  readonly user: string;
  readonly wallet: PrivateKeyAccount;
}
/** What they were told: this account counts as theirs by this key, a day from then on. */
interface Word {
  readonly key: string;
  readonly at: number;
  /** Another key had it since. */
  isElsewhere: boolean;
}
class Lists extends Around {
  private people: Who[] = [];
  private keyring: PrivateKeyAccount[] = [];
  private friends: PrivateKeyAccount[] = [];
  private accounts: Address[] = [];
  /** Hours since the story began. Nothing else here takes hours. */
  private hours = 0;
  private readonly words = new Map<string, Word>();
  /** Which keys somebody showed for which account, while it is on their list. */
  private readonly shown = new Map<string, Set<string>>();
  /** What is being asked for right now. */
  private asks: { user: string; account: Address; key: string | null } | null = null;
  private isStopped = false;
  private asked: { isCounted: boolean; to: string | null }[] = [];
  private isLost = false;
  private readonly warnings: ProtectedAccountWarnings;
  private readonly gate: ReturnType<typeof whatLeaves>;
  private readonly store;
  private readonly own;
  constructor(
    r: Numbers,
    at: At,
    private readonly db: ReturnType<typeof createDb>,
    private readonly seed: number,
  ) {
    super(r, at);
    const { sql } = db;
    this.store = postgresFollowStore(sql);
    this.own = postgresOwnAccounts(sql);
    this.warnings = new ProtectedAccountWarnings({
      places: this.places,
      store: this.store,
      open: () => watchedChain(SERVICE_NODE),
      walletsOf: async (user) => this.people.filter((one) => one.user === user).map(({ wallet }) => wallet.address),
      publish: async ({ userId, account, warning, warningKey }) => {
        if (!this.net.quiet && this.r.maybe(0.12)) throw new Error('the word wasn’t taken');
        if (warning === 'own_account') this.hears(userId, getAddress(account), warningKey);
      },
      onError: () => (this.isLost = true),
      behind: 3n,
      own: this.own,
      again: 8n,
    });
    const own = ownAccount({
      keyOf: (one) => this.own.keyOf(one),
      at: () => ({ client: keeperClient(SERVICE_NODE), keeper: at.keeper }),
    });
    this.gate = whatLeaves({
      door: {
        ask: async ({ send }) => {
          this.asked.push({ isCounted: send !== null, to: send?.to ?? null });
          return { no: this.isStopped ? 'off' : null, left: null, again: null };
        },
      },
      dollars: { chainId: chain.id, token: at.coin.toLowerCase() },
      own: { trading: [], spending: null, savings: null },
      keeperOn: () => at.keeper,
      ownAccount: own,
    });
  }
  private name = (user: string, account: string): string => `${user} ${account.toLowerCase()}`;
  private who = (user: string): string => this.people.find((one) => one.user === user)?.name ?? user;
  private keyName = (key: string): string => {
    const n = this.keyring.findIndex((one) => same(one.address, key));
    return n >= 0 ? `key ${n}` : (this.people.find(({ wallet }) => same(wallet.address, key))?.name ?? key.slice(0, 8)) + '’s wallet';
  };
  /** They read: from tomorrow on this counts as yours. True only right after they showed the key that owns it, for this very account. */
  private hears(user: string, account: Address, warningKey: string): void {
    const [, key] = /:own:(0x[0-9a-f]{40}):/.exec(warningKey) ?? [];
    const { asks } = this;
    expect(
      asks !== null && asks.user === user && same(asks.account, account) && key !== undefined && asks.key !== null && same(asks.key, key),
      `${this.who(user)} is told that account ${this.accounts.indexOf(account)} is theirs by ${this.keyName(key ?? '')}, and didn’t show that key for it`,
    ).toBe(true);
    this.words.set(this.name(user, account), { key: key!, at: this.hours, isElsewhere: false });
    this.say(`   ${this.who(user)} is told that it is theirs by ${this.keyName(key!)} from tomorrow on`);
    count('told that it is theirs');
  }

  async run(): Promise<void> {
    const { r, net } = this;
    const hex = this.seed.toString(16).padStart(12, '0').slice(-12);
    for (const [name, n] of [
      ['ann', 'a'],
      ['bob', 'b'],
    ] as const)
      this.people.push({ name, user: `7777777${n}-7777-4777-8777-${hex}`, wallet: await this.key() });
    for (let n = 0; n < 4; n += 1) this.keyring.push(await this.key());
    this.friends = [await this.key(), await this.key()];
    const [ann, bob] = this.people as [Who, Who];
    const [first, second] = this.keyring as [PrivateKeyAccount, PrivateKeyAccount];
    const guardians = (more: Address) => [...this.friends.map(({ address }) => address), more];
    // The second one names the key that owns the first, and Ann's wallet. The third is another one of the same key.
    this.accounts = [
      await this.make(first, { daily: r.one([nobody, ann.wallet.address]), guardians: guardians(bob.wallet.address) }),
      await this.make(
        second,
        r.maybe(0.5)
          ? { heir: first.address, daily: ann.wallet.address }
          : { daily: first.address, guardians: guardians(ann.wallet.address) },
      ),
      await this.make(first, { heir: ann.wallet.address }),
    ];
    this.say(`trouble ${net.deps.trouble}`);
    await net.blocksOn(4);
    const moves: readonly (readonly [string, number, () => Promise<void>])[] = [
      ['shows', 7, () => this.shows()],
      ['follows', 1, () => this.follows(this.anybody(), this.any(), null)],
      ['takes off', 1, () => this.takesOff(false)],
      ['takes off, no network', 1, () => this.takesOff(true)],
      ['hands over', 5, () => this.handsOver()],
      ['friends bring it', 1, () => this.brings()],
      ['hours go by', 6, () => this.pass(r.one([1, 12, 23, 24, 24, 30]))],
      ['our service looks', 5, () => this.looks()],
      ['payments stop or go', 1, async () => void (this.isStopped = !this.isStopped)],
      ['blocks are taken back', net.deps.trouble > 0 ? 1 : 0, async () => void (await net.takeBack())],
    ];
    const all = moves.flatMap((one) => Array.from({ length: one[1] }, () => one));
    for (let n = 0; n < 22; n += 1) {
      const [what, , go] = r.one(all);
      this.say(`${n}. ${what} [hour ${this.hours}${this.isStopped ? ', payments stopped' : ''}]`);
      count(what);
      net.quiet = r.maybe(0.5);
      if (what !== 'blocks are taken back') await net.remember();
      await go();
      net.quiet = r.maybe(0.7);
      await this.judge();
    }
    net.quiet = true;
    // At the end it has to be true the other way as well: shown, told, a day gone by, and then it counts for nothing.
    const [account] = this.accounts as [Address];
    const { owner } = await net.state(account);
    const by = [...this.keyring, ...this.people.map(({ wallet }) => wallet)].find((one) => one.address === owner);
    if (!by) return;
    await this.looks();
    await this.follows(ann, account, by);
    await this.judge();
    await this.pass(24);
    expect(this.isTheirs(ann.user, account, owner), 'they showed it a day ago, and were told').not.toBe('no');
    await this.judge();
    count('and in the end it is theirs');
  }
  private anybody = (): Who => (this.r.maybe(0.75) ? this.people[0]! : this.people[1]!);
  private any = (): Address => (this.r.maybe(0.5) ? this.accounts[0]! : this.r.one(this.accounts));
  private async pass(hours: number): Promise<void> {
    this.hours += hours;
    this.say(`   ${hours} hours`);
    const { sql } = this.db;
    for (const { user } of this.people)
      await sql`UPDATE protocol.followed_accounts SET own_since = own_since - make_interval(hours => ${hours}) WHERE user_id = ${user}::uuid AND own_since IS NOT NULL`;
  }
  /** Somebody at an open app shows a key for an account there. It can be a key of their own, and then the app is somebody else's. */
  private async shows(): Promise<void> {
    const { r } = this;
    const account = this.any();
    const { owner } = await this.net.state(account);
    const holders = [...this.keyring, ...this.people.map(({ wallet }) => wallet)];
    const owns = holders.find((one) => one.address === owner);
    await this.follows(this.anybody(), account, owns && r.maybe(0.75) ? owns : r.one(holders), r.maybe(0.1));
  }
  private async follows(who: Who, account: Address, key: PrivateKeyAccount | null, isForAnother = false): Promise<void> {
    const { net, at } = this;
    const person = isForAnother ? this.people.find((one) => one !== who)!.user : who.user;
    const signature = key && (await key.signTypedData(keyIsTyped({ chainId: chain.id, keeper: at.keeper, person })));
    const names = async (): Promise<string[]> => {
      const { owner, daily, next, heir, guardians } = await net.state(account);
      return [owner, daily, next, heir, ...guardians].map((one) => one.toLowerCase());
    };
    const before = await names();
    const mine = [
      who.wallet.address.toLowerCase(),
      ...[...this.shown].filter(([one]) => one.startsWith(who.user)).flatMap(([, keys]) => [...keys]),
    ];
    this.asks = { user: who.user, account, key: key && !isForAnother ? key.address : null };
    const no = await this.warnings
      .follow(who.user, { chainId: chain.id, account, ...(key ? { shown: { key: key.address, signature: signature! } } : {}) })
      .then(
        () => null,
        (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 90),
      );
    this.asks = null;
    const shows = key === null ? 'no key' : `${this.keyName(key.address)}${isForAnother ? ', signed for the other one' : ''}`;
    this.say(`   ${who.name}, account ${this.accounts.indexOf(account)}, with ${shows}: ${no ?? 'on the list'}`);
    if (no !== null) return;
    const now = [...before, ...(await names())];
    const isShown = key !== null && !isForAnother && now.includes(key.address.toLowerCase());
    expect(isShown || mine.some((one) => now.includes(one)), `${who.name} follows what names nobody of theirs`).toBe(true);
    const name = this.name(who.user, account);
    const keys = this.shown.get(name) ?? new Set();
    if (isShown) keys.add(key.address.toLowerCase());
    this.shown.set(name, keys);
  }
  private async takesOff(isAway: boolean): Promise<void> {
    const rows = (await Promise.all(this.people.map(({ user }) => this.store.of(user)))).flat();
    if (rows.length === 0) return;
    const { userId, account } = this.r.one(rows);
    this.isAway = isAway;
    const went = await this.warnings.unfollow(userId, chain.id, account).then(
      () => true,
      () => false,
    );
    this.isAway = false;
    this.say(
      `   ${this.who(userId)} takes account ${this.accounts.indexOf(account)} off${went ? '' : ', and nobody took the word that it goes'}`,
    );
    // It isn't theirs from the moment they said so, whatever else fails.
    this.words.delete(this.name(userId, account));
    const isThere = (await this.warnings.followed(userId)).accounts.some((one) => one.account === account);
    if (went || this.net.quiet) expect(isThere, `it is still on the list of ${this.who(userId)}`).toBe(false);
    if (isThere) return;
    this.shown.delete(this.name(userId, account));
    count(`off the list${isAway ? ' without a network' : ''}`);
  }
  private async handsOver(): Promise<void> {
    const { r, net } = this;
    const account = this.any();
    const { owner } = await net.state(account);
    const holders = [...this.keyring, ...this.people.map(({ wallet }) => wallet)];
    const by = holders.find((one) => one.address === owner);
    // Back to a key that somebody was told of before, if there is one.
    const told = [...this.words].filter(([one]) => one.endsWith(account.toLowerCase())).map(([, { key }]) => key);
    const back = holders.find((one) => one.address !== owner && told.some((key) => same(key, one.address)));
    const to = back && r.maybe(0.7) ? back : r.one(this.keyring.filter((one) => one.address !== owner));
    if (!by) return;
    if (!(await this.does(by, 'setOwner', [account, to.address]))) return this.say('   it can’t be handed over now');
    await net.pass(Number(WAITS.slow) + 1);
    if (!(await this.does(by, 'setOwner', [account, to.address]))) return;
    if (r.maybe(0.15)) return this.say(`   account ${this.accounts.indexOf(account)} names ${this.keyName(to.address)} as the next one`);
    const went = await this.does(to, 'accept', [account]);
    this.say(`   account ${this.accounts.indexOf(account)} goes to ${this.keyName(to.address)}: ${went}`);
    if (went) count(back === to ? 'handed back' : 'handed over');
  }
  private async brings(): Promise<void> {
    const { r, net } = this;
    const account = this.any();
    const { owner } = await net.state(account);
    const to = r.one(this.keyring.filter((one) => one.address !== owner));
    if (!(await this.claim(account, to.address, this.friends))) return this.say('   its friends can’t do that now');
    await net.pass(Number(WAITS.recovery) + 1);
    const went = await this.does(to, 'take', [account, settings({ guardians: [] })]);
    this.say(`   friends bring account ${this.accounts.indexOf(account)} to ${this.keyName(to.address)}: ${went}`);
    if (went) count('brought by friends');
  }
  private async looks(): Promise<void> {
    await this.net.blocksOn(this.r.whole(1, 9));
    this.isLost = false;
    const went = await this.warnings.tick().then(
      () => !this.isLost,
      () => false,
    );
    this.say(`   ${went ? 'it saw everything' : 'its round broke off'}`);
    if (!went || !this.net.quiet) return;
    // It saw that another key has it, so that ends. Whoever gets it back shows their key again.
    for (const [name, word] of this.words) if (word.isElsewhere && !(await this.isOwnedBy(name, word.key))) this.words.delete(name);
  }
  private isOwnedBy = async (name: string, key: string): Promise<boolean> =>
    same((await this.net.state(getAddress(name.split(' ')[1]!))).owner, key);

  /** Worked out from what they showed, what they were told and who has it now. `maybe`: it was away and is back, and our service never looked meanwhile. */
  private isTheirs(user: string, account: Address, owner: Address): 'yes' | 'no' | 'maybe' {
    const word = this.words.get(this.name(user, account));
    if (!word || !same(word.key, owner) || this.hours - word.at < 24) return 'no';
    return word.isElsewhere ? 'maybe' : 'yes';
  }
  private async judge(): Promise<void> {
    const { net, r } = this;
    await net.settled();
    const isQuiet = net.quiet;
    for (const who of this.people) {
      const rows = await this.store.of(who.user);
      const list = (await this.warnings.followed(who.user)).accounts;
      expect(list.map(({ account }) => account).toSorted(), `not everything on the list of ${who.name} is shown`).toEqual(
        rows.map(({ account }) => account).toSorted(),
      );
      for (const [n, account] of this.accounts.entries()) {
        const name = this.name(who.user, account);
        const { owner } = await net.state(account);
        const word = this.words.get(name);
        if (word && !same(word.key, owner)) word.isElsewhere = true;
        const row = rows.find((one) => one.account === account);
        if (!row) {
          this.words.delete(name);
          this.shown.delete(name);
        }
        for (const key of row?.keys ?? [])
          expect(
            this.shown.get(name)?.has(key.toLowerCase()),
            `account ${n} of ${who.name} keeps ${this.keyName(key)}, never shown for it`,
          ).toBe(true);
        const theirs = this.isTheirs(who.user, account, owner);
        const amount = BigInt(r.whole(1, 900)) * 1_000_000n;
        this.asked = [];
        const no = await this.gate(who.user, {
          is: 'transaction',
          chainId: chain.id,
          from: who.wallet.address,
          to: this.at.coin,
          value: '0x0',
          data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [account, amount] }),
          nonce: 1,
        });
        const what = `${who.name} sends to account ${n} in hour ${this.hours}, owned by ${this.keyName(owner)}`;
        // Whatever goes there, payments that are stopped stay stopped.
        expect(no, `${what}: what the gate says`).toBe(this.isStopped ? 'off' : null);
        expect(this.asked.length, `${what}: svc-money was asked`).toBe(1);
        const [{ isCounted, to }] = this.asked as [{ isCounted: boolean; to: string | null }];
        if (isCounted) expect(to, `${what}: to whom`).toBe(account.toLowerCase());
        const told = word ? `told in hour ${word.at} of ${this.keyName(word.key)}` : 'never told';
        if (!isCounted) expect(theirs, `${what}: it counts as theirs, and they were ${told}`).not.toBe('no');
        if (isCounted && isQuiet) expect(theirs, `${what}: it counts as a payment, and they were ${told}`).not.toBe('yes');
        count(
          isCounted
            ? 'counts as a payment'
            : theirs === 'maybe'
              ? 'there and back between two looks, and still theirs'
              : 'counts for nothing',
        );
      }
    }
  }
}

// ---- who may take an account over through us
type Wallet = 'made' | 'brought' | 'main key';
class Takes extends Around {
  private readonly user = '77777777-7777-4777-8777-777777777777';
  /** Nobody can say which wallets this person has. */
  private isUnread = false;
  async run(): Promise<void> {
    const { r, net } = this;
    const [owner, made, brought, main, ...friends] = await Promise.all(Array.from({ length: 7 }, () => this.key()));
    if (!owner || !made || !brought || !main) throw new Error('nobody is here');
    const mine: Readonly<Record<Wallet, PrivateKeyAccount>> = { made, brought, 'main key': main };
    const known = async (all: readonly PrivateKeyAccount[]): Promise<string[]> => {
      if (this.isUnread) throw new Error('nobody knows');
      return all.map(({ address }) => address);
    };
    const free = async () => null;
    const use = protectedAccountUse({
      places: this.places,
      open: () => keeperClient(SERVICE_NODE),
      since: async () => null,
      whileFrozen: {
        heldFor: free,
        heldForTaker: async () => null,
        isHeld: async () => false,
        protects: async () => false,
        getsThrough: async () => false,
      },
      paysNobody: async () => false,
      whichWallet: whichWallet({ made: () => known([made]), all: () => known([made, brought]) }),
      sends: memorySendNotes(),
      vouches: memoryVouches(),
    });
    const kinds: readonly Wallet[] = ['made', 'brought', 'main key'];
    const heir = r.one(kinds);
    const account = await this.make(owner, { heir: mine[heir].address, guardians: friends.map(({ address }) => address) });
    this.say(`${heir} is the heir, trouble ${net.deps.trouble}`);
    /** One press, past every page: signed there, and handed in through us. It can land as late as a whole hour after. */
    const press = async (as: Wallet, what: 'take' | 'inherit' | 'accept' | 'make', daily: Wallet | null = null): Promise<void> => {
      const by = mine[as];
      // Only these two name a wallet for every day.
      const to = daily === null || mine[daily] === by || (what !== 'take' && what !== 'make') ? nobody : mine[daily].address;
      const start = settings({ daily: to });
      const args = what === 'take' ? [account, start] : what === 'make' ? [start, BigInt(r.whole(1, 1_000_000))] : [account];
      const before = await net.state(account);
      const { now } = await net.head();
      const late = r.one([0, 0, 1, 60, LATEST - 60, LATEST - 1]);
      this.isUnread = r.maybe(0.1);
      net.quiet = r.maybe(0.7);
      const raw = await this.signs(by, what, args);
      const data = encodeFunctionData({ abi, functionName: what, args });
      const page = await use.check(this.user, { chainId: chain.id, from: by.address, data }).catch(() => null);
      const kept =
        as === 'main key' ? null : await use.keptBack(this.user, { chainId: chain.id, from: by.address, data }).catch(() => 'away');
      if (late > 0) await net.stand();
      const no = await use.send(this.user, { chainId: chain.id, signed: raw }).then(
        () => null,
        (err: unknown) => String(err instanceof Error ? err.message : err),
      );
      const isQuiet = net.quiet;
      net.quiet = true;
      if (late > 0) {
        await net.pass(late);
        await net.go();
      }
      const isIn = await net
        .arrive()
        .then(() => net.settled())
        .then(() => net.walk())
        .then(() => net.facts.at(-1));
      const after = await net.state(account);
      const until = before.byGuardians ? before.frozenUntil - now : null;
      const isNamed = until !== null && until > 0 && before.next === by.address;
      const about = `${as} ${what}s${to === nobody ? '' : ` with ${daily} for every day`}${until === null ? '' : `, ${until} s before the claim ends`}${isNamed ? ', named by friends' : ''}, ${late} s late${this.isUnread ? ', wallets unread' : ''}`;
      this.say(
        `   ${about}: ${no?.slice(0, 80) ?? 'handed in'}; page ${page === null ? 'no answer' : page.is === 'refused' ? page.why : page.is}`,
      );
      const isWallet = no !== null && /brought_wallet|heir_later|wallet_unread/.test(no);
      count(`${as} ${what}s${isNamed ? ' as named' : ''}: ${no === null ? 'in' : isWallet ? 'not with that wallet' : 'no'}`);
      // The one thing that must never be: a wallet that we didn't make has the account, by what went in through us.
      if (!this.isUnread && no === null) {
        if (after.owner !== before.owner && after.owner === by.address) expect(as, `${about}, and has it`).not.toBe('brought');
        expect(what === 'make' && as === 'brought', `${about}: it makes one`).toBe(false);
        expect(daily === 'brought' && to !== nobody, `${about}: it is handed in`).toBe(false);
      }
      // Whoever comes in as the heir has shown nothing but a key, so it has to be a wallet that we made, whoever could say so. It can land after the claim of the
      // friends is over, and then it is the heir who came.
      if (no === null && what === 'take' && after.owner === by.address && before.owner !== by.address && isIn?.ok) {
        const asHeir = !before.byGuardians || before.next !== by.address || isIn.time >= before.frozenUntil;
        if (asHeir) expect(as, `${about}, and has it as the heir`).toBe('made');
        count(`${as} has it ${asHeir ? 'as the heir' : 'as named'}`);
      }
      // The same is said to the wallet itself, where it would come to own it, or names itself for every day.
      const wouldOwn = what === 'make' || isNamed || (what !== 'accept' && heir === 'brought');
      if (!this.isUnread && as === 'brought' && isQuiet && wouldOwn)
        expect(kept, `${about}: what the wallet may sign`).toBe('brought wallet');
      expect(what === 'take' && after.daily === brought.address, `${about}: the wallet for every day`).toBe(false);
      // And the way back stands: a new main key that friends named is held up by nobody while they stand by it.
      const isSafe = isNamed && as !== 'brought' && daily !== 'brought' && (as === 'made' || heir !== 'main key' || until > LATEST);
      if (isSafe && what === 'take' && (as === 'main key' || !this.isUnread)) {
        expect(isWallet, `${about}: held up, ${no}`).toBe(this.isUnread && to !== nobody);
        if (no === null && isQuiet && now >= before.nextFrom && now + late + 2 < before.frozenUntil)
          expect(after.owner, `${about}: handed in, and never there (${isIn?.name} ${isIn?.ok})`).toBe(by.address);
      }
      if (as === 'made' && !this.isUnread && daily !== 'brought')
        expect(isWallet, `${about}: our own wallet is held up, ${no}`).toBe(false);
    };
    for (let round = 0; round < 4; round += 1) {
      const state = await net.state(account);
      if (state.owner !== owner.address) break;
      const named = r.one([...kinds, heir]);
      if (state.heir !== nobody && state.heirFrom === 0 && r.maybe(0.8)) {
        const { now } = await net.head();
        if (!(now < state.frozenUntil)) {
          await net.pass(Math.max(0, state.lastSeen + state.silence - now) + 1);
          if (r.maybe(0.5)) await press(heir, 'inherit');
          if ((await net.state(account)).heirFrom === 0) await this.does(mine[heir], 'inherit', [account]);
          this.say(`   ${heir} gave notice`);
        }
      }
      if (r.maybe(0.8)) {
        const went = await this.claim(account, mine[named].address, friends);
        this.say(`${round}. friends name ${named}: ${went}`);
        if (went) await net.pass(Number(WAITS.recovery) + 1);
      } else await net.pass(Number(WAITS.notice) + 1);
      // Around the end of it, where one second decides whether they come as the named one or as the heir.
      const ends = [LATEST + 400, LATEST + 1, LATEST, LATEST - 1, 1800, 61, 5, 1, 0, -1, -100];
      // Whoever tries at once mostly has it at once, so as often they come only near the end.
      const tries = r.maybe(0.4)
        ? [null, ...ends.filter(() => r.maybe(0.35))]
        : [r.one(ends), r.one(ends.slice(3))].toSorted((one, other) => other - one);
      for (const left of tries) {
        const now = await net.state(account);
        if (now.owner !== owner.address) break;
        if (left !== null && now.byGuardians) {
          const more = now.frozenUntil - left - (await net.head()).now;
          if (more <= 0) continue;
          await net.pass(more);
        }
        const as = r.maybe(0.35)
          ? heir
          : now.byGuardians
            ? (kinds.find((one) => mine[one].address === now.next) ?? r.one(kinds))
            : r.one(kinds);
        await press(as, r.maybe(0.9) ? 'take' : r.one(['inherit', 'accept', 'make']), r.one([null, null, 'made', 'brought']));
      }
      // The next round begins after the peace that follows a claim.
      const over = await net.state(account);
      await net.pass(Math.max(1, over.frozenUntil + 31 * 24 * HOUR - (await net.head()).now));
    }
    if ((await net.state(account)).owner === owner.address && r.maybe(0.6)) {
      const to = r.one(['brought', 'main key'] as const);
      if (to !== heir) {
        await this.does(owner, 'setOwner', [account, mine[to].address]);
        await net.pass(Number(WAITS.slow) + 1);
        await this.does(owner, 'setOwner', [account, mine[to].address]);
        await press(to, 'accept');
      }
    }
    await press('brought', 'make');
    await press('main key', 'make', r.one(['made', 'brought']));
  }
}

describe.skipIf(!reachable || !hasDatabase)('random stories of whose account it is', () => {
  let at: At;
  let before: Hex;
  let each: Hex;
  const db = createDb({ url: URL_, schema: 'protocol', max: 2 }, {});
  beforeAll(async () => {
    await assertTestDatabase(db.sql, 'svc-protocol whose.test');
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
  const clean = () => db.sql`DELETE FROM protocol.followed_accounts WHERE chain_id = ${chain.id}`;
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
  const plays = async (seed: number, story: { log: string[]; run: () => Promise<void> }): Promise<void> => {
    try {
      await story.run();
      if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
    } catch (err) {
      throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
    }
  };

  // Catches: an account that counts as somebody's own although they never showed its key for it, were never told, only just heard of it, or lost it since.
  it.each(LISTS)(
    'seed %i: an account is theirs by the key they showed for it, a day after they were told, and no longer than that key has it',
    (seed) => plays(seed, new Lists(numbers(seed), at, db, seed)),
    120_000,
  );

  // Catches: a wallet that somebody brought and that comes to own an account through us, also by a call that lands when the friends' claim has just ended.
  it.each(TAKES)(
    'seed %i: only a wallet that we made takes an account over through us, and a new main key is never held up',
    (seed) => plays(seed, new Takes(numbers(seed), at)),
    120_000,
  );
});
