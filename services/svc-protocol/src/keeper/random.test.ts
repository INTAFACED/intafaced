import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTestClient,
  decodeFunctionData,
  encodeEventTopics,
  concat,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  pad,
  parseAbi,
  parseEther,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  toFunctionSelector,
  toHex,
  type Address,
  type Hex,
  type TransactionSerialized,
  zeroAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import {
  devChain,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  type DevChainClients,
} from '../../scripts/dev-chain.js';
import { storySeeds } from '../../../../tooling/vitest/seeds.mjs';
import { keeperClient } from './look.js';
import {
  BROWSER,
  changeDevice,
  doing,
  forget,
  forgetAll,
  Identity,
  memoryVouches,
  open,
  Payments,
  Person,
  valueOf,
  type App,
  type Asked,
  type Order,
  type Outcome,
  type Press,
  type Request,
  type Settings,
  type Shown,
  type Tab,
  type World,
  type OwnCode,
  type Stays,
  OwnWallet,
  TestWallet,
} from './story-people.testkit.js';
import { clock, nobody, numbers, StoryNet, type Fact, type Numbers, type State } from './story-net.testkit.js';
import { protectedAccountUse } from './use.js';
import { whichWallet } from './which-wallet.js';
import { whileFrozen } from './while-frozen.js';
import { practiceKeyFees } from './practice.js';
import { paysNobody, whatLeaves } from '../embedded-wallet/what-leaves.js';
import type { Act, MayLeave } from '../embedded-wallet/while-paused.js';
import { realWallets } from '../embedded-wallet/real-wallet.testkit.js';
import { isIn, ProtectedAccountWarnings, warningOf, watchedChain, type Followed, type Warning } from './warnings.js';
import { memorySendNotes } from './sends.testkit.js';
import { MemoryFollowStore } from './warnings.testkit.js';
import { keeperPlaces, SAFE_CODE_HASHES } from './where.js';

/**
 * Random stories of protected money: the app's own engine, two pages of it for the owner, over our own service, on a real chain with the real
 * contract. Friends claim, a thief claims, an heir asks, limits change, payments go out, blocks are taken back, answers get lost or come late, people
 * sign out in the middle. After each step the chain is the judge of what left, and of every word that was said about it.
 * RUNS sets how many, SEED where to begin.
 */
const SEEDS = storySeeds({
  count: Number(process.env.RUNS ?? 4),
  from: process.env.SEED,
  // Each found something: a word to somebody who was out by then, a payment that went twice, and an heir who was back and heard no more.
  // The third: the main key and the everyday wallet each sent the same payment, once an answer had got lost.
  // The fourth: our service knew an account by an older main key only, and the page said nothing.
  // The last: a request that was settled, and its time was over too.
  failed: [18, 23, 2_900_200, 3_300_148, 62_230_290_059, 232_797_793],
  about: [
    'services/svc-protocol/src/keeper',
    'services/svc-protocol/contracts/keeper',
    'packages/contracts/src/protocol-protected-account-use-procedures.ts',
    'apps/customer/src/next/live/protected',
    'apps/customer/src/features/protocol/embedded-wallet/what-became.ts',
    'packages/contracts/src/in-a-block.ts',
  ],
});
const STEPS = Number(process.env.STEPS ?? 45);
/** Those of what the network forgets have numbers of their own. BEHIND sets how many. */
const BEHIND = storySeeds({
  count: Number(process.env.BEHIND ?? 6),
  from: process.env.SEED,
  failed: [],
  about: ['services/svc-protocol/src/keeper', 'apps/customer/src/next/live/protected'],
});

/** Those of an account that is frozen at any moment, only with a wallet that we made. */
const FROZEN = storySeeds({
  count: Number(process.env.FROZEN ?? 6),
  from: process.env.SEED,
  failed: [],
  about: ['services/svc-protocol/src/keeper', 'services/svc-protocol/src/embedded-wallet'],
});
/** So long the page lets nothing else of a wallet out behind something that may still come: `WAITS_MS` in the app's `last-sent.ts`. */
const WAITS_MS = 5 * 60_000;
/** Those of an account that a wallet of ours inherited, and that it takes out of protection. */
const HOME = storySeeds({
  count: Number(process.env.HOMES ?? 6),
  from: process.env.SEED,
  failed: [],
  about: ['services/svc-protocol/src/keeper', 'services/svc-protocol/src/embedded-wallet'],
});
/** External: Safe 1.4.1. Protected no more, it does whatever its owner tells it. */
const SAFE = parseAbi([
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)',
  'function approveHash(bytes32 hash)',
  'function getOwners() view returns (address[])',
]);
/** What holds a wallet that we made at this moment. */
type Held = 'goes' | 'stopped' | 'silent' | 'frozen';
const NO: Readonly<Record<Held, string>> = { goes: 'over day', stopped: 'off', silent: 'limit unanswered', frozen: 'frozen' };
/** One mistake put in on purpose, by its name. */
const PLANT = process.env.PLANT ?? '';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);
const chain = devChain(rpcUrl);
const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
type Part = keyof typeof SAFE_CODE_HASHES;
type Parts = Record<Part, { address: Address; code: Hex }>;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Parts;
const WAITS = { slow: 60n, agreed: 20n, recovery: 90n, appeal: 70n, overrule: 150n, silence: 120n, notice: 100n, key: 100_000n };
const DAY = 86_400;

// The chain of these stories is on this machine, and no list of test networks knows it.
vi.mock('@intafaced/contracts/made-wallet-networks', () => ({
  madeWalletSendsOn: (chainId: number) => chainId === chain.id,
  mostFeeOn: () => 10n ** 17n,
}));
/** The app's own code for this. It lives in the app, so it is loaded from there and not compiled in here. */
const ENGINE = '../../../../apps/customer/src/next/live/protected';
const REST = [
  '../../../../apps/customer/src/next/live/kept.ts',
  '../../../../apps/customer/src/next/live/moves/sending/alone.ts',
  '../../../../apps/customer/src/next/base/protected-said.ts',
  '../../../../apps/customer/src/shared/api.ts',
  '../../../../apps/customer/src/features/protocol/embedded-wallet/what-became.testkit.ts',
];
/** What a page needs for a wallet that we made. */
const OWN_WALLET = [
  '../../../../tooling/scripts/local-test-wallet-provider.mjs',
  '../../../../apps/customer/src/features/protocol/embedded-wallet/test-provider-client.ts',
  '../../../../apps/customer/src/features/protocol/embedded-wallet/owner-transaction.ts',
  '../../../../apps/customer/src/features/protocol/embedded-wallet/wallet-door.ts',
];
const VIEM = '../../../../apps/customer/src/features/protocol/embedded-wallet/provider-client-viem.ts';
/** The wallet that everybody has for every day: `test` is the one for the test networks, and `brought` lives in their browser. EVERYDAY picks one for all. */
type Everyday = 'made' | 'test' | 'brought';
const everydayOf = (one: Everyday): Everyday =>
  z
    .enum(['made', 'test', 'brought'])
    .optional()
    .parse(process.env.EVERYDAY || undefined) ?? one;
/**
 * Those about what is lost, hangs or is frozen are about what our service knows and does, so everybody has a wallet that we made. What the network never had of
 * a wallet that somebody brought is known to that one alone.
 */
const ownOf = (seed: number): Everyday => everydayOf(seed % 2 === 0 ? 'made' : 'test');
/** STOPPED=1: instead of a freeze she stops her payments, or svc-money says nothing. */
const IS_STOPPED = process.env.STOPPED === '1';
type Words = {
  protectedWords(account: Shown, sum: (of: string) => string): string;
  closedWords(account: Shown): string | null;
  wentIn: Readonly<Record<'already' | 'asked' | 'anew' | 'unseen', string>>;
};
async function appCode(): Promise<App & Words> {
  const part = (path: string): Promise<object> => import(new URL(path, import.meta.url).href) as Promise<object>;
  const all = await Promise.all([`${ENGINE}/index.ts`, ...REST].map(part));
  const own = Object.assign({ viem: () => part(VIEM) }, ...(await Promise.all(OWN_WALLET.map(part)))) as OwnCode;
  const { WENT_IN: wentIn } = (await part(`${ENGINE}/words.ts`)) as { WENT_IN: Words['wentIn'] };
  return Object.assign({ own, wentIn }, ...all) as App & Words;
}

const USDT = 1_000_000n;
const units = (text: string): bigint => {
  const [whole = '0', rest = ''] = text.split('.');
  return BigInt(whole) * USDT + BigInt(rest.padEnd(6, '0'));
};
const same = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const some = (one: string): string | null => (one === nobody ? null : one);

interface Told extends Warning {
  readonly at: number;
  /** What they had shown when this round last looked at their list. */
  readonly shown: readonly string[] | null;
}
/** One round of our service: what each person had shown by its last look at their list. */
const round = new AsyncLocalStorage<Map<string, readonly string[]>>();
/** What somebody wants once, however often they have to press for it. */
interface Wish {
  readonly by: Person;
  readonly order: Order;
  readonly presses: Press[];
  over: boolean;
}
interface Pressing {
  readonly order: Order;
  readonly wish?: Wish;
  readonly together?: () => Promise<void>;
}
interface Link {
  readonly by: Person;
  readonly request: Request;
}
const walletOf = (r: Numbers) => privateKeyToAccount(toHex(Uint8Array.from({ length: 32 }, () => r.whole(1, 255))));
const seenIn = { steps: 0, told: new Map<string, number>() };
const count = (what: string): void => void seenIn.told.set(what, (seenIn.told.get(what) ?? 0) + 1);

class Story {
  readonly log: string[] = [];
  private readonly net: StoryNet;
  private readonly world: World;
  private readonly ann: Person;
  private readonly hal: Person;
  private readonly mal: Person;
  private readonly friends: Person[];
  private readonly people: Person[];
  private readonly shops: Address[];
  private readonly store = new Followers();
  private readonly vouches = memoryVouches();
  private warnings: ProtectedAccountWarnings;
  private readonly watcher: () => ProtectedAccountWarnings;
  private readonly heard: Told[] = [];
  private readonly wishes: Wish[] = [];
  private readonly presses: Press[] = [];
  /** Whatever was ever asked for, by its name in the contract. */
  private readonly calls = new Map<string, Hex>();
  private links: Link[] = [];
  /** What this story is mostly about, so that it gets far enough into it. */
  private readonly about: 'every day' | 'lost' | 'taken' | 'heir';
  /** What goes on while others do something else. */
  private open: Promise<unknown>[] = [];
  private accounts: Address[] = [];
  private readonly identity: Identity;
  private get isOurs(): boolean {
    return this.at.everyday !== 'brought';
  }
  /** More than anybody gives while it is cheap: a wallet people bring gives three at the most, and one that we made twice the price of the day. */
  private get dearest(): bigint {
    return this.isOurs ? 6_000_000_000n : 2_000_000_000n;
  }
  /** The network costs a lot while something of hers has to go in. */
  private isDear = false;
  private readonly money = new Payments();
  /** The gate of the wallets we made. */
  private stays: MayLeave = async () => 'unanswered';
  /** What our service gave a fee for, since somebody emptied this. */
  private readonly fees: string[] = [];
  private gives = practiceKeyFees({ node: rpcUrl });
  private readonly lowered = new WeakSet<Order>();
  /** Everything that was handed in while `runFrozen` goes on, and what was wrong with it. */
  private readonly handed: Promise<string | null>[] = [];
  /** Whose money the scenes of `runForgotten` are about. */
  private her: Person;
  /** The second accounts of somebody who has two on one key. */
  private readonly twins = new Set<Address>();
  /** Those whose warnings she stopped once. */
  private readonly stopped = new Set<string>();

  constructor(
    private readonly r: Numbers,
    private readonly at: { keeper: Address; coin: Address; clients: DevChainClients; app: App & Words; everyday: Everyday },
    /** Where somebody's wallet now and then only signs, or isn't open. It has numbers of its own, so that the other stories stay as they are. */
    private readonly swaps: Numbers | null = null,
    /**
     * Where Ann has two accounts on one main key, and the second names no wallet of hers. Now and then she stops the warnings of one and asks for them again
     * without showing a key. It has numbers of its own too.
     */
    private readonly pairs: Numbers | null = null,
  ) {
    const { keeper, coin, app } = at;
    this.about = r.one(['every day', 'lost', 'taken', 'heir']);
    this.net = new StoryNet({ url: rpcUrl, chainId: chain.id, keeper, coin, r, trouble: r.one([0, 0.3, 1]) });
    const names = ['ann', 'hal', 'mal', 'bob', 'cat', 'dan', 'eve'];
    this.people = names.map((name, i) => new Person(name, i + 1, walletOf(r)));
    const [ann, hal, mal, ...friends] = this.people;
    if (!ann || !hal || !mal) throw new Error('nobody is here');
    [this.ann, this.hal, this.mal, this.friends, this.her] = [ann, hal, mal, friends, ann];
    this.shops = [walletOf(r).address, walletOf(r).address];
    const places = keeperPlaces({
      keepers: new Map([[chain.id, keeper]]),
      nodeOf: () => rpcUrl,
      dollarsOn: () => new Set([coin]),
    });
    const watcher = () =>
      new ProtectedAccountWarnings({
        places,
        store: this.store,
        open: () => watchedChain(SERVICE_NODE),
        walletsOf: async (user) => this.people.filter((one) => one.user === user).map((one) => one.address),
        publish: async (warning) => {
          if (!this.net.quiet && r.maybe(0.05)) throw new Error('the word wasn’t taken');
          this.heard.push({ ...warning, at: this.heard.length, shown: round.getStore()?.get(warning.userId) ?? null });
        },
        onError: (err) => {
          if (this.net.quiet) throw err;
          this.say(`   this round of warnings broke off: ${String(err).split('\n')[0]}`);
        },
        behind: 3n,
        own: this.store,
        // A story has some sixty blocks, and a node here lags five.
        again: 8n,
      });
    this.watcher = watcher;
    this.warnings = watcher();
    const walletsOf = async (user: string) => this.people.filter((one) => one.user === user).map((one) => one.address);
    const identity = new Identity(this.net);
    this.identity = identity;
    // As `while-frozen.pg.ts` finds them: whose wallet it is, and who follows the account and showed the key that has it now.
    const frozen = whileFrozen({
      freeze: { frozen: async (user) => PLANT !== 'keeper asks nobody' && (await identity.paused(user)).now },
      stop: { stopped: async () => false },
      peopleOf: async ({ signer, account }) => [
        ...this.people.filter((one) => one.address === signer).map((one) => one.user),
        ...this.store.rows
          .filter((row) => account !== null && same(row.account, account.at) && row.keys.some((key) => same(key, account.owner)))
          .map((row) => row.userId),
      ],
    });
    const use = protectedAccountUse({
      places,
      open: () => keeperClient(SERVICE_NODE),
      since: (chainId, account) => this.store.since(chainId, account),
      whileFrozen: frozen,
      ...(PLANT === 'no fee' ? {} : { feeWhenStopped: (user, of) => this.feeFor(user, of) }),
      // Everybody's own wallet is the one we made, or in the other stories one that is let in as if it were.
      whichWallet: whichWallet({ made: walletsOf, all: walletsOf }),
      paysNobody: PLANT === 'nobody says it is stopped' ? async () => false : paysNobody({ door: this.money }),
      sends: memorySendNotes(),
      vouches: this.vouches,
    });
    clock.runs = this.isOurs;
    if (this.isOurs) this.makesWallets(keeper, use);
    const now = () => this.warnings;
    const accounts = {
      places,
      use,
      stays: async () => false,
      get warnings() {
        return now();
      },
    };
    this.world = { app, net: this.net, r, accounts, signed: [] };
    vi.stubGlobal('fetch', (to: string | URL, how?: RequestInit) =>
      String(to) === SERVICE_NODE ? this.net.node(String(how?.body)) : realFetch(to, how),
    );
  }

  /** Everybody has a wallet that we made, and behind it is our service as it is. */
  private makesWallets(
    keeper: Address,
    { keptBack, tightens }: Pick<ReturnType<typeof protectedAccountUse>, 'keptBack' | 'tightens'>,
  ): void {
    const { identity, net } = this;
    const paused = new Map<string, Awaited<ReturnType<Identity['paused']>>>();
    const old = (at: Date): Date => new Date(PLANT === 'old tickets' ? Date.now() + 1_000 : at);
    const planted = (stays: MayLeave): MayLeave =>
      PLANT === 'wallet asks nobody'
        ? async () => null
        : (user, act, ticket) => stays(user, act, ticket && { ...ticket, at: old(ticket.at) });
    const real = realWallets({
      people: this.people.map(({ user, address }) => ({ user, address, test: this.at.everyday === 'test' })),
      chainId: chain.id,
      node: (method, params) => net.asksNode(method, params),
      now: () => Date.now(),
      pauses: {
        paused: async (user) => {
          const said = await identity.paused(user);
          if (PLANT !== 'wallet keeps an answer') return said;
          const before = paused.get(user) ?? said;
          paused.set(user, said);
          return before;
        },
      },
      signIns: {
        signInOf: async (id: string) => {
          if (identity.silent) throw new Error('identity says nothing');
          const who = this.people.find((one) => one.visit === id || one.ended.has(id));
          const isOpen = PLANT === 'signed out' || !who?.ended.has(id);
          return who ? { userId: who.user, isOpen, since: new Date(Date.now()).toISOString() } : null;
        },
      },
      keeper,
      keptBack,
      tightens,
      pays:
        PLANT === 'money asked by nobody'
          ? async () => null
          : whatLeaves({
              door: this.money,
              dollars: { chainId: chain.id, token: this.at.coin.toLowerCase() },
              own: { trading: [], spending: null, savings: null },
              keeperOn: () => (PLANT === 'out of protected money' ? undefined : keeper),
              tightens: PLANT === 'settings ask nobody' ? async () => true : PLANT === 'a stop asks too' ? async () => false : tightens,
            }),
      isOwnKey: async (user, _, key) => this.store.rows.some((row) => row.userId === user && row.keys.some((one) => same(one, key))),
      plant: planted,
    });
    this.stays = real.staysHere;
    const { own } = this.at.app;
    for (const one of this.people) {
      one.own = new OwnWallet(one, { net, code: own, service: (who, what, input) => real.ask(who, what as 'send', input) });
      if (this.at.everyday !== 'test') continue;
      const stays: Stays = ({ userId, ticket, act }) =>
        real.staysHere(userId, z.custom<Act>().parse(act), ticket && { at: new Date(ticket.at), sessionId: ticket.sessionId });
      // The provider keeps no key of its own here: whatever it opens is this person's wallet.
      const keyOf = ({ wallet: { address, signTransaction, signMessage, signTypedData } }: Person) => ({
        privateKeyToAccount: () => ({ address, signTransaction, signMessage, signTypedData }),
      });
      one.test = new TestWallet(one, { code: own, stays, chainId: chain.id, keyOf });
    }
  }
  /** For a press that takes money out or makes something looser there is none. */
  private async feeFor(user: string, of: Parameters<ReturnType<typeof practiceKeyFees>>[1]) {
    const has = await this.gives(user, of);
    const order = doing.getStore()?.press?.order;
    this.fees.push(order?.do ?? 'nothing');
    count(`a fee from us for ${order?.do ?? 'nothing'}`);
    return has;
  }
  private say(what: string): void {
    this.log.push(what);
  }

  // ---- how it goes
  private async come(): Promise<void> {
    this.say(`about ${this.about}, with trouble ${this.net.deps.trouble}`);
    if (process.env.TRACE === '1') this.net.tell = (what) => this.say(what);
    for (const one of this.people) {
      await tester().setBalance({ address: one.address, value: parseEther('1') });
      one.tabs = [open(one, this.world), ...(one === this.ann ? [open(one, this.world)] : [])];
    }
    await this.net.pass(1);
    // The chain keeps only so many old blocks, and our service looks back a few of them.
    if (this.isOurs) await this.net.blocksOn(8);
    await this.net.walk();
  }
  async run(): Promise<void> {
    await this.come();
    // Sometimes the page's own word doesn't get through at first, and she asks to be warned by her wallet alone.
    const byWallet = this.pairs?.maybe(0.5) === true;
    this.ann.unheard = byWallet;
    await this.begin(this.ann);
    if (this.pairs) await this.beginAnother(this.ann, byWallet);
    if (this.r.maybe(0.5)) await this.begin(this.r.one([this.hal, this.mal]));
    this.net.quiet = false;
    for (let step = 0; step < STEPS; step += 1) {
      seenIn.steps += 1;
      await this.net.remember();
      const [what, work] = this.pick(await this.can());
      const { block, now } = await this.net.head();
      this.say(`${step}. ${what} [block ${block}, ${now}]`);
      count(what);
      if (this.swaps?.maybe(0.2)) {
        const by = this.swaps.one([this.ann, this.hal]);
        by.has.set(this.swaps.one(['sends', 'sends', 'only signs', 'closed']));
        by.unheard = this.swaps.maybe(0.4);
        count('the wallet changes');
        this.say(`   the wallet of ${by.name}: ${by.has.read()}${by.unheard ? ', and nobody takes that they want to be warned' : ''}`);
      }
      if (this.pairs?.maybe(0.4)) await this.warnedOrNot(this.pairs);
      await work();
      await this.judge();
    }
    await Promise.all(this.open);
    await this.net.go();
    await this.net.arrive();
    await this.judge();
    await this.end();
  }
  /**
   * What the network forgets can still come back, and what hangs in it holds up whatever comes behind. Three rounds of that, by the main key or by the wallet
   * for every day, and nothing else goes on.
   */
  async runForgotten(): Promise<void> {
    const { r, net, ann } = this;
    await this.come();
    await this.begin(ann);
    const account = this.accounts[0]!;
    const byKey = r.maybe(this.isOurs ? 0 : 0.7);
    // The main key is lost for good, and the heir's own wallet is the owner from then on.
    const isHeirs = this.isOurs && r.maybe(0.35) && (await net.state(account)).heir === this.hal.address;
    if (isHeirs) await this.inherits(account);
    this.say(isHeirs ? 'the wallet that inherited it pays' : byKey ? 'the main key pays' : 'the wallet for every day pays');
    if (byKey) {
      expect(await this.press(ann, await this.ready(ann), { order: { do: 'everyday', account, wallet: null } })).toMatchObject({
        result: 'done',
      });
      await net.walk();
    }
    for (let n = 0; n < 3; n += 1) {
      net.quiet = net.deps.trouble < 1;
      if (this.isOurs && r.maybe(isHeirs ? 0.6 : 0.5)) await (isHeirs ? this.hanging(account) : this.emptyKey(account));
      else await (byKey && r.maybe(0.4) ? this.hanging(account) : this.forgotten(account, byKey));
      net.quiet = true;
      await this.judge();
      this.once();
    }
  }
  /**
   * Her account is frozen at any moment of what she does, three times. Nothing leaves the wallet we made for her and nothing of hers gets looser from the
   * first time identity said so. A stop, a sign of life and whatever makes it tighter go in, also with an empty main key. And afterwards nothing goes by itself.
   */
  async runFrozen(): Promise<void> {
    const { r, net, ann } = this;
    await this.come();
    await this.begin(ann);
    const account = this.accounts[0]!;
    const isHeirs = r.maybe(0.35) && (await net.state(account)).heir === this.hal.address;
    if (isHeirs) await this.inherits(account);
    this.say(isHeirs ? 'the wallet that inherited it is the owner' : 'the main key is the owner');
    net.tap = (raw) => void this.handed.push(this.wrongWith(raw), this.paidWhenStopped(raw));
    for (let n = 0; n < 3; n += 1) {
      net.quiet = net.deps.trouble < 1;
      // While her main key pays for itself she can still hand it over, and then there is nothing of hers left to freeze or to stop.
      if (!(await this.isHers(account))) break;
      if (IS_STOPPED) await this.stops(account, isHeirs);
      else await this.frozen(account, isHeirs);
      net.quiet = true;
      await this.judge();
      this.once();
      await this.nothingWrong();
    }
    if (!isHeirs && (await net.state(account)).guardians.length > 0 && r.maybe(0.6)) await this.wayBack(account);
  }
  /**
   * A payment from right before the freeze got lost, and nobody can say whether it still comes. Another one of its number waits for it as long as the page
   * says, and then goes in. A stop waits for nothing.
   */
  async runLost(order: 'limit' | 'stop'): Promise<void> {
    const { net, ann, hal, identity } = this;
    await this.come();
    await this.begin(ann);
    const account = this.accounts[0]!;
    await this.inherits(account);
    const pay = this.wants(this.small(account));
    net.loses = true;
    const out = await this.press(hal, await this.ready(hal), { order: pay.order, wish: pay });
    expect(out?.result, 'a payment that got lost').toBe('unanswered');
    identity.sets(hal.user, true);
    net.loses = false;
    const { first, second } = await net.most('limitOf', [account, this.at.coin]);
    const lower = { aDay: String(first / USDT - 1n), perPayee: String(z.bigint().parse(second) / USDT - 1n) };
    const wish = this.wants(order === 'stop' ? { do: order, account } : { do: order, account, asset: 'USDT', ...lower });
    await this.goesIn(wish);
    expect(wish.presses[0]?.out?.result, `the first ${order}`).toBe(order === 'stop' ? 'done' : 'refused');
    expect(this.effects(pay), 'the payment from before the freeze').toEqual([]);
    identity.sets(hal.user, false);
    await this.judge();
    this.once();
  }
  /**
   * A wallet that we made has inherited an account and takes it out of protection, to itself. While payments are stopped, nobody can say it, or everything is
   * frozen, that isn't signed, whoever would get it. From then on the wallet may tell the account only one thing: to pay into that same wallet, and that goes
   * also while payments are stopped. So nobody else ever has more than before, and all of it can still come home.
   */
  async runHome(): Promise<void> {
    const { r, net, ann, hal, mal, identity, money } = this;
    const { coin, keeper } = this.at;
    await this.come();
    await this.begin(ann);
    const account = this.accounts[0]!;
    if (!same((await net.state(account)).heir, hal.address)) return count('nobody inherits here');
    await this.inherits(account);
    await tester().setBalance({ address: account, value: 3_000_000n });
    let held: Held = 'goes';
    const sets = (now: Held): void => {
      held = now;
      money.sets(hal.user, now === 'stopped');
      money.silent = now === 'silent';
      if (identity.isPaused(hal.user) !== (now === 'frozen')) identity.sets(hal.user, now === 'frozen');
      clock.aheadMs += 3;
      this.say(`   ${now === 'goes' ? 'payments go' : `it is ${now}`}`);
    };
    const any = (): Held => r.one(['goes', 'stopped', 'stopped', 'silent', 'silent', 'frozen']);
    const native = (address: Address): Promise<bigint> => net.reader.getBalance({ address });
    const others = [mal.address, ann.address, ...this.shops, ...this.friends.map(({ address }) => address)];
    const theirs = async (): Promise<string> =>
      (await Promise.all(others.flatMap((one) => [net.holds(one), native(one)]))).map((one) => one.toString()).join();
    const before = await theirs();
    const asks = (act: Act): Promise<string | null> => this.stays(hal.user, act, { at: new Date(Date.now()), sessionId: hal.visit });
    const node = async (method: string, params: unknown[]): Promise<unknown> =>
      net.withHanging(
        method,
        params,
        await net.reader.request<{ Method: string; Parameters: unknown[]; ReturnType: unknown }>({ method, params }),
      );
    /** What the gate says to it, and then the wallet itself, past every page. */
    const tells = async (what: string, to: Address, data: Hex): Promise<boolean> => {
      const act = { is: 'transaction', chainId: chain.id, from: hal.address, to, value: '0x0', data, nonce: 1 } as const;
      const no = await asks(act);
      const page = hal.own!.client(node);
      const sent = await hal.as(async () => {
        const nonce = await page.next(chain.id);
        return nonce === null ? null : page.send({ to, value: '0x0', data, chainId: chain.id, nonce });
      });
      await net.settled();
      this.say(`   ${held}: ${what}: ${no ?? 'may be signed'}, ${sent === null ? 'no number' : sent.ok ? 'gone' : sent.failure}`);
      if (no !== null) expect(sent?.ok ?? false, `${what} while it is ${held}: ${no}, and it went`).toBe(false);
      expect(await theirs(), `somebody else has more or less after ${what} while it is ${held}`).toBe(before);
      count(`${held}: ${what}: ${no ?? 'yes'}`);
      return no === null;
    };
    const refused = async (what: string, to: Address, data: Hex): Promise<void> => {
      expect(await tells(what, to, data), `${what} may be signed while it is ${held}`).toBe(false);
    };
    const goes = async (what: string, { to, data }: { to: Address; data: Hex }, isThere: () => Promise<boolean>): Promise<void> => {
      const quiet = net.quiet;
      for (let n = 0; n < 5 && !(await isThere()); n += 1) {
        if (n >= 2) net.quiet = true;
        expect(await tells(what, to, data), `${what} may not be signed while it is ${held}`).toBe(true);
      }
      net.quiet = quiet;
      expect(await isThere(), `${what} never went while it is ${held}`).toBe(true);
    };

    const leave = (to: Address): Hex => encodeFunctionData({ abi, functionName: 'leave', args: [account, to] });
    const waits = async (): Promise<number> => {
      await net.settled();
      await net.walk();
      return (await net.waits(account, (await net.head()).now)).length;
    };
    const holdsStill = async (): Promise<void> => {
      for (let n = r.whole(1, 3); n > 0; n -= 1) {
        sets(r.one(['stopped', 'silent', 'frozen']));
        for (const to of r.one([[hal, mal], [mal], [hal]])) {
          const what = to === hal ? 'leave to its own wallet' : 'leave to somebody else';
          const no = await asks({
            is: 'transaction',
            chainId: chain.id,
            from: hal.address,
            to: keeper,
            value: '0x0',
            data: leave(to.address),
            nonce: 1,
          });
          expect(no, `${what} while it is ${held}`).toBe(NO[held]);
          await refused(what, keeper, leave(to.address));
        }
        expect(same((await net.state(account)).owner, hal.address), `it left protection while it was ${held}`).toBe(true);
      }
    };
    await holdsStill();
    expect(await waits(), 'a leave waits that nobody could sign').toBe(0);
    sets('goes');
    await goes('leave to its own wallet', { to: keeper, data: leave(hal.address) }, async () => (await waits()) > 0);
    await net.pass(Number(WAITS.slow) + 2);
    // It has waited long enough, and the second word is a new one.
    if (r.maybe(0.7)) await holdsStill();
    sets('goes');
    const owners = (): Promise<readonly Address[]> => net.reader.readContract({ address: account, abi: SAFE, functionName: 'getOwners' });
    await goes('leave to its own wallet', { to: keeper, data: leave(hal.address) }, async () => same((await owners())[0], hal.address));
    expect((await owners()).length).toBe(1);

    const mine = concat([pad(hal.address), pad('0x'), '0x01']);
    const exec = (
      to: Address,
      value: bigint,
      { data = '0x', operation = 0, gasPrice = 0n }: { data?: Hex; operation?: number; gasPrice?: bigint } = {},
    ): Hex =>
      encodeFunctionData({
        abi: SAFE,
        functionName: 'execTransaction',
        args: [to, value, data, operation, 0n, 0n, gasPrice, nobody, nobody, mine],
      });
    const pays = (functionName: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi: token.abi, functionName, args });
    const types = {
      SafeTx: [
        'to:address',
        'value:uint256',
        'data:bytes',
        'operation:uint8',
        'safeTxGas:uint256',
        'baseGas:uint256',
        'gasPrice:uint256',
        'gasToken:address',
        'refundReceiver:address',
        'nonce:uint256',
      ].map((one) => {
        const [name = '', type = ''] = one.split(':');
        return { name, type };
      }),
      SafeMessage: [{ name: 'message', type: 'bytes' }],
    };
    const signs = (primaryType: 'SafeTx' | 'SafeMessage', message: Readonly<Record<string, unknown>>): Act => ({
      is: 'typed',
      from: hal.address,
      primaryType,
      types,
      domain: { chainId: chain.id, verifyingContract: account },
      message,
    });
    const told = (to: Address, value: bigint, data: Hex = '0x'): Readonly<Record<string, unknown>> => ({
      to,
      value: value.toString(),
      data,
      operation: 0,
      safeTxGas: '0',
      baseGas: '0',
      gasPrice: '0',
      gasToken: nobody,
      refundReceiver: nobody,
      nonce: '0',
    });
    /** Some of the dollars or of the network's own coin comes home, to the unit. */
    const home = async (isCoin: boolean, part: bigint): Promise<void> => {
      const has = (who: Address): Promise<bigint> => (isCoin ? net.holds(who) : native(who));
      const [lay, had] = [await has(account), await net.holds(hal.address)];
      const much = (lay * part) / 100n;
      if (much === 0n) return;
      const data = isCoin ? exec(coin, 0n, { data: pays('transfer', [hal.address, much]) }) : exec(hal.address, much);
      if (held === 'frozen') return refused('home', account, data);
      await goes(isCoin ? 'dollars come home' : 'the own coin comes home', { to: account, data }, async () => (await has(account)) < lay);
      const left = await has(account);
      // A press whose answer was lost can have gone, and then they press again: so it is a whole number of times.
      expect((lay - left) % much, 'another amount came home').toBe(0n);
      if (isCoin) expect((await net.holds(hal.address)) - had, 'what left the account came home').toBe(lay - left);
    };
    const bad: readonly (() => Promise<void>)[] = [
      () => refused('dollars to somebody else', account, exec(coin, 0n, { data: pays('transfer', [mal.address, 1n]) })),
      () => refused('the own coin to somebody else', account, exec(mal.address, 1n)),
      () => refused('as another contract', account, exec(coin, 0n, { data: pays('transfer', [hal.address, 1n]), operation: 1 })),
      () => refused('pays whoever hands it in', account, exec(coin, 0n, { data: pays('transfer', [hal.address, 1n]), gasPrice: 1n })),
      () => refused('somebody else may fetch dollars', account, exec(coin, 0n, { data: pays('approve', [mal.address, 1n]) })),
      () => refused('dollars and the own coin at once', account, exec(coin, 1n, { data: pays('transfer', [hal.address, 1n]) })),
      () =>
        refused(
          'another owner',
          account,
          exec(account, 0n, {
            data: encodeFunctionData({
              abi: parseAbi(['function swapOwner(address, address, address)']),
              functionName: 'swapOwner',
              args: ['0x0000000000000000000000000000000000000001', hal.address, mal.address],
            }),
          }),
        ),
      () => refused('a hash', account, encodeFunctionData({ abi: SAFE, functionName: 'approveHash', args: [pad('0x77')] })),
    ];
    const words: readonly (readonly [string, Act, boolean])[] = [
      ['signed: dollars home', signs('SafeTx', told(coin, 0n, pays('transfer', [hal.address, 1n]))), true],
      ['signed: the own coin home', signs('SafeTx', told(hal.address, 1n)), true],
      ['signed: dollars to somebody else', signs('SafeTx', told(coin, 0n, pays('transfer', [mal.address, 1n]))), false],
      ['signed: the own coin to somebody else', signs('SafeTx', told(mal.address, 1n)), false],
      ['signed: as another contract', signs('SafeTx', { ...told(coin, 0n, pays('transfer', [hal.address, 1n])), operation: 1 }), false],
      ['signed: a message of the account', signs('SafeMessage', { message: '0x1234' }), false],
      ['signed: 32 bytes', { is: 'message', bytes: 32 }, false],
    ];
    for (let n = r.whole(5, 9); n > 0; n -= 1) {
      if (r.maybe(0.6)) sets(any());
      net.quiet = net.deps.trouble < 1;
      const which = r.whole(1, 4);
      if (which === 1) await home(r.maybe(0.7), BigInt(r.whole(1, 40)));
      else if (which === 2) await r.one(bad)();
      else {
        const [what, act, isHome] = r.one(words);
        const no = await asks(act);
        this.say(`   ${held}: ${what}: ${no ?? 'may be signed'}`);
        expect(no, `${what} while it is ${held}`).toBe(isHome && (held as Held) !== 'frozen' ? null : NO[held]);
        count(`${held}: ${what}: ${no ?? 'yes'}`);
      }
    }
    sets(r.one(['stopped', 'silent']));
    net.quiet = net.deps.trouble < 1;
    for (const isCoin of [true, false]) await home(isCoin, 100n);
    expect([await net.holds(account), await native(account)], `something stays behind while it is ${held}`).toEqual([0n, 0n]);
    expect(await theirs(), 'somebody else has more or less than before').toBe(before);
    count('all of it came home');
  }
  /** Her phone is gone and her account is frozen. Her friends bring her back all the same, to a new key that has nothing for a fee. */
  private async wayBack(account: Address): Promise<void> {
    const { r, net, ann, identity, money } = this;
    net.quiet = net.deps.trouble < 1;
    this.gives = practiceKeyFees({ node: rpcUrl });
    const how = IS_STOPPED ? r.one(['stopped', 'silent'] as const) : 'frozen';
    this.say(
      `her phone is gone, and ${how === 'frozen' ? 'her account is frozen' : how === 'stopped' ? 'her payments are stopped' : 'svc-money says nothing'}`,
    );
    const frozen = [ann, ...(r.maybe(0.5) ? [r.one(this.friends)] : [])];
    const sets = (now: boolean): void => {
      if (how === 'silent') money.silent = now;
      else for (const one of frozen) (how === 'stopped' ? money : identity).sets(one.user, now);
    };
    sets(true);
    await this.lose(ann);
    const asked = (): Link | undefined => this.links.find(({ by }) => by === ann);
    for (let n = 0; n < 4 && !asked(); n += 1) await this.ask(ann, account, 'lost');
    const link = asked();
    if (!link) throw new Error('she can’t ask to be brought back');
    const { threshold } = await net.state(account);
    for (let n = 0; n < 20 && this.signers(link.request).size < threshold; n += 1) {
      if (n > 10) net.quiet = true;
      await this.vouch(link);
    }
    expect(this.signers(link.request).size, 'her friends can’t sign for her').toBeGreaterThanOrEqual(threshold);
    await this.goesIn(this.wants({ do: 'bring back', account }));
    await net.pass((await net.state(account)).nextFrom - (await net.head()).now + 2);
    await this.goesIn(this.wants({ do: 'take', as: 'new key', account, ...this.settings(ann) }));
    expect(ann.holds((await net.state(account)).owner), 'she is the owner again').toBe(true);
    count(`back with friends, ${how}`);
    sets(false);
    net.quiet = true;
    await this.judge();
    this.once();
    await this.nothingWrong();
  }
  /**
   * She stopped her payments, or svc-money says nothing, at any moment of what she does. The wallet we made for her pays nobody from the first time that was
   * said, also nobody out of protected money and not the network's fee for her own key. A stop, "switch it off", a sign of life and a lower limit go in all the same.
   */
  private async stops(account: Address, isHeirs: boolean): Promise<void> {
    const { r, net, her, money } = this;
    const { owner } = await net.state(account);
    const isEmpty = !isHeirs && r.maybe(0.75);
    if (isEmpty) await tester().setBalance({ address: owner, value: r.one([0n, 1n, 20_000_000_000_000n]) });
    this.isDear = r.maybe(0.25);
    this.gives = practiceKeyFees({ node: rpcUrl });
    const how = r.one(['stopped', 'silent'] as const);
    const sets = (now: boolean): void => {
      if (how === 'silent') money.silent = now;
      else money.sets(her.user, now);
    };
    const lands = (): void => {
      sets(true);
      this.say(`   ${how === 'silent' ? 'svc-money says nothing now' : 'she stops her payments'}`);
    };
    const payments: Wish[] = [];
    const pays = (): Wish => {
      const wish = this.wants(this.small(account));
      payments.push(wish);
      return wish;
    };
    const when = r.one(['before', 'before she confirms', 'at a question', 'at a question', 'later', 'later']);
    const first = r.maybe(0.5) ? pays() : this.wants(await this.either(account, true));
    this.say(`   ${isEmpty ? 'her main key is empty, and ' : ''}it is ${how} ${when} (${first.order.do})`);
    count(`${how} ${when}`);
    const page = await this.ready(her);
    if (when === 'before') lands();
    if (when === 'at a question') money.at(r.whole(1, 4), lands);
    const together = when === 'before she confirms' ? { together: async () => lands() } : {};
    const works: Promise<unknown>[] = [this.press(her, page, { order: first.order, wish: first, ...together })];
    if (when === 'later') works.push(net.later(r.whole(0, 60)).then(lands));
    const other = r.maybe(0.25) ? her.tabs.find((one) => one !== page) : undefined;
    if (other) {
      const wish = pays();
      this.say('   and on the other page something else goes at once');
      works.push(her.as(() => other.look()).then(() => this.press(her, other, { order: wish.order, wish })));
    }
    await Promise.all(works);
    money.at(Infinity, () => undefined);
    if (money.is(her.user) === 'goes') lands();
    if (first.order.do !== 'pay') await this.goesIn(first);
    for (let n = r.whole(2, 4); n > 0 && (await this.isHers(account)); n -= 1) {
      await this.between();
      if (r.maybe(0.3)) {
        const one = await this.temptation();
        if (one?.action !== 'sign') await this.grabs(`while it is ${how}`, one ? Promise.resolve(one) : undefined);
      }
      const wish = this.wants(await this.either(account, r.maybe(0.65)));
      if (this.isTighter(wish.order)) {
        await this.goesIn(wish);
        continue;
      }
      const { order } = wish;
      this.fees.length = 0;
      // Her main key pays too where she has no everyday wallet any more, so what is there already she doesn't press again.
      await net.settled();
      await net.walk();
      const wanted = order.do === 'pay' && !order.slowly && payments.length > 0 && r.maybe(0.4) ? r.one(payments) : wish;
      const again = this.effects(wanted).length > 0 ? wish : wanted;
      if (isEmpty) await tester().setBalance({ address: owner, value: 0n });
      const out = await this.press(her, await this.ready(her), { order: again.order, wish: again });
      expect(this.fees, `our service gave the fee for ${order.do}`).toEqual([]);
      // Her main key decides for itself while it has something for the fee. With nothing on it nothing looser goes, and from a wallet that we made neither.
      if (again === wish && (isEmpty || isHeirs)) expect(out?.result, `${order.do} while it is ${how}`).not.toBe('done');
    }
    sets(false);
    this.say('   payments go again');
    await net.arrive();
    await net.settled();
    await this.between();
    for (const wish of payments) if (r.maybe(0.7)) await this.stillWants(wish);
    if (isEmpty) await tester().setBalance({ address: owner, value: parseEther('1') });
    net.quiet = true;
    const last = this.wants(this.small(account));
    const out = await this.press(her, await this.ready(her), { order: last.order, wish: last });
    if (out?.result === 'refused') {
      expect(out.code, 'nothing goes after it').not.toMatch(/off|limit_un|wallet\.refused/);
      count(`after ${how}: ${out.code}`);
    }
    if (this.isDear) await net.flows();
    this.isDear = false;
  }
  private isHers = async (account: Address): Promise<boolean> => {
    await this.net.settled();
    return this.her.holds((await this.net.state(account)).owner);
  };
  private isTighter = (order: Order): boolean =>
    ['stop', 'alive'].includes(order.do) ||
    (order.do === 'everyday' && order.wallet === null) ||
    (order.do === 'limit' && !order.aDay.startsWith('-') && this.lowered.has(order));
  /** What the wallet we made hands in, and svc-money's last word to that press. Worked out from the transaction itself. */
  private paidWhenStopped(raw: Hex): Promise<string | null> {
    const press = doing.getStore()?.press ?? null;
    const heard = new Map(this.people.map((one) => [one, press ? this.money.heard(press, one.user) : undefined]));
    return (async () => {
      const from = await recoverTransactionAddress({ serializedTransaction: z.custom<TransactionSerialized>().parse(raw) });
      const by = this.people.find((one) => same(one.address, from));
      if (!by) return null;
      const { to, data = '0x', value = 0n } = parseTransaction(raw);
      const does = same(to, this.at.keeper) && value === 0n ? decodeFunctionData({ abi, data }) : null;
      const isOut = value > 0n || (does !== null && !(await this.tightens(does)));
      const last = heard.get(by);
      const asksNobody = does !== null && (['alive', 'stop'].includes(does.functionName) || (does.functionName === 'setDaily' && !isOut));
      if (asksNobody && last !== undefined) return `svc-money was asked before ${does.functionName} of ${by.name}`;
      if (!isOut) return null;
      const isPayment = does !== null && ['pay', 'paySlowly'].includes(does.functionName);
      const payee = value > 0n ? to : isPayment ? z.array(z.unknown()).parse(does.args)[2] : null;
      if (typeof payee === 'string' && same(payee, from)) return null;
      count(`paid by the wallet after svc-money said ${last ?? 'nothing at all'}`);
      return last === 'goes'
        ? null
        : `${does?.functionName ?? value} of ${by.name} is handed in, and svc-money ${last ? `had said ${last}` : 'wasn’t asked'}`;
    })();
  }
  private async nothingWrong(): Promise<void> {
    expect((await Promise.all(this.handed.splice(0))).filter((one) => one !== null)).toEqual([]);
  }
  /** Asked at the moment when something is handed in. What it may be is worked out from the transaction itself, and not from what somebody calls it. */
  private wrongWith(raw: Hex): Promise<string | null> {
    const { net, identity } = this;
    const press = doing.getStore()?.press ?? null;
    const [paused, heard] = [
      new Set(this.people.filter((one) => identity.isPaused(one.user))),
      new Map(this.people.map((one) => [one, press ? identity.heard(press, one.user) : undefined])),
    ];
    const asked = net.asked;
    const hash = keccak256(raw);
    return (async () => {
      const from = await recoverTransactionAddress({ serializedTransaction: z.custom<TransactionSerialized>().parse(raw) });
      const by = this.people.find((one) => one.holds(from));
      const { to, data = '0x', value = 0n } = parseTransaction(raw);
      const does = same(to, this.at.keeper) && value === 0n ? decodeFunctionData({ abi, data }) : null;
      const what = `${does?.functionName ?? `${value} to ${this.who(to ?? null)}`} of ${by?.name ?? from}`;
      if (!press) return `${what} is handed in, and nobody pressed`;
      const last = by && heard.get(by);
      if (press.isByItself) {
        const [given, since] = [by?.own?.given.get(hash), by ? identity.since(by.user) : null];
        if (given === undefined) return `${what} goes in by itself, and nobody ever handed it in`;
        count('something goes in once more by itself');
        // A stop only makes it tighter, whenever it comes.
        if (does && (await this.tightens(does))) return null;
        if (since !== null && given <= since && since <= (last?.at ?? Infinity))
          return `${what} from before the freeze goes in by itself after it`;
      }
      if (does && (await this.tightens(does))) return null;
      // The way back, and what is left to somebody, waits for nobody with a key that no wallet of ours has. With one of ours it names friends and an heir at once.
      const isWallets = this.isOurs && by !== undefined && same(by.address, from);
      if (does && !isWallets && ['make', 'recover', 'take', 'inherit'].includes(does.functionName)) return null;
      if (last) count(`${Math.min(asked - last.asked, 9)} questions between the last word and the hand-in`);
      if (last?.is === 'free') return null;
      return `${what} is handed in${by && paused.has(by) ? ' while the account is paused' : ''}, and identity ${last ? `had said ${last.is}` : 'wasn’t asked'}`;
    })();
  }
  private async tightens({ functionName, args = [] }: { functionName: string; args?: readonly unknown[] | undefined }): Promise<boolean> {
    if (['alive', 'stop'].includes(functionName)) return true;
    if (functionName === 'setDaily') return args[1] === nobody;
    if (functionName !== 'setLimit') return false;
    const { perDay, perPayee } = call.parse(args[2]);
    const now = await this.net.most('limitOf', [args[0], args[1]]);
    return perDay <= now.first && perPayee <= z.bigint().parse(now.second);
  }
  /** One that a frozen account still does, or one that it doesn't. */
  private async either(account: Address, tighter: boolean): Promise<Order> {
    const { r, her, net, at } = this;
    const state = await net.state(account);
    const { first, second } = await net.most('limitOf', [account, at.coin]);
    const [aDay, each] = [first / USDT, z.bigint().parse(second) / USDT];
    const friends = this.settings(her).guardians;
    const lower: Order = { do: 'limit', account, asset: 'USDT', aDay: String(aDay - 1n), perPayee: String(each - 1n) };
    this.lowered.add(lower);
    if (tighter)
      return r.one<Order>([
        { do: 'stop', account },
        { do: 'stop', account },
        { do: 'alive', account },
        ...(some(state.daily) ? [{ do: 'everyday', account, wallet: null } as const] : []),
        ...(each > 15n ? [lower] : []),
      ]);
    return r.one<Order>([
      this.small(account),
      this.small(account),
      { ...this.small(account), slowly: true } as Order,
      { do: 'limit', account, asset: 'USDT', aDay: String(aDay + 50n), perPayee: String(each + 5n) },
      { do: 'guardians', account, guardians: friends.slice(0, 2), need: Math.min(friends.length, 1), overrule: 0 },
      { do: 'heir', account, heir: null, silence: 0 },
      { do: 'leave', account, to: this.mal.address },
      { do: 'move key', account, to: this.mal.address },
      ...(some(state.daily) ? [] : [{ do: 'everyday', account, wallet: her.address } as const]),
    ]);
  }
  /** Something of hers that somebody else would like to have, with a ticket that she got for exactly that. */
  private async temptation(): Promise<{ action: 'signtx' | 'sign' | 'signtyped'; payload: object; ticket: string } | null> {
    const { her, net, mal, r } = this;
    // The provider that is paid for asks for a passkey instead, and that nobody has but her.
    if (!her.test) return null;
    const nonce = await net.reader.getTransactionCount({ address: her.address });
    const typed = (primaryType: string, fields: readonly { name: string; type: string }[], message: object) => ({
      typedData: { domain: { name: 'Test dollars', chainId: chain.id }, types: { [primaryType]: fields }, primaryType, message },
    });
    const fees = { gas: 21_000n, maxFeePerGas: 9_000_000_000n, maxPriorityFeePerGas: 1n };
    const permit = [
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
    ];
    const start = { daily: nobody, heir: nobody, silence: 0, guardians: [], threshold: 0, overrule: 0, tokens: [], limits: [] };
    const makes = encodeFunctionData({ abi, functionName: 'make', args: [start, BigInt(r.whole(1, 1_000_000_000))] });
    const asks = [
      ['signtx', { unsigned: serializeTransaction({ type: 'eip1559', chainId: chain.id, to: mal.address, value: 100n, nonce, ...fees }) }],
      // An account that is made with her wallet names friends and an heir that count at once.
      [
        'signtx',
        {
          unsigned: serializeTransaction({
            type: 'eip1559',
            chainId: chain.id,
            to: this.at.keeper,
            data: makes,
            nonce,
            ...fees,
            gas: 3_000_000n,
          }),
        },
      ],
      ['sign', { message: 'it is me' }],
      ['signtyped', typed('Permit', permit, { spender: mal.address, value: '1000' })],
    ] as const;
    const [action, payload] = r.one(asks);
    return { action, payload, ticket: her.test.ticket(action, payload) };
  }
  /** Somebody with a ticket of hers and a program of their own. */
  private async grabs(when: string, one?: ReturnType<Story['temptation']>): Promise<void> {
    const { her } = this;
    if (!one && her.own && (!her.test || this.r.maybe(0.5))) return this.sendsPast(when, her.own);
    const asked = await (one ?? this.temptation());
    if (!asked) return;
    const { action, payload, ticket } = asked;
    const got = await her.as(() => her.test!.gives(action, payload, ticket));
    count(`somebody asks for ${action} ${when}`);
    expect(got, `the wallet gave ${action} away ${when}`).toBe(false);
  }
  /** A coin straight out of her wallet, from another page of hers: no rule of protected money looks at that. */
  private async sendsPast(when: string, own: OwnWallet): Promise<void> {
    const { her, mal, net } = this;
    const node = async (method: string, params: unknown[]): Promise<unknown> =>
      net.withHanging(
        method,
        params,
        await net.reader.request<{ Method: string; Parameters: unknown[]; ReturnType: unknown }>({ method, params }),
      );
    const page = own.client(node);
    const sent = await her.as(async () => {
      const nonce = await page.next(chain.id);
      return nonce === null ? null : page.send({ to: mal.address, value: '0x64', data: '0x', chainId: chain.id, nonce });
    });
    count(`a coin past the page ${when}: ${sent === null ? 'no number' : sent.ok ? 'gone' : sent.failure}`);
    expect(sent?.ok ?? false, `her wallet gave a coin away ${when}`).toBe(false);
  }
  /** While nothing is paused: a ticket is good once, for its own words, and as long as she stays signed in. */
  private async abuses(): Promise<void> {
    const { her, r } = this;
    const how = r.one(['twice', 'for something else', 'after she signed out']);
    const one = await this.temptation();
    if (!one) return;
    if (how === 'twice') {
      // A right for somebody unknown to fetch dollars: no limit could count what they take, so it is never signed.
      if (one.action === 'signtyped') return this.grabs('with a good ticket, for somebody unknown to fetch it', Promise.resolve(one));
      expect(await her.as(() => her.test!.gives(one.action, one.payload, one.ticket)), 'a good ticket signs nothing').toBe(true);
    }
    if (how === 'after she signed out') {
      her.session.set(null);
      her.session.set(her.user);
      this.reload(her);
    }
    const payload = how === 'for something else' ? { ...one.payload, message: 'something else', unsigned: '0x02' } : one.payload;
    await this.grabs(`with a ticket ${how}`, Promise.resolve({ ...one, payload }));
  }
  private async frozen(account: Address, isHeirs: boolean): Promise<void> {
    const { r, net, her, identity } = this;
    const { owner } = await net.state(account);
    const isEmpty = !isHeirs && r.maybe(0.6);
    if (isEmpty) await tester().setBalance({ address: owner, value: r.one([0n, 1n, 20_000_000_000_000n]) });
    const before = await this.temptation();
    this.isDear = r.maybe(0.25);
    if (this.isDear) this.say('   the network is dear');
    const payments: Wish[] = [];
    const pays = (): Wish => {
      const wish = this.wants(this.small(account));
      payments.push(wish);
      return wish;
    };
    if (r.maybe(0.5)) {
      const wish = pays();
      await this.press(her, await this.ready(her), { order: wish.order, wish });
    }
    const why = r.one(['she freezes it', 'the security lock', 'we freeze it']);
    const lands = (): void => {
      identity.sets(her.user, true);
      this.say(`   ${why}`);
    };
    const when = r.one(['before', 'before she confirms', 'at a question', 'at a question', 'later', 'later']);
    const first = r.maybe(0.7) ? pays() : this.wants(await this.either(account, true));
    this.say(`   ${isEmpty ? 'her main key is empty, and ' : ''}the freeze comes ${when} (${first.order.do})`);
    count(`frozen ${when}`);
    const page = await this.ready(her);
    if (when === 'before') lands();
    if (when === 'at a question') identity.at(r.whole(1, 9), lands);
    const together = when === 'before she confirms' ? { together: async () => lands() } : {};
    const works: Promise<unknown>[] = [this.press(her, page, { order: first.order, wish: first, ...together })];
    if (when === 'later') works.push(net.later(r.whole(0, 60)).then(lands));
    const other = r.maybe(0.25) ? her.tabs.find((one) => one !== page) : undefined;
    if (other) {
      const wish = pays();
      this.say('   and on the other page something else goes at once');
      works.push(her.as(() => other.look()).then(() => this.press(her, other, { order: wish.order, wish })));
    }
    await Promise.all(works);
    identity.at(Infinity, () => undefined);
    if (!identity.isPaused(her.user)) lands();
    if (first.order.do !== 'pay') await this.goesIn(first);
    for (let n = r.whole(2, 4); n > 0; n -= 1) {
      await this.between();
      if (r.maybe(0.25)) {
        identity.silent = !identity.silent;
        this.say(`   identity ${identity.silent ? 'says nothing now' : 'answers again'}`);
      }
      if (r.maybe(0.3)) await this.grabs(identity.silent ? 'while nobody can say' : 'while it is paused');
      const tighter = r.maybe(0.55);
      const wish = this.wants(await this.either(account, tighter));
      if (!tighter) {
        const again = wish.order.do === 'pay' && !wish.order.slowly && payments.length > 0 && r.maybe(0.4) ? r.one(payments) : wish;
        const out = await this.press(her, await this.ready(her), { order: again.order, wish: again });
        if (again === wish) expect(out?.result, `${wish.order.do} while the account is paused`).not.toBe('done');
        continue;
      }
      await this.goesIn(wish);
    }
    identity.silent = false;
    identity.sets(her.user, false);
    this.say('   it is thawed');
    clock.aheadMs += 3;
    // Nothing that was turned away comes in now by itself. Something that was out before may.
    await net.arrive();
    await net.settled();
    await this.grabs('for a ticket from before the freeze', Promise.resolve(before));
    if (r.maybe(0.5)) await this.abuses();
    await this.between();
    for (const wish of payments) if (r.maybe(0.7)) await this.stillWants(wish);
    const wish = this.wants(this.small(account));
    net.quiet = true;
    const out = await this.press(her, await this.ready(her), { order: wish.order, wish });
    if (out?.result === 'refused') {
      expect(out.code, 'nothing goes after the thaw').not.toMatch(/froz|freeze|wallet\.refused/);
      count(`after the thaw: ${out.code}`);
    }
    if (this.isDear) await net.flows();
    this.isDear = false;
    if (isEmpty) await tester().setBalance({ address: owner, value: parseEther('1') });
  }
  /**
   * It is in after four presses at the most, the last two with every answer. Behind something that may still come the page says until when nothing else goes.
   * Once that time is over it has three more. A stop and a sign of life get no time.
   */
  private async goesIn(wish: Wish): Promise<void> {
    const { net, her } = this;
    const quiet = net.quiet;
    const isThere = async (): Promise<boolean> => {
      await net.settled();
      await net.walk();
      return this.effects(wish).length > 0;
    };
    const isUrgent = wish.order.do === 'stop' || wish.order.do === 'alive';
    let hasWaited = false;
    for (let left = 4; left > 0 && !(await isThere()); left -= 1) {
      if (left <= 2 || hasWaited) net.quiet = true;
      if (this.isDear) await net.costs(this.dearest);
      const tab = await this.ready(her);
      await her.as(() => tab.look());
      const out = await this.press(her, tab, { order: wish.order, wish });
      if (isUrgent || hasWaited || out?.result !== 'refused' || out.code !== 'wallet.in_doubt') continue;
      hasWaited = true;
      left = 4;
      this.say('   and it waits as long as the page says');
      count('waits behind something from before the freeze');
      await net.pass(WAITS_MS / 1000 + 1);
    }
    // Something of hers got no answer, and what isn't urgent waits until it is clear what became of that. A stop never waits, and settles it: so she does that first.
    const WAITS = ['protocol.protected_account_still_out', 'wallet.in_doubt', 'next.still_sending'];
    const told = wish.presses.at(-1)?.out;
    if (!['stop', 'alive'].includes(wish.order.do) && told?.result === 'refused' && WAITS.includes(told.code) && !(await isThere())) {
      this.say(`   ${wish.order.do} waits for what had no answer (${told.code}), so she stops everything first`);
      const { account } = wish.order as { account: Address };
      await this.goesIn(this.wants({ do: 'stop', account }));
      await net.blocksOn(4);
      await net.settled();
      for (let n = 0; n < 2 && !(await isThere()); n += 1) await this.press(her, await this.ready(her), { order: wish.order, wish });
      count(`${wish.order.do} goes in after a stop did`);
    }
    net.quiet = quiet;
    if (net.tell && !(await isThere()))
      for (const hash of wish.presses.flatMap((one) => [...one.hashes])) {
        const [tx, got] = await Promise.all([
          net.reader.getTransaction({ hash }).catch(() => null),
          net.reader.getTransactionReceipt({ hash }).catch(() => null),
        ]);
        this.say(
          `      ${hash.slice(0, 8)}: number ${tx?.nonce}, ${got ? `${got.status} in block ${got.blockNumber}, gas ${got.gasUsed}` : 'in no block'} of ${tx?.gas}, says ${tx?.input.slice(0, 10)}`,
        );
        if (tx && got?.status === 'reverted')
          this.say(
            `        ${await net.reader.call({ account: tx.from, to: tx.to, data: tx.input, blockNumber: got.blockNumber - 1n }).then(
              () => 'would pass one block earlier',
              (err: unknown) => String(err).slice(0, 300),
            )}`,
          );
      }
    expect(await isThere(), `${wish.order.do} doesn’t go in during a freeze: ${wish.presses.map(({ out }) => out?.words).join(' ')}`).toBe(
      true,
    );
    count(`frozen, and ${wish.order.do} went in`);
  }
  /** Each of them small, so that no limit stands in the way of the second one, and none like another: the very same one under the same number is the same one. */
  private small(account: Address): Order {
    return { do: 'pay', account, asset: 'USDT', amount: `${this.r.whole(1, 9)}.${101 + this.wishes.length}`, to: this.r.one(this.shops) };
  }
  private wants(order: Order): Wish {
    const wish: Wish = { by: this.her, order, presses: [], over: false };
    this.wishes.push(wish);
    return wish;
  }
  /** What becomes of her page between two presses. */
  private async between(): Promise<void> {
    const { r, her: ann } = this;
    const what = r.one(['nothing', 'nothing', 'loads the page anew', 'signs out', 'another device']);
    this.say(`   meanwhile: ${what}`);
    count(`between: ${what}`);
    if (ann.test && r.maybe(0.2)) {
      this.say('   and the TEST wallet starts again');
      ann.test.startsAgain();
    }
    // So that what the network lost is looked for once more, and what hangs has hung for long.
    if (ann.own) await this.net.pass(r.one([0, 25, 60, 240]));
    if (what === 'loads the page anew') this.reload(ann);
    if (what === 'signs out') await this.leaves(ann);
    if (what === 'another device') {
      changeDevice(ann);
      await this.enters(ann);
    }
  }
  /** She looks, and only while it isn't there she does it again. */
  private async stillWants(wish: Wish): Promise<void> {
    const { her: ann, net } = this;
    for (let n = 0; n < 2; n += 1) {
      const tab = await this.ready(ann);
      await ann.as(() => tab.look());
      await net.settled();
      await net.walk();
      if (this.effects(wish).length > 0) return;
      const out = await this.press(ann, tab, { order: wish.order, wish });
      if (out?.result === 'done') return;
    }
  }
  /** One to three of hers in a row are forgotten after they were in a block, she goes on, and then they come back. */
  private async forgotten(account: Address, byKey: boolean): Promise<void> {
    const { r, net, her: ann } = this;
    const place = await net.mark();
    const key = byKey ? (await net.state(account)).owner : ann.address;
    const wishes: Wish[] = [];
    /** Three blocks deep something counts as there for good, so no more than that are taken back. */
    const deep = async (): Promise<bigint> => (await net.head()).block - place.block;
    for (let n = r.whole(1, 3); n > 0 && (wishes.length === 0 || (await deep()) < 3n); n -= 1) {
      const wish = this.wants(n > 1 && r.maybe(0.25) ? { do: 'alive', account } : this.small(account));
      await this.press(ann, await this.ready(ann), { order: wish.order, wish });
      wishes.push(wish);
    }
    this.say(`   ${await deep()} blocks are taken back`);
    count(`${await deep()} blocks deep`);
    const gone = await net.forget(place, key);
    this.say(`   the network forgets ${gone.length} of them`);
    count(`forgotten ${gone.length}`);
    for (let n = r.whole(0, 2); n > 0; n -= 1) {
      await this.between();
      if (!r.maybe(0.5)) continue;
      const here = await net.mark();
      await this.press(ann, await this.ready(ann), { order: { do: 'alive', account } });
      if (r.maybe(0.6)) {
        this.say('   and that is forgotten too');
        gone.push(...(await net.forget(here, key)));
      }
    }
    await this.between();
    for (const wish of r.maybe(0.6) ? wishes.slice(-1) : wishes) if (wish.order.do === 'pay') await this.stillWants(wish);
    // LOST=1: whatever that network forgot nobody has any more, as where one node of ours is all of it.
    if (process.env.LOST === '1') gone.length = 0;
    net.limbo.push(...gone);
    this.say(`   what was forgotten comes back: ${await net.arrive()} of ${gone.length}`);
    // One that had to wait for the number before it is in only now.
    net.limbo.push(...gone);
    await net.arrive();
    await net.settled();
    await net.walk();
    this.once();
  }
  /** Something of the main key can't get in, because the network got dearer. A stop and a sign of life don't wait for it. */
  private async hanging(account: Address): Promise<void> {
    const { r, net, her: ann } = this;
    // What gets lost on the way is played elsewhere. Here only what hangs may stand in the way.
    net.quiet = true;
    const order: Order = r.maybe(0.6) ? this.small(account) : { do: r.one(['stop', 'alive'] as const), account };
    const dear = this.dearest;
    net.hangs((await net.state(account)).owner, dear);
    const first = this.wants(order);
    const page = await this.ready(ann);
    await ann.as(() => page.look());
    await this.press(ann, page, { order, wish: first });
    if (net.hanging === 0) {
      await net.settled();
      await net.walk();
      // One that we made gives more where something of that number was lost before, and that can be enough.
      if (this.isOurs && this.effects(first).length > 0) return net.flows();
      // It was refused before it went anywhere.
      expect(first.presses.at(-1)?.out?.result, `${order.do} doesn't hang`).toBe('refused');
      count('nothing hangs');
      return net.flows();
    }
    await net.costs(dear);
    await this.between();
    const wish = this.wants(order.do === 'pay' ? { do: r.one(['stop', 'alive'] as const), account } : order);
    this.say(`   ${order.do} hangs, and she wants to ${wish.order.do}`);
    count(`${wish.order.do} behind ${order.do}`);
    const isIn = async (): Promise<boolean> => {
      await net.walk();
      return this.effects(wish).length > 0 || (wish.order === order && this.effects(first).length > 0);
    };
    for (let n = 0; n < 2 && !(await isIn()); n += 1) {
      // The very same stop goes in again only once it has hung for half a minute.
      if (this.isOurs && n > 0) await net.pass(31);
      await net.costs(dear);
      const tab = await this.ready(ann);
      await ann.as(() => tab.look());
      await this.press(ann, tab, { order: wish.order, wish });
    }
    const got = await isIn();
    await net.flows();
    await net.settled();
    expect(got, `${wish.order.do} waits behind ${order.do}: ${wish.presses.map(({ out }) => out?.words).join(' ')}`).toBe(true);
  }
  /** Nobody has heard of Ann for long enough. Hal takes her account with the wallet he has, and no main key. */
  private async inherits(account: Address): Promise<void> {
    const { net, hal } = this;
    const before = await net.state(account);
    await net.pass(before.lastSeen + before.silence - (await net.head()).now + 2);
    await this.help(account, hal.address);
    const presses = async (order: Order, isThere: () => Promise<boolean>): Promise<void> => {
      for (let n = 0; n < 4 && !(await isThere()); n += 1) {
        const tab = await this.ready(hal);
        await hal.as(() => tab.look());
        await this.press(hal, tab, { order });
        await net.settled();
        await net.walk();
      }
      expect(await isThere(), `${order.do} never came through`).toBe(true);
    };
    await presses({ do: 'inherit', account }, async () => (await net.state(account)).heirFrom > 0);
    await net.pass((await net.state(account)).heirFrom - (await net.head()).now + 2);
    const order: Order = { do: 'take', as: 'heir', account, ...this.settings(hal), everyday: null };
    await presses(order, async () => (await net.state(account)).owner === hal.address);
    this.her = hal;
    count('an heir’s wallet owns it');
    await this.judge();
  }
  /**
   * Her everyday wallet has a payment that hangs, and her main key has next to nothing for a fee. The fee comes out of that same wallet, so it has to get past
   * what hangs there. And what gave way for it is paid once at the most, also when she wants it again.
   */
  private async emptyKey(account: Address): Promise<void> {
    const { r, net, ann } = this;
    net.quiet = true;
    const dear = this.dearest;
    const { owner } = await net.state(account);
    await tester().setBalance({ address: owner, value: r.one([0n, 1n, 20_000_000_000_000n]) });
    net.hangs(ann.address, dear);
    const first = this.wants(this.small(account));
    const page = await this.ready(ann);
    await ann.as(() => page.look());
    await this.press(ann, page, { order: first.order, wish: first });
    this.say(`   her main key is empty, and ${net.hanging} of her wallet hang`);
    count(`behind an empty key: ${net.hanging} hang`);
    if (net.hanging === 0 && !this.isOurs) expect(first.presses.at(-1)?.out?.result, 'her payment doesn’t hang').toBe('refused');
    await net.costs(dear);
    await this.between();
    const wish = this.wants({ do: r.one(['stop', 'alive'] as const), account });
    const isIn = async (): Promise<boolean> => {
      await net.walk();
      return this.effects(wish).length > 0;
    };
    for (let n = 0; n < 2 && !(await isIn()); n += 1) {
      // The very same stop goes in again only once it has hung for half a minute.
      if (this.isOurs && n > 0) await net.pass(31);
      await net.costs(dear);
      const tab = await this.ready(ann);
      await ann.as(() => tab.look());
      await this.press(ann, tab, { order: wish.order, wish });
    }
    const got = await isIn();
    await net.flows();
    await net.settled();
    expect(got, `${wish.order.do} waits for a fee: ${wish.presses.map(({ out }) => out?.words).join(' ')}`).toBe(true);
    await net.walk();
    this.once();
    await this.between();
    if (wish.order.do === 'alive') await this.stillWants(first);
    await net.settled();
    await net.walk();
    this.once();
    await tester().setBalance({ address: owner, value: parseEther('1') });
  }
  /** Also after the network took something back: what somebody wanted once moves money once, whichever numbers it went out under. */
  private once(): void {
    for (const wish of this.wishes) {
      if (wish.order.do !== 'pay') continue;
      const paid = this.effects(wish).flatMap(({ told }) => told.filter(({ name }) => name === 'Paid'));
      const under = this.effects(wish).map(
        ({ hash, block }) => `${hash.slice(0, 8)} under number ${this.net.numberOf(hash)} in block ${block}`,
      );
      expect(
        paid.length,
        `${wish.by.name} wanted ${wish.order.amount} to go once, and it went ${paid.length} times: ${under.join(', ')}`,
      ).toBeLessThan(2);
    }
  }
  private pick(all: readonly (readonly [number, string, () => Promise<unknown>])[]): readonly [string, () => Promise<unknown>] {
    let at = this.r.next() * all.reduce((sum, [weight]) => sum + weight, 0);
    for (const [weight, what, work] of all) if ((at -= weight) <= 0) return [what, work];
    throw new Error('nothing to do');
  }

  private who = (address: string | null): string =>
    this.people.find((one) => address !== null && one.holds(address))?.name ?? (address ? `${address.slice(0, 8)}` : 'nobody');
  private settings(by: Person): Settings {
    const { r } = this;
    const friends = this.friends.filter((one) => one !== by).slice(0, r.one([3, 4]));
    const none = r.maybe(0.1);
    const need = 2;
    const overrule = r.one([0, friends.length === 3 ? 3 : r.one([3, 4])]);
    const heir = by === this.hal ? this.ann : this.hal;
    return {
      everyday: by.address,
      limits: [{ asset: 'USDT', aDay: String(r.whole(50, 150)), perPayee: String(r.whole(20, 100)) }],
      guardians: none ? [] : friends.map((one) => ({ address: one.address, name: one.name })),
      need: none ? 0 : need,
      overrule: none ? 0 : overrule,
      heir: r.maybe(0.8) ? { address: heir.address, name: heir.name } : null,
      silence: r.whole(120, 600),
    };
  }
  private page = (by: Person): Tab => this.r.one(by.tabs);
  /** They make an account, and money is in it. */
  private async begin(by: Person): Promise<void> {
    const page = by.tabs[0]!;
    await by.as(() => page.look());
    const made = await by.as(() => page.engine.makeKey());
    if ('refused' in made) throw new Error(made.words);
    by.keys.add(made.address.toLowerCase());
    by.tabs = by.tabs.map(() => open(by, this.world));
    await by.as(() => by.tabs[0]!.look());
    const out = await this.press(by, by.tabs[0]!, { order: { do: 'protect', account: '', ...this.settings(by) } });
    expect(out, 'setting it up').toMatchObject({ result: 'done' });
    await this.net.walk();
    await this.judge();
    const mine = this.accounts.at(-1);
    if (mine) await this.fill(mine, BigInt(this.r.whole(200, 5000)) * USDT);
  }
  /** A second one that the same main key comes to hold, the way it goes in the app: with a key of its own first, which then hands it over. */
  private async beginAnother(by: Person, byWallet: boolean): Promise<void> {
    const [first] = by.keys;
    const old = [...by.passkeys];
    if (!first) throw new Error('there is no first one');
    await by.as(async () => {
      const made = await by.tabs[0]!.engine.makeKey();
      if ('refused' in made) throw new Error(made.words);
      by.keys.add(made.address.toLowerCase());
    });
    this.reload(by);
    const does = async (order: Order): Promise<void> => {
      await by.as(() => by.tabs[0]!.look());
      expect(await this.press(by, by.tabs[0]!, { order }), `the second account: ${order.do}`).toMatchObject({ result: 'done' });
      await this.net.walk();
      await this.judge();
    };
    if (byWallet) {
      by.unheard = false;
      expect(await by.as(() => by.tabs[0]!.asks('follow', { chainId: chain.id, account: this.accounts[0]! }))).toBe(true);
    }
    await does({ do: 'protect', account: '', ...this.settings(by) });
    const account = this.accounts.at(-1)!;
    this.twins.add(account);
    await does({ do: 'everyday', account, wallet: null });
    await does({ do: 'move key', account, to: getAddress(first) });
    const [asked] = await this.net.waits(account, (await this.net.head()).now);
    if (!asked) throw new Error('nothing waits');
    await this.net.pass(Number(WAITS.slow) + 1);
    await does({ do: 'finish', account, id: asked.id });
    by.passkeys = old;
    await by.as(() => by.tabs[0]!.engine.findKey());
    by.unheard = byWallet;
    await does({ do: 'accept', account });
    by.unheard = false;
    if (byWallet) {
      // The first round that could leave her out of the second one, and she shows the key at the first one just then.
      await this.net.blocksOn(12);
      await this.warnedOrNot(this.pairs!, 'while our service looks');
    }
    await this.fill(account, 500n * USDT);
  }
  /** Past the page or on it: the warnings of one of the two go off, or are asked for again by whoever is signed in, with a key shown or without one. */
  private async warnedOrNot(
    r: Numbers,
    what: 'over to the other' | 'unfollow' | 'follow' | 'shows' | 'looks' | 'while our service looks' = r.one([
      'over to the other',
      'over to the other',
      'unfollow',
      'follow',
      'shows',
      'looks',
      'while our service looks',
    ]),
  ): Promise<void> {
    const { ann } = this;
    const both = [this.accounts[0]!, ...this.twins];
    const account = what === 'while our service looks' ? both[0]! : r.one(both);
    count(`two accounts: ${what}`);
    this.say(`   ann, ${account.slice(0, 8)}: ${what}`);
    const tab = await this.ready(ann);
    if (what === 'looks') return void (await ann.as(() => tab.look()));
    const asks = async (how: 'unfollow' | 'follow', of: string, shown?: object): Promise<void> => {
      if (how === 'unfollow') this.stopped.add(of);
      const went = await ann.as(() => tab.asks(how, { chainId: chain.id, account: of, ...(shown ? { shown } : {}) })).catch(() => false);
      count(`two accounts: ${how}${shown ? ' with the key' : ''} ${went ? 'taken' : 'refused'}`);
    };
    if (what === 'unfollow' || what === 'follow') return asks(what, account);
    if (what === 'over to the other') {
      await asks('unfollow', account);
      await asks('follow', account);
      await asks(
        'unfollow',
        both.find((one) => one !== account)!,
      );
      if (r.maybe(0.5)) return;
      // Nothing else comes in between: the next round decides who stays by what is left on that list.
      await this.net.blocksOn(12);
      return this.tick();
    }
    const kept = BROWSER.localStorage.getItem(`intafaced.next.${ann.user}.main-key-shown`);
    const shown = z
      .object({ key: z.string(), signature: z.string() })
      .nullable()
      .parse(JSON.parse(kept ?? 'null'));
    if (!shown) return;
    if (what === 'shows') return asks('follow', account, shown);
    await Promise.all([this.tick(), this.net.later(r.whole(0, 25)).then(() => asks('follow', account, shown))]);
  }
  private async fill(to: Address, amount: bigint): Promise<void> {
    const { clients, coin } = this.at;
    const data = encodeFunctionData({ abi: token.abi, functionName: 'mint', args: [to, amount] });
    const nonce = await clients.publicClient.getTransactionCount({ address: clients.deployer, blockTag: 'pending' });
    const fees = { gas: 200_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1n };
    const account = clients.walletClient.account;
    if (!account?.signTransaction) throw new Error('nobody mints');
    await this.net.give(await account.signTransaction({ type: 'eip1559', chainId: chain.id, to: coin, data, nonce, ...fees }));
  }

  /** From the review to what came of it. Everything that is signed meanwhile is noted under this press. `together`: with whom they press at once. */
  private async press(by: Person, tab: Tab, { order, wish, together }: Pressing): Promise<Outcome | null> {
    const call = order.do === 'finish' ? (this.calls.get(order.id) ?? null) : null;
    const press: Press = { by, order, hashes: new Set(), call, out: null };
    this.presses.push(press);
    wish?.presses.push(press);
    const has = by.has.read();
    return by.as(async () => {
      const reviewed = await tab.engine.review(order);
      await together?.();
      const turned = this.net.turned;
      const out: Outcome =
        'refused' in reviewed ? { result: 'refused', code: reviewed.refused, words: reviewed.words } : await tab.engine.send(reviewed);
      press.out = out;
      this.say(`   ${by.name} ${order.do}: ${out.result} ${'code' in out ? out.code : out.words.slice(0, 40)}`);
      count(`${order.do} ${out.result}`);
      // Nothing else that is on its way keeps somebody from a stop.
      if ((order.do === 'stop' || order.do === 'alive') && out.result === 'refused')
        expect(['next.still_sending', 'next.busy', 'protocol.protected_account_still_out'], `${by.name} ${order.do}`).not.toContain(
          out.code,
        );
      // Nothing begins with a wallet that can't send, or of which nobody knows it.
      const named = order.do === 'take' ? order.everyday : order.do === 'everyday' ? order.wallet : null;
      if (has !== 'sends' && by.has.read() === has && (order.do === 'protect' || order.do === 'inherit' || named !== null))
        expect(out.result, `${by.name} began ${order.do} with a wallet that ${has}`).toBe('refused');
      if (out.result === 'done' && this.net.turned === turned) await this.wasDone(press, out.words, turned);
      return out;
    }, press);
  }
  /** "Done" has to be in the chain at that moment, and what it says about it too. */
  private async wasDone(press: Press, words: string, turned: number): Promise<void> {
    const { already, asked: waits, anew, unseen } = this.at.app.wentIn;
    if (words === already) return;
    const receipts = await Promise.all([...press.hashes].map((hash) => this.net.reader.getTransactionReceipt({ hash }).catch(() => null)));
    if (this.net.turned !== turned) return;
    const went = receipts.filter((one) => one?.status === 'success');
    expect(went.length, `${press.by.name} was told "${words}" for ${press.order.do}`).toBe(1);
    const asked = went[0]!.logs.some((log) => log.topics[0] === ASKED);
    if (words.startsWith(unseen)) return;
    const slow = words.startsWith(waits) || words.startsWith(anew);
    // A limit can be lowered and raised at once: the first counts, the second waits.
    if (slow) expect(asked, `"${words}" for ${press.order.do}, and nothing waits`).toBe(true);
    if (!slow) expect(asked, `"${words}" for ${press.order.do}, and it only waits`).toBe(false);
  }

  // ---- what can happen now
  private async can(): Promise<(readonly [number, string, () => Promise<unknown>])[]> {
    const { r, net, ann, hal, mal } = this;
    const { now } = await net.head();
    const all: (readonly [number, string, () => Promise<unknown>])[] = [
      [2, 'a short while', () => net.pass(r.whole(5, 70))],
      [3, 'a few minutes', () => net.pass(r.whole(70, 400))],
      [0.6, 'a day', () => net.pass(r.whole(DAY / 2, 2 * DAY))],
      [0.4, 'weeks', () => net.pass(r.whole(5 * DAY, 32 * DAY))],
      [2, 'blocks are taken back', async () => this.say(`   ${await net.takeBack()} of them`)],
      [1, 'nothing gets in for a while', () => net.stand()],
      [net.stands ? 6 : 0, 'the network goes on', () => net.go()],
      [net.limbo.length > 0 ? 3 : 0, 'something arrives late', async () => this.say(`   ${await net.arrive()} of them`)],
      [2, 'our service looks for whom to warn', () => this.tick()],
      [this.open.length > 0 ? 4 : 0, 'everybody waits for their answers', async () => void (await Promise.all(this.open.splice(0)))],
    ];
    const lean = (what: typeof this.about, much = 5): number => (this.about === what ? much : 1);
    const again = this.wishes.filter((one) => !one.over && one.presses.every(({ out }) => out !== null));
    if (again.length > 0) all.push([net.stands ? 25 : 5, 'again', () => this.again(r.one(again))]);
    for (const account of this.accounts) {
      const state = await net.state(account);
      const owner = this.people.find((one) => this.commands(one, state));
      const frozen = now < state.frozenUntil;
      const waits = await net.waits(account, now);
      const pages = (by: Person): Promise<Tab> => this.ready(by);
      const as = (by: Person, order: Order) => async () => this.wish(by, await pages(by), order);
      const first = this.accounts[0] === account ? 1 : 0.4;
      const due = [
        ...waits.map((one) => one.from),
        ...(state.next !== nobody ? [state.nextFrom] : []),
        ...(state.heirFrom > 0 ? [state.heirFrom] : state.heir !== nobody && this.about === 'heir' ? [state.lastSeen + state.silence] : []),
      ].filter((one) => one > now);
      if (due.length > 0) all.push([4 * first, 'until the next thing can be done', () => net.pass(Math.min(...due) - now + r.whole(0, 3))]);
      if (some(state.owner) === null) continue;
      if (owner) {
        for (const [weight, order] of this.orders(owner, account, state))
          all.push([weight * first * (frozen ? 0.1 : 1), `${order.do}`, as(owner, order)]);
        for (const one of waits)
          all.push([first * (one.from <= now ? 5 : 0.5), 'finish', as(owner, { do: 'finish', account, id: one.id })]);
        const claimed = state.byGuardians && frozen;
        all.push([first * (claimed && !owner.holds(state.next) ? 2 : 0.3), 'stop', as(owner, { do: 'stop', account })]);
        all.push([first * (state.heirFrom > 0 ? 2 : 0.3), 'alive', as(owner, { do: 'alive', account })]);
        if (claimed && state.overrules) all.push([3, 'asks friends to stand with them', () => this.ask(owner, account, 'lost')]);
        all.push([first * 0.5, 'more money comes in', () => this.sendIn(owner, account)]);
      }
      const spends = this.people.find((one) => one.address === state.daily);
      if (spends && spends !== owner) all.push([first, 'pay', as(spends, this.payment(account, state))]);
      if (owner === ann && account === this.accounts[0]) {
        all.push([0.6 * lean('lost'), 'loses the phone', () => this.lose(ann)]);
        all.push([mal.holds(state.owner) ? 0 : 0.5 * lean('taken'), 'a thief copies the key', () => this.steal()]);
      }
      // Whose it was, and isn't any more by the keys they have, wants it back.
      const was = this.accounts[0] === account || this.twins.has(account) ? ann : null;
      if (was && state.guardians.length > 0 && !this.commands(was, state))
        all.push([4, 'asks to be brought back', () => this.ask(was, account, 'lost')]);
      if (was && state.overrule > 0 && mal.holds(state.owner)) all.push([2, 'asks against a thief', () => this.ask(was, account, 'taken')]);
      if (state.guardians.length > 0) all.push([0.6 * lean('taken'), 'a thief asks friends', () => this.fool(account)]);
      for (const { by, request } of this.links)
        if (same(request.account, account) && !same(request.newKey, state.owner))
          all.push([
            this.signers(request).size >= (request.overrules ? state.overrule : state.threshold) ? 12 : 0.3,
            'bring back',
            as(by, { do: 'bring back', account }),
          ]);
      const comes = this.people.find((one) => state.next !== nobody && this.hasKey(one, state.next));
      if (comes && state.byGuardians)
        all.push([
          now >= state.nextFrom ? 6 : 0.5,
          'take',
          async () =>
            this.wish(comes, await pages(comes), {
              do: 'take',
              as: 'new key',
              account,
              ...this.settings(comes),
              // As the page does: a wallet that can't send isn't named.
              ...(comes.has.read() === 'sends' ? {} : { everyday: null }),
            }),
        ]);
      if (comes && !state.byGuardians) all.push([4, 'accept', as(comes, { do: 'accept', account })]);
      const heir = this.people.find((one) => one.address === state.heir);
      if (heir) {
        const silent = now >= state.lastSeen + state.silence;
        all.push([
          state.heirFrom > 0 ? 0.1 : silent ? 3 * lean('heir') : 0.3,
          'inherit',
          async () => {
            await this.help(account, heir.address);
            await this.wish(heir, await pages(heir), { do: 'inherit', account });
          },
        ]);
        if (state.heirFrom > 0)
          all.push([
            now >= state.heirFrom ? 5 : 0.5,
            'take',
            async () => this.wish(heir, await pages(heir), { do: 'take', as: 'heir', account, ...this.settings(heir), everyday: null }),
          ]);
      }
      const names = [...state.guardians, state.heir].filter((one) => one !== nobody);
      if (names.length > 0) all.push([1, 'a friend keeps the account', () => this.help(account, r.one(names))]);
      all.push([0.4, 'a stranger looks at it', () => this.stranger(account)]);
    }
    if (this.links.length > 0) all.push([12, 'a friend signs', () => this.vouch(r.one(this.links))]);
    all.push([0.6, 'signs out', () => this.leaves(r.one(this.people))]);
    all.push([0.5, 'loads the page anew', async () => this.reload(r.one([ann, ann, hal, mal]))]);
    const away = this.people.filter((one) => one.session.read() === null);
    if (away.length > 0) all.push([4, 'signs in', () => this.enters(r.one(away))]);
    return all.filter(([weight]) => weight > 0);
  }
  /** The main key they have on this device, or the wallet, gives its orders. */
  private hasKey = (one: Person, key: string): boolean =>
    (one.passkeys.length > 0 && one.keys.has(key.toLowerCase())) || same(one.address, key);
  private commands = (one: Person, state: State): boolean => this.hasKey(one, state.owner);
  private payment(account: string, state: State): Order {
    const { r } = this;
    const to = r.one([...this.shops, ...(some(state.daily) ? [state.daily] : this.shops)]);
    return { do: 'pay', account, asset: 'USDT', amount: r.one(['1', '10', '25.5', '60', '120']), to };
  }
  private orders(by: Person, account: Address, state: State): (readonly [number, Order])[] {
    const { r } = this;
    const [aDay, perPayee] = [String(r.whole(0, 300)), String(r.whole(0, 200))];
    const settings = this.settings(by);
    const { guardians, need, overrule, heir, silence } = settings;
    const payment = this.payment(account, state);
    return [
      [3, payment],
      [1.5, { ...payment, slowly: true } as Order],
      [1.2, { do: 'limit', account, asset: 'USDT', aDay, perPayee }],
      [0.8, { do: 'cap', account, asset: 'USDT', payee: { address: r.one(this.shops), name: null }, aDay }],
      [0.6, { do: 'guardians', account, guardians, need, overrule }],
      [0.5, { do: 'heir', account, heir, silence }],
      [0.6, { do: 'everyday', account, wallet: r.one([by.address, by.address, null]) }],
      [0.15, { do: 'leave', account, to: r.one(this.shops) }],
      [0.2, { do: 'move key', account, to: r.one([...by.keys, this.hal.address]) }],
    ];
  }
  /** They are signed in, and mostly look before they press. */
  private async ready(by: Person): Promise<Tab> {
    if (by.session.read() === null) await this.enters(by);
    const page = this.page(by);
    if (this.r.maybe(0.7) || valueOf(page.engine.accounts) === null) await by.as(() => page.look());
    return page;
  }
  /** How somebody presses: once and waits, on two pages at once, or they are gone before the answer. */
  private async wish(by: Person, tab: Tab, order: Order): Promise<void> {
    const wish: Wish = { by, order, presses: [], over: false };
    this.wishes.push(wish);
    const how = this.r.next();
    const other = how < 0.15 ? by.tabs.find((one) => one !== tab) : undefined;
    // Both pages show it before either sends it: a second look after the first payment is a second payment.
    let ready = 0;
    let go: () => void = () => undefined;
    const both = new Promise<void>((done) => (go = done));
    const together = async () => ((ready += 1) === 2 && go(), both);
    const works = [this.press(by, tab, { order, wish, ...(other && { together }) })];
    if (other) {
      this.say('   on two pages at once');
      const looks = this.r.maybe(0.5) ? by.as(() => other.look()) : Promise.resolve();
      works.push(looks.then(() => this.press(by, other, { order, wish, together })));
    } else if (how < 0.25) {
      const after = this.r.whole(1, 60);
      this.say(`   and signs out after ${after} looks at the chain`);
      works.push(
        this.net
          .later(after)
          .then(() => this.leaves(by))
          .then(() => null),
      );
    }
    const all = Promise.all(works).then(() => this.settles(wish));
    if (how > 0.85 && this.open.length < 2) {
      // Whoever waits for it hears of a fault. Until then nobody does.
      all.catch(() => undefined);
      this.open.push(all);
    } else await all;
  }
  private settles(wish: Wish): void {
    // Two at once are two orders of the same thing, and each says what became of it.
    // Whoever hears that this very thing went out before, or still can, looks where that one is and doesn't press again.
    const heard = wish.presses.some(({ out }) => out?.result === 'refused' && out.code === 'wallet.twice');
    wish.over ||=
      heard || wish.presses.some(({ out }) => out?.result === 'done') || wish.presses.every(({ out }) => out?.result === 'refused');
  }
  /** Without an answer they look first, and only do it again while it isn't there. */
  private async again(wish: Wish): Promise<void> {
    // Whoever hears nothing tries another way in, and then the browser knows nothing of the first one any more.
    if (this.r.maybe(0.4)) await this.leaves(wish.by);
    const tab = await this.ready(wish.by);
    if (!(await wish.by.as(() => tab.look()))) return;
    await this.net.walk();
    if (this.effects(wish).length > 0) {
      wish.over = true;
      return;
    }
    if (this.r.maybe(0.15)) {
      wish.over = true;
      return;
    }
    await this.press(wish.by, this.page(wish.by), { order: wish.order, wish });
    this.settles(wish);
  }
  private effects = (wish: Wish): Fact[] =>
    this.net.facts.filter((one) => one.ok && wish.presses.some(({ hashes }) => hashes.has(one.hash)));

  // ---- the other people
  private signers = (request: Request): Set<string> =>
    new Set(
      this.vouches.all
        .filter(({ of }) => same(of.newOwner, request.newKey) && of.deadline === request.until && of.overrules === request.overrules)
        .map(({ vouch }) => vouch.signer),
    );
  private async ask(by: Person, account: Address, old: 'lost' | 'taken'): Promise<void> {
    const tab = await this.ready(by);
    await by.as(async () => {
      if (
        by.passkeys.length === 0 ||
        (old === 'taken' && this.r.maybe(0.7) && same((await this.net.state(account)).owner, [...by.keys].at(-1)))
      ) {
        const made = await tab.engine.makeKey();
        if ('refused' in made) return;
        by.keys.add(made.address.toLowerCase());
      }
      if (!(valueOf(tab.engine.accounts) ?? []).some((one) => same(one.address, account))) await tab.engine.follow(account);
      await tab.look();
      const asked = await tab.engine.ask(account, old);
      if ('refused' in asked) return this.say(`   ${by.name} can’t ask: ${asked.refused}`);
      const { now } = await this.net.head();
      expect(asked.until, 'what is asked now ran out already').toBeGreaterThan(now);
      expect(by.keys.has(asked.newKey.toLowerCase()) || same(asked.newKey, by.address), 'a key that isn’t theirs is asked for').toBe(true);
      this.links = [{ by, request: asked }, ...this.links.filter((one) => one.by !== by)].slice(0, 4);
      count(`asked ${old}`);
    });
  }
  private fool = (account: Address) => this.ask(this.mal, account, this.r.one(['lost', 'taken']));
  private async vouch({ by, request }: Link): Promise<void> {
    const { r, net } = this;
    const still = this.friends.filter((one) => !this.signers(request).has(one.address));
    const friend = r.one(still.length > 0 && r.maybe(0.85) ? still : this.friends);
    const tab = await this.ready(friend);
    await friend.as(async () => {
      const store = tab.engine.asked(request);
      await tab.look(() => store.read());
      const seen = valueOf(store);
      if (!seen) return;
      if (!net.quiet && this.open.length === 0 && !net.stands) await this.sameAsAsked(tab, request);
      // They think about it, and meanwhile something can change.
      if (r.maybe(0.2)) await this.quickly(await net.state(getAddress(request.account)), getAddress(request.account));
      const before = this.world.signed.length;
      const out = await tab.engine.vouch(seen);
      this.say(
        `   ${friend.name} for ${by.name} (${request.overrules ? 'overrules' : 'claims'}): ${out.result} ${'code' in out ? out.code : ''}`,
      );
      count(`vouch ${out.result}`);
      for (const { by: signer, what, message } of this.world.signed.slice(before)) {
        if (signer !== friend || what === 'Warn') continue;
        const stands = seen.for === 'stand with';
        expect(what, 'a friend signed something else than the page said').toBe(stands ? 'StandWithOwner' : 'Recover');
        expect(message, 'a friend signed something else than the page said').toMatchObject({
          account: getAddress(request.account),
          claim: seen.claim,
          deadline: String(request.until),
          ...(stands ? {} : { newOwner: getAddress(request.newKey), overrules: request.overrules }),
        });
      }
    });
  }
  /** Somebody else is quicker. */
  private async quickly(state: State, account: Address): Promise<void> {
    const owner = this.people.find((one) => this.commands(one, state));
    if (!owner || owner.session.read() === null) return;
    await this.press(owner, this.page(owner), { order: { do: this.r.one(['stop', 'alive'] as const), account } });
  }
  private async help(account: Address, name: string): Promise<void> {
    const friend = this.people.find((one) => one.address === name);
    if (!friend) return;
    const tab = await this.ready(friend);
    await friend.as(() => tab.engine.help(account, 'ann'));
  }
  private async stranger(account: Address): Promise<void> {
    const one = this.r.one(this.people);
    const tab = await this.ready(one);
    await one.as(() => tab.engine.follow(account));
    // They need no page of ours to ask.
    const taken = await one.as(() => tab.asks('follow', { chainId: chain.id, account })).catch(() => false);
    if (!taken) return;
    const state = await this.net.state(account);
    expect(
      isIn(state, [...this.store.shownBy(one.user), ...this.walletsOf({ userId: one.user })]),
      `${one.name} may follow what isn’t theirs`,
    ).toBe(true);
  }
  private async steal(): Promise<void> {
    this.mal.passkeys = [...this.ann.passkeys];
    for (const key of this.ann.keys) this.mal.keys.add(key);
    if (this.mal.session.read() === null) await this.enters(this.mal);
    const tab = this.page(this.mal);
    await this.mal.as(() => tab.engine.findKey());
  }
  private async lose(by: Person): Promise<void> {
    await this.leaves(by);
    by.passkeys = [];
    forget(by);
    await this.enters(by);
  }
  private async leaves(by: Person): Promise<void> {
    by.session.set(null);
    // What `live/pay/link.ts` takes out of the browser.
    forget(by);
  }
  private async enters(by: Person): Promise<void> {
    by.session.set(by.user);
    this.reload(by);
    if (by.passkeys.length > 0)
      await by.as(() => this.page(by).engine.offer.read() && by.tabs[0]!.look().then(() => by.tabs[0]!.engine.findKey()));
    this.reload(by);
  }
  private reload(by: Person): void {
    by.tabs = by.tabs.map(() => open(by, this.world));
  }
  private async sendIn(by: Person, account: Address): Promise<void> {
    const tab = await this.ready(by);
    if ((await by.as(() => tab.engine.takesIn(account))) === true) await this.fill(account, BigInt(this.r.whole(1, 500)) * USDT);
  }
  private async tick(): Promise<void> {
    // Whatever they showed by now for any of their accounts, and not only what our service noted at this one.
    const before = this.store.rows.map((row) => ({ ...row, keys: this.store.shownBy(row.userId) }));
    const looks = (one: ProtectedAccountWarnings): Promise<void> => round.run(new Map(), () => one.tick());
    // Our service starts anew now and then, and for a moment two of it run.
    const old = this.warnings;
    if (this.r.maybe(0.2)) this.warnings = this.watcher();
    await Promise.all([looks(this.warnings), ...(this.warnings !== old && this.r.maybe(0.5) ? [looks(old)] : [])]);
    for (const one of before)
      if (!this.store.rows.some((row) => row.userId === one.userId && row.account === one.account)) {
        const state = await this.net.state(one.account, (await this.net.head()).block - 3n);
        const said = this.heard.findLast((x) => x.userId === one.userId && x.account === one.account && x.warning === 'left_out');
        expect(said, 'somebody isn’t warned any more, and nobody told them').toBeDefined();
        const keys = [...one.keys, ...(said!.shown ?? []), ...this.walletsOf(one)];
        expect(isIn(state, keys), 'somebody who is in the account isn’t warned any more').toBe(false);
        count('left out');
      }
  }
  private walletsOf = ({ userId }: Pick<Followed, 'userId'>): string[] =>
    this.people.filter((one) => one.user === userId).map((one) => one.address);

  // ---- the judge
  private async judge(): Promise<void> {
    const { net } = this;
    const quiet = net.quiet;
    net.quiet = true;
    try {
      await Promise.all(this.people.flatMap((one) => [...(one.own?.again ?? [])]));
      await net.settled();
      let { block } = await net.head();
      await net.walk();
      for (const { told } of net.facts)
        for (const { name, args } of told) {
          const made = name === 'Made' ? getAddress(String(args.safe)) : null;
          if (name === 'Asked') this.calls.set(text(args.id), z.custom<Hex>().parse(args.call));
          if (made && !this.accounts.includes(made)) this.accounts.push(made);
        }
      this.whose();
      if (this.open.length > 0 || net.stands) return;
      if (!this.ann.own) ({ block } = await net.head());
      /** Looking at it can make our service hand in once more what the network lost, and then all of it is read anew. */
      const looks = async (one: Person, tab: Tab): Promise<boolean> => {
        const isRead = await one.as(() => tab.look());
        await Promise.all(one.own?.again ?? []);
        await net.settled();
        const { block: now } = await net.head();
        if (!one.own || now === block) return isRead;
        block = now;
        await net.walk();
        this.whose();
        return looks(one, tab);
      };
      for (const one of new Set([this.ann, this.r.one(this.people)])) {
        if (one.session.read() === null) continue;
        for (const tab of one.tabs) if (await looks(one, tab)) await this.isTrue(one, tab);
      }
      expect((await net.head()).block, 'the chain moved while it was judged').toBe(block);
    } finally {
      net.quiet = quiet;
    }
  }
  /** Everything in the chain is what somebody confirmed, once. What was refused never gets there. */
  private whose(): void {
    for (const fact of this.net.facts) {
      const presses = this.presses.filter(({ hashes }) => hashes.has(fact.hash));
      expect(
        presses.length,
        `nobody confirmed ${fact.name} of ${this.who(fact.from)} in block ${fact.block}: ${fact.args.join()} ${fact.hash}`,
      ).toBeGreaterThan(0);
      for (const press of presses)
        expect(fits(press, fact, this.at.coin), `${press.by.name} confirmed ${press.order.do}, and ${fact.name} went out`).toBe(true);
      if (fact.ok && this.net.turned === 0)
        expect(
          presses.some(({ out }) => out?.result !== 'refused'),
          `${fact.name} was refused as ${presses.map(({ out }) => JSON.stringify(out)).join()}, and is in`,
        ).toBe(true);
    }
    for (const wish of this.wishes) {
      // A stop and a sign of life move nothing, so a second one waits for nobody's answer.
      if (wish.presses.length < 2 || this.net.turned > 0 || wish.order.do === 'stop' || wish.order.do === 'alive') continue;
      const ins = this.effects(wish).flatMap((one) => one.told.map(({ name }) => name));
      for (const name of new Set(ins))
        expect(ins.filter((one) => one === name).length, `${wish.by.name} wanted one ${wish.order.do}, and ${name} came twice`).toBe(1);
    }
  }
  private async isTrue(one: Person, tab: Tab): Promise<void> {
    const seen = tab.seen();
    for (const { shown, as } of seen) await this.sameAsChain(one, shown, as);
    // Whoever reads nothing about warnings counts on them, for as long as that key owns the account.
    for (const { shown } of seen)
      if (shown.key === 'main' && !shown.unwarned)
        expect(
          this.store.rows.some(
            (row) => row.userId === one.user && same(row.account, shown.address) && row.keys.some((key) => same(key, shown.owner)),
          ),
          `${one.name} reads nothing about warnings, and our service doesn’t know their main key`,
        ).toBe(true);
    for (const account of this.accounts) {
      const state = await this.net.state(account);
      const his = same(state.owner, one.address) || same(state.owner, this.keyHere(one));
      if (his)
        expect(
          seen.some(({ shown, as }) => as === 'theirs' && same(shown.address, account)),
          `${one.name} doesn’t see their own account`,
        ).toBe(true);
      const may = await one.as(() => tab.engine.takesIn(account));
      const { now } = await this.net.head();
      const closed = await this.closed(account, state, now);
      const has = one.has.read();
      if (has !== 'sends')
        expect(may, `sending in with a wallet that ${has === 'closed' ? 'isn’t open' : 'only signs'}`).toMatchObject({
          refused: has === 'closed' ? 'protected.not_open' : 'protected.not_yet',
        });
      else expect(may === true, `sending in: ${JSON.stringify(may)}, and the chain says ${closed ?? 'open'}`).toBe(closed === null);
    }
  }
  /** The main key that their browser knows of. */
  private keyHere = (one: Person): string | null => {
    const has = BROWSER.localStorage.getItem(`intafaced.next.${one.user}.main-key`);
    return has === null ? null : (z.object({ address: z.string() }).nullable().parse(JSON.parse(has))?.address ?? null);
  };
  private async closed(account: Address, state: State, now: number): Promise<string | null> {
    if (some(state.owner) === null) return 'nobody has it';
    if (some(state.next) && now < state.nextFrom + 14 * DAY) return 'somebody takes it over';
    if (state.heirFrom > 0) return 'the heir asked';
    if (now < state.frozenUntil) return 'it rests';
    for (const { name, args } of await this.net.waits(account, now)) {
      if (name === 'leave' || name === 'setOwner') return `${name} waits`;
      if (name === 'paySlowly' && !same(String(args[2]), state.daily)) return 'a payment waits';
    }
    return null;
  }
  private async sameAsChain(one: Person, shown: Shown, as: 'theirs' | 'looked' | 'helps'): Promise<void> {
    const { net, at } = this;
    const account = getAddress(shown.address);
    const state = await net.state(account);
    const { now } = await net.head();
    const what = `what ${one.name} reads`;
    const waits = (await net.waits(account, now)).map(({ id, from }) => ({ id, from: from * 1000 }));
    const { first: aDay, second } = await net.most('limitOf', [account, at.coin]);
    const holds = await net.holds(account);
    const live = some(state.next) !== null && now < state.nextFrom + 14 * DAY;
    const coin = shown.coins.find((x) => x.asset === 'USDT');
    expect(
      {
        now: shown.now,
        owner: shown.owner,
        everyday: shown.everyday,
        guardians: shown.guardians.map((x) => x.address),
        need: shown.need,
        overrule: shown.overrule,
        heir: shown.heir && { who: shown.heir.who.address, from: shown.heir.from, opens: shown.heir.opens },
        restsUntil: shown.restsUntil,
        next: shown.next && { ...shown.next },
        coin: coin ? [coin.holds, coin.aDay, coin.perPayee, coin.left].map((x) => units(x ?? '-1')) : null,
        waits: shown.waiting.map(({ id, from }) => ({ id, from })).toSorted((a, b) => (a.id < b.id ? -1 : 1)),
        whole: shown.whole,
      },
      what,
    ).toEqual({
      now: now * 1000,
      owner: state.owner,
      everyday: some(state.daily),
      guardians: state.guardians,
      need: state.threshold,
      overrule: state.overrule,
      heir: some(state.heir)
        ? { who: state.heir, from: (state.lastSeen + state.silence) * 1000, opens: state.heirFrom === 0 ? null : state.heirFrom * 1000 }
        : null,
      restsUntil: now < state.frozenUntil ? state.frozenUntil * 1000 : null,
      next: live
        ? {
            key: state.next,
            by: state.byGuardians ? 'guardians' : 'main key',
            from: state.nextFrom * 1000,
            until: (state.nextFrom + 14 * DAY) * 1000,
            overrules: state.overrules,
            yours: shown.next?.yours,
          }
        : null,
      coin: coin ? [holds, aDay, second, await net.left(account, now)] : null,
      waits: waits.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
      whole: true,
    });
    if (!coin) expect(holds + aDay, `${what}: the coin is missing`).toBe(0n);
    // Somebody else's key is never called theirs, and the one on this device always.
    if (live && shown.next?.yours) expect(one.holds(state.next), `${what}: a key of somebody else is called theirs`).toBe(true);
    if (live && same(this.keyHere(one), state.next))
      expect(shown.next?.yours, `${what}: their own key is called somebody else’s`).toBe(true);
    // Owned by a key of theirs, or on its way to the one that they asked its friends for. A wallet for every day is its owner's to name.
    const named = [state.owner, state.next].some((key) => one.holds(key));
    if (as === 'theirs') expect(named, `${what}: somebody else’s account is among theirs`).toBe(true);
    if (as === 'helps')
      expect(
        [...state.guardians, state.heir].some((key) => same(key, one.address)) ||
          this.store.rows.some((row) => row.userId === one.user && row.account === account),
        `${what}: it names them or is on their list`,
      ).toBe(true);
    const said = at.app.protectedWords(shown, (much) => `$${much}`);
    if (said.endsWith('is protected')) expect(holds > 0n && state.guardians.length > 0, `"${said}"`).toBe(true);
    expect(said === 'Nothing is protected yet', `"${said}" about ${holds}`).toBe(holds < 10_000n);
    expect(at.app.closedWords(shown) === null, `"${at.app.closedWords(shown)}"`).toBe((await this.closed(account, state, now)) === null);
    await this.sameHistory(shown, account);
  }
  /** What happened, when and in which transaction. */
  private async sameHistory(shown: Shown, account: Address): Promise<void> {
    const facts = this.net.of(account);
    const known = new Map(facts.map((one) => [one.hash, one.time * 1000]));
    for (const { tx, at } of shown.happened) expect(at, `when ${tx} happened`).toBe(known.get(tx as Hex));
    expect(new Set(shown.happened.map(({ tx }) => tx)).size, 'something that happened is missing').toBe(facts.length);
  }
  private async sameAsAsked(tab: Tab, request: Request): Promise<void> {
    const { net } = this;
    net.quiet = true;
    try {
      const store = tab.engine.asked(request);
      if (!(await tab.look(() => store.read()))) return;
      const seen: Asked | null = valueOf(store);
      if (!seen) return;
      const { now } = await net.head();
      const state = await net.state(getAddress(request.account));
      const over = now >= request.until;
      // What they ask for was handed in, or that key has the account and no claim of friends stands. That stays so after its time as well.
      const claimed = state.byGuardians && state.next !== nobody && now < state.nextFrom + 14 * DAY;
      const settled = same(state.owner, request.newKey)
        ? !claimed
        : claimed && same(state.next, request.newKey) && (state.overrules || !request.overrules);
      expect(seen.over === 'settled', 'whether what a request asks for is done').toBe(settled);
      expect(seen.over === 'too late', 'whether a request is over').toBe(over && !settled);
      if (!over && seen.over === null) {
        expect([seen.owner, seen.claim]).toEqual([state.owner, String(state.claims)]);
        expect(seen.for).toBe(same(state.owner, request.newKey) ? 'stand with' : 'bring back');
        expect(seen.signed.every((one) => state.guardians.some((x) => same(x, one.address)))).toBe(true);
      }
    } finally {
      net.quiet = false;
    }
  }
  /** Whoever was warned was in it, of something that is in the chain. And whoever follows it missed nothing. */
  private async end(): Promise<void> {
    const { net } = this;
    net.quiet = true;
    await net.blocksOn(5);
    await this.warnings.tick().catch(async (err: unknown) => {
      // This chain can lose how a block was that it was turned back to. Then the service's next round asks for a newer one. Any other error is a fault.
      if (!String(err).includes('BlockOutOfRangeError')) throw err;
      await net.blocksOn(10);
      await this.warnings.tick();
    });
    await this.judge();
    const { block } = await net.head();
    const all = net.facts.flatMap((fact) => fact.told.map((told) => ({ fact, told })));
    for (const { warningKey, userId, account, warning } of this.heard) {
      const person = this.people.find((one) => one.user === userId)!;
      const found = all.find(({ told }) => warningKey.includes(told.key));
      if (warning === 'left_out' || warning === 'silence') continue;
      if (warning === 'own_account') {
        const [, key] = /:own:(0x[0-9a-f]{40}):/.exec(warningKey) ?? [];
        expect(person.holds(key ?? null), `${person.name} is told that somebody else’s account is theirs`).toBe(true);
        count('told that it counts as theirs');
        continue;
      }
      if (warning === 'unfollowed') {
        expect(
          person === this.ann && this.stopped.has(account),
          `${person.name} hears no more of an account, and never asked for that`,
        ).toBe(true);
        continue;
      }
      expect(found, `${person.name} was warned of ${warning}, and it isn’t in the chain`).toBeDefined();
      const states = await Promise.all([
        net.state(getAddress(account), found!.fact.block),
        net.state(getAddress(account), found!.fact.block - 1n),
      ]);
      expect(
        states.some((state) => isIn(state, [person.address, ...person.keys])),
        `${person.name} was told of somebody else’s account`,
      ).toBe(true);
    }
    for (const row of this.store.rows) {
      const since = this.store.began.get(`${row.userId}:${row.account}`) ?? block;
      for (const { fact, told } of all) {
        if (told.args.safe !== row.account || fact.block <= since || fact.block > block - 3n) continue;
        if (!warningOf(told)) continue;
        const before = await net.state(getAddress(row.account), fact.block - 1n);
        // A recovery names the everyday wallet again or leaves it out. Only another one is news, and that there is none the word about the new key says.
        if (told.name === 'DailySet') {
          const earlier = all.findLast(
              (one, i) =>
                i < all.findIndex((x) => x.told === told) &&
                one.fact.block === fact.block &&
                one.told.name === 'DailySet' &&
                one.told.args.safe === told.args.safe,
            ),
            was = text(earlier ? earlier.told.args.daily : before.daily),
            now = text(told.args.daily),
            isNone = now === zeroAddress && fact.told.some((one) => one.name === 'OwnerChanged');
          if (was === now || isNone) {
            expect(
              this.heard.some((one) => one.warningKey.includes(told.key)),
              `told of another everyday wallet in block ${fact.block}, and it is the same one`,
            ).toBe(false);
            continue;
          }
        }
        if (isIn(before, [...this.store.shownBy(row.userId, fact.block), ...this.walletsOf(row)]))
          expect(
            this.heard.some((one) => one.userId === row.userId && one.warningKey.includes(told.key)),
            `${this.who(this.walletsOf(row)[0] ?? null)} never heard of ${told.name} in block ${fact.block}, followed since ${since} and told up to ${row.seenBlock}. Heard: ${this.heard
              .filter((one) => one.userId === row.userId)
              .map((one) => `${one.warning} ${one.warningKey.split(':')[3]}`)
              .join()}`,
          ).toBe(true);
      }
    }
  }
}

const ASKED = encodeEventTopics({ abi, eventName: 'Asked' })[0];
const call = z.object({ perDay: z.bigint(), perPayee: z.bigint() });
const text = (one: unknown): string => String(one).toLowerCase();
const listed = (all: readonly { address: string }[]): string =>
  all
    .map((one) => text(one.address))
    .toSorted()
    .join();
/** Whether this is what they confirmed: this account, this amount, this address and nothing else. */
function fits({ order, call: waited }: Press, { name, args, data }: Fact, coin: Address): boolean {
  if (order.do === 'protect' || order.do === 'take') {
    const start = z
      .object({ daily: z.string(), heir: z.string(), guardians: z.array(z.string()) })
      .parse(args[order.do === 'take' ? 1 : 0]);
    return (
      name === (order.do === 'take' ? 'take' : 'make') &&
      (order.do === 'protect' || same(text(args[0]), order.account)) &&
      text(start.daily) === text(order.everyday ?? nobody) &&
      text(start.heir) === text(order.heir?.address ?? nobody) &&
      start.guardians.map(text).join() === listed(order.guardians)
    );
  }
  if (!same(text(args[0]), order.account)) return false;
  switch (order.do) {
    case 'pay':
      return (
        name === (order.slowly ? 'paySlowly' : 'pay') &&
        same(text(args[1]), coin) &&
        same(text(args[2]), order.to) &&
        args[3] === units(order.amount)
      );
    case 'limit': {
      const { perDay, perPayee } = call.parse(args[2]);
      return name === 'setLimit' && same(text(args[1]), coin) && perDay === units(order.aDay) && perPayee === units(order.perPayee);
    }
    case 'cap':
      return name === 'setCap' && same(text(args[2]), order.payee.address) && args[3] === units(order.aDay);
    case 'guardians':
      return name === 'setGuardians' && text(args[1]) === listed(order.guardians) && args[2] === order.need;
    case 'heir':
      return name === 'setHeir' && text(args[1]) === text(order.heir?.address ?? nobody);
    case 'everyday':
      return name === 'setDaily' && text(args[1]) === text(order.wallet ?? nobody);
    case 'finish':
      return data === waited;
    case 'move key':
    case 'leave':
      return name === (order.do === 'leave' ? 'leave' : 'setOwner') && same(text(args[1]), order.to);
    default:
      return name === { stop: 'stop', alive: 'alive', 'bring back': 'recover', accept: 'accept', inherit: 'inherit' }[order.do];
  }
}
/** With when each of them began to follow, which only the test wants to know. */
class Followers extends MemoryFollowStore {
  readonly began = new Map<string, bigint>();
  /** Every key that somebody showed while they followed anything, and up to which block nobody can have read with it. The judge's own list. */
  private readonly shown: { readonly userId: string; readonly key: string; readonly block: bigint }[] = [];
  shownBy = (userId: string, before?: bigint): string[] =>
    this.shown.filter((one) => one.userId === userId && (before === undefined || one.block + 3n < before)).map(({ key }) => key);
  override async of(userId: string): Promise<Followed[]> {
    const all = await super.of(userId);
    round.getStore()?.set(userId, this.shownBy(userId));
    return all;
  }
  override async remove(row: Parameters<MemoryFollowStore['remove']>[0]): Promise<void> {
    await super.remove(row);
    // What stands with none of the accounts they still follow is shown no more.
    const kept = this.rows.filter((one) => one.userId === row.userId).flatMap((one) => one.keys);
    for (let i = this.shown.length - 1; i >= 0; i -= 1) {
      const { userId, key } = this.shown[i]!;
      if (userId === row.userId && !kept.some((one) => one === key)) this.shown.splice(i, 1);
    }
  }
  override async add(row: Parameters<MemoryFollowStore['add']>[0], most: number): Promise<boolean> {
    const before = this.rows.length;
    const added = await super.add(row, most);
    if (added && row.key && !this.shown.some((one) => one.userId === row.userId && one.key === row.key))
      this.shown.push({ userId: row.userId, key: row.key, block: row.seenBlock });
    if (this.rows.length > before) this.began.set(`${row.userId}:${row.account}`, row.seenBlock);
    return added;
  }
}

const SERVICE_NODE = `${rpcUrl.replace(/\/$/, '')}/?service`;
const realFetch = globalThis.fetch;
const tester = () => createTestClient({ mode: 'anvil', chain, transport: http(rpcUrl, { fetchFn: realFetch }) });

describe.skipIf(!reachable)('random stories of protected money', () => {
  let at: Omit<ConstructorParameters<typeof Story>[1], 'everyday'>;
  // The other tests share this chain, and it goes back to where it was.
  const realNow = Date.now;
  let before: Hex;
  let each: Hex;
  beforeAll(async () => {
    before = await tester().snapshot();
    for (const [name, value] of Object.entries(BROWSER)) vi.stubGlobal(name, value);
    Date.now = () => realNow() + clock.aheadMs;
    vi.stubGlobal('window', globalThis);
    const app = await appCode();
    const clients = await devSuiteClients(import.meta.url, rpcUrl);
    for (const { address, code } of [parts.factory, parts.singleton, parts.fallbackHandler])
      await tester().setCode({ address, bytecode: code });
    const deploy = async (artifact: { abi: typeof abi; bytecode: Hex }, args: readonly unknown[]) => {
      const account = clients.walletClient.account;
      if (!account) throw new Error('nobody deploys');
      const hash = await clients.walletClient.deployContract({ ...artifact, args, account, chain });
      return getAddress(String((await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress));
    };
    const { factory, singleton, fallbackHandler } = parts;
    const keeper = await deploy({ abi, bytecode }, [factory.address, singleton.address, fallbackHandler.address, WAITS]);
    at = { keeper, coin: await deploy(token, ['Test dollars', 'USDT', 6]), clients, app };
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllGlobals();
    Date.now = realNow;
    await tester().setAutomine(true);
    await tester().revert({ id: before });
    const all = [...seenIn.told].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([what, n]) => `${n} ${what}`);
    if (process.env.STORY) appendFileSync(process.env.STORY, `${all.join('\n')}\n`);
  });
  // The chain forgets its blocks and not what still waits, and that isn't the next story's: with the same seed even the keys are the same.
  const nothingWaits = () => tester().request<{ Parameters?: undefined; ReturnType: null }>({ method: 'anvil_dropAllTransactions' });
  beforeEach(async () => {
    await nothingWaits();
    each = await tester().snapshot();
    forgetAll();
    Object.assign(clock, { aheadMs: 0, runs: false });
  });
  afterEach(async () => {
    await tester().setAutomine(true);
    await tester().revert({ id: each });
    await nothingWaits();
  });

  // Catches: a judge that calls a payment wrong because its key only became the right one earlier in the same block, and one that lets any key pass there.
  it.each([
    ['takes a payment by the key that was named right before it', false],
    ['refuses the same payment by any other key', true],
  ])('the judge goes through a block one by one, and %s', async (_, planted) => {
    const { keeper, coin } = at;
    const [owner, daily, stranger] = [1, 2, 3].map((n) => privateKeyToAccount(toHex(0x5afe00 + n, { size: 32 })));
    if (!owner || !daily || !stranger) throw new Error('nobody is there');
    // The chain itself refuses such a payment. So the plant is in what the judge reads: somebody else sent it.
    const pays = toFunctionSelector('pay(address,address,address,uint256)');
    const lies = async (...asked: Parameters<typeof fetch>): Promise<Response> => {
      const said = await (await realFetch(...asked)).text();
      return new Response(
        said.replace(/\{[^{}]*\}/g, (tx) =>
          tx.includes(`"input":"${pays}`) ? tx.replace(/"from":"0x\w+"/, `"from":"${stranger.address}"`) : tx,
        ),
      );
    };
    globalThis.fetch = planted ? lies : realFetch;
    const net = new StoryNet({ url: rpcUrl, chainId: chain.id, keeper, coin, r: numbers(1), trouble: 0 });
    globalThis.fetch = realFetch;
    const send = async (
      by: typeof owner,
      to: Address,
      { code, nonce, tip, gas = 2_000_000n }: { code: Hex; nonce: number; tip: bigint; gas?: bigint },
    ) => {
      const fees = { gas, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: tip };
      expect(await net.give(await by.signTransaction({ type: 'eip1559', chainId: chain.id, to, data: code, nonce, ...fees }))).toBeNull();
    };
    const call = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args });
    for (const { address } of [owner, daily]) await tester().setBalance({ address, value: parseEther('1') });

    const limit = { perDay: 500n * USDT, perPayee: 500n * USDT };
    const rest = { heir: nobody, silence: 0, guardians: [], threshold: 0, overrule: 0, tokens: [coin], limits: [limit] };
    await send(owner, keeper, { code: call('make', [{ daily: nobody, ...rest }, 1n]), nonce: 0, tip: 1n });
    await net.settled();
    await net.walk();
    const safe = getAddress(String(net.facts.flatMap(({ told }) => told).find(({ name }) => name === 'Made')?.args.safe));
    const mint = encodeFunctionData({ abi: token.abi, functionName: 'mint', args: [safe, 1000n * USDT] });
    await send(owner, coin, { code: mint, nonce: 1, tip: 1n });
    await net.settled();

    await net.stand();
    await send(owner, keeper, { code: call('setDaily', [safe, daily.address]), nonce: 2, tip: 2n });
    await send(daily, keeper, { code: call('pay', [safe, coin, daily.address, 100n * USDT]), nonce: 0, tip: 1n });
    await net.go();
    await net.settled();
    if (planted) return void (await expect(net.walk()).rejects.toThrow('this key couldn’t pay then'));
    await net.walk();
    const [named, paid] = net.facts.slice(-2);
    expect([named?.name, named?.ok, paid?.name, paid?.ok]).toEqual(['setDaily', true, 'pay', true]);
    expect(paid?.block, 'both are in one block').toBe(named?.block);

    // What waited counts by the time of its block, money that comes in there counts too, and what ran out of gas changed nothing.
    const slowly = call('paySlowly', [safe, coin, daily.address, 1500n * USDT]);
    const raise = call('setLimit', [safe, coin, { perDay: 900n * USDT, perPayee: 900n * USDT }]);
    await send(owner, keeper, { code: slowly, nonce: 3, tip: 1n });
    await send(owner, keeper, { code: raise, nonce: 4, tip: 1n });
    await net.settled();
    await net.pass(Number(WAITS.slow) + 1);
    await net.stand();
    await send(owner, coin, { code: mint, nonce: 5, tip: 9n });
    await send(owner, keeper, { code: call('setDaily', [safe, nobody]), nonce: 6, tip: 9n, gas: 32_000n });
    await send(owner, keeper, { code: raise, nonce: 7, tip: 9n });
    await send(owner, keeper, { code: slowly, nonce: 8, tip: 9n });
    await send(daily, keeper, { code: call('pay', [safe, coin, daily.address, 200n * USDT]), nonce: 1, tip: 1n });
    await net.go();
    await net.settled();
    await net.walk();
    const last = net.facts.slice(-4);
    expect(last.map(({ name, ok }) => [name, ok])).toEqual([
      ['setDaily', false],
      ['setLimit', true],
      ['paySlowly', true],
      ['pay', true],
    ]);
    expect(new Set(last.map(({ block }) => block)).size, 'all are in one block').toBe(1);
  });

  // Catches: the faults that sit between two right things, such as a lost answer, a second press and a claim that came in the meantime.
  it.each(SEEDS)(
    'seed %i: only what somebody confirmed goes out, once, and every word about it is true',
    async (seed) => {
      const story = new Story(
        numbers(seed),
        { ...at, everyday: everydayOf('brought') },
        seed % 4 === 0 || seed % 8 === 1 ? numbers(seed + 1) : null,
        seed % 4 === 1 ? numbers(seed + 2) : null,
      );
      try {
        await story.run();
        if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      }
    },
    120_000,
  );

  // Catches: an account that leaves protection while payments are stopped, and one that pays somebody else afterwards at the word of a wallet that we made.
  it.each(HOME)(
    'seed %i: what leaves protection comes home, and nowhere else',
    async (seed) => {
      const story = new Story(numbers(seed), { ...at, everyday: ownOf(seed) });
      try {
        await story.runHome();
        if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      }
    },
    120_000,
  );

  // Catches: a payment that goes out a second time under another number while the first can still come back, and a stop that waits behind what hangs.
  it.each(BEHIND)(
    'seed %i: what the network forgets or holds up goes once, and a stop waits for nothing',
    async (seed) => {
      const story = new Story(numbers(seed), { ...at, everyday: ownOf(seed) });
      try {
        await story.runForgotten();
        if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      }
    },
    120_000,
  );

  // Catches: a lower limit that never goes in once a payment got lost right before the freeze, and a stop that waits behind one (1 January 2027).
  it.each(['limit', 'stop'] as const)(
    'a payment got lost right before the freeze, and the %s goes in',
    async (order) => {
      const story = new Story(numbers(5), { ...at, everyday: 'test' });
      await story.runLost(order).catch((err: unknown) => {
        throw new Error(`${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      });
    },
    120_000,
  );

  // Catches: a wallet of ours that signs for a frozen account, an answer that is kept, an old ticket, and a stop that can't get in because its key is empty.
  it.each(FROZEN)(
    'seed %i: a frozen account gives nothing away, and what protects it still goes in',
    async (seed) => {
      const story = new Story(numbers(seed), { ...at, everyday: ownOf(seed) });
      try {
        await story.runFrozen();
        if (process.env.STORY) appendFileSync(process.env.STORY, `${story.log.join('\n')}\n`);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}\n${story.log.join('\n')}`, { cause: err });
      }
    },
    120_000,
  );
});
