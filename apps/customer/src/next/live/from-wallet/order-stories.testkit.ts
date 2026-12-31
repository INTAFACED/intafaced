/**
 * What the stories of orders from a wallet are played on: a clock, a network, our two services, a laptop with two tabs and a phone, and the wallet, either the
 * one we made or one that somebody brought. Below that stands who judges it. The judge sees what is in the network and in the order book of our service, and
 * what the person was told. It never asks the page what it thinks.
 *
 * `hookup` is the only place that knows how the app reaches a made wallet.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  EXAMPLES,
  type BegunView,
  type CowOrderWire,
  type OrderView,
  type PlanView,
  type Step,
  type WalletView,
} from '@intafaced/onchain-desk-contract';
import { madeWallet } from '@intafaced/onchain-desk-contract/sample';
import {
  accountCall,
  allowanceCall,
  approve,
  encodeRepeat,
  encodeStop,
  fundingCall,
  orderAppData,
  orderOf,
  orderToSign,
  orderUid,
  planAppData,
  planId,
  scheduleId,
  startCalls,
  throughAccount,
} from '@intafaced/onchain-desk-contract/signed';
import * as viem from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  CHAIN,
  network,
  ourService,
  type Door,
  type Network,
  type Raw,
} from '../../../features/protocol/embedded-wallet/owner-transaction.testkit';
import type { NodeRead, WalletTransaction } from '../../../features/protocol/embedded-wallet/provider-client';
import type { SignResult } from '../../../features/protocol/plain';
import type { ApiResult } from '../../../shared/api';
import type { Refused } from '../../plug';
import type { WalletAsk, WalletOutcome, WalletReviewed } from '../../plug/from-wallet';
import { keeper } from '../kept';
import { alone, type Locks } from '../moves/sending/alone';
import { bookOf } from '../moves/sending/book';
import { rowOf } from '../moves/sending/rows';
import type { createSending, SendingDeps } from '../moves/sending/send';
import type { Reading } from '../services';
import { derive, type Store } from '../store';
import type { createFromWallet, FromWalletDeps, Going } from './index';
import { ofUnits, unitsOf } from './steps';

type Address = `0x${string}`;
type Result<T> = ApiResult<T>;
const { desk, quote } = EXAMPLES;
const { poller, vaultRelayer } = desk.contracts as { poller: Address; vaultRelayer: Address };
const USDC = desk.tokens[0]!.address as Address;
/** The same keys on every machine. They hold nothing. */
const OWNER = privateKeyToAccount(viem.keccak256(viem.stringToHex('order stories: sam')));
export const ME = OWNER.address.toLowerCase() as Address;
const ACCOUNT = EXAMPLES.wallet.empty.account.toLowerCase() as Address;
const word = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const LOST = { ok: false, reason: 'uncertain', message: '' } as const;
const says = (code: string, status = 409) => ({ ok: false, reason: 'error', status, message: '', code }) as const;
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const really = setImmediate;

/** One time for everybody. Nothing goes by unless the story says so, and whatever is due then happens one after the other. */
export function clockOf(start: number, tells: (now: number) => void) {
  interface Due {
    readonly at: number;
    readonly order: number;
    readonly does: () => void;
  }
  let [now, order] = [start, 0];
  const due: Due[] = [];
  const settles = async (times = 1) => {
    for (let n = 0; n < times; n += 1) await new Promise<void>((go) => void really(go));
  };
  const later = (ms: number, does: () => void): (() => void) => {
    const one: Due = { at: now + Math.max(0, Math.round(ms)), order: (order += 1), does };
    due.push(one);
    return () => void (due.includes(one) && due.splice(due.indexOf(one), 1));
  };
  return {
    now: () => now,
    later,
    sleep: (ms: number) => new Promise<void>((go) => void later(ms, go)),
    async runs(ms: number): Promise<void> {
      const until = now + ms;
      for (;;) {
        await settles();
        const next = due.reduce<Due | null>((a, b) => (!a || b.at < a.at || (b.at === a.at && b.order < a.order) ? b : a), null);
        if (!next || next.at > until) break;
        due.splice(due.indexOf(next), 1);
        now = Math.max(now, next.at);
        tells(now);
        next.does();
      }
      now = until;
      tells(now);
      await settles();
    },
  };
}
export type Clock = ReturnType<typeof clockOf>;

/** The very same numbers for the same seed. */
export const diceOf = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const store = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => void all.delete(tell)),
    set(next) {
      if (next === now) return;
      now = next;
      for (const tell of all) tell();
    },
  };
};

/** One browser: what its tabs share. */
export interface Device {
  readonly name: string;
  readonly kept: Map<string, string>;
  readonly locks: Locks;
  readonly held: Map<string, { readonly page: Page; readonly free: () => void }>;
  readonly pages: Set<Page>;
}
/** The wallet that is open here. */
interface Open {
  readonly address: string | null;
  readonly chainId: number;
  readonly connected: { readonly provider: { request: unknown } } | null;
}
export interface Page {
  readonly name: string;
  readonly device: Device;
  /** It was closed or loaded anew: nobody reads what it says any more, and nothing it waits for ever comes. */
  isOver: boolean;
  readonly user: Store<string | null> & { set(next: string | null): void };
  /** Which wallet we made for them. Null: nobody has said so yet. */
  readonly made: Store<{
    readonly provider: object | null;
    readonly wallet: { address: string; providerWalletId: string } | null;
  } | null> & {
    set(next: ReturnType<Page['made']['read']>): void;
  };
  readonly walletNow: Store<Open> & { set(next: Open): void };
  readonly sender: Sender;
  readonly read: NodeRead;
  readonly door: Door;
  readonly sign: (request: { kind: string } & Record<string, unknown>) => Promise<SignResult>;
  it: ReturnType<typeof createFromWallet>;
  pays: ReturnType<typeof createSending>;
  book: ReturnType<typeof bookOf>;
  goings: FromWalletDeps['goings'];
  halts: FromWalletDeps['halts'];
  /** What the person is at here right now, so that whoever judges knows for which press something happens. */
  run: Run | null;
}
/** In which page something happens, however many are at something. */
export const turn = new AsyncLocalStorage<Page>();
const pageNow = (): Page => {
  const page = turn.getStore();
  if (!page) throw new Error('this happens in no page');
  return page;
};

// ---- the only place that knows how the app reaches a wallet

/** What each page has for itself of the sender of a made wallet. It is loaded anew with the page. */
export type Sender = Pick<
  typeof import('../../../features/protocol/embedded-wallet/owner-transaction'),
  'sendAsOwner' | 'nextNumber' | 'stillOut' | 'whatBecame'
> &
  Pick<typeof import('../../../features/protocol/embedded-wallet/leaving'), 'walletOf'>;
export const hookup = {
  /** What `moves/sending/pay.ts` takes from the rest of the app. */
  services: {
    api: { read: () => ({}) },
    made: { read: () => pageNow().made.read(), watch: () => () => undefined },
    walletNow: { read: () => pageNow().walletNow.read(), watch: () => () => undefined },
  },
  sign: (request: { kind: string } & Record<string, unknown>) => pageNow().sign(request),
  /** Our own service as a made wallet asks it. */
  ways: () => ({ read: pageNow().read, door: pageNow().door }),
  /** The client of a made wallet, on the sender of this page. */
  client() {
    const page = pageNow();
    const { sender, read, door } = page;
    const wallet = { address: OWNER.address, walletId: 'sam/wallet' };
    const now = Date.now;
    return {
      sendTransaction: (_id: string, asked: WalletTransaction) =>
        sender.sendAsOwner(
          { read, door, viem: async () => viem as never, sign: (unsigned, count) => page.owner(unsigned, count), wait: page.sleep, now },
          wallet,
          asked,
        ),
      next: (chainId: number) => sender.nextNumber({ read, door, now }, wallet.address, chainId),
      waits: (chainId: number, ...taking: unknown[]) =>
        (sender.stillOut as (...asked: unknown[]) => Promise<boolean | null>)({ read, door, now }, wallet.address, chainId, ...taking),
      became: (asked: WalletTransaction) => sender.whatBecame({ read, door, viem: async () => viem as never, now }, wallet, asked),
    };
  },
  /** How an order gets to the wallet, as `next/live/index.ts` hands it over. */
  deps: (
    pay: typeof import('../moves/sending/pay'),
  ): Pick<FromWalletDeps, 'node' | 'reach' | 'quiet' | 'pay' | 'next' | 'waits' | 'became'> => ({
    node: pay.nodeFor,
    reach: async (address, chainId) => pay.nodeFor(address, chainId),
    quiet: pay.paysItself,
    pay: pay.pay,
    next: pay.next,
    waits: pay.waits,
    became: pay.became,
  }),
  /** How a payment to somebody gets to the wallet, as `moves/sending/index.ts` hands it over. A version that knows more of a payment asks for more. */
  pays: (pay: typeof import('../moves/sending/pay')): Pick<SendingDeps, 'node' | 'pay' | 'next' | 'became' | 'ours'> => ({
    ...(pay as { landed?: unknown }),
    node: pay.nodeFor,
    pay: pay.pay,
    next: pay.next,
    became: pay.became,
    ours: pay.paysItself,
  }),
};
export interface Page {
  readonly owner: (
    unsigned: string,
    count: () => Promise<unknown>,
  ) => Promise<{ ok: true; data: string } | { ok: false; failure: 'passkey' }>;
  readonly sleep: (ms: number) => Promise<void>;
}

// ---- what a story is

export type Wallet = 'made' | 'brought';
export type Tab = 0 | 1 | 2;
type Mine = 'before' | 'after' | 'down';
/** `quiet`: it is handed in, and only that answer is lost. */
type HandsIn = Mine | 'late' | 'quiet';
export type Does =
  | { readonly does: 'order'; readonly tab: Tab; readonly what: number; readonly anyway: boolean }
  | { readonly does: 'pay'; readonly tab: Tab; readonly amount: string }
  | { readonly does: 'go on'; readonly tab: Tab; readonly which: number }
  | { readonly does: 'put away'; readonly tab: Tab; readonly which: number }
  | { readonly does: 'allow nothing'; readonly tab: Tab }
  /** `for`: so long it is closed before that. */
  | { readonly does: 'load anew'; readonly tab: Tab; readonly for?: number }
  | { readonly does: 'sign out'; readonly tab: Tab; readonly back: number }
  | { readonly does: 'take back a block' }
  | { readonly does: 'another one of that number wins' }
  | { readonly does: 'the network forgets' }
  /** Whatever is signed can still go in, however long ago a node lost it. */
  | { readonly does: 'what it forgot comes back' }
  /** It thinks that there is one more of this wallet than anybody sent, so the next one leaves a gap. */
  | { readonly does: 'the network counts one too many'; readonly for: number }
  | { readonly does: 'the fee rises'; readonly for: number }
  | { readonly does: 'no blocks'; readonly for: number }
  | { readonly does: 'a block' }
  | { readonly does: 'the next one is turned down' }
  | { readonly does: 'the network is silent'; readonly for: number }
  | { readonly does: 'our service'; readonly how: Mine; readonly for: number }
  | { readonly does: 'whoever hands in'; readonly how: HandsIn; readonly for: number }
  | {
      readonly does: 'the wallet';
      readonly how: 'says no' | 'loses the answer' | 'never sends' | 'takes its own number';
      readonly for: number;
    }
  | { readonly does: 'the wallet sends it dearer' }
  | { readonly does: 'the wallet cancels it' };
export type Move = Does & { readonly after: number };
export interface Story {
  readonly seed: number;
  readonly wallet: Wallet;
  /** What an order that is over still left allowed to those who trade signed orders. The next one of that size has nothing more to send, only to sign. */
  readonly had: 0 | 500 | 900;
  readonly moves: readonly Move[];
}
export type Ask = WalletAsk | { readonly do: 'pay'; readonly amount: string };
export const ASKS: readonly WalletAsk[] = [
  { do: 'now', side: 'buy', coin: 'ETH', give: '500', opened: 1 },
  { do: 'at price', side: 'buy', coin: 'ETH', give: '900', price: '1800', days: 30, opened: 1 },
  { do: 'repeat', side: 'buy', coin: 'ETH', give: '100', every: 'week', times: 4, opened: 1 },
  { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 },
];

interface Dice {
  readonly is: Wallet;
  readonly tab: Tab;
  readonly of: <T>(all: readonly T[]) => T;
}
const losesIt = (is: Wallet, ms: number): Does =>
  is === 'made' ? { does: 'whoever hands in', how: 'quiet', for: ms } : { does: 'the wallet', how: 'loses the answer', for: ms };
/** How each of the known faults begins. A story takes one of them and goes on from there by itself. */
const SCENES: readonly ((dice: Dice) => readonly Move[])[] = [
  // No answer comes, the order is turned down, somebody goes on with it, and then its block is taken back.
  ({ is, of }) => [
    { does: 'no blocks', for: 60_000, after: 100 },
    { ...losesIt(is, 40_000), after: 100 },
    { does: 'order', tab: 0, what: of([2, 3]), anyway: true, after: 500 },
    { does: 'no blocks', for: 60_000, after: 25_000 },
    { does: 'a block', after: 6_000 },
    ...of<readonly Move[]>([[], [], [{ does: 'load anew', tab: 0, after: 1_000 }]]),
    ...of<readonly Move[]>([[], [losesIt(is, 40_000)].map((one) => ({ ...one, after: 100 }))]),
    { does: 'no blocks', for: 60_000, after: 100 },
    { does: 'the next one is turned down', after: 100 },
    { does: 'go on', tab: 0, which: 0, after: 7_000 },
    { does: 'a block', after: of([14_000, 20_000]) },
    { does: 'go on', tab: 0, which: 0, after: of([2_000, 6_000, 14_000]) },
    { does: 'take back a block', after: of([6_000, 12_000]) },
    { does: 'a block', after: 6_000 },
    { does: 'a block', after: 6_000 },
  ],
  // An order waits in the network for a long time, and another one is ordered that is only signed.
  ({ of, tab }) => [
    { does: 'no blocks', for: 900_000, after: 100 },
    { does: 'pay', tab: 0, amount: '20', after: 200 },
    { does: 'load anew', tab: 0, after: 22_000 },
    { does: 'order', tab, what: of([0, 1]), anyway: true, after: of([20_000, 330_000, 330_000]) },
    { does: 'order', tab: of([0, 1]), what: of([0, 1]), anyway: true, after: of([20_000, 330_000]) },
    { does: 'a block', after: 30_000 },
  ],
  ({ of, tab }) => [
    { does: 'order', tab: 0, what: of([2, 3]), anyway: true, after: 100 },
    { does: 'no blocks', for: 900_000, after: of([26_000, 32_000]) },
    { does: 'load anew', tab: 0, after: 15_000 },
    { does: 'order', tab, what: of([0, 1]), anyway: true, after: of([330_000, 330_000, 60_000]) },
    { does: 'a block', after: 30_000 },
  ],
  // An order goes in just when somebody puts it away or goes on with it somewhere else.
  ({ is, of }) => [
    { ...losesIt(is, 60_000), after: 100 },
    { does: 'order', tab: 0, what: of([2, 3]), anyway: true, after: 100 },
    { does: 'go on', tab: 0, which: 0, after: of([40_000, 50_000]) },
    { does: 'no blocks', for: 60_000, after: 14_000 },
    { does: 'load anew', tab: 0, after: 6_000 },
    { does: 'go on', tab: 0, which: 0, after: 4_000 },
    { does: of(['put away', 'go on'] as const), tab: 2, which: 0, after: of([200, 2_000, 5_000]) },
    { does: 'a block', after: of([200, 1_000, 3_000]) },
  ],
  // Somebody closes the page while a payment has no answer, and another one takes its number before they come back.
  ({ is, of }) => [
    { does: 'no blocks', for: 900_000, after: 100 },
    { ...losesIt(is, 40_000), after: 100 },
    { does: 'pay', tab: 0, amount: '20', after: 500 },
    { does: 'load anew', tab: 0, for: 800_000, after: of([9_000, 14_000]) },
    ...['30', '45', '30', '45'].map((amount, n): Move => ({ does: 'pay', tab: 2, amount, after: n === 0 ? 420_000 : 22_000 })),
    ...[0, 1, 2, 3, 4].map((n): Move => ({ does: 'a block', after: n === 0 ? 40_000 : 2_000 })),
  ],
];
/** They go on twice, on one device and then on another, while the first of the three orders is still out. It comes in the middle of the last one. */
const TWICE: (typeof SCENES)[number] = ({ is, of }) => [
  { ...losesIt(is, 60_000), after: 100 },
  { does: 'order', tab: 0, what: of([2, 3]), anyway: true, after: 100 },
  { does: 'load anew', tab: 0, after: of([22_000, 34_000]) },
  { does: 'a block', after: of([3_000, 40_000]) },
  { does: 'no blocks', for: 900_000, after: 100 },
  { does: 'take back a block', after: of([1_000, 9_000]) },
  { does: 'go on', tab: 0, which: 0, after: of([8_000, 30_000]) },
  { does: 'load anew', tab: 0, after: of([20_000, 60_000]) },
  { does: 'go on', tab: of([0, 1, 2, 2]), which: 0, after: 15_000 },
  { does: 'a block', after: of([2_000, 9_000, 20_000, 30_000]) },
];

/** Up to three payments in a row wait and are forgotten, or one is sent behind a gap. The last one is paid once more, and the old one comes back. */
const FORGOTTEN: (typeof SCENES)[number] = ({ of }) => {
  const sums = of([['20'], ['20', '30'], ['20', '30'], ['30', '20', '45']] as const);
  const last = sums.at(-1)!;
  const isGap = of([true, false, false]);
  const gone = of<readonly Move[]>([
    [],
    [{ does: 'load anew', tab: 0, after: 3_000 }],
    [{ does: 'load anew', tab: 0, for: 200_000, after: 3_000 }],
    [{ does: 'sign out', tab: 0, back: 20_000, after: 3_000 }],
  ]);
  const tab = of([0, 0, 1, 2] as const);
  return [
    { does: 'no blocks', for: 1_800_000, after: 100 },
    ...(isGap ? [{ does: 'the network counts one too many', for: 30_000, after: 100 } as const] : []),
    ...(isGap ? [last] : sums).map((amount, n): Move => ({ does: 'pay', tab: 0, amount, after: n === 0 ? 300 : 24_000 })),
    ...(isGap ? [] : [{ does: 'the network forgets', after: 26_000 } as const]),
    ...gone,
    { does: 'pay', tab, amount: last, after: of([560_000, 560_000, 60_000]) },
    { does: 'pay', tab, amount: last, after: 24_000 },
    { does: 'a block', after: 26_000 },
    { does: 'what it forgot comes back', after: of([1_000, 6_000]) },
    ...[0, 1, 2].map((): Move => ({ does: 'a block', after: 3_000 })),
  ];
};

/** An order goes out behind something that the network then forgets, or behind a number that nobody ever took. They go on with it somewhere else. */
const BEHIND: (typeof SCENES)[number] = ({ of }) => {
  const isGap = of([true, true, false]);
  const wait = of([6_000, 60_000, 400_000]);
  return [
    { does: 'no blocks', for: 1_800_000, after: 100 },
    ...(isGap
      ? [{ does: 'the network counts one too many', for: 40_000, after: 100 } as const]
      : [{ does: 'pay', tab: of([1, 2] as const), amount: '45', after: 21_000 } as const]),
    { does: 'order', tab: 0, what: of([2, 3]), anyway: true, after: isGap ? 200 : 100 },
    ...(isGap ? [] : [{ does: 'the network forgets', after: of([24_000, 34_000]) } as const]),
    ...of<readonly Move[]>([
      [],
      [{ does: 'load anew', tab: 0, after: 34_000 }],
      [{ does: 'sign out', tab: 0, back: 20_000, after: 34_000 }],
    ]),
    { does: 'go on', tab: of([0, 1, 2, 2]), which: 0, after: 24_000 + wait },
    { does: 'a block', after: 30_000 },
    { does: 'what it forgot comes back', after: of([1_000, 6_000]) },
    ...[0, 1, 2].map((): Move => ({ does: 'a block', after: 3_000 })),
  ];
};

type Makes = readonly (readonly [number, (of: Dice['of'], span: () => number) => Does])[];
const OURS: Makes = [
  [2.5, (of, span) => ({ does: 'whoever hands in', how: of(['before', 'after', 'down', 'late', 'quiet', 'quiet'] as const), for: span() })],
];
const THEIRS: Makes = [
  [
    2.5,
    (of, span) => ({
      does: 'the wallet',
      how: of(['says no', 'loses the answer', 'loses the answer', 'never sends', 'takes its own number'] as const),
      for: span(),
    }),
  ],
  [1, () => ({ does: 'the wallet sends it dearer' })],
  [1, () => ({ does: 'the wallet cancels it' })],
];

export function storyOf(seed: number, wallet?: Wallet): Story {
  const roll = diceOf(seed * 7_919 + 13);
  const of = <T>(all: readonly T[]): T => all[Math.floor(roll() * all.length)]!;
  const tab = (): Tab => (roll() < 0.6 ? 0 : of([1, 2] as const));
  const span = () => of([2_000, 8_000, 20_000, 45_000, 120_000]);
  const is = wallet ?? (roll() < 0.6 ? 'made' : 'brought');
  const ways: readonly (readonly [number, () => Does])[] = [
    [2.5, () => ({ does: 'pay', tab: tab(), amount: of(['20', '20', '30', '45']) })],
    [5, () => ({ does: 'order', tab: tab(), what: of([0, 1, 2, 2, 2, 3, 3]), anyway: roll() < 0.6 })],
    [6, () => ({ does: 'go on', tab: tab(), which: Math.floor(roll() * 3) })],
    [1.2, () => ({ does: 'put away', tab: tab(), which: Math.floor(roll() * 3) })],
    [0.4, () => ({ does: 'allow nothing', tab: tab() })],
    [2, () => ({ does: 'load anew', tab: tab() })],
    [1, () => ({ does: 'sign out', tab: tab(), back: of([1_000, 20_000]) })],
    [3, () => ({ does: 'take back a block' })],
    [1, () => ({ does: 'another one of that number wins' })],
    [0.5, () => ({ does: 'the network forgets' })],
    [0.7, () => ({ does: 'the fee rises', for: span() })],
    [2, () => ({ does: 'no blocks', for: of([20_000, 60_000, 330_000, 400_000]) })],
    [3, () => ({ does: 'a block' })],
    [2, () => ({ does: 'the next one is turned down' })],
    [1, () => ({ does: 'the network is silent', for: span() })],
    [1.5, () => ({ does: 'our service', how: of(['before', 'after', 'down'] as const), for: span() })],
    ...(is === 'made' ? OURS : THEIRS).map(([n, make]) => [n, () => make(of, span)] as const),
  ];
  const all = ways.reduce((sum, [n]) => sum + n, 0);
  const one = (): Does => {
    let at = roll() * all;
    for (const [n, make] of ways) if ((at -= n) < 0) return make();
    return { does: 'a block' };
  };
  // Most of it happens while the page is still at the thing before.
  /** Some things happen to somebody right after another one. */
  const then = (last: Does): Does | null => {
    const tab_ = 'tab' in last ? last.tab : 0;
    const on = (): Does => ({ does: 'go on', tab: roll() < 0.8 ? tab_ : tab(), which: 0 });
    switch (last.does) {
      case 'order':
      case 'go on':
        return roll() < 0.35
          ? of<Does>([
              { does: 'load anew', tab: tab_ },
              { does: 'load anew', tab: tab_ },
              { does: 'sign out', tab: tab_, back: 1_000 },
              { does: 'the next one is turned down' },
              { does: 'no blocks', for: of([20_000, 60_000, 330_000]) },
            ])
          : null;
      case 'load anew':
      case 'sign out':
        return roll() < 0.6 ? on() : null;
      case 'the next one is turned down':
        return roll() < 0.4 ? { does: 'a block' } : null;
      case 'a block':
        return roll() < 0.5 ? of<Does>([on(), { does: 'take back a block' }]) : null;
      default:
        return null;
    }
  };
  const gap = () =>
    Math.floor(
      of([30, 200, 700, 700, 1_500, 1_500, 3_000, 3_000, 6_000, 6_000, 10_000, 14_000, 25_000, roll() < 0.3 ? 320_000 : 9_000]) *
        (0.5 + roll()),
    );
  const moves: Move[] = [];
  const [had, some] = [of([0, 0, 500, 900] as const), roll() < 0.5 ? of(SCENES)({ is, of, tab: tab() }) : []];
  // By dice of its own, so that a seed which found something before still plays what it did then.
  const own = diceOf(~seed);
  const [isTwice, isForgotten] = [own() < 0.06, own() < 0.06];
  const mine = <T>(all: readonly T[]): T => all[Math.floor(own() * all.length)]!;
  // Seeds from before this scene go on playing what they did.
  const late = diceOf(~seed ^ 0x5bd1e995);
  const isBehind = seed >= 21_000_000 && late() < 0.1;
  const other = <T>(all: readonly T[]): T => all[Math.floor(late() * all.length)]!;
  const usual = isTwice ? TWICE({ is, of, tab: 0 }) : isForgotten && is === 'made' ? FORGOTTEN({ is, of: mine, tab: 0 }) : some;
  const scene = isBehind ? BEHIND({ is, of: other, tab: 0 }) : usual;
  if (scene.length === 0) moves.push({ does: 'order', tab: 0, what: of([1, 2, 2, 3]), anyway: false, after: 100 });
  // What often goes wrong begins as somebody would meet it, and anything else can happen in between.
  for (const { after, ...it } of scene) {
    if (moves.length > 0 && roll() < 0.12) moves.push({ ...one(), after: 300 + Math.floor(roll() * 3_000) });
    moves.push({ ...it, after: Math.floor(after * (0.6 + roll() * 0.8)) });
  }
  for (let n = 4 + Math.floor(roll() * 14); n > 0; n -= 1) moves.push({ ...(then(moves.at(-1)!) ?? one()), after: gap() });
  // What was forgotten is still signed. Sooner or later it can be there again.
  const lost = moves.findIndex((one) => one.does === 'the network forgets');
  if (lost >= 0 && !moves.some((one) => one.does === 'what it forgot comes back') && own() < 0.6)
    moves.splice(lost + 1 + Math.floor(own() * (moves.length - lost)), 0, { does: 'what it forgot comes back', after: 2_000 });
  return { seed, wallet: is, had, moves };
}

// ---- who judges

/** One time that somebody confirmed an order. Whatever is pressed later for the same card belongs to it. */
export interface Press {
  readonly n: number;
  readonly ask: Ask;
  readonly at: number;
}
/** What a page does for one press at a time, from the press until the person hears something. */
export interface Run {
  readonly press: Press;
  readonly page: Page;
  readonly began: number;
  readonly visit: string | null;
  /** The other orders that waited in the network when this began. */
  readonly beside: ReadonlySet<string>;
}
interface Sent {
  readonly hash: string;
  readonly nonce: number;
  readonly press: Press;
  readonly page: Page;
  readonly at: number;
  /** The order that it places, or the payment that it is. Null: it is a permission. */
  readonly places: string | null;
  readonly data: string;
  /** The wallet took another number than the one it was given. */
  readonly own: boolean;
  /** The network had it right after it was sent. Two payments that are the same in every field have one hash. */
  got: boolean;
}
export type Kind =
  | 'twice, by a number of its own'
  | 'twice, the lost one came back'
  | 'twice'
  | 'told nothing'
  | 'told nothing of a permission'
  | 'beside'
  | 'told it is there'
  | 'card'
  | 'told it is in the wallet'
  | 'locked out'
  | 'threw';
export interface Fault {
  readonly kind: Kind;
  readonly words: string;
}
const isTransfer = (data: string): boolean => data.startsWith('0xa9059cbb');
/** Every permission is taken away, which belongs to no order. */
const takesAway = (data: string): boolean => /^0x095ea7b3[0-9a-f]{64}0{64}$/i.test(data);
/** It sends them to where the order stands, or to press the same once more. */
const TO_LOOK = /look at it again in a moment|nothing was sent\. try again/i;
const DENIES = /nothing (?:more )?(?:was (?:ordered|sent)|left|of this one left)|never took effect|it never got there/i;
const ORDERS_ONLY = /nothing was ordered|this page ordered nothing|nothing of this one left/i;
/** They may still know that something else went before. */
const NO_MORE = /nothing more was (?:ordered|sent)/i;
/** Another tab may be at it too, so it speaks of this page alone, and of the time since they went on with it here. */
const THIS_PAGE = /this page (?:ordered|sent) nothing more/i;
/** These send nobody to order again: they say where to look first. */
const LOOKS_FIRST: readonly string[] = [
  'next.busy',
  'next.on_its_way',
  'next.one_is_open',
  'next.other_account',
  'next.halted',
  'wallet.in_doubt',
];

export function judgeOf(chain: Network, clock: Clock, log: (words: string) => void, isMade = true) {
  const faults: Fault[] = [];
  const wrong = (kind: Kind, words: string): void => {
    if (faults.some((one) => one.kind === kind && one.words === words)) return;
    faults.push({ kind, words });
    log(`!! ${kind}: ${words}`);
  };
  /** Of each draft what the network would have to see for it to be there. Null: it is signed only. */
  const drafts = new Map<string, { readonly rule: string | null }>();
  const owns = new Map<string, Press>();
  const sent: Sent[] = [];
  /** What the order book of our service took. */
  const posted: { readonly id: string; readonly press: Press; readonly page: Page; readonly at: number }[] = [];
  const told: {
    readonly kind: Kind;
    readonly press: Press;
    readonly at: number;
    readonly words: string;
    readonly hashes: readonly Sent[];
  }[] = [];
  const accepted: { readonly press: Press; readonly id: string }[] = [];
  let presses = 0;
  const bad = new Set<string>();
  /** Payments of which it was true to say that their money is in the wallet. */
  const wasSo = new Set<string>();
  const nonceOf = (raw: Raw) => readsTx(raw).nonce ?? 0;
  /** Ever in a block, also in one that was taken back. */
  const beenIn = new Set<string>();
  /** In a block and it did what it says. */
  const works = (hash: string): boolean => chain.mined.has(hash) && !bad.has(hash);
  /** It ever got there, and not only another one that is the very same. */
  const gotThere = (one: Sent): boolean =>
    chain.ever.has(one.hash) && (one.got || !sent.some((other) => other.hash === one.hash && other.press !== one.press));
  const canLand = (one: Sent): boolean => gotThere(one) && (works(one.hash) || chain.waiting.has(one.hash));
  const short = (press: Press) => `press ${press.n} (${press.ask.do})`;
  return {
    faults,
    wrong,
    drafts,
    owns,
    bad,
    sent,
    posted,
    press: (ask: Ask): Press => ({ n: (presses += 1), ask, at: clock.now() }),
    run: (page: Page, press: Press): Run => ({
      press,
      page,
      began: clock.now(),
      visit: page.user.read(),
      beside: new Set(sent.filter((one) => one.places && one.press !== press && chain.waiting.has(one.hash)).map((one) => one.hash)),
    }),
    /** This page is at that order now, so the order belongs to what is pressed there. */
    names(page: Page, id: string): void {
      const run = page.run;
      if (run && !owns.has(id.toLowerCase())) owns.set(id.toLowerCase(), run.press);
    },
    /**
     * An order leaves that is only signed. It takes nobody's number, so it can't rule out anything that is still on its way, and spends the same money at any
     * moment.
     */
    leaves(page: Page, id: string): void {
      const run = page.run;
      const press = owns.get(id);
      if (!run || !press) return;
      // One that comes after a number which nobody has any more waits for good, and no network counts it.
      const numbers = new Set([...chain.waiting.values()].map(nonceOf));
      const isCounted = (n: number): boolean =>
        n < chain.usedBelow(0) || (numbers.has(n) && (n === chain.usedBelow(0) || isCounted(n - 1)));
      // Their wallet can have sent the very same thing dearer, and one of the two is in: the other one can only take its place.
      const isInAlready = ({ nonce, data }: Sent): boolean => sent.some((x) => x.nonce === nonce && x.data === data && works(x.hash));
      const other = sent.find(
        (one) =>
          run.beside.has(one.hash) && chain.waiting.has(one.hash) && one.press !== press && isCounted(one.nonce) && !isInAlready(one),
      );
      if (other) wrong('beside', `the order of ${short(press)} leaves while that of ${short(other.press)} still waits in the network`);
    },
    /** `data`: what the transaction does. */
    goesOut(page: Page, { hash, nonce, data, own = false }: { hash: string; nonce: number; data: string; own?: boolean }): void {
      const [now, order] = [page.run?.press, [...drafts].find(([, { rule }]) => rule !== null && data.toLowerCase().includes(rule))?.[0]];
      const places = order ?? (now?.ask.do === 'pay' && isTransfer(data) ? `payment ${now.n}` : null);
      if (places) this.names(page, places);
      const press = places ? owns.get(places) : page.run?.press;
      if (!press || takesAway(data)) return;
      if (!sent.some((one) => one.hash === hash && one.page === page && one.at === clock.now()))
        sent.push({ hash, nonce, press, page, at: clock.now(), places, data, own, got: false });
    },
    /** What was just sent under this hash is there now. */
    got(hash: string): void {
      const one = sent.filter((x) => x.hash === hash).at(-1);
      if (one && chain.ever.has(hash)) one.got = true;
    },
    takes(page: Page, id: string): void {
      this.names(page, id);
      const press = owns.get(id);
      if (press && !posted.some((one) => one.id === id)) {
        posted.push({ id, press, page, at: clock.now() });
        this.leaves(page, id);
      }
    },
    /** How often what was pressed once is there. */
    counts(): void {
      for (const hash of chain.mined.keys()) beenIn.add(hash);
      const there = new Map<Press, string[]>();
      const add = (press: Press, what: string) => there.set(press, [...(there.get(press) ?? []), what]);
      for (const one of new Map(sent.filter(gotThere).map((x) => [x.hash, x])).values())
        if (one.places && works(one.hash)) add(one.press, `${one.places.slice(0, 8)} under number ${one.nonce}`);
      for (const one of posted) add(one.press, `${one.id.slice(0, 8)} signed`);
      for (const [press, all] of there)
        if (all.length > 1)
          wrong(
            sent.some((one) => one.press === press && one.own && works(one.hash)) ? 'twice, by a number of its own' : 'twice',
            `${short(press)} is there ${all.length} times: ${all.join(', ')}`,
          );
      // Of the very same payment a later one has a lower number: that one was sent instead of the first, which the network had lost. Both went in.
      const paid = [...new Map(sent.filter((one) => one.places && works(one.hash)).map((one) => [one.hash, one])).values()];
      for (const one of paid) {
        const old = paid.find((x) => x.data === one.data && x.hash !== one.hash && x.at < one.at && x.nonce > one.nonce);
        if (old)
          wrong(
            isMade ? 'twice, the lost one came back' : 'twice, by a number of its own',
            `${short(one.press)} went in under number ${one.nonce}, and so did the same of ${short(old.press)} under number ${old.nonce}, which was lost before`,
          );
      }
      // Whoever heard that there is nothing may have ordered it again since.
      for (const one of told) {
        const landed = one.hashes.find((x) => works(x.hash) && !again(one, x));
        if (landed) wrong(one.kind, `${short(one.press)} heard “${one.words}”, and its transaction ${landed.nonce} went in`);
      }
    },
    /** What the person hears of one press. */
    hears(run: Run, said: { ok: boolean; code?: string; words: string; id?: string }): void {
      const { press, page } = run;
      log(
        `${page.name} hears of ${short(press)}: ${said.ok ? 'yes' : 'no'}${said.code ? ` ${said.code}` : ''} ${said.words.slice(0, 160)}`,
      );
      if (said.ok && !said.words && said.id) accepted.push({ press, id: said.id });
      if (!said.ok && page.user.read() === run.visit && THIS_PAGE.test(said.words)) {
        const its = sent.filter((one) => one.press === press && one.page === page && one.at >= run.began);
        // "More" is said of what came after a permission that was in a block, and no order can come of one that the network turned down.
        const one = its.find((x) => canLand(x) && (x.places !== null || !beenIn.has(x.hash)));
        if (one) wrong('told nothing', `${short(press)} hears “${said.words}”, and this very page sent its transaction ${one.nonce}`);
        const late = its.filter((x) => x.places !== null && !canLand(x) && !chain.mined.has(x.hash));
        if (late.length > 0) told.push({ kind: 'told nothing', press, at: clock.now(), words: said.words.slice(0, 70), hashes: late });
        if (posted.some((x) => x.press === press && x.page === page && x.at >= run.began))
          wrong('told nothing', `${short(press)} hears “${said.words}”, and our service has the order from this very page`);
      }
      if (said.ok || page.user.read() !== run.visit || LOOKS_FIRST.includes(said.code ?? '') || !DENIES.test(said.words)) return;
      // What another device sent nobody can know here. They see it there, and the words speak of what happened here.
      const near = sent.filter((one) => one.press === press && one.page.device === page.device);
      // "Nothing more was sent" speaks of the time since they went on with it, whichever tab sent it. What had gone out before stands on its card.
      const isNew = (one: Sent): boolean => !NO_MORE.test(said.words) || one.at >= run.began;
      const orders = near.filter((one) => one.places !== null && isNew(one));
      // A permission counts only for the press that gave it, and only the last thing which that one sent.
      // What the wallet sends once more for a higher fee is as old as it was.
      const last = [...near].sort((a, b) => a.at - b.at).findLast((one) => one.at >= run.began);
      if (TO_LOOK.test(said.words) && !last) return;
      const permissions = last && last.places === null && !ORDERS_ONLY.test(said.words) && !NO_MORE.test(said.words) ? [last] : [];
      for (const [kind, its] of [
        ['told nothing', orders],
        ['told nothing of a permission', permissions],
      ] as const) {
        const now = its.find(canLand);
        if (now)
          wrong(
            kind,
            `${short(press)} hears “${said.words}”, and its transaction ${now.nonce} is ${works(now.hash) ? 'in a block' : 'on its way'}`,
          );
        else if (its.length > 0) told.push({ kind, press, at: clock.now(), words: said.words.slice(0, 70), hashes: its });
      }
      // "Nothing more was ordered" speaks of what came since they went on with it.
      const since = NO_MORE.test(said.words) ? run.began : 0;
      if (posted.some((one) => one.press === press && one.page.device === page.device && one.at >= since))
        wrong('told nothing', `${short(press)} hears “${said.words}”, and our service has the order`);
    },
    /** A payment that stands on the screen as money that is still in the wallet. */
    rows(page: Page): void {
      if (page.isOver || page.user.read() === null) return;
      for (const entry of page.book.list()) {
        const press = owns.get(entry.id);
        if (!press || entry.count === null || entry.is !== 'over' || wasSo.has(entry.id)) continue;
        const { now, words } = rowOf(entry, {}, clock.now()).move;
        if (now.where !== 'wallet') continue;
        const its = sent.filter((one) => one.press === press && one.page.device === page.device);
        const one = its.find(canLand);
        if (one)
          wrong(
            'told it is in the wallet',
            `${short(press)} stands there as “${now.words}”, and its transaction ${one.nonce} is ${works(one.hash) ? 'in a block' : 'on its way'}`,
          );
        // The very money that it names went out as another payment under the same number.
        const those = sent.filter((x) => x.press !== press && x.nonce === entry.count && x.press.ask.do === 'pay');
        // The network had forgotten it, and nothing else had its number yet: that was true, and stays so.
        if (!one && !those.some((x) => chain.waiting.has(x.hash) || works(x.hash))) wasSo.add(entry.id);
        const other = those.find((x) => works(x.hash));
        if (other && its.some((x) => x.nonce === entry.count && x.hash !== other.hash && gotThere(x)))
          wrong(
            'told it is in the wallet',
            `${short(press)} stands there as “${words}. ${now.words}”, and the payment of ${short(other.press)} went out with its number`,
          );
      }
    },
    /** Everything that stands on this page now. */
    sees(page: Page): void {
      this.cards(page);
      this.rows(page);
    },
    /** The card of an order that this page has kept itself says that nothing was ordered. */
    cards(page: Page): void {
      if (page.isOver || page.user.read() === null) return;
      const items = page.it.items.read();
      if (!('value' in items)) return;
      const kept = page.goings.read();
      const own = new Set(('value' in kept ? kept.value : []).map((g: Going) => g.id.toLowerCase()));
      for (const item of items.value) {
        const press = owns.get(item.id.toLowerCase());
        if (!press || !own.has(item.id.toLowerCase()) || !item.words || !/nothing was ordered/i.test(item.words)) continue;
        const one = sent.find((x) => x.places === item.id.toLowerCase() && canLand(x));
        if (one)
          wrong(
            'card',
            `the card of ${short(press)} says that nothing was ordered, and its transaction ${one.nonce} is ${works(one.hash) ? 'in a block' : 'on its way'}`,
          );
      }
    },
    ends(): void {
      this.counts();
      for (const { press, id } of accepted) {
        const its = sent.filter((one) => one.places === id);
        const isThere = posted.some((one) => one.id === id) || its.some((one) => works(one.hash));
        // Somebody who takes it back in the wallet itself, or a network that forgets it, isn't the page's doing.
        const isTaken = its.some((one) => [...chain.mined].some(([hash, raw]) => hash !== one.hash && nonceOf(raw) === one.nonce));
        if (
          !isThere &&
          !isTaken &&
          its.every((one) => chain.waiting.has(one.hash) || !bad.has(one.hash)) &&
          !its.some((one) => !chain.mined.has(one.hash))
        )
          wrong('told it is there', `${short(press)} heard that it is ordered, and it is nowhere`);
      }
    },
  };
  /** The same transaction was handed in once more after that, by somebody who pressed again. */
  function again(one: { readonly press: Press; readonly at: number }, x: Sent): boolean {
    return sent.some((other) => other.hash === x.hash && other.at > one.at);
  }
}
export type Judge = ReturnType<typeof judgeOf>;

// ---- the world

export interface Load {
  readonly create: typeof createFromWallet;
  readonly pay: typeof import('../moves/sending/pay');
  readonly pays: typeof createSending;
  /** The sender of a made wallet as a page that was just loaded has it. */
  readonly sender: () => Promise<Sender>;
}
const PLAIN_MS = 40;
const readTx = new Map<string, ReturnType<typeof viem.parseTransaction<Raw>>>();
/** Each is read once, however often it is asked about. */
const readsTx = (raw: Raw) => {
  const is = readTx.get(raw) ?? viem.parseTransaction(raw);
  if (readTx.size > 5_000) readTx.clear();
  readTx.set(raw, is);
  return is;
};

export function worldOf(story: Story, clock: Clock, load: Load, log: (words: string) => void) {
  const roll = diceOf(story.seed * 104_729 + 7);
  const chain = network(CHAIN, ME);
  const judge = judgeOf(chain, clock, log, story.wallet === 'made');
  const ours = ourService(chain, ME, clock.now);
  const isMade = story.wallet === 'made';
  const how = {
    service: 'works' as 'works' | Mine,
    wallet: 'sends' as 'sends' | 'says no' | 'loses the answer' | 'never sends' | 'takes its own number',
    isSilent: false,
    /** Nobody hears whether what was handed in got there. */
    isQuiet: false,
    isStill: false,
    turnsDown: false,
  };
  /** Until when each trouble lasts, so that a later one isn't ended by an earlier one. */
  const lasts = new Map<string, number>();
  const trouble = (name: string, ms: number, begins: () => void, ends: () => void): void => {
    const until = clock.now() + ms;
    lasts.set(name, until);
    begins();
    clock.later(ms, () => void (lasts.get(name) === until && ends()));
  };
  const slow = (): number => (roll() < 0.08 ? 1_500 + roll() * 3_000 : PLAIN_MS * (0.3 + roll() * 6));
  /** An answer gets back only to a page that is still there. */
  const gets = async <T>(page: Page, does: () => T | Promise<T>): Promise<T> => {
    await clock.sleep(slow());
    if (page.isOver) return never<T>();
    const answer = await does();
    await clock.sleep(slow() / 2);
    return page.isOver ? never<T>() : answer;
  };

  // ---- what the network says
  /** Its hash, and the block in which it was turned down. In another block it may work. */
  const failed = new Map<string, string>();
  const blockOfHash = async (hash: string): Promise<string | null> => {
    const receipt = (await chain.read('eth_getTransactionReceipt', [hash], CHAIN)) as { blockHash?: string } | null;
    return receipt?.blockHash ?? null;
  };
  /** What a node tells of a block when it is asked for everything in it. */
  const inBlock = async (block: unknown) => {
    const all = await Promise.all(
      [...chain.mined].map(async ([hash, raw]) => ({ hash, tx: readsTx(raw), block: await blockOfHash(hash) })),
    );
    return all.flatMap(({ hash, tx, block: its }) =>
      its === (block as { hash: string }).hash
        ? [{ hash, from: ME, to: tx.to, nonce: viem.toHex(tx.nonce ?? 0), value: viem.toHex(tx.value ?? 0n), input: tx.data ?? '0x' }]
        : [],
    );
  };
  /** What took effect so far, as long as no block comes or goes. */
  let effects: ReturnType<typeof readsTx>[] | null = null;
  const looksAnew = async (): Promise<void> => {
    effects = null;
    const is: string[] = [];
    for (const [hash, block] of failed) if (chain.mined.has(hash) && (await blockOfHash(hash)) === block) is.push(hash);
    judge.bad.clear();
    for (const hash of is) judge.bad.add(hash);
    effects = null;
    judge.counts();
  };
  /** What took effect, the earliest first. `used`: so many of this wallet were in then. */
  const worked = (used = Infinity) =>
    (effects ??= [...chain.mined]
      .filter(([hash]) => !judge.bad.has(hash))
      .map(([, raw]) => readsTx(raw))
      .sort((a, b) => (a.nonce ?? 0) - (b.nonce ?? 0))).filter((tx) => (tx.nonce ?? 0) < used);
  const starts = new Map<string, string>();
  const allowed = (token: string, spender: string, used?: number): bigint => {
    const pair = `${token} ${spender}`;
    const start =
      starts.get(pair) ??
      approve(token as Address, spender as Address, 0n)
        .callData.slice(0, 74)
        .toLowerCase();
    starts.set(pair, start);
    const last = worked(used)
      .filter((tx) => same(tx.to ?? '', token) && (tx.data ?? '').toLowerCase().startsWith(start))
      .at(-1);
    if (last) return BigInt(`0x${last.data!.slice(74)}`);
    return same(token, USDC) && same(spender, vaultRelayer) ? BigInt(story.had) * 1_000_000n : 0n;
  };
  const isPlaced = (id: string, used?: number): boolean => {
    const rule = judge.drafts.get(id)?.rule;
    return !!rule && worked(used).some((tx) => (tx.data ?? '').toLowerCase().includes(rule));
  };
  const calls = ({ to, data }: { to: string; data: string }): string | null => {
    const asked = data.toLowerCase();
    if (same(to, desk.contracts.composable))
      return word([...judge.drafts.keys()].some((id) => asked.endsWith(id.slice(2)) && isPlaced(id)) ? 1n : 0n);
    if (asked === accountCall(ME).callData.toLowerCase()) return `0x${ACCOUNT.slice(2).padStart(64, '0')}`;
    if (!asked.startsWith('0xdd62ed3e')) return null;
    const [owner, spender] = [`0x${asked.slice(34, 74)}`, `0x${asked.slice(98, 138)}`];
    return word(same(owner, ME) ? allowed(to, spender) : neededOf(to));
  };
  const nodeOf =
    (page: () => Page): NodeRead =>
    (method, params, chainId) =>
      gets(page(), async () => {
        if (how.isSilent) return undefined;
        if ((method as string) === 'eth_call') return calls(params[0] as { to: string; data: string });
        const said = await chain.read(method, params, chainId);
        if (method === 'eth_getBlockByNumber' && params[1] === true && said)
          return { ...(said as object), transactions: await inBlock(said) };
        if (method !== 'eth_getTransactionReceipt' || !said) return said;
        return { ...(said as object), status: judge.bad.has(String(params[0])) ? '0x0' : '0x1', logs: [] };
      });

  // ---- our service for orders
  let drafted = 0;
  const begun = new Map<string, BegunView>();
  const lines = new Map<string, string[]>();
  const away = new Set<string>();
  const plans = new Map<string, PlanView>();
  const orders = new Map<string, OrderView>();
  const seconds = () => Math.floor(clock.now() / 1000);
  const viewAt = async (): Promise<WalletView> => {
    const head = Number(await chain.read('eth_blockNumber', [], CHAIN));
    const lag = roll() < 0.3 ? 1 : 0;
    const used = chain.usedBelow(lag);
    const block = (await chain.read('eth_getBlockByNumber', [`0x${(head - lag).toString(16)}`, false], CHAIN)) as { hash: string };
    const [placed, signed] = [[...plans.values()].filter((p) => isPlaced(p.id, used)), [...orders.values()]];
    const listed = signed.map((o): OrderView => (o.validTo > seconds() ? o : { ...o, state: 'expired', settled: true }));
    const bare = {
      ...EXAMPLES.wallet.empty,
      wallet: ME,
      account: ACCOUNT,
      accountExists: placed.length > 0,
      asOf: seconds(),
      countedTo: head - lag,
      countedHash: block.hash,
      begun: [...begun.values()]
        .filter((b) => !orders.has(b.id) && !placed.some((p) => p.id === b.id))
        .map((b) => ({ ...b, placed: isPlaced(b.id) })),
    };
    const view = madeWallet(bare, { plans: placed, orders: listed });
    const judged = (may: string, need: string) =>
      (Number(may) === Number(need) ? 'right' : Number(may) > Number(need) ? 'high' : 'low') as 'right' | 'high' | 'low';
    return {
      ...view,
      balances: view.balances.map((b) => {
        const units = same(b.token, USDC) ? 6 : 18;
        const [ofOrders, ofPlans] = [vaultRelayer, poller].map((spender) => ofUnits(allowed(b.token, spender, used), units));
        return {
          ...b,
          allowedForOrders: ofOrders!,
          allowedForPlans: ofPlans!,
          allowedFromAccount: b.neededFromAccount,
          orderApproval: judged(ofOrders!, b.neededForOrders),
          planApproval: judged(ofPlans!, b.neededForPlans),
        };
      }),
    };
  };
  const neededOf = (token: string): bigint =>
    [...plans.values()]
      .filter((p) => same(p.sellToken, token) && isPlaced(p.id))
      .reduce((n, p) => n + unitsOf(p.stillUses, same(token, USDC) ? 6 : 18)!, 0n);
  const permits = (token: Address, spender: Address, { from, to }: { from: bigint; to: bigint }): Step[] =>
    from === to
      ? []
      : [
          {
            label: 'TEST permission',
            to: token,
            data: approve(token, spender, to).callData,
            value: '0',
            onlyIf: { to: token, data: allowanceCall(token, { owner: ME, spender }).callData, result: word(from) },
          },
        ];
  const figures = (view: WalletView, token: string) => {
    const b = view.balances.find((x) => same(x.token, token))!;
    const of = (text: string) => unitsOf(text, same(token, USDC) ? 6 : 18)!;
    return {
      orders: { has: of(b.allowedForOrders), needs: of(b.neededForOrders) },
      plans: { has: of(b.allowedForPlans), needs: of(b.neededForPlans) },
      account: of(b.neededFromAccount),
    };
  };
  const planned = (view: WalletView, body: Record<string, unknown>): Result<unknown> => {
    const isStop = body['trigger'] !== undefined;
    const [token, buys] = [body['sellToken'] as Address, body['buyToken'] as Address];
    const handler = desk.contracts[isStop ? 'stopOrder' : 'repeatOrder'] as Address;
    const salt = word(BigInt((drafted += 1)) * 2n ** 128n + BigInt(clock.now())) as Address;
    const schedule = scheduleId({ funder: ME, handler, account: ACCOUNT, salt });
    const sides = { sellToken: token, buyToken: buys, receiver: ME, appData: planAppData(desk.fee, fundingCall(schedule)).hash };
    const parts = isStop ? 1 : (body['parts'] as number);
    const each = isStop ? unitsOf(body['sellAmount'] as string, 18)! : unitsOf(body['sellPerPart'] as string, 6)!;
    const units = each * BigInt(parts);
    const [every, openFor] = [body['everySeconds'] as number, body['openForSeconds'] as number];
    const firstAt = seconds();
    const endsAt = isStop ? firstAt + (body['validForSeconds'] as number) : firstAt + (parts - 1) * every + openFor - 1;
    const least = isStop ? '1746' : '0.0125';
    const staticInput = isStop
      ? encodeStop({ ...sides, sellAmount: units, leastAmount: unitsOf(least, 6)!, trigger: 1_800n * 10n ** 18n, validTo: endsAt })
      : encodeRepeat({
          ...sides,
          sellPerPart: each,
          leastPerPart: unitsOf(least, 18)!,
          parts,
          firstAt,
          every,
          openFor,
          toleranceBps: body['toleranceBps'] as number,
        });
    const params = { handler, salt, staticInput };
    const id = planId(params).toLowerCase();
    const { plans: may, account } = figures(view, token);
    const all = may.needs + units;
    judge.drafts.set(id, { rule: staticInput.slice(2).toLowerCase() });
    const sells = ofUnits(units, isStop ? 18 : 6);
    plans.set(id, {
      ...EXAMPLES.plans[isStop ? 'stop' : 'weekly'],
      id,
      schedule,
      params,
      wallet: ME,
      account: ACCOUNT,
      sellToken: token,
      buyToken: buys,
      sellPerPart: ofUnits(each, isStop ? 18 : 6),
      ...(isStop ? {} : { toleranceBps: body['toleranceBps'] as number }),
      atLeast: least,
      endsAt,
      stillTakes: sells,
      stillUses: sells,
      state: 'active',
      settled: false,
      canStop: true,
      partsInAll: parts,
      partsFilled: 0,
      parts: Array.from({ length: parts }, (_, i) => ({
        number: i + 1,
        from: isStop ? 0 : firstAt + i * every,
        to: isStop ? endsAt : firstAt + i * every + openFor - 1,
        state: i === 0 ? ('open' as const) : ('upcoming' as const),
        funded: false,
        fill: null,
      })),
    });
    const data = throughAccount(startCalls({ params, epoch: 0n, wallet: ME, account: ACCOUNT, sellToken: token, allow: account + units }));
    return {
      ok: true,
      data: {
        planId: id,
        terms: isStop
          ? { ...EXAMPLES.before.stop, endsAt }
          : { ...EXAMPLES.before.weekly, sells, atLeast: ofUnits(unitsOf(least, 18)! * BigInt(parts), 18), endsAt },
        ...(isStop ? {} : { leastPerPart: least, firstAt }),
        steps: [
          ...permits(token, poller, { from: may.has, to: all }),
          {
            label: 'TEST place it',
            to: desk.contracts.accounts,
            data,
            value: '0',
            onlyIf: { to: token, data: allowanceCall(token, { owner: ME, spender: poller }).callData, result: word(all) },
          },
        ],
      },
    };
  };
  const signedDraft = (view: WalletView, body: Record<string, unknown>): Result<unknown> => {
    const [token, buys] = [body['sellToken'] as Address, body['buyToken'] as Address];
    const units = unitsOf(body['sellAmount'] as string, 6)!;
    // Each was drafted at its own second, and so it is another one.
    const validTo = seconds() + (body['validForSeconds'] as number) + ((drafted += 1) % 50);
    const order = orderOf({
      sellToken: token,
      buyToken: buys,
      wallet: ME,
      sellUnits: units,
      buyUnits: unitsOf(body['atLeast'] as string, 18)!,
      validTo,
      appData: orderAppData(desk.fee).hash,
    });
    const uid = orderUid(order, ME).toLowerCase();
    judge.drafts.set(uid, { rule: null });
    const may = figures(view, token).orders;
    return {
      ok: true,
      data: {
        uid,
        terms: {
          ...EXAMPLES.before.swap,
          sellToken: token,
          buyToken: buys,
          sells: body['sellAmount'],
          atLeast: body['atLeast'],
          endsAt: validTo,
        },
        order,
        typedData: orderToSign(order),
        steps: permits(token, vaultRelayer, { from: may.has, to: may.needs + units }),
      },
    };
  };
  const took = (page: Page, { order }: { order: CowOrderWire }): Result<unknown> => {
    const uid = orderUid(order, ME).toLowerCase();
    if (away.has(uid)) return says('onchain_desk.put_away');
    const known = orders.get(uid);
    if (known) return { ok: true, data: known };
    const needs = [...orders.values()]
      .filter((o) => o.validTo > seconds())
      .reduce((n, o) => n + unitsOf(o.sellAmount, 6)!, BigInt(order.sellAmount));
    if (allowed(order.sellToken, vaultRelayer) < needs) return says('onchain_desk.not_approved');
    const is: OrderView = {
      ...EXAMPLES.orders.limit,
      uid,
      kind: order.validTo - seconds() < 3_600 ? 'swap' : 'limit',
      wallet: ME,
      sellToken: order.sellToken,
      buyToken: order.buyToken,
      sellAmount: ofUnits(BigInt(order.sellAmount), 6),
      atLeast: ofUnits(BigInt(order.buyAmount), 18),
      validTo: order.validTo,
      createdAt: new Date(clock.now()).toISOString(),
    };
    orders.set(uid, is);
    log(`our service takes the order ${uid.slice(0, 8)}`);
    judge.takes(page, uid);
    return { ok: true, data: is };
  };
  const serves = async (page: Page, method: string, path: string, body: Record<string, unknown>): Promise<Result<unknown>> => {
    if (path === '/v1/desk') return { ok: true, data: desk };
    if (path === '/v1/wallets') return { ok: true, data: { wallets: [{ wallet: ME, provenAt: '2026-12-01T00:00:00.000Z' }] } };
    if (path === '/v1/quotes') return { ok: true, data: { ...quote, sellAmount: body['sellAmount'] } };
    if (path === `/v1/wallets/${ME}` && method === 'GET') return { ok: true, data: await viewAt() };
    if (path === '/v1/orders/draft' || path === '/v1/plans/repeat' || path === '/v1/plans/stop') {
      const view = await viewAt();
      if (body['after'] !== undefined && view.countedTo < Number(body['after'])) return says('onchain_desk.still_counting');
      return path === '/v1/orders/draft' ? signedDraft(view, body) : planned(view, body);
    }
    if (path === '/v1/orders') return took(page, body as never);
    if (path === `/v1/wallets/${ME}/begun`) {
      const id = String(body['id']).toLowerCase();
      judge.names(page, id);
      if (away.has(id)) return says('onchain_desk.put_away');
      const old = typeof body['instead'] === 'string' ? body['instead'].toLowerCase() : null;
      // All that it came from, the oldest first: any of them can be the one that is there.
      const isAnyThere = (line: readonly string[]): boolean => line.some((one) => orders.has(one) || isPlaced(one, chain.usedBelow(0)));
      const its = lines.get(id) ?? (old === null ? [] : [...(lines.get(old) ?? []), old]);
      if (isAnyThere(its)) return says('onchain_desk.order_is_there');
      if (old !== null && !begun.has(id)) {
        if (!begun.delete(old)) return says('onchain_desk.put_away');
        away.add(old);
      }
      if (!lines.has(id)) lines.set(id, its);
      const sent = body as Omit<BegunView, 'before' | 'beganAt' | 'placed'>;
      if (!begun.has(id)) begun.set(id, { ...sent, before: its, id, beganAt: seconds(), placed: false });
      return { ok: true, data: { kept: true } };
    }
    if (path.endsWith('/away')) {
      const id = path.split('/').at(-2)!.toLowerCase();
      if (orders.has(id) || isPlaced(id, chain.usedBelow(0))) return says('onchain_desk.order_is_there');
      if (begun.delete(id)) away.add(id);
      return { ok: true, data: { away: true } };
    }
    if (path === `/v1/wallets/${ME}/approval`) {
      const view = await viewAt();
      if (body['after'] !== undefined && view.countedTo < Number(body['after'])) return says('onchain_desk.still_counting');
      return {
        ok: true,
        data: {
          steps: view.balances.flatMap((b) =>
            (
              [
                ['orders', vaultRelayer],
                ['plans', poller],
              ] as const
            ).flatMap(([of, spender]) => permits(b.token as Address, spender, { from: figures(view, b.token)[of].has, to: 0n })),
          ),
        },
      };
    }
    const one = /^\/v1\/orders\/(0x[0-9a-f]+)$/i.exec(path)?.[1]?.toLowerCase();
    const order = one ? orders.get(one) : undefined;
    return order ? { ok: true, data: order } : says('onchain_desk.order_not_found', 404);
  };
  const apiOf = (page: Page) => ({
    scopedRest: (_module: string, path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) =>
      gets(page, async (): Promise<Result<unknown>> => {
        if (how.service === 'down') return { ok: false, reason: 'error', status: 503, message: '' };
        if (how.service === 'before') return LOST;
        const answer = await serves(
          page,
          opts.method ?? 'GET',
          path,
          JSON.parse(JSON.stringify(opts.body ?? {})) as Record<string, unknown>,
        );
        return how.service === 'after' ? LOST : answer;
      }),
  });

  // ---- the wallet that somebody brought
  /** It counts for itself what it has sent. */
  let highest = -1;
  const prompts = async (page: Page): Promise<void> => {
    await clock.sleep(400 + roll() * 6_000);
    if (page.isOver) await never();
  };
  const signsRaw = (tx: { to: Address; data: Address; value: bigint; nonce: number; fee: bigint }): Promise<Raw> =>
    OWNER.signTransaction({
      type: 'eip1559',
      chainId: CHAIN,
      to: tx.to,
      data: tx.data,
      value: tx.value,
      nonce: tx.nonce,
      gas: 60_000n,
      maxFeePerGas: tx.fee,
      maxPriorityFeePerGas: tx.fee / 10n,
    }) as Promise<Raw>;
  const theirs = async (page: Page, request: { kind: string } & Record<string, unknown>): Promise<SignResult> => {
    await prompts(page);
    if (request.kind === 'typedData')
      return how.wallet === 'says no' ? { status: 'rejected' } : { status: 'signed', signature: `0x${'11'.repeat(65)}` };
    if (how.wallet === 'says no') return { status: 'rejected' };
    const lost = { status: 'failed', reason: 'timeout', message: 'the wallet didn’t answer' } as SignResult;
    if (how.wallet === 'never sends') return lost;
    const own = Math.max(Number(await chain.read('eth_getTransactionCount', [ME, 'pending'], CHAIN)), highest + 1);
    const nonce = how.wallet === 'takes its own number' ? own : Number(request['nonce']);
    const raw = await signsRaw({
      to: request['to'] as Address,
      data: request['data'] as Address,
      value: 0n,
      nonce,
      fee: chain.at.price * 3n,
    });
    const no = chain.take(raw);
    if (no) return { status: 'failed', reason: 'refused', message: 'Your wallet didn’t send it. Nothing left.' } as never;
    highest = Math.max(highest, nonce);
    const hash = viem.keccak256(raw);
    log(`the wallet sends ${hash.slice(0, 8)} under number ${nonce}`);
    judge.goesOut(page, { hash, nonce, data: String(request['data']), own: nonce !== Number(request['nonce']) });
    judge.got(hash);
    return how.wallet === 'loses the answer' ? lost : { status: 'sent', hash };
  };
  /** The one that waits longest goes in anew for more, or nothing goes in instead of it. */
  const outbids = async (cancels: boolean): Promise<void> => {
    const [first] = [...chain.waiting].sort((a, b) => (viem.parseTransaction(a[1]).nonce ?? 0) - (viem.parseTransaction(b[1]).nonce ?? 0));
    if (!first) return;
    const tx = viem.parseTransaction(first[1]);
    const its = { to: cancels ? ME : (tx.to as Address), data: cancels ? ('0x' as Address) : (tx.data as Address) };
    const raw = await signsRaw({ ...its, value: 0n, nonce: tx.nonce ?? 0, fee: (tx.maxFeePerGas ?? 0n) * 2n });
    if (chain.take(raw)) return;
    const was = judge.sent.find((one) => one.hash === first[0]);
    const hash = viem.keccak256(raw);
    log(`the wallet ${cancels ? 'cancels' : 'sends once more'} number ${tx.nonce}: ${hash.slice(0, 8)} instead of ${first[0].slice(0, 8)}`);
    if (was && !cancels) judge.sent.push({ ...was, hash, got: true });
  };

  // ---- the wallet that we made
  const doorOf = (page: () => Page): Door => {
    const asks = <T>(does: () => Promise<T>): Promise<T> => gets(page(), does);
    return {
      maySign: (...a) => asks(() => ours.door.maySign(...a)),
      handedIn: (...a) => asks(() => ours.door.handedIn(...a)),
      open: (...a) => asks(() => ours.door.open(...a)),
      close: (...a) => asks(() => ours.door.close(...a)),
      handIn: (chainId, id, signed) =>
        asks(async () => {
          const { nonce = 0, data = '0x' } = viem.parseTransaction(signed as Raw);
          const hash = viem.keccak256(signed as Raw);
          judge.goesOut(page(), { hash, nonce, data });
          const gave = await ours.door.handIn(chainId, id, signed);
          judge.got(hash);
          log(
            `${page().name} hands in ${hash.slice(0, 8)} under number ${nonce}: ${gave.is}${gave.is === 'no' ? ` ${gave.failure}` : ''}, ${chain.ever.has(hash) ? 'the network has it' : 'it isn’t there'}`,
          );
          return how.isQuiet ? { is: 'unknown' } : gave;
        }),
    };
  };

  // ---- payments to somebody
  const FRIEND = `0x${'f1'.repeat(20)}`;
  /** What a payment asks of the rest of the app. The network, the wallet and the browser's memory are the real roads of the page. */
  const paysOf = (page: Page, loads: number): SendingDeps => {
    const gate = { version: '1', text: '', message: '', accepted: true, acceptedAt: null };
    const purses = () =>
      [
        { coin: 'USDC', token: USDC, decimals: 6, has: 5_000n * 10n ** 18n },
        { coin: 'ETH', token: null, decimals: 18, has: 10n ** 18n },
      ].map((one) => ({ ...one, chainId: CHAIN, network: 'Test' }));
    return {
      ...hookup.pays(load.pay),
      api: () => ({ call: async () => ({ ok: true, data: gate }) }),
      acting: () => ({ owner: page.user.read() === null ? null : page.walletNow.read().address, sign: page.sign }),
      status: () => ({ venue: { id: 'sim', displayName: 'TEST', practice: false }, chainId: CHAIN }),
      elsewhere: () => false,
      hides: () => false,
      purses: async () => purses(),
      known: async () => ({ to: [FRIEND], whole: true }),
      contract: async () => false,
      verified: async () => true,
      passed: async () => null,
      glance: { places: () => null, purses, others: () => [], verified: () => true, price: () => null },
      moved: () => undefined,
      book: () => page.book,
      locks: page.device.locks,
      page: `${page.name} ${loads}`,
      pause: page.sleep,
    } as never;
  };
  /** What a browser keeps, as a list of keys. */
  const boxOf = (kept: Map<string, string>) => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  });
  let loads = 0;

  // ---- the browsers
  const deviceOf = (name: string): Device => {
    const held: Device['held'] = new Map();
    const queue: { readonly name: string; readonly page: Page; readonly go: () => void }[] = [];
    const next = (lock: string): void => {
      held.delete(lock);
      for (let n = queue.length - 1; n >= 0; n -= 1) if (queue[n]!.page.isOver) queue.splice(n, 1);
      const at = queue.findIndex((one) => one.name === lock);
      if (at >= 0) queue.splice(at, 1)[0]!.go();
    };
    const request: Locks['request'] = (async (lock: string, opts: LockOptions, work: (lock: object | null) => Promise<unknown>) => {
      const page = pageNow();
      if (page.isOver) return never();
      const runs = async () => {
        const mine = { page, free: () => next(lock) };
        held.set(lock, mine);
        try {
          return await work({ name: lock });
        } finally {
          if (held.get(lock) === mine) next(lock);
        }
      };
      if (!held.has(lock)) return runs();
      if (opts.ifAvailable) return work(null);
      await new Promise<void>((go, fails) => {
        const one = { name: lock, page, go };
        queue.push(one);
        opts.signal?.addEventListener('abort', () => {
          const at = queue.indexOf(one);
          if (at < 0) return;
          queue.splice(at, 1);
          fails(new DOMException('it took too long', 'AbortError'));
        });
      });
      return runs();
    }) as never;
    const device: Device = { name, kept: new Map(), locks: { request }, held, pages: new Set() };
    return device;
  };
  const laptop = deviceOf('laptop');
  const phone = deviceOf('phone');
  /** Another tab reads what this one wrote a moment later. */
  const wrote = (page: Page): void => {
    for (const other of page.device.pages)
      if (other !== page)
        clock.later(2 + roll() * 30, () => {
          if (other.isOver) return;
          turn.run(other, () => {
            other.goings.look();
            other.halts.look();
          });
        });
  };
  const readsOf = (page: Page) => {
    const all = new Map<
      string,
      { readonly is: Store<Reading<unknown>> & { set(next: Reading<unknown>): void }; readonly again: () => void }
    >();
    const read = <T>(key: string, load_: (signal: AbortSignal) => Promise<Result<T>>, everyMs: number): Store<Reading<T>> => {
      const known = all.get(key);
      if (known) return known.is as Store<Reading<T>>;
      const is = store<Reading<unknown>>({ data: null, failure: null, at: 0 });
      let turnAt = 0;
      const asks = (): void => {
        if (page.isOver) return;
        const mine = (turnAt += 1);
        clock.later(everyMs, () => void (mine === turnAt && turn.run(page, asks)));
        void load_(new AbortController().signal).then((said) => {
          if (page.isOver || mine !== turnAt) return;
          is.set(said.ok ? { data: said.data, failure: null, at: clock.now() } : { ...is.read(), failure: said as never });
        });
      };
      all.set(key, { is, again: asks });
      // Only what somebody looks at is asked for, and that begins in a moment.
      clock.later(1, () => turn.run(page, asks));
      return is as Store<Reading<T>>;
    };
    return { read, again: (...keys: string[]) => keys.forEach((key) => all.get(key)?.again()) };
  };
  const NOT_OPEN: Open = { address: null, chainId: CHAIN, connected: null };
  const opensWallet = (page: Page): void =>
    turn.run(page, () => {
      const request = ({ method, params }: { method: never; params: unknown[] }) => page.read(method, params, CHAIN).then((x) => x ?? null);
      const open = (): void => page.walletNow.set({ address: ME, chainId: CHAIN, connected: { provider: { request } } });
      const says_ = (): void =>
        page.made.set(
          isMade ? { provider: {}, wallet: { address: OWNER.address, providerWalletId: 'sam/wallet' } } : { provider: null, wallet: null },
        );
      // Sometimes it opens before anybody has said which wallet we made for them.
      if (roll() < 0.15) {
        open();
        clock.later(roll() * 6_000, () => void (page.isOver || page.user.read() === null || turn.run(page, says_)));
      } else {
        says_();
        open();
      }
    });
  const opens = (name: string, device: Device, sender: Sender): Page => {
    const user = store<string | null>('sam');
    const made = store<ReturnType<Page['made']['read']>>(null);
    const self: { -readonly [K in keyof Page]: Page[K] } = {
      name,
      device,
      isOver: false,
      user,
      made,
      sender,
      run: null,
      walletNow: store<Open>(NOT_OPEN),
    } as never;
    const page = self as Page;
    const node = nodeOf(() => page);
    self.read = node;
    self.door = doorOf(() => page);
    self.sleep = async (ms) => {
      await clock.sleep(ms);
      if (page.isOver) await never();
    };
    self.sign = (request) =>
      isMade ? prompts(page).then((): SignResult => ({ status: 'signed', signature: `0x${'22'.repeat(65)}` })) : theirs(page, request);
    self.owner = async (unsigned, count) => {
      await clock.sleep(600 + roll() * 5_000);
      if (page.isOver) return never();
      if (roll() < 0.04) return { ok: false, failure: 'passkey' };
      const failure = await count();
      if (failure) return { ok: false, failure } as never;
      await clock.sleep(200);
      return { ok: true, data: await OWNER.signTransaction({ ...viem.parseTransaction(unsigned as Raw), type: 'eip1559' } as never) };
    };
    device.pages.add(page);
    turn.run(page, () => {
      sender.walletOf('sam');
      const kept = keeper(user);
      const tells = <T extends { set(next: never): unknown }>(one: T): T => ({
        ...one,
        set: (next: never) => {
          const took_ = one.set(next);
          wrote(page);
          return took_;
        },
      });
      self.goings = tells(kept<readonly Going[]>('from-wallet-goings', []));
      self.halts = tells(kept<Readonly<Record<string, string>>>('from-wallet-halts', {}));
      const { read, again } = readsOf(page);
      page.it = load.create({
        api: () => apiOf(page) as never,
        userId: user,
        address: derive((get) => get(page.walletNow).address),
        sign: ((request: never) => page.sign(request)) as never,
        sends: store(true),
        ...hookup.deps(load.pay),
        read: read as FromWalletDeps['read'],
        again,
        goings: page.goings,
        halts: page.halts,
        alone: (address, work) => alone(device.locks, address, work, true),
        runs: store(true),
        price: () => '2000',
        wait: page.sleep,
      });
      self.book = bookOf(ME, boxOf(device.kept));
      page.pays = load.pays(paysOf(page, (loads += 1)));
      page.it.items.watch(() => undefined);
      page.it.now.watch(() => undefined);
      page.it.items.read();
      page.it.now.read();
    });
    // As long as something is out it is looked after.
    const looks = (): void =>
      void clock.later(4_000, () => {
        if (page.isOver) return;
        if (page.walletNow.read().address !== null)
          turn.run(
            page,
            () =>
              void page.pays.look().then(
                () => judge.rows(page),
                () => undefined,
              ),
          );
        looks();
      });
    looks();
    // The page stands before the wallet does.
    clock.later(isMade ? 200 + roll() * 2_500 : 100 + roll() * 500, () => void (page.isOver || opensWallet(page)));
    return page;
  };
  const closes = (page: Page): void => {
    page.isOver = true;
    page.device.pages.delete(page);
    const held = Array.from(page.device.held.values(), (one) => one).filter((one) => one.page === page);
    for (const one of held) one.free();
  };
  const tabs: Page[] = [];

  // ---- the blocks
  const blockComes = async (): Promise<void> => {
    const before = new Set(chain.mined.keys());
    chain.mine();
    effects = null;
    const [turned, fresh] = [how.turnsDown, [...chain.mined.keys()].filter((hash) => !before.has(hash))];
    if (fresh.length > 0) {
      how.turnsDown = false;
      for (const hash of fresh) {
        const places = judge.sent.some((one) => one.hash === hash && one.places);
        if (turned && places) failed.set(hash, (await blockOfHash(hash))!);
        else failed.delete(hash);
      }
      log(`a block has ${fresh.map((hash) => `${hash.slice(0, 8)}${failed.has(hash) ? ' (turned down)' : ''}`).join(', ')}`);
    }
    await looksAnew();
  };
  const beats = (): void =>
    void clock.later(12_000, () => {
      if (!how.isStill) void blockComes();
      beats();
    });

  // ---- what the person does
  const outcome = (said: WalletOutcome | Refused | { ok: true; words?: string }) =>
    'result' in said
      ? {
          ok: said.result !== 'refused',
          words: said.result === 'accepted' ? '' : said.words,
          ...(said.result === 'refused' ? { code: said.code } : {}),
          ...(said.result === 'accepted' ? { id: said.item.toLowerCase() } : {}),
        }
      : 'refused' in said
        ? { ok: false, code: said.refused, words: said.words }
        : { ok: true, words: said.words ?? '' };
  /** One thing at a time is pressed on a page, as a page that is at something shows no button. */
  const presses = async (
    page: Page,
    press: Press,
    does: () => Promise<WalletOutcome | Refused | { ok: true; words?: string }>,
    id?: string,
  ): Promise<ReturnType<typeof outcome> | null> => {
    const run = judge.run(page, press);
    page.run = run;
    try {
      const said = outcome(await does());
      if (page.isOver) return null;
      judge.hears(run, id && said.ok && !said.words ? { ...said, id } : said);
      return said;
    } catch (error) {
      judge.wrong('threw', String((error as Error)?.stack ?? error).slice(0, 400));
      return null;
    } finally {
      if (page.run === run) page.run = null;
    }
  };
  const orders_ = (page: Page, ask: WalletAsk, anyway: boolean): Promise<ReturnType<typeof outcome> | null> =>
    turn.run(page, async () => {
      if (page.run) return null;
      const press = judge.press(ask);
      page.run = judge.run(page, press);
      log(`${page.name} reviews press ${press.n}: ${ask.do}`);
      const page_ = await page.it.review(ask).catch((error: Error) => (judge.wrong('threw', String(error.stack).slice(0, 400)), null));
      page.run = null;
      if (!page_ || page.isOver) return null;
      if ('refused' in page_) {
        log(`${page.name} can’t review press ${press.n}: ${page_.refused} ${page_.words.slice(0, 120)}`);
        return { ok: false, code: page_.refused, words: page_.words };
      }
      await page.sleep(300 + roll() * 4_000);
      if (page.run) return null;
      const seen: WalletReviewed = page_;
      judge.owns.set(seen.id.toLowerCase(), press);
      return presses(page, press, () => page.it.send(seen, anyway ? ['order anyway'] : []));
    });
  const paysThem = (page: Page, amount: string): Promise<ReturnType<typeof outcome> | null> =>
    turn.run(page, async () => {
      if (page.run) return null;
      const press = judge.press({ do: 'pay', amount });
      page.run = judge.run(page, press);
      log(`${page.name} reviews press ${press.n}: pay ${amount}`);
      const seen = await page.pays
        .review({ do: 'send', asset: 'USDC', amount, from: 'wallet', to: FRIEND } as never)
        .catch((error: Error) => (judge.wrong('threw', String(error.stack).slice(0, 400)), null));
      page.run = null;
      if (!seen || page.isOver) return null;
      if ('refused' in seen) {
        log(`${page.name} can’t review press ${press.n}: ${seen.refused} ${seen.words.slice(0, 120)}`);
        return { ok: false, code: seen.refused, words: seen.words };
      }
      await page.sleep(300 + roll() * 4_000);
      if (page.run) return null;
      judge.owns.set(seen.id, press);
      const agrees = { lastFour: FRIEND.slice(-4), accept: seen.must.flatMap((one) => (one.must === 'accept' ? [one.id] : [])) };
      return presses(page, press, async () => {
        const said = await page.pays.send(seen, agrees);
        return said.result === 'refused' ? { refused: said.code, words: said.words } : { ok: true, words: said.result };
      });
    });
  const cardOf = (page: Page, may: 'go on' | 'drop', which: number) => {
    const items = page.it.items.read();
    const all = 'value' in items ? items.value.filter((x) => x.may.includes(may)) : [];
    return all.length ? all[which % all.length]! : null;
  };
  const tabOf = (tab: Tab): Page => tabs[tab]!;
  const plays = async (move: Does): Promise<void> => {
    if ('tab' in move) {
      const page = tabOf(move.tab);
      if (page.isOver) return;
      if (move.does === 'load anew') {
        log(`${page.name} is loaded anew`);
        closes(page);
        // Its code comes from this machine's disk, in time that no story knows. The clock stands still until it is there.
        const sender = await load.sender();
        const again = () => void (tabs[move.tab] = opens(page.name, page.device, sender));
        return void (move.for === undefined ? again() : clock.later(move.for, again));
      }
      if (move.does === 'sign out') {
        const all = [...page.device.pages];
        log(`they sign out on the ${page.device.name}`);
        for (const key of page.device.kept.keys()) if (key.startsWith('intafaced.next.sam.')) page.device.kept.delete(key);
        const [here, ...others] = [page, ...all.filter((one) => one !== page)];
        const leaves = (one: Page) =>
          turn.run(one, () => (one.sender.walletOf(null), one.user.set(null), one.made.set(null), one.walletNow.set(NOT_OPEN)));
        const back = (one: Page) =>
          turn.run(one, () => {
            one.sender.walletOf('sam');
            one.user.set('sam');
            opensWallet(one);
          });
        leaves(here!);
        for (const one of others) clock.later(roll() * 60, () => void (one.isOver || leaves(one)));
        clock.later(move.back, () => all.forEach((one) => void (one.isOver || back(one))));
        return;
      }
      if (page.user.read() === null) return;
      if (move.does === 'pay') return void paysThem(page, move.amount);
      if (move.does === 'order') return void orders_(page, ASKS[move.what]!, move.anyway);
      if (page.run) return;
      if (move.does === 'allow nothing') {
        log(`${page.name} takes every permission away`);
        return void turn.run(page, () =>
          page.it.allow('nothing').then((said) => log(`${page.name} hears of that: ${'refused' in said ? said.refused : 'yes'}`)),
        );
      }
      const card = turn.run(page, () => cardOf(page, move.does === 'go on' ? 'go on' : 'drop', move.which));
      const press = card && judge.owns.get(card.id.toLowerCase());
      if (!card || !press) return;
      log(`${page.name}: ${move.does} with press ${press.n} (${card.state})`);
      if (move.does === 'go on') return void turn.run(page, () => presses(page, press, () => page.it.act(card.id, 'go on')));
      return void turn.run(page, () =>
        page.it.act(card.id, 'drop').then((said) => log(`${page.name} hears of that: ${'refused' in said ? said.refused : 'yes'}`)),
      );
    }
    log(`— ${move.does}${'how' in move ? ` ${move.how}` : ''}${'for' in move ? ` for ${move.for / 1000} s` : ''}`);
    switch (move.does) {
      case 'a block':
        return blockComes();
      case 'take back a block':
        chain.undo();
        return looksAnew();
      case 'another one of that number wins':
        chain.turns();
        return looksAnew();
      case 'the network forgets':
        return chain.forget();
      case 'what it forgot comes back':
        return log(`  ${chain.comesBack()} of them`);
      case 'the network counts one too many':
        return trouble(
          'count',
          move.for,
          () => (chain.at.tooMany = 1),
          () => (chain.at.tooMany = 0),
        );
      case 'the fee rises':
        return trouble(
          'fee',
          move.for,
          () => (chain.at.price = 5n * 10n ** 9n),
          () => (chain.at.price = 10n ** 9n),
        );
      case 'no blocks':
        return trouble(
          'blocks',
          move.for,
          () => (how.isStill = true),
          () => (how.isStill = false),
        );
      case 'the next one is turned down':
        return void (how.turnsDown = true);
      case 'the network is silent':
        return trouble(
          'silent',
          move.for,
          () => (how.isSilent = true),
          () => (how.isSilent = false),
        );
      case 'our service':
        return trouble(
          'service',
          move.for,
          () => (how.service = move.how),
          () => (how.service = 'works'),
        );
      case 'whoever hands in': {
        const does = { before: 'dies before', after: 'dies after', down: 'refuses', late: 'is late', quiet: 'takes' } as const;
        return trouble(
          'door',
          move.for,
          () => {
            ours.service.does = does[move.how];
            how.isQuiet = move.how === 'quiet';
          },
          () => {
            how.isQuiet = false;
            ours.service.does = 'takes';
            ours.arrives();
            void looksAnew();
          },
        );
      }
      case 'the wallet':
        return trouble(
          'wallet',
          move.for,
          () => (how.wallet = move.how),
          () => (how.wallet = 'sends'),
        );
      case 'the wallet sends it dearer':
        return outbids(false);
      case 'the wallet cancels it':
        return outbids(true);
    }
  };
  return {
    chain,
    judge,
    ours,
    how,
    tabs,
    plays,
    orders: orders_,
    async begins(): Promise<void> {
      for (const [name, device] of [
        ['tab one', laptop],
        ['tab two', laptop],
        ['the phone', phone],
      ] as const)
        tabs.push(opens(name, device, await load.sender()));
      beats();
      await clock.runs(4_000);
    },
    /** Nothing goes wrong any more. */
    calms(): void {
      [how.service, how.wallet, how.isSilent, how.isQuiet, how.isStill, how.turnsDown] = ['works', 'sends', false, false, false, false];
      lasts.clear();
      ours.service.does = 'takes';
      ours.arrives();
      chain.at.price = 10n ** 9n;
    },
    ends(): void {
      for (const page of tabs) closes(page);
    },
  };
}
