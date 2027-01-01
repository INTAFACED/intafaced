/**
 * Stories that nobody wrote down: a node that forgets, lags, lies or says nothing, a service that loses answers or gets a request late, a provider that signs
 * something else, tabs, another device, a page that is loaded anew, somebody else who signs in, fees that rise, replaced blocks, all at once, in any order and
 * during every wait. Whatever happens: one press is never two transactions, what goes out is what was confirmed, nothing is done under somebody else's
 * sign-in, what the person hears is true, and nobody is locked out for good. The same press comes again from any tab and device, a tab can be late to notice
 * who is signed in, and one story in four is played by the wallet of the testers. `owner-stories.testkit.ts` judges that from the outside.
 *   SEED=7 STORIES=5000 vitest run owner-stories
 *   WALLET=testers (or real) tells them all with that wallet.
 * A story that fails is told again with everything left out that it doesn't need.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import { callOf, judge, number, PEOPLE, PRACTICE, REAL_MONEY, since, STRANGER, testersProvider, world } from './owner-stories.testkit';
import type { Device, Fault, Kind, Name, Page, Press, Run } from './owner-stories.testkit';
import { CHAIN, hex } from './owner-transaction.testkit';
import type { Door } from './owner-transaction.testkit';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, NodeRead } from './provider-client';

type Module = Pick<typeof import('./owner-transaction'), 'sendAsOwner' | 'nextNumber' | 'whatBecame'> &
  Pick<typeof import('./leaving'), 'walletOf'> &
  Pick<typeof import('./provider-client'), 'ownerProviderClient' | 'embeddedWalletClient'> & {
    readonly testers: typeof import('./test-provider-client');
  };
interface Tab extends Page {
  it: Module;
}
/** In which page something happens, however many are at something. */
const turn = new AsyncLocalStorage<Tab>();
/** The sender is loaded when somebody presses, and by then other pages were made. So each press comes here first, and gets the one of its own page. */
const senders = new WeakMap<WalletDoor, () => Tab>();
vi.mock('./owner-transaction', () => ({
  async sendAsOwner(...asked: Parameters<Module['sendAsOwner']>) {
    const [{ door }] = asked;
    const page = senders.get(door)!();
    return turn.run(page, () => page.it.sendAsOwner(...asked));
  },
  // The stories ask these of the page itself.
  nextNumber: undefined,
  whatBecame: undefined,
}));
/** What a page of the testers' wallet asks for next. That client is loaded late too, and gets its provider and its passkey here. */
interface Asks {
  readonly page: Tab;
  readonly deps: Pick<
    Required<NonNullable<Parameters<Module['testers']['testProviderClient']>[0]>>,
    'post' | 'assert' | 'wait' | 'now' | 'loadViem'
  >;
  readonly isMissing: boolean;
  readonly arrived: () => void;
}
let asks: Asks | null = null;
vi.mock('./test-provider-client', () => ({
  get testProviderClient() {
    const now = asks;
    if (!now) return undefined;
    now.arrived();
    if (now.isMissing) throw new Error('this part didn’t load');
    return (deps: object) => now.page.it.testers.testProviderClient({ ...deps, ...now.deps });
  },
}));
const freshPage = async (): Promise<Module> => {
  vi.resetModules();
  const { sendAsOwner, nextNumber, whatBecame } = await vi.importActual<typeof import('./owner-transaction')>('./owner-transaction');
  const { walletOf } = await import('./leaving');
  const { ownerProviderClient, embeddedWalletClient } = await import('./provider-client');
  const testers = await vi.importActual<typeof import('./test-provider-client')>('./test-provider-client');
  // What signs is loaded once in a page, so it has to be there before the next page is made.
  await ownerProviderClient().signMessage('', '');
  return { sendAsOwner, nextNumber, whatBecame, walletOf, ownerProviderClient, embeddedWalletClient, testers };
};

/** The highest number stands for "nothing happens", and what is last in a list for the plainest of it. */
const PLAIN = 0.999_999;
interface Dice {
  readonly rolled: number[];
  readonly chance: (p: number) => boolean;
  readonly of: <T>(all: readonly T[]) => T;
  /** Nothing more happens in it. */
  readonly isOver: () => boolean;
}
const diceOf = (next: () => number, isOver = () => false): Dice => {
  const rolled: number[] = [];
  const roll = () => {
    const one = next();
    rolled.push(one);
    return one;
  };
  return { rolled, isOver, chance: (p) => roll() < p, of: (all) => all[Math.floor(roll() * all.length)]! };
};
/** The same numbers for the same seed, on every machine. */
const seeded = (seed: number): Dice => {
  let a = seed >>> 0;
  return diceOf(() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
};
const replayed = (numbers: readonly number[]): Dice => {
  let n = 0;
  return diceOf(
    () => numbers[n++] ?? PLAIN,
    () => n >= numbers.length,
  );
};

/** What really runs beside the story, so that the story can stand still until it is done. */
let busy = 0;
const tracked = async <T>(work: Promise<T>): Promise<T> => {
  busy += 1;
  try {
    return await work;
  } finally {
    busy -= 1;
  }
};
/** Something loads until what comes back is called. */
const loading = (): (() => void) => {
  let isLoading = true;
  busy += 1;
  return () => {
    if (isLoading) busy -= 1;
    isLoading = false;
  };
};
const quiet = async (): Promise<void> => {
  do await new Promise<void>((resolve) => setImmediate(resolve));
  while (busy > 0);
};
const VIEM = {
  ...viem,
  recoverTransactionAddress: (asked: Parameters<typeof viem.recoverTransactionAddress>[0]) =>
    tracked(viem.recoverTransactionAddress(asked)),
  recoverMessageAddress: (asked: Parameters<typeof viem.recoverMessageAddress>[0]) => tracked(viem.recoverMessageAddress(asked)),
};

/** The browser's locks as the tabs of one device share them. */
const locks = {
  async request(name: string, _how: object, work: (lock: object | null) => Promise<unknown>) {
    const page = turn.getStore();
    const held = page?.device.locks;
    if (!page || held?.has(name)) return work(null);
    held?.set(name, page);
    try {
      return await work({ name });
    } finally {
      if (held?.get(name) === page) held.delete(name);
    }
  },
};
/** The same signature is made once for all stories. Which ones were made in this story is what its provider can mix up. */
const signatures = new Map<string, Promise<viem.Hex>>();
let madeNow = new Set<string>();
const signedBy = (account: (typeof PEOPLE)[Name]['account'], unsigned: viem.TransactionSerializable): Promise<viem.Hex> => {
  const key = `${account.address}:${viem.serializeTransaction(unsigned)}`;
  madeNow.add(key);
  const made = signatures.get(key) ?? account.signTransaction(unsigned);
  signatures.set(key, made);
  return made;
};

/** What somebody waits for, and where they can leave in the middle. */
const MOMENTS = [
  'a look at it',
  'what is out',
  'the network',
  'the passkey',
  'the count',
  'the provider',
  'between two tries',
  'on its way in',
  'who is signed in',
] as const;
type Wait = (typeof MOMENTS)[number];
const TO = [
  '0x5555555555555555555555555555555555555555',
  '0x4444444444444444444444444444444444444444',
  '0x3333333333333333333333333333333333333333',
];
const ACTS = 22;
const wallets = process.env['WALLET'];
const WAITS = 6 * 60_000;
const MOST_TURNS = 4_000;
interface Told {
  readonly log: string[];
  readonly faults: readonly Fault[];
  readonly rolled: readonly number[];
}

/** One that is always told: how it begins, and with whose wallet. Little else happens in it. */
interface Always {
  readonly opening: string;
  readonly wallet: 'real' | 'testers';
}
/** `until`: it is over as soon as that went wrong, and without its `end` when that isn't about how it ends. */
async function story(d: Dice, modules: Module[], until?: Kind, end = true, always?: Always): Promise<Told> {
  const log: string[] = [];
  madeNow = new Set();
  let clock = Date.UTC(2026, 11, 31);
  const now = () => clock;
  const net = world(now);
  /** The wallets of the testers have a provider of their own, whose signatures cost nothing. Half of them ask for no passkey. */
  const wallet = always?.wallet ?? wallets;
  const isTest = d.chance(0.25) ? wallet !== 'real' : wallet === 'testers';
  const asksPasskey = isTest && d.chance(0.5);
  const testers = testersProvider(now);
  const rules = judge(net, now, log, isTest);
  const desk: Device = { name: 'desk', who: null, prompts: [], locks: new Map() };
  const phone: Device = { name: 'phone', who: null, prompts: [], locks: new Map() };
  const tab = (name: string, device: Device, it: Module): Tab => ({ name, device, it, who: null, visit: 0, since: since() });
  const tabs = [tab('phone', phone, modules[0]!), tab('second tab', desk, modules[1]!), tab('tab', desk, modules[2]!)];
  const presses: Press[] = [];
  const runs = new Set<{ readonly page: Tab; readonly press: Press | null; readonly isLook?: true }>();
  let waiting: { readonly page: Tab; readonly at: Wait; readonly go: () => void; readonly lands?: () => unknown }[] = [];
  /** Waits until the story lets it go on. A page that was loaded anew in the meantime never does. `lands`: what left it gets there all the same. */
  const pause = (page: Tab, at: Wait, lands?: () => unknown) =>
    new Promise<void>((go) => void waiting.push({ page, at, go, ...(lands ? { lands } : {}) }));
  let calm = false;
  /** The next passkey says no. */
  let isAgainst = false;
  const saysNo = (): boolean => {
    const is = isAgainst || (!calm && d.chance(0.06));
    isAgainst = false;
    return is;
  };
  /** A part of the app that a page loads late doesn't come. */
  let isMissing = false;
  const once = <T>(work: () => Promise<T>): (() => Promise<T>) => {
    let done: Promise<T> | undefined;
    return () => (done ??= tracked(work()));
  };

  /** What a node says instead of an answer, or in place of a sensible one. */
  const odd = new Map<string, unknown>();
  /** What was in a block long ago isn't found at the first look, and the next one gets this. */
  let misses: { readonly later: 'it is there' | false | undefined; readonly looks: Map<string, number> } | null = null;
  const missed = (method: string, hash: unknown): { readonly said: unknown } | null => {
    if (!misses || !/ByHash$|Receipt$/.test(method)) return null;
    const look = (misses.looks.get(`${method}:${hash}`) ?? 0) + 1;
    misses.looks.set(`${method}:${hash}`, look);
    if (look === 1) return { said: null };
    return look === 2 && misses.later !== 'it is there' ? { said: misses.later } : null;
  };
  let provider: 'odd' | 'away' | 'honest' = 'honest';
  let turnsAway: ClientFailure | null = null;
  const chains = () => net.all.map((one) => one.chain);
  const services = () => net.all.map((one) => one.ours);
  const nodes = (change: (at: ReturnType<typeof chains>[number]['at']) => void) => chains().forEach(({ at }) => change(at));
  const serves = (change: (service: ReturnType<typeof services>[number]['service']) => void) =>
    services().forEach(({ service }) => change(service));
  /** What had left a page that is gone. */
  const late: (() => unknown)[] = [];
  /** What was on its way for longer than anybody waited gets there now. */
  const arrives = () => {
    services().forEach((ours) => ours.arrives());
    for (const one of late.splice(0)) one();
  };
  /** Whoever goes elsewhere or signs in again mostly takes longer for it than a request that has left. Mostly, and not always. */
  const mayLand = (of?: (page: Tab) => boolean) => {
    if (d.chance(0.5)) lands(of);
  };
  const lands = (of: (page: Tab) => boolean = () => true) => {
    for (const one of waiting) if (of(one.page)) one.lands?.();
    arrives();
  };
  const mends: Record<string, () => void> = {
    'the missing part is there': () => (isMissing = false),
    'the wallet is filled': () => nodes((at) => (at.has = 10n ** 18n)),
    'there is a signature again': () => serves((service) => (service.may = null)),
    'the provider is honest': () => (provider = 'honest'),
    'the node answers again': () => (odd.clear(), nodes((at) => ((at.dead = false), (at.lies = undefined), (at.odd = null)))),
    'the node catches up': () => nodes((at) => (at.behind = false)),
    'the service takes': () => (
      (turnsAway = null),
      serves((service) => ((service.does = 'takes'), (service.away = false), (service.twice = false)))
    ),
    'a block': () => chains().forEach((chain) => chain.mine()),
  };
  const breaks: Record<string, () => void> = {
    ...mends,
    'three blocks': () => chains().forEach((chain) => (chain.mine(), chain.mine(), chain.mine())),
    'the last block is replaced': () => chains().forEach((chain) => chain.undo()),
    // Another node kept one that a dearer one had taken the place of, and its block wins.
    'the last block is replaced by one with an older one of its number': () => chains().forEach((chain) => chain.turns()),
    'the node forgets all that waits': () => chains().forEach((chain) => chain.forget()),
    'the node falls behind': () => nodes((at) => (at.behind = true)),
    'the node says nothing': () => nodes((at) => (at.dead = true)),
    'the node lies': () => {
      const other = `0x${'ab'.repeat(32)}`;
      const lie = d.of([
        false,
        true,
        '0x0',
        {},
        [],
        { hash: other, transactionHash: other, status: '0x1' },
        { hash: other, transactionHash: other },
        // The right one, and something about it is wrong or left out.
        ...[{ blockHash: other }, { blockHash: null }, { blockNumber: null }, { from: STRANGER.address }, { nonce: '0x63' }].map(
          (part) => (said: object | null) => said && { ...said, ...part },
        ),
      ]);
      nodes((at) => (at.lies = lie));
    },
    'the node answers oddly': () => {
      const [method, answer] = d.of<[string, unknown]>([
        ['eth_estimateGas', '0x'],
        ['eth_estimateGas', null],
        ['eth_estimateGas', hex(10n ** 13n)],
        ['eth_estimateGas', '0x0'],
        ['eth_gasPrice', 'a lot'],
        ['eth_gasPrice', hex(10n ** 14n)],
        ['eth_maxPriorityFeePerGas', hex(10n ** 14n)],
        ['eth_maxPriorityFeePerGas', null],
        ['eth_getBalance', {}],
        ['eth_getTransactionCount', []],
        ['eth_getTransactionCount', '0x'],
        ['eth_blockNumber', null],
      ]);
      odd.set(method, answer);
    },
    'the node turns it away in words that nobody knows': () => {
      const how = d.of(['for now', 'for good'] as const);
      nodes((at) => (at.odd = how));
    },
    'it gets dearer': () => {
      const times = d.of([3_000n * 10n, 40n, 15n, 11n]);
      nodes((at) => (at.price = (at.price * times) / 10n));
    },
    'it gets cheaper': () => nodes((at) => (at.price = 10n ** 9n)),
    'the service loses answers': () => serves((service) => (service.does = 'dies after')),
    'the service loses requests': () => serves((service) => (service.does = 'dies before')),
    'the service gets it late': () => serves((service) => (service.does = 'is late')),
    'each request comes a second time later on': () => serves((service) => (service.twice = true)),
    'the service refuses': () => serves((service) => (service.does = 'refuses')),
    'the service turns it away': () => (turnsAway = 'busy'),
    'the service is away': () => serves((service) => (service.away = true)),
    'no signature is left': () => {
      const why = d.of(['busy', 'spent', 'share_used'] as const);
      serves((service) => (service.may = why));
    },
    'the provider is odd': () => (provider = 'odd'),
    'the provider is away': () => (provider = 'away'),
    'the wallet is emptied': () => nodes((at) => (at.has = 0n)),
    'the wallet has hardly enough': () => nodes((at) => (at.has = 90_000n * at.price)),
    'what was late arrives': arrives,
    'a part doesn’t load': () => (isMissing = true),
    'another app sends with that wallet': () => {
      for (const { who, chainId, chain } of net.all) {
        if (chainId !== CHAIN) continue;
        const numbers = [...chain.waiting.values()].map((raw) => viem.parseTransaction(raw).nonce ?? 0);
        const nonce = Math.max(chain.at.latest - 1, ...numbers) + 1;
        // It offers so much that nothing keeps it out of a block.
        const fees = { gas: 21_000n, maxFeePerGas: 10n ** 13n, maxPriorityFeePerGas: 1n };
        const sends = signedBy(PEOPLE[who].account, { type: 'eip1559', chainId, to: STRANGER.address, value: 0n, nonce, ...fees });
        void tracked(sends.then((raw) => chain.take(raw)));
      }
    },
    minutes: () => (clock += d.of([6, 3, 1]) * 60_000),
  };
  /** Each story leaves some of it out: what goes wrong again and again hides what goes wrong once. */
  const isSlow = d.chance(0.35);
  const comes = (name: string) => !(isSlow && /block/.test(name));
  const some = Object.keys(breaks).filter((name) => name === 'minutes' || (comes(name) && !d.chance(0.35)));
  const better = Object.keys(mends).filter(comes);
  const howOften = d.of([0.12, 0.06, 0.03]);
  const amid = d.of([0.08, 0.04, 0.015]);
  const happens = (name: string) => {
    log.push(`  ${name}`);
    breaks[name]!();
  };
  /** So deep that it counts for whoever knows nothing of what is in there. */
  const deepens = () => {
    log.push('  many blocks');
    for (let blocks = 0; blocks < 66; blocks += 1) chains().forEach((chain) => chain.mine());
  };
  const jolt = (p: number) => {
    if (!calm && d.chance(p)) happens(d.chance(0.35) ? d.of(better) : d.of(some));
  };

  /** Everything a press deals with, seen by the judge at the moment it is asked and answered when the story comes to it. */
  const around = (page: Tab, run: Run | null, who: Name) => {
    const here = (chainId: number) => net.at(who, chainId);
    const stops = (at: Wait, lands?: () => unknown): Promise<void> => {
      if (run) rules.waits(run);
      return pause(page, at, lands);
    };
    const read: NodeRead = async (method, params, chainId) => {
      if (run) rules.read(run, method, params, chainId);
      await stops('the network');
      const miss = missed(method, params[0]);
      const isOdd = odd.has(method) && !here(chainId)?.chain.at.dead;
      const said = miss ? miss.said : isOdd ? odd.get(method) : await here(chainId)?.chain.read(method, params, chainId);
      if (run) rules.answered(run, method, params, said);
      return said;
    };
    /** Whoever is signed in when a request leaves is who our service answers. */
    const session = (chainId: number) => (page.device.who ? net.at(page.device.who, chainId) : undefined);
    const hears = <T extends ClientFailure>(failure: T): T => (run?.heard.add(failure), failure);
    /** It says what is out at the moment, and what it said can be old when it gets here. */
    const asksOut = async <T>(chainId: number, what: string, ask: (from: Door) => Promise<T>): Promise<T | null> => {
      if (run) rules.door(run, what, chainId);
      const ours = session(chainId)?.ours;
      /** When it was asked there. The answer can take a while to get back, and what happens in the meantime isn't in it. */
      let when = 0;
      const left = once(async () => {
        when = rules.step();
        return turnsAway ? null : ((ours && (await ask(ours.door))) ?? null);
      });
      await stops('what is out', left);
      const told = await left();
      if (run) {
        rules.hearsOut(run, told === null ? null : when);
        run.silence ||= told === null;
      }
      if (told) await pause(page, 'what is out');
      return told;
    };
    const lists = async (chainId: number, what: string, ask: (from: Door) => ReturnType<Door['handedIn']>) => {
      const told = await asksOut(chainId, what, ask);
      if (run && told) {
        run.told.push(told);
        run.since.noted.set(chainId, told);
      }
      return told;
    };
    const door: Door = {
      async maySign(what) {
        const chainId = what.what === 'transaction' ? what.chainId : CHAIN;
        if (run) rules.counts(run, chainId);
        const ours = session(chainId)?.ours;
        await stops('the count');
        const said = ours ? await ours.door.maySign(what) : 'refused';
        if (said) return hears(said);
        run?.may.add(what.what === 'transaction' ? what.unsigned : what.what === 'message' ? viem.hashMessage(what.message) : '');
        return null;
      },
      handedIn: (chainId, ...one) => lists(chainId, 'what is out was asked', (ours) => ours.handedIn(chainId, ...one)),
      open: (chainId, ...one) =>
        lists(chainId, 'a press was opened', (ours) => {
          if (run) rules.opens(run, one[0].id);
          return ours.open(chainId, ...one);
        }),
      close: (chainId, ...one) =>
        asksOut(chainId, 'a press was closed', (ours) => {
          if (run && one[0].call !== null) rules.closes(run);
          return ours.close(chainId, ...one);
        }),
      async again(chainId, wallet) {
        if (run) rules.door(run, 'what was lost went in again', chainId);
        if (!turnsAway) await session(chainId)?.ours.door.again(chainId, wallet);
      },
      async handIn(chainId, id, signed) {
        if (!run) throw new Error('nothing is handed in outside a press');
        const ours = session(chainId)?.ours;
        const isTheirs = page.device.who === who;
        const one = await tracked(rules.handsIn(run, chainId, signed));
        const gets = once(async (): ReturnType<WalletDoor['handIn']> => {
          if (!ours) return { is: 'no', failure: 'refused' };
          if (!isTheirs) return { is: 'no', failure: 'chain' };
          if (turnsAway) return { is: 'no', failure: turnsAway };
          return ours.door.handIn(chainId, id, signed, (isTaken) => one && rules.gets(run, one.hash, isTaken));
        });
        await stops('on its way in', gets);
        if (one) one.maybe = true;
        const answer = await gets();
        await pause(page, 'on its way in');
        if (answer.is === 'no') hears(answer.failure);
        if (one && answer.is === 'no' && answer.failure === 'fee_rose') run.since.little.add(`${chainId}:${one.nonce}`);
        else if (answer.is === 'unknown') run.silence = true;
        if (one) rules.hears(run, one.hash, answer.is);
        if (one && answer.is === 'no') {
          one.maybe = one.tried;
          one.isOver = true;
        } else if (one) one.tried = true;
        return answer;
      },
    };
    return {
      read,
      door,
      async wait(ms: number) {
        await stops('between two tries');
        clock += ms;
      },
    };
  };

  /** What the provider gives back for a transaction. Most of the time it signs what it was given. */
  const signs = async (run: Run, unsigned: string): Promise<unknown> => {
    const { who, asked } = run.press;
    const { account } = PEOPLE[who];
    const tx = viem.parseTransaction(unsigned as `0x02${string}`);
    const right = await signedBy(account, tx);
    if (provider === 'honest') return d.of([right.slice(2).toUpperCase(), right.slice(2), right]);
    run.tampered = true;
    const { maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = tx;
    const other = (change: Partial<viem.TransactionSerializableEIP1559>) =>
      signedBy(account, { ...tx, ...change } as viem.TransactionSerializable);
    const earlier = await Promise.all([...madeNow].filter((key) => key.startsWith(account.address)).map((key) => signatures.get(key)!));
    const answers: Record<string, () => Promise<unknown> | unknown> = {
      'another recipient': () => other({ to: STRANGER.address }),
      'another amount': () => other({ value: (tx.value ?? 0n) + 1n }),
      'another content': () => other({ data: '0xdeadbeef' }),
      'another number': () => other({ nonce: (tx.nonce ?? 0) + 1 }),
      'another network': () => other({ chainId: 1 }),
      'more gas': () => other({ gas: (tx.gas ?? 0n) * 2n }),
      'a higher fee': () => other({ maxFeePerGas: maxFeePerGas * 3n + 1n }),
      'a higher tip': () =>
        other(maxPriorityFeePerGas < maxFeePerGas ? { maxPriorityFeePerGas: maxFeePerGas } : { maxPriorityFeePerGas: 0n }),
      'an access list': () => other({ accessList: [{ address: STRANGER.address, storageKeys: [] }] }),
      'a stranger’s signature': () => signedBy(STRANGER, tx),
      'more behind it': () => `${right}00`,
      'the same, written another way': () => {
        const parts = viem.fromRlp(`0x${right.slice(4)}`) as viem.Hex[];
        return viem.concatHex(['0x02', viem.toRlp(parts.map((part, n) => (n === 8 ? '0x' : part)))]);
      },
      'an old kind': () =>
        account.signTransaction({
          type: 'legacy',
          chainId: asked.chainId,
          to: tx.to!,
          value: tx.value!,
          nonce: tx.nonce!,
          gas: tx.gas!,
          gasPrice: maxFeePerGas,
        }),
      'one from before': () => earlier.find((made) => made !== right) ?? '0x02',
      'the same unsigned': () => unsigned,
      nothing: () => d.of([undefined, null, '', '0x', {}, 7, [right]]),
    };
    const what = d.of(Object.keys(answers));
    log.push(`  the provider answers with ${what}`);
    return answers[what]!();
  };
  const DEAF = ['refuses', 'has none left', 'is busy', 'deaf', 'later', 'breaks off'];
  /** The same for a tester. Only what signs is another one. */
  const testerOf = (page: Tab, run: Run): ReturnType<Module['ownerProviderClient']> => {
    const { who, asked } = run.press;
    const { walletId, account } = PEOPLE[who];
    const isMessage = asked.to === '';
    const { door, read, wait } = around(page, run, who);
    const fails = (failure: ClientFailure) => void run.heard.add(failure);
    const post: Asks['deps']['post'] = async (path, body) => {
      const { walletId: whose, payload } = body as { walletId: string; payload?: { unsigned?: string } };
      rules.door(run, `“${path}” was asked`, asked.chainId);
      if (whose !== walletId) rules.wrong('another wallet or network', `“${path}” was asked for the wallet ${whose}`);
      const isSign = path !== 'challenge';
      if (isSign && !asksPasskey) rules.begins(run, isMessage);
      if (isSign && asksPasskey) rules.provides(run, JSON.stringify(body), '');
      if (isSign && !isMessage) rules.signs(run, String(payload?.unsigned));
      rules.waits(run);
      await pause(page, 'the provider');
      if (provider === 'away') return (fails('down'), null);
      const how = calm || !d.chance(0.1) ? 'signs' : d.of(DEAF);
      if (how === 'refuses') return (fails('refused'), { status: 403, body: { error: 'refused' } });
      if (how === 'has none left') return (fails('spent'), { status: 410, body: { error: 'export_spent' } });
      if (how === 'is busy') return (fails('busy'), { status: 429, body: {} });
      if (how !== 'signs') return (fails('down'), how === 'deaf' ? { status: 502, body: {} } : null);
      if (!isSign) return testers.challenge(body as never);
      if (provider === 'odd' && !isMessage)
        return { status: 200, body: { signed: await signs(run, String(payload?.unsigned)), address: account.address } };
      return tracked(testers.acts(who, path, payload));
    };
    const assert: Asks['deps']['assert'] = async (challenge) => {
      rules.prompts(run, challenge, isMessage);
      rules.waits(run);
      const prompt = { key: `${who}:${isMessage ? 'message' : asked.chainId}`, page };
      page.device.prompts.push(prompt);
      await pause(page, 'the passkey');
      page.device.prompts = page.device.prompts.filter((one) => one !== prompt);
      if (saysNo()) return (fails('passkey'), { ok: false, failure: 'passkey' });
      if (run.prompt) run.prompt.isGiven = true;
      run.yes = rules.step();
      return { ok: true, data: { credentialId: '', clientDataJSON: '', authenticatorData: '', signature: '' } };
    };
    // It gets no ticket when our service is away as the page asks for one, which it does right before each act.
    const ticketFor = async () => (net.at(who, asked.chainId)?.ours.service.away ? (fails('down'), null) : 'ticket');
    const capabilities = { export: true, recovery: true };
    const client = page.it.embeddedWalletClient(
      { id: 'test', displayName: '', test: true, capabilities, ...(asksPasskey ? {} : { noPasskey: true as const }) },
      { address: account.address, providerWalletId: walletId },
      read,
      door,
      ticketFor,
    )!;
    const [loaded, begun] = [loading(), loading()];
    senders.set(door, () => (begun(), page));
    asks = { page, deps: { post, assert, wait, now, loadViem: async () => VIEM as never }, isMissing, arrived: loaded };
    const done = <T>(said: Promise<T>) => said.finally(() => (loaded(), begun()));
    if (isMissing) fails('down');
    return {
      ...client,
      sendTransaction: (...one) => done(client.sendTransaction(...one)),
      signMessage: (...one) => (begun(), done(client.signMessage(...one))),
    };
  };
  /** The wallet as the app makes it, with a passkey and a provider that do what the story wants. */
  const clientOf = (page: Tab, run: Run) => {
    if (isTest) return testerOf(page, run);
    const { who, asked } = run.press;
    const { walletId, account } = PEOPLE[who];
    const isMessage = asked.to === '';
    const arrived = loading();
    if (isMessage) arrived();
    const { door, read, wait } = around(page, run, who);
    senders.set(door, () => {
      arrived();
      return page;
    });
    const fails = (failure: ClientFailure) => void run.heard.add(failure);
    const says = (status: number, body: unknown = {}) => ({ status, text: async () => JSON.stringify(body) }) as Response;
    const done = (result: unknown) => says(200, { activity: { status: 'ACTIVITY_STATUS_COMPLETED', result } });
    /** It answers nothing to whoever asks this time. */
    let isDeaf = false;
    const client = page.it.ownerProviderClient({
      wallet: { address: account.address, providerWalletId: walletId },
      door,
      read,
      wait,
      now,
      loadViem: async () => {
        if (!isMissing) return VIEM as never;
        fails('down');
        throw new Error('this part didn’t load');
      },
      async assert(challenge) {
        rules.prompts(run, challenge, isMessage);
        const prompt = { key: `${who}:${isMessage ? 'message' : asked.chainId}`, page };
        page.device.prompts.push(prompt);
        rules.waits(run);
        await pause(page, 'the passkey');
        page.device.prompts = page.device.prompts.filter((one) => one !== prompt);
        if (saysNo()) return (fails('passkey'), { ok: false, failure: 'passkey' });
        if (run.prompt) run.prompt.isGiven = true;
        run.yes = rules.step();
        return { ok: true, data: { credentialId: '', clientDataJSON: '', authenticatorData: '', signature: '' } };
      },
      async fetch(_url, { body }) {
        const { parameters } = JSON.parse(body) as { parameters: { payload?: viem.Hex; unsignedTransaction?: string } };
        const unsigned = `0x${parameters.unsignedTransaction ?? ''}`;
        if (rules.provides(run, body, parameters.payload ?? unsigned) && !isMessage) rules.signs(run, unsigned);
        rules.waits(run);
        await pause(page, 'the provider');
        if (provider === 'away') return (fails('down'), says(502));
        const how =
          calm || (!isDeaf && !d.chance(0.1))
            ? 'signs'
            : isDeaf
              ? 'deaf'
              : d.of(['refuses', 'has none left', 'is busy', 'deaf', 'later', 'breaks off']);
        if (how === 'refuses') return (fails('refused'), says(403));
        if (how === 'has none left') return (fails('spent'), says(429, 'over its allotted quota'));
        if (how === 'is busy') return (fails('busy'), says(429));
        if (how !== 'signs') fails('down');
        if (how === 'deaf') isDeaf = true;
        if (how === 'later') return says(200, { activity: { status: 'ACTIVITY_STATUS_PENDING' } });
        if (how === 'breaks off') throw new Error('gone');
        if (how === 'deaf') return says(502);
        if (!isMessage) return done({ signTransactionResult: { signedTransaction: await signs(run, unsigned) } });
        const by = provider === 'honest' ? account : STRANGER;
        run.tampered ||= by === STRANGER;
        const { r, s, yParity } = viem.parseSignature(await by.sign({ hash: parameters.payload! }));
        return done({ signRawPayloadResult: { r: r.slice(2), s: s.slice(2), v: `0${yParity}` } });
      },
    });
    // Some answers need nothing of what is loading.
    return { ...client, sendTransaction: (...one) => client.sendTransaction(...one).finally(arrived) } satisfies typeof client;
  };
  const runOf = (press: Press, page: Tab, beside: boolean, isLook = false): Run => ({
    asked: [...runs].some((one) => one.isLook && one.press === press && one.page.device === page.device),
    isLook,
    press,
    page,
    since: page.since,
    visit: page.visit,
    began: rules.step(),
    yes: null,
    askedAt: null,
    metAt: null,
    id: null,
    saw: new Map(),
    beside,
    quoted: new Map(),
    told: [],
    heard: new Set(),
    may: new Set(),
    prompt: null,
    body: null,
    signs: 0,
    isIn: false,
    isSettled: false,
    sunk: 0,
    silence: false,
    tampered: false,
  });

  const says = (page: Tab, press: Press, what: string) => log.push(`${page.name}, ${press.who}, press ${press.id}: ${what}`);
  /** Somebody goes through with a payment: its number is read, they look at it for as long as they like, and confirm. Also again, or twice at once. */
  const pays = async (page: Tab, before?: Press, on?: number): Promise<void> => {
    const { who } = before ?? page;
    if (!who) return;
    if (before) {
      const { last } = before;
      if (last && last.device !== page.device) mayLand((one) => one !== page);
      else if (last !== page && d.chance(0.5)) arrives();
      before.on = before.last = page;
    }
    const holder: { readonly page: Tab; press: Press | null } = { page, press: before ?? null };
    runs.add(holder);
    try {
      let press = before;
      if (!press) {
        const chainId = on ?? (d.chance(0.04) ? d.of(REAL_MONEY) : d.of([PRACTICE[1], CHAIN, CHAIN, CHAIN]));
        const { visit } = page;
        const { read: asks, door } = around(page, null, who);
        let pending: bigint | null = null;
        let held = rules.held(page, who, chainId);
        const read: NodeRead = async (method, params, on) => {
          const said = await asks(method, params, on);
          if (params[1] === 'pending') {
            pending = number(said);
            // Only what the node still has while it counts is in its count.
            held = held.filter((one) => rules.held(page, who, chainId).includes(one));
          }
          return said;
        };
        const isReal = net.at(who, chainId) === undefined;
        const from = PEOPLE[who].account.address;
        const next = isReal ? 0 : await page.it.nextNumber({ read, door, now }, from, chainId);
        await pause(page, 'a look at it');
        if (next === null || page.visit !== visit) return;
        const id = presses.length + 1;
        const asked = { chainId, to: d.of(TO), data: d.of(['0xa9059cbb', '0x']), value: hex(id), nonce: next };
        press = { id, who, asked, on: page, last: page, said: null, offered: false };
        presses.push(press);
        holder.press = press;
        rules.numbers(page, press, held, pending);
        await pause(page, 'a look at it');
        // While somebody looks at it, its number can go to one that they send elsewhere, or the ones before it get lost.
        if (!calm && d.chance(0.08)) happens(d.of(['another app sends with that wallet', 'the node forgets all that waits']));
        if (page.visit !== visit) return;
      }
      const { asked } = press;
      const beside = [...runs].some((one) => one !== holder && !one.isLook && one.press?.who === who && one.page.device === page.device);
      const run = runOf(press, page, beside);
      says(
        page,
        press,
        `${before ? 'again' : 'confirmed'}, ${asked.value} to ${asked.to.slice(0, 4)} on ${asked.chainId} at ${asked.nonce}`,
      );
      const answer = await clientOf(page, run).sendTransaction(PEOPLE[who].walletId, asked);
      says(page, press, JSON.stringify(answer));
      rules.told(run, answer);
    } catch (error) {
      rules.wrong('threw', String(error));
    } finally {
      runs.delete(holder);
    }
  };
  /** A screen beside the press asks what became of it: a list, a page that was opened again, or the same one while it is under way. */
  const looks = async (page: Tab, press: Press): Promise<void> => {
    if (page.who !== press.who) return;
    const holder = { page, press, isLook: true } as const;
    runs.add(holder);
    const run = runOf(press, page, false, true);
    const { read, door } = around(page, run, press.who);
    const { account, walletId } = PEOPLE[press.who];
    const isIn = !isMissing;
    const viem = async () => {
      if (isIn) return VIEM as never;
      throw new Error('this part didn’t load');
    };
    says(page, press, 'what became of it?');
    try {
      const asked = [{ read, door, viem, now }, { address: account.address, walletId }, press.asked] as const;
      const answer = await turn.run(page, () => page.it.whatBecame(...asked));
      says(page, press, `it became ${JSON.stringify(answer)}`);
      rules.told(run, answer);
    } catch (error) {
      rules.wrong('threw', String(error));
    } finally {
      runs.delete(holder);
    }
  };
  /** Another screen counts what this wallet has under way, through all that the app has between a screen and the node. */
  const counts = async (page: Tab): Promise<void> => {
    const { who } = page;
    if (!who) return;
    const holder = { page, press: null };
    runs.add(holder);
    const { read, door } = around(page, null, who);
    const { account, walletId } = PEOPLE[who];
    let real: unknown;
    /** What the node is asked in the end has to be what the screen asked: those in blocks are another count than those that wait. */
    let isSame = true;
    const node: NodeRead = async (method, params, chainId) => {
      isSame &&= method === 'eth_getTransactionCount' && params[1] === 'pending' && chainId === CHAIN;
      return (real = await read(method, params, chainId));
    };
    const call = async (
      path: { readonly path?: string } | string,
      asked: { chainId: number; method: never; params: unknown[]; wallet: string; from: number },
    ) => {
      if ('method' in asked) return { ok: true, data: { error: null, result: await node(asked.method, asked.params, asked.chainId) } };
      const handedIn = 'from' in asked && !('id' in asked) ? await door.handedIn(CHAIN, account.address, 0) : null;
      if (!handedIn) return { ok: false, reason: 'uncertain', code: String(path) };
      return {
        ok: true,
        data: {
          handedIn: handedIn.map(({ at, ...one }) => ({
            ...one,
            maxFeePerGas: `${one.maxFeePerGas}`,
            maxPriorityFeePerGas: `${one.maxPriorityFeePerGas}`,
            agoMs: now() - at,
          })),
        },
      };
    };
    const api = createEmbeddedWalletApi({ call } as never);
    const wallet = { address: account.address, providerWalletId: walletId };
    const client = page.it.ownerProviderClient({ wallet, door, read: api.read, loadViem: async () => VIEM as never });
    try {
      const said = await client.read('eth_getTransactionCount', [account.address, 'pending'], CHAIN);
      rules.counted(page, said ?? null, isSame ? (real ?? null) : 'something else');
    } catch (error) {
      rules.wrong('threw', String(error));
    } finally {
      runs.delete(holder);
    }
  };
  /** A sign-in at an exchange: only its words are signed, and nothing goes to a network. */
  const writes = async (page: Tab): Promise<void> => {
    const { who } = page;
    if (!who) return;
    const press: Press = {
      id: 0,
      who,
      asked: { chainId: CHAIN, to: '', data: '0x', value: '0x0', nonce: 0 },
      on: null,
      last: null,
      said: null,
      offered: false,
    };
    const run = runOf(press, page, false);
    log.push(`${page.name}, ${who} signs a message`);
    const holder = { page, press: null };
    runs.add(holder);
    try {
      const said = await clientOf(page, run).signMessage(PEOPLE[who].walletId, 'hello');
      log.push(`${page.name}, ${who}'s message: ${JSON.stringify(said)}`);
      rules.gives(run, said);
    } catch (error) {
      rules.wrong('threw', String(error));
    } finally {
      runs.delete(holder);
    }
  };

  /** The page looks whose sign-in this device has by now. */
  const notices = (page: Tab): void => {
    const { who } = page.device;
    if (page.who === who) return;
    page.who = who;
    page.visit += 1;
    page.it.walletOf(who);
    page.since = since();
    // An order that is half-way is found again, and most other things that were pressed aren't on the screen any more.
    for (const press of presses) if (press.on === page && d.chance(0.5)) press.on = null;
  };
  /** In `where` somebody signs in or out. The other tabs of that device can take a while to notice, and until then they ask under the new sign-in. */
  const signsIn = (where: Tab, who: Name | null, isLate = !calm && d.chance(0.4)) => {
    const { device } = where;
    if (device.who === who) return notices(where);
    log.push(`${where.name}: ${who ?? 'nobody'} is signed in on the ${device.name} now`);
    device.who = who;
    for (const page of tabs) {
      if (page.device !== device) continue;
      if (page === where || !isLate) notices(page);
      else {
        log.push(`  ${page.name} hasn't noticed yet`);
        const go = () => (log.push(`${page.name} notices who is signed in`), notices(page));
        waiting.push({ page, at: 'who is signed in', go });
      }
    }
    mayLand();
  };
  /** The page is loaded anew: whatever it was at is broken off, and it remembers nothing. */
  const loads = async (page: Tab): Promise<void> => {
    log.push(`${page.name} is loaded anew`);
    mayLand();
    // What had left gets there all the same.
    for (const one of waiting) if (one.page === page && one.lands) late.push(one.lands);
    waiting = waiting.filter((one) => one.page !== page);
    for (const run of runs) {
      if (run.page !== page) continue;
      runs.delete(run);
      // Nobody heard how it ended.
      if (run.press && !run.isLook) run.press.said = 'lost';
    }
    for (const [name, holder] of page.device.locks) if (holder === page) page.device.locks.delete(name);
    page.device.prompts = page.device.prompts.filter((one) => one.page !== page);
    page.it = await tracked(freshPage());
    modules[tabs.indexOf(page)] = page.it;
    page.who = page.device.who;
    page.visit += 1;
    page.it.walletOf(page.who);
    page.since = since();
    for (const press of presses) if (press.on === page && d.chance(0.5)) press.on = null;
  };
  const acts = async (): Promise<void> => {
    const page = d.of([...tabs, tabs[2]!]);
    if (d.chance(0.07)) return signsIn(page, d.of([null, 'bob', 'alice']));
    if (d.chance(0.04)) return loads(page);
    if (d.chance(0.04)) return void writes(page);
    if (d.chance(0.12)) return happens('minutes');
    if (page.who === null) signsIn(page, 'alice');
    if (d.chance(0.03)) return void counts(page);
    const told = presses.filter((one) => one.who === page.who).slice(-5);
    if (told.length > 0 && d.chance(0.14)) return void looks(page, d.of(told));
    // The same press again from wherever this person is, whatever was said of it and also while it is under way.
    const theirs = presses.filter((one) => one.who === page.who).slice(-4);
    if (theirs.length > 0 && d.chance(0.12)) return void pays(page, d.of(theirs));
    const mine = presses.filter((one) => one.on === page && one.who === page.who);
    const open = mine.filter((one) => one.said === 'lost' || one.offered);
    if (open.length > 0 && d.chance(0.65)) return void pays(page, d.of(open));
    // Somebody presses twice, or once more after they were told that it is sent.
    if (mine.length > 0 && d.chance(0.05)) return void pays(page, d.of(mine));
    void pays(page);
  };
  /** Goes on until everything that was begun has ended. `left`: so much more happens on the way. */
  const goesOn = async (left: number): Promise<void> => {
    for (let n = 0; n < MOST_TURNS; n += 1) {
      await quiet();
      if (rules.faults.some(({ kind }) => kind === until)) return;
      if (d.isOver()) left = 0;
      if (waiting.length > 0 && !(left > 0 && d.chance(amid))) {
        const next = calm ? waiting[0]! : d.of([...waiting].reverse());
        waiting = waiting.filter((one) => one !== next);
        jolt(howOften / 3);
        next.go();
      } else if (left > 0) {
        left -= 1;
        if (waiting.length === 0) jolt(0.7);
        await acts();
      } else if (runs.size === 0) return;
    }
    rules.wrong('threw', 'it never ends');
  };

  for (const { it } of tabs) {
    it.walletOf(null);
  }
  signsIn(tabs[2]!, 'alice', false);
  signsIn(tabs[0]!, 'alice');
  if (isTest) log.push(`  the wallets of testers, ${asksPasskey ? 'with a passkey' : 'without a passkey'}`);
  /** So many steps of what is under way, one after the other. No tab notices in the meantime who is signed in. */
  const goes = async (steps: number): Promise<void> => {
    for (let n = 0; n < steps; n += 1) {
      await quiet();
      const next = waiting.find((one) => one.at !== 'who is signed in');
      if (!next) break;
      waiting = waiting.filter((one) => one !== next);
      next.go();
    }
    await quiet();
  };
  /** What one page is at goes on, and the others stand still. `to`: until it waits for that. */
  const goesHere = async (page: Tab, to?: Wait): Promise<void> => {
    for (let n = 0; n < 200; n += 1) {
      await quiet();
      const next = waiting.find((one) => one.page === page && one.at !== 'who is signed in');
      if (!next || next.at === to) return;
      waiting = waiting.filter((one) => one !== next);
      next.go();
    }
  };
  /** A press whose answer goes wrong like that. Mostly only once it is signed: before that nothing of it can be out. */
  const paysBadly = async (page: Tab, how: string): Promise<void> => {
    const isSigned = d.chance(0.75);
    if (!isSigned) breaks[how]!();
    void pays(page);
    if (isSigned) {
      await goesHere(page, 'on its way in');
      log.push(`  and from here on: ${how}`);
      breaks[how]!();
    }
    await goesOn(0);
  };
  /** Places that chance rarely comes to by itself, and where it gets hard from. */
  const openings: Record<string, () => Promise<void>> = {
    'one has the place of an earlier one without an answer': async () => {
      await openings['one is without an answer']!();
      const [, , first] = tabs;
      const page = d.of([tabs[0]!, tabs[1]!, first!]);
      for (let n = 0; n < 3 && presses.at(-1)?.said !== 'sent'; n += 1) {
        void pays(page, n > 0 ? presses.at(-1) : undefined);
        await goesOn(0);
      }
      clock += d.of([1, 6]) * 60_000;
      // The earlier one is wanted again, on a page that may know of both.
      const it = presses.find((one) => one.who === 'alice' && one.said === 'lost');
      if (!it || d.chance(0.4)) return;
      for (let n = 0; n < 2; n += 1) {
        void pays(d.of([page, first!]), it);
        await goesOn(0);
      }
    },
    'one is without an answer': async () => {
      await paysBadly(tabs[2]!, 'the service gets it late');
      breaks['the service takes']!();
      breaks['what was late arrives']!();
      clock += d.of([1, 6]) * 60_000;
    },
    'one went out from somewhere else': async () => {
      const [mobile, second, first] = tabs;
      if (d.chance(0.8)) void pays(first!);
      await goesOn(0);
      if (d.chance(0.5)) happens('a block');
      const other = d.of([second!, mobile!]);
      void pays(other);
      // Also while it is still on its way.
      await (d.chance(0.25) ? goes(d.of([12, 11, 10, 9, 8, 7])) : goesOn(0));
      const it = presses.at(-1);
      if (d.chance(0.5)) happens('a block');
      for (const name of d.of([
        ['a part doesn’t load'],
        ['the service is away', 'the node says nothing'],
        ['the node says nothing'],
        ['the service is away'],
        [],
      ]))
        happens(name);
      if (!it) return;
      void pays(first!, it);
      if (d.chance(0.4)) {
        await goes(d.of([4, 3, 2, 1, 0]));
        signsIn(first!, d.of(['bob', null]));
      }
      await goesOn(0);
    },
    'another tab belongs to somebody else by now': async () => {
      const [mobile, second, first] = tabs;
      signsIn(mobile!, 'bob');
      void pays(mobile!);
      await goesOn(0);
      clock += 6 * 60_000;
      if (d.chance(0.6)) void pays(first!);
      await goesOn(0);
      calm = false;
      signsIn(second!, 'bob', true);
      const mine = presses.filter((one) => one.who === 'alice');
      void pays(first!, mine.length > 0 && d.chance(0.5) ? mine.at(-1) : undefined);
      calm = true;
      await goes(d.of([20, 14, 9, 6, 3]));
      await goesOn(0);
    },
    'so many went out since that our service doesn’t tell of it': async () => {
      const [mobile, , first] = tabs;
      // The first one is held up, and everything after it stands behind it.
      const isStuck = d.chance(0.6);
      const chainId = CHAIN;
      const ours = () => presses.filter((one) => one.asked.chainId === chainId && one.said === 'sent');
      for (let n = 0; n < 60 && ours().length < 22; n += 1) {
        if (!isStuck) chains().forEach((chain) => chain.mine());
        void pays(first!, undefined, chainId);
        await goesOn(0);
        // What comes after it offers more.
        if (n === 0 && isStuck) nodes((at) => (at.price = 10n ** 10n));
      }
      const [one, next] = ours();
      if (isStuck) {
        // Then a page that doesn't know of it gives its number to something else.
        clock += 6 * 60_000;
        void pays(mobile!, undefined, chainId);
        await goesOn(0);
        if (presses.at(-1)!.offered) void pays(mobile!, presses.at(-1));
        await goesOn(0);
        if (d.chance(0.7)) void pays(first!, undefined, chainId);
        await goesOn(0);
        happens(d.chance(0.8) ? 'three blocks' : 'a block');
      }
      const it = d.of([next, next, one]);
      const page = d.of([mobile!, first!]);
      if (d.chance(0.4)) await loads(page);
      if (page.who === null) notices(page);
      if (d.chance(0.25)) happens('the node says nothing');
      if (it) void pays(page, it);
      await goesOn(0);
    },
    'the last block changes in the middle of a look': async () => {
      const [mobile, , first] = tabs;
      void pays(first!);
      await goesOn(0);
      const it = presses.at(-1);
      happens('it gets dearer');
      clock += 6 * 60_000;
      for (let n = 0; n < 3; n += 1) {
        void pays(mobile!, n > 0 ? presses.at(-1) : undefined, it?.asked.chainId);
        await goesOn(0);
      }
      happens('it gets cheaper');
      happens('a block');
      if (!it) return;
      const page = d.of([first!, first!, mobile!]);
      const how = d.of(['one', 'one', 'many', 'many', 'back', 'back', 'two chains', 'two chains'] as const);
      const isDeep = how !== 'one';
      const older = 'the last block is replaced by one with an older one of its number';
      if (how === 'two chains') happens(older);
      if (isDeep) happens('three blocks');
      void (d.chance(0.5) ? pays(page, it) : looks(page, it));
      await goes(d.of(isDeep ? [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
      if (how === 'two chains') {
        log.push('  another chain wins, with the other one of that number in a new block');
        const back = chains().map((chain) => chain.forks(4));
        await goes(d.of([1, 2, 3, 4, 5, 6, 8]));
        log.push('  and the first chain is back');
        for (const one of back) one();
        return goesOn(0);
      }
      // Whoever has heard already that it is over may count on that.
      if (isDeep && runs.size > 0) {
        log.push(
          how === 'back'
            ? '  the head goes back by three blocks'
            : '  the last five blocks are replaced, and all that was in them is in the newest one',
        );
        chains().forEach((chain) => (how === 'back' ? chain.goesBack(3) : chain.sinks(5)));
        await goesOn(0);
      } else if (isDeep) return;
      if (isDeep && it.said === 'nothing sent') return;
      happens(older);
      if (d.chance(0.8)) happens('three blocks');
      await goesOn(0);
    },
    'the node misses one that lies deep': async () => {
      const [mobile, , first] = tabs;
      void pays(first!);
      await goesOn(0);
      const it = presses.at(-1);
      deepens();
      if (!it) return;
      const page = d.of([mobile!, first!]);
      if (page === first) await loads(page);
      if (page.who === null) notices(page);
      const later = d.of(['it is there', undefined, false] as const);
      log.push(`  the node doesn’t find what lies deep, and at the next look ${later === 'it is there' ? later : `it says ${later}`}`);
      misses = { later, looks: new Map() };
      void (d.chance(0.5) ? pays(page, it) : looks(page, it));
      await goesOn(0);
      misses = null;
    },
    'a screen asks while it is pressed': async () => {
      const [mobile, second, first] = tabs;
      if (d.chance(0.3))
        happens(d.of(['the service gets it late', 'the service loses answers', 'each request comes a second time later on']));
      void pays(first!);
      await goesHere(first!, d.of(['the passkey', 'the network', 'the count', 'what is out', 'the provider', 'on its way in'] as const));
      const it = presses.at(-1);
      if (!it) return goesOn(0);
      isAgainst = d.chance(0.3);
      const page = d.of([mobile!, mobile!, second!, first!]);
      void looks(page, it);
      if (d.chance(0.6)) await goesHere(page);
      else await goes(d.of([1, 2, 3, 4, 5, 6]));
      if (d.chance(0.3)) void looks(d.of([mobile!, second!, first!]), it);
      if (d.chance(0.5)) breaks['the service takes']!();
      await goesOn(0);
      isAgainst = false;
      if (d.chance(0.5)) breaks['what was late arrives']!();
      void looks(d.of([mobile!, second!, first!]), it);
      await goesOn(0);
    },
    'its opening comes a second time, after it was closed elsewhere': async () => {
      const [mobile, second, first] = tabs;
      happens('each request comes a second time later on');
      void pays(first!);
      await goesHere(first!, d.of(['the passkey', 'the provider', 'the count'] as const));
      const it = presses.at(-1);
      if (!it) return goesOn(0);
      // Only the opening comes again: the closing would close it a second time too.
      breaks['the service takes']!();
      const other = d.of([mobile!, mobile!, second!]);
      // The other one closes it: a screen that asks, or a press that a passkey says no to.
      isAgainst = d.chance(0.5);
      void (isAgainst ? pays(other, it) : looks(other, it));
      await goesHere(other);
      isAgainst = false;
      breaks['what was late arrives']!();
      await goesOn(0);
    },
    'the same signed one is turned down, and wanted somewhere else': async () => {
      const [mobile, second, first] = tabs;
      await paysBadly(first!, 'the service loses requests');
      const it = presses.at(-1);
      breaks['the service takes']!();
      if (!it) return;
      if (d.chance(0.3)) happens('each request comes a second time later on');
      happens('it gets dearer');
      void pays(first!, it);
      await goes(d.of([2, 4, 6, 7, 8, 9, 10, 11, 12]));
      const other = d.of([mobile!, mobile!, second!]);
      isAgainst = d.chance(0.6);
      if (d.chance(0.6)) void pays(other, d.chance(0.6) ? it : undefined, it.asked.chainId);
      else void looks(other, it);
      await goesHere(other);
      await goesOn(0);
      isAgainst = false;
      void pays(first!, it);
      await goesOn(0);
    },
    'a dear one is forgotten, and it is cheap again': async () => {
      const [mobile, , first] = tabs;
      nodes((at) => (at.price = 50n * 10n ** 9n));
      void pays(first!);
      await goesOn(0);
      const it = presses.at(-1);
      happens('the node forgets all that waits');
      happens('it gets cheaper');
      if (d.chance(0.7)) happens('the wallet has hardly enough');
      clock += 6 * 60_000;
      if (!it) return;
      const page = d.of([mobile!, first!]);
      if (page === first && d.chance(0.6)) await loads(page);
      if (page.who === null) notices(page);
      if (d.chance(0.5)) void pays(page, it);
      else
        for (let n = 0; n < 3; n += 1) {
          void pays(page, n > 0 ? presses.at(-1) : undefined, it.asked.chainId);
          await goesOn(0);
        }
      await goesOn(0);
    },
    'one is turned away in words that nobody knows': async () => {
      const [mobile, , first] = tabs;
      happens('the node turns it away in words that nobody knows');
      void pays(first!);
      await goesOn(0);
      const it = presses.at(-1);
      nodes((at) => (at.odd = null));
      if (!it || !net.at(it.who, it.asked.chainId)) return;
      if (d.chance(0.3)) void looks(d.of([mobile!, first!]), it);
      await goesOn(0);
      for (let n = 0; n < 5 && it.said !== 'sent'; n += 1) {
        void pays(first!, it);
        await goesOn(0);
      }
      if (it.said !== 'sent')
        rules.wrong('locked out', `press ${it.id} never gets through on this page, though the network takes it again`);
    },
    'the same goes out on the phone while one waits here': async () => {
      const [mobile, second, first] = tabs;
      void pays(first!);
      const isLong = d.chance(0.7);
      await goesHere(first!, isLong ? 'the passkey' : d.of(['the network', 'the count', 'what is out']));
      const it = presses.at(-1);
      if (!it) return void (await goesOn(0));
      const other = d.of([mobile!, mobile!, second!]);
      void pays(other, it);
      await goesHere(other);
      if (d.chance(0.6)) happens('three blocks');
      const how = d.of(['leaves', 'leaves and is back', 'no answer', 'no answer', 'says no', 'late']);
      if (how === 'no answer') happens('the service is away');
      if (how === 'late') happens('the service gets it late');
      isAgainst = how !== 'late' || d.chance(0.5);
      if (how.startsWith('leaves')) signsIn(first!, d.of([null, 'bob']));
      if (how === 'leaves and is back') signsIn(first!, 'alice');
      await goesOn(0);
      isAgainst = false;
    },
    'somebody else was here in between': async () => {
      const [mobile, second, first] = tabs;
      const page = d.of([first!, second!]);
      if (d.chance(0.6)) await paysBadly(page, d.of(['the service gets it late', 'the service loses answers']));
      else {
        void pays(page);
        await goesOn(0);
      }
      const it = presses.at(-1);
      breaks['the service takes']!();
      // The next one writes something of their own under the same number.
      signsIn(first!, 'bob');
      if (d.chance(0.7)) void pays(page, undefined, it?.asked.chainId);
      await goesOn(0);
      if (d.chance(0.5)) happens('what was late arrives');
      signsIn(first!, 'alice');
      if (d.chance(0.3)) await loads(page);
      for (const name of d.of([
        ['the service is away'],
        ['the node says nothing'],
        ['the service is away', 'the node says nothing'],
        [],
        [],
      ]))
        happens(name);
      isAgainst = d.chance(0.5);
      if (it) void pays(d.of([page, page, mobile!]), it);
      await goesOn(0);
      isAgainst = false;
    },
    'one is late, and pressed again somewhere else with a passkey that says no': async () => {
      const [mobile, second, first] = tabs;
      await paysBadly(first!, 'the service gets it late');
      const it = presses.at(-1);
      breaks['the service takes']!();
      if (!it) return;
      isAgainst = true;
      const other = d.of([second!, mobile!]);
      // As if it had been pressed there last, so nobody waits until the first one is there.
      it.last = other;
      void pays(other, it);
      await goesOn(0);
      isAgainst = false;
      if (d.chance(0.5)) breaks['what was late arrives']!();
    },
    'one is still on its way and is pressed again': async () => {
      const page = tabs[2]!;
      await paysBadly(page, 'the service gets it late');
      const it = presses.at(-1);
      breaks['the service takes']!();
      if (d.chance(0.3)) happens(d.of(['the service turns it away', 'the service loses requests', 'no signature is left']));
      isAgainst = d.chance(0.5);
      if (!it) return;
      void pays(page, it);
      if (d.chance(0.5)) {
        await goes(d.of([9, 7, 5, 4, 3, 2, 1]));
        signsIn(page, d.of(['bob', null]));
      }
      await goesOn(0);
      isAgainst = false;
    },
    'one waits behind another one': async () => {
      for (let n = 0; n < 2; n += 1) {
        void pays(tabs[2]!);
        await goesOn(0);
      }
      clock += d.of([6, 1]) * 60_000;
    },
    'somebody leaves in the middle of it': async () => {
      const page = tabs[2]!;
      const isMessage = d.chance(0.4);
      calm = false;
      if (d.chance(0.3)) happens('the provider is away');
      if (d.chance(0.3)) happens('the service loses requests');
      void (isMessage ? writes(page) : pays(page));
      const own = isTest ? MOMENTS.filter((one) => one !== 'the count' && (asksPasskey || one !== 'the passkey')) : MOMENTS;
      const at = d.of(isMessage ? own.filter((one) => /passkey|count|provider/.test(one)) : own);
      // What went in is answered at the second of these.
      let later = d.of(at === 'on its way in' ? [0, 1, 1] : [0, 0, 1, 2, 5]);
      for (let n = 0; n < 60; n += 1) {
        await quiet();
        const next = waiting[0];
        if (!next || (next.at === at && (later -= 1) < 0)) break;
        waiting.shift();
        next.go();
      }
      signsIn(page, d.of([null, 'bob']));
      if (d.chance(0.5)) signsIn(page, 'alice');
    },
    nothing: async () => {},
  };
  const chosen = d.of([...Object.keys(openings), 'one went out from somewhere else', 'nothing', 'nothing', 'nothing']);
  const opening = always?.opening ?? chosen;
  if (opening !== 'nothing') log.push(`  to begin with: ${opening}`);
  calm = true;
  await openings[opening]!();
  calm = false;
  await goesOn(always ? 2 : ACTS);
  const told = async (): Promise<Told> => {
    // What is still under way there never ends, so nobody else gets that page.
    for (const { page } of runs) modules[tabs.indexOf(page)] = await freshPage();
    return { log, faults: rules.faults, rolled: d.rolled };
  };
  if (!end || rules.faults.some(({ kind }) => kind === until)) return told();

  // Everything mends. Whoever is still waiting gets an answer, and whoever wants something new gets it through.
  calm = true;
  const page = tabs[2]!;
  // Prices needn't come down again. Whatever is stuck then gives its number to the next one, on a page that didn't call it sent.
  const isDear = d.chance(0.25);
  for (const name of [...Object.keys(mends), 'what was late arrives', 'it gets cheaper']) happens(name);
  if (isDear) {
    signsIn(page, 'alice');
    void pays(page);
    await goesOn(0);
    await loads(page);
    log.push('  it is dear, and stays so');
    nodes((at) => (at.price = 10n ** 11n));
  }
  happens('three blocks');
  const over = async (press?: Press) => {
    void pays(page, press);
    await goesOn(0);
  };
  signsIn(page, 'alice');
  let last: Press | undefined;
  for (let n = 0; n < 9 && last?.said !== 'sent'; n += 1) {
    clock += WAITS;
    happens('a block');
    const again = last && (last.said === 'lost' || last.offered) ? last : undefined;
    await over(again);
    last = again ?? presses.at(-1);
  }
  if (last?.said !== 'sent') rules.wrong('locked out', 'nothing new gets through any more, with everything mended');
  const inBlocks = () =>
    net.all.map(({ who, chainId, chain }) => ({
      who,
      calls: [...chain.mined.values()].map((raw) => {
        const { to, value = 0n, data = '0x' } = viem.parseTransaction(raw as `0x02${string}`);
        return callOf({ chainId, to: to ?? '', value: hex(value), data });
      }),
    }));
  for (let n = 0; n < 8; n += 1) happens('a block');
  if (last?.said === 'sent' && !inBlocks().some(({ calls }) => calls.includes(callOf(last.asked))))
    rules.wrong('locked out', `press ${last.id} was sent with everything mended, and never came into a block`);
  for (const press of presses.filter((one) => one.said === 'lost' && one.on !== null && one.who === 'alice')) {
    for (let n = 0; n < 4 && (press.said === 'lost' || press.offered); n += 1) {
      await over(press);
      clock += WAITS;
      happens('three blocks');
    }
    if (press.said === 'lost' && !rules.isOpen(press)) rules.wrong('never settled', `nobody ever says what became of press ${press.id}`);
  }
  // Every screen that tells of one says the same by now: whatever took a number lies deep enough.
  const last6 = presses.filter((one) => one.who === 'alice' && net.at('alice', one.asked.chainId)).slice(-6);
  // What the network lost goes in again once a screen looks, and then a block has to come.
  for (const press of last6) {
    void looks(page, press);
    await goesOn(0);
  }
  // What goes in again at that look lies in the first of them, and has to have three more on it.
  happens('a block');
  happens('three blocks');
  for (const press of presses.filter((one) => one.who === 'alice' && net.at('alice', one.asked.chainId)).slice(-6)) {
    const from = log.length;
    void looks(page, press);
    await goesOn(0);
    if (log.slice(from).some((line) => line.includes('it became {"ok":false,"failure":"down"')) && !rules.isOpen(press))
      rules.wrong('never settled', `a screen never tells what became of press ${press.id}`);
  }
  lands();
  await quiet();
  happens('three blocks');
  rules.ends();
  const calls = inBlocks();
  for (const press of presses) {
    const times = calls.flatMap((one) => (one.who === press.who ? one.calls : [])).filter((one) => one === callOf(press.asked)).length;
    if (times > 1) rules.wrong('twice', `press ${press.id} went in ${times} times`);
  }
  return told();
}

/** The same fault with everything left out that it doesn't need. */
async function shortest(numbers: readonly number[], kind: Kind, modules: Module[], until: number): Promise<Told> {
  let best = [...numbers];
  let told = await story(replayed(best), modules, kind);
  const atEnd = !(await story(replayed(best), modules, kind, false)).faults.some((one) => one.kind === kind);
  const holds = async (rolls: number[]): Promise<boolean> => {
    if (Date.now() > until) return false;
    const next = await story(replayed(rolls), modules, kind, atEnd);
    if (!next.faults.some((one) => one.kind === kind)) return false;
    [best, told] = [[...next.rolled], next];
    return true;
  };
  for (let size = Math.ceil(best.length / 2); size >= 1 && Date.now() < until; size = size === 1 ? 0 : Math.ceil(size / 2))
    for (let at = best.length - size; at > -size && Date.now() < until; at -= size) {
      const from = Math.max(at, 0);
      const plain = best.map((one, n) => (n >= from && n < from + size ? PLAIN : one));
      if (!(await holds(best.filter((_, n) => n < from || n >= from + size))) && plain.some((one, n) => one !== best[n]))
        await holds(plain);
    }
  return told;
}

describe('whatever happens around a press', () => {
  let modules: Module[] = [];
  beforeAll(async () => {
    // The phone's browser is an old one that has no locks. It has one tab only.
    vi.stubGlobal('navigator', {
      get locks() {
        return turn.getStore()?.device.name === 'phone' ? undefined : locks;
      },
    });
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementation((...asked) => tracked(digest(...asked)));
    modules = [await freshPage(), await freshPage(), await freshPage()];
  });
  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['real', 'one is late, and pressed again somewhere else with a passkey that says no'],
    ['testers', 'one is late, and pressed again somewhere else with a passkey that says no'],
    ['real', 'somebody leaves in the middle of it'],
    ['testers', 'somebody leaves in the middle of it'],
    ['real', 'the last block changes in the middle of a look'],
    ['testers', 'a screen asks while it is pressed'],
    ['real', 'its opening comes a second time, after it was closed elsewhere'],
    ['real', 'one has the place of an earlier one without an answer'],
  ] as const)('of the wallet of %s, and always told: %s', { timeout: 60_000 }, async (wallet, opening) => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const { log, faults } = await story(seeded(seed), modules, undefined, true, { opening, wallet });
      expect(faults, log.join('\n')).toEqual([]);
    }
  });

  const [from, all, shrink] = [
    Number(process.env['SEED'] ?? 1),
    Number(process.env['STORIES'] ?? 400),
    Number(process.env['SHRINK'] ?? 15),
  ];
  /** Goes on after the first fault, and says which there are and how often. */
  const survey = process.env['SURVEY'] !== undefined;
  /** Looks for this kind of fault alone. */
  const only = process.env['KIND'];
  it(
    `one press is at most one transaction, exactly what was confirmed, and what is said of it is true, in ${all} stories from ${from}`,
    { timeout: 60_000 + shrink * 1_000 + all * 400 },
    async () => {
      const met = new Set<string>();
      const found = new Map<Kind, { seeds: Set<number>; words: string }>();
      for (let seed = from; seed < from + all; seed += 1) {
        const { log, faults, rolled } = await story(seeded(seed), modules);
        for (const line of log) for (const word of /"failure":"\w+"|"instead":true|"ok":true/g[Symbol.matchAll](line)) met.add(word[0]);
        for (const { kind, words } of faults) {
          const seen = found.get(kind) ?? { seeds: new Set<number>(), words };
          found.set(kind, seen);
          seen.seeds.add(seed);
        }
        const first = faults.find(({ kind }) => only === undefined || kind === only);
        if (!first || survey) continue;
        const short = await shortest(rolled, first.kind, modules, Date.now() + shrink * 1_000);
        throw new Error(`story ${seed}: ${first.kind}: ${first.words}\n\nThe shortest way there:\n${short.log.join('\n')}`);
      }
      const kinds = [...found].map(
        ([kind, { seeds, words }]) => `${kind}: ${seeds.size} stories, first ${[...seeds].slice(0, 5).join(', ')}: ${words}`,
      );
      if (survey && kinds.length > 0) throw new Error(kinds.join('\n'));
      // Stories in which nothing goes wrong would prove nothing.
      const words = ['down', 'in_doubt', 'replaced', 'not_as_shown', 'real_network', 'chain', 'fee', 'passkey', 'share_used', 'refused'];
      if (wallets === undefined)
        for (const what of ['"ok":true', '"instead":true', ...words.map((word) => `"failure":"${word}"`)]) expect([...met]).toContain(what);
    },
  );
});
