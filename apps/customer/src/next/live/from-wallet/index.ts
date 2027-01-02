/**
 * Orders from somebody's own wallet, joined to their service. The money stays in the wallet until it trades, so everything here is a permission or a
 * signature: both are held against what was reviewed before the wallet is asked. What was confirmed is kept in this browser before anything goes out,
 * with its signature and with the number of each transaction. After a lost answer or a reload that same order goes on. No new one is ever made for it:
 * an order's own number is its key, and a transaction with the same number goes into the network only once.
 */
import type { CowOrderWire } from '@intafaced/onchain-desk-contract';
import {
  begun as begunSchemas,
  desk as deskSchemas,
  type DeskView,
  type QuoteView,
  type OrderTerms,
  type OrderView,
  type Step,
  type TypedData,
  type WalletView,
} from './schemas';
import {
  accountCall,
  allowanceCall,
  cancellationToSign,
  invalidateCall,
  isPlacedCall,
  knownDesk,
  lowerHex,
  orderAppData,
  orderOf,
  orderToSign,
  orderUid,
  permissionStep,
  placesRepeat,
  placesStop,
  proofToSign,
  provenPlan,
  type Act,
} from '@intafaced/onchain-desk-contract/signed';
import { parseUnits } from 'viem';
import type { ZodType } from 'zod';
import { add, compare, dec, str, sub, ZERO } from '../../../data/decimal';
import { estimateCallFee } from '../../../features/protocol/embedded-wallet/venue-deposit';
import type { SignRequest, SignResult } from '../../../features/protocol/plain';
import { type Fate } from '../../../features/protocol/embedded-wallet/what-became';
import { walletTypedData } from '../../../features/trade/venue-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Dec, Known, Refused } from '../../plug';
import type {
  FromWallet,
  Permit,
  Put,
  Sum,
  WalletAct,
  WalletAsk,
  WalletNow,
  WalletOrder,
  WalletOutcome,
  WalletProblem,
  WalletReviewed,
  WalletState,
  WalletTrades,
} from '../../plug/from-wallet';
import type { Became, Next, Node, Paid, Waits } from '../moves/sending/send';
import type { Reading } from '../services';
import { press } from '../pay/asked';
import { derive, has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { getsFree } from '../orders/words';
import { wayHomeFile } from './home';
import { notesOf } from './notes';
import {
  asideOf,
  coinsOf,
  DOLLARS,
  FINAL_MS,
  askOf,
  halfWay,
  itemsOf,
  networkOf,
  ofBegun,
  ofOrder,
  ofPlan,
  permitsOf,
  priceOf,
  same,
  sorted,
  TAKES_BACK,
  tokenOf,
  tradesOf,
  coinOf,
} from './items';
import { agrees, lowering, ofUnits, permitsIn, refusedSteps, unitsOf } from './steps';
import { AWAY, refusalOf } from './words';

const PATH = 'onchain';
const DESK_MS = 60_000;
const VIEW_MS = 10_000;
/** One that didn't answer is asked again soon: somebody may have just ordered, and looks for it. */
const AWAY_MS = 15_000;
const ASKED_MS = 4_000;
const REVIEW_MS = 90_000;
const WAITS_MS = [800, 2_500];
/** The service counts blocks a moment after they are there. */
const COUNTS_MS = 1_500;
const COUNTS = 12;
/** Up to where an answer of the service goes. */
type Counted = Pick<WalletView, 'countedTo' | 'countedHash'>;
/** A press on a page that has just been opened waits so long for what is still being read. */
const READ_MS = 200;
const READS = 50;
/** After something was ended the list is asked for so often, one time after the other. */
const COUNTED_SOON = 4;
const LOOK_MS = 1_500;
const LOOKS = 120;
/** So often it is looked up whether a transaction can still arrive: after half a minute, and then again. */
const ARRIVES_EVERY = 20;
/** Our service hands in again what the network lost of a wallet that we made. So many looks later it is there, or it is said to be gone. */
const BROUGHT_BACK = 5;
/** For so long nothing is offered after a lost answer. That it can't trade twice rests on the order's number and never on this. */
const SETTLES_MS = 20_000;
const LATE_MS = 10 * 60_000;
const DAY = 86_400;
const EVERY = { day: DAY, week: 7 * DAY, month: 30 * DAY } as const;
const NOW_BPS = 50;
const NOW_FOR = 600;
const REPEAT_BPS = 100;
const REPEAT_OPEN = 3_600;
const STOP_BPS = 300;
const MOST_DAYS = 365;
const MOST_TIMES = 52;
/** Agreed to by name where the same order from before has no answer yet. */
const ORDER_ANYWAY = 'order anyway';

type Hex = `0x${string}`;
type Keeps<T> = { read(): Known<T>; watch(tell: () => void): () => void; set(next: T): void };
interface GoingStep {
  readonly step: Step;
  /** The number the transaction has in its wallet. Kept before it goes out: with it, the same one can go in only once. */
  readonly nonce: number | null;
  readonly hash: string | null;
  readonly done: boolean;
  /** Only of the one that places a repeated order or a stop: the network says yes to this once the order is there. */
  readonly placed?: { readonly to: string; readonly data: string };
}
/** What was confirmed here and stands in no list of the service yet. It holds the signature of an order, so it goes with a sign-out (`pay/link.ts`). */
export interface Going {
  readonly id: string;
  readonly wallet: string;
  readonly ask: WalletAsk;
  readonly gives: Sum;
  readonly least: Sum;
  readonly at: number;
  readonly ends: number;
  readonly steps: readonly GoingStep[];
  readonly order: { readonly body: CowOrderWire; readonly signature: string } | null;
  /** When the signed order went to the service. */
  readonly sentAt: number | null;
  /** The front door said that it never got there. */
  readonly never?: true;
  /** The service has it, and its own list says so in a moment. */
  readonly heard?: true;
  /** The service said no for good, and why. Its signature is gone from here, so it never goes out again. Its number stays, to rule it out by. */
  readonly refused?: string;
  /** When the network wrote down that this one can never trade. */
  readonly ruledOut?: number;
  /** The one that it goes on with, from before a sign-out or from another device. That one is put away before anything of this one goes out. */
  readonly instead?: string;
  /**
   * That one and all that it had gone on with, as the network is asked for them. Any of them may have been in front of a wallet when it was put away, so
   * any of them can still arrive.
   */
  readonly before?: readonly { readonly to: string; readonly data: string }[];
  /** It went on with one, so a no in the wallet doesn't put it away: a permission may be there already. */
  readonly resumed?: true;
}
export interface FromWalletDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** The wallet that is open in this tab, in lower case. */
  readonly address: Store<string | null>;
  /** Its name, where it is one they brought. */
  readonly brought?: Store<string | null>;
  readonly sign: (request: SignRequest, chainId: number, by?: string, left?: AbortSignal) => Promise<SignResult>;
  /** Who answers for a network, for the wallet that is open here. Null: nobody can. */
  readonly node: (address: string, chainId: number) => Node | null;
  /** The same, once the wallet was asked to go to that network. */
  readonly reach: (address: string, chainId: number) => Promise<Node | null>;
  /** Whether the wallet that is open here changes its network without asking the person. One that their browser brings opens a window for it. */
  readonly quiet: (address: string) => boolean;
  /** Whether the wallet that is open here sends transactions. One that can't gives no permission, and sets up nothing that repeats and no stop. */
  readonly sends: Store<boolean>;
  /** Has the wallet send it under this number. */
  readonly pay: (call: { to: string; data: string; value: string; chainId: number }, owner: string, count: number) => Promise<Paid>;
  /** The number that the next one takes. It doesn't tell whether something waits. */
  readonly next: Next;
  /** Whether something of the wallet can still go in beside what takes that number. An order that is only signed takes none. */
  readonly waits: Waits;
  /** What became of one that was given a number. Nothing here says or does anything about it by another reading. */
  readonly became: Became;
  readonly read: <T>(
    key: string,
    load: (signal: AbortSignal) => Promise<ApiResult<T>>,
    everyMs: number,
    retryMs?: number,
  ) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** `look`: takes what the browser has by now. Another tab of theirs may have written it. */
  readonly goings: Keeps<readonly Going[]> & { look(): void };
  /**
   * For each wallet, a word that changes when something was ended or taken away without waiting for another tab. Whatever order that tab was at goes no
   * further, and neither does it when a sign-out took the word away: no word ever comes a second time. `set` says whether the browser took it: other tabs
   * read nothing else.
   */
  readonly halts: Pick<Keeps<Readonly<Record<string, string>>>, 'read' | 'watch'> & {
    set(next: Readonly<Record<string, string>>): boolean;
    look(): void;
  };
  /** Does this alone for that wallet, over all tabs of the browser. Null: another one is still at it. */
  readonly alone: <T>(wallet: string, work: () => Promise<T>) => Promise<{ readonly done: T } | null>;
  /** The front door says that its service runs. */
  readonly runs: Store<boolean>;
  /** What the app says one coin costs now. Null: it doesn't know. */
  readonly price: (coin: string) => Dec | null;
  readonly wait?: (ms: number) => Promise<void>;
}
const no = (refused: string, words: string): Refused => ({ refused, words });
const OTHER = no('next.other_account', 'Another account or wallet is open now. This page sent nothing more.');
/** The same, when something of theirs may still be under way by then. */
const OTHER_LATER = no(
  'next.other_account',
  'Another account or wallet is open now. Anything sent before can still go through. Open the first one again to check its status.',
);
const GONE = no('next.gone', 'This isn’t here any more.');
const NOT_THERE = no(
  'next.desk_differs',
  'The contracts here don’t match the ones this app knows. Nothing was sent. Reload the page. If this stays, don’t trade from your wallet.',
);
const BEHIND = 'Our service was down and is catching up. No new orders until it is done.';
const STAYS = {
  ok: true,
  words: 'Cancelled. Its permission may still be active. Revoke it here under Permissions.',
} as const;
/** Nothing is allowed that no order needs. */
const TIGHT: readonly string[] = ['right', 'short', 'low'];
const DIFFERS = no('next.order_differs', 'The prepared order doesn’t match yours. Nothing was signed.');
const NO_NETWORK = no('next.no_network', 'Your wallet doesn’t support this network. Nothing was sent.');
/** After a sign-out nothing here knows of an order that is still on its way. So until the network and the service both say that there is none, no second one goes out. */
const CANT_TELL = no(
  'next.unread',
  'The network isn’t responding, so we can’t tell whether an earlier order is still pending. No new order until we can. Try again in a minute.',
);
const NO_ACCOUNT = no(
  'next.unread',
  'We can’t read your order account from the network right now. Nothing was sent. Try again in a moment.',
);
const NOT_YOURS = no(
  'next.order_differs',
  'Our service returned an order account or a permission that doesn’t belong to this wallet. Nothing was sent.',
);
const STOP_FIRST = no(
  'next.stop_first',
  'This would also end an order that can still fill. Nothing was sent. Cancel that order first if you no longer need it, then withdraw.',
);
const NOBODY_SAYS = no(
  'next.unread',
  'We can’t check right now whether the orders this ends can still fill. Nothing was sent. Try again in a moment.',
);
const ENDS_MOVED = no('next.order_old', 'The list of orders this ends has changed. Nothing was sent. Review it, then press again.');
/** Whoever has something out that never gets there needs to know what ends that. */
const beforeIt = (isOurs: boolean): Refused =>
  no(
    'next.on_its_way',
    `Nothing was ordered. A transaction from your wallet is still pending, and it may be this order. Once confirmed, it shows in Money, under “From your wallet”. Check again in a minute. ${getsFree(isOurs)}`,
  );
const STILL_COUNTS = no(
  'next.on_its_way',
  'We are still reading the newest blocks, which may contain an order of yours. No new order for about half a minute. Then check again.',
);
const READING = no('next.still_reading', 'Reading your wallet takes longer than usual. Nothing was sent. Try again in a moment.');
const OTHER_TAB = no(
  'next.busy',
  'Your wallet is busy in another tab of this browser. Nothing was sent here. Finish there first, then press again.',
);
const HALTED = no(
  'next.halted',
  'In another tab you cancelled an order, revoked a permission or signed out, so this stopped. Check your orders, then place it again if you still want it.',
);
const NO_ROOM = no(
  'next.no_room',
  'This browser has no storage left to record an order, so nothing was sent. Sign out and in again. If that doesn’t help, use another browser.',
);
const ANOTHER_ASLEEP = no(
  'next.other_tab_asleep',
  'Another tab is using this wallet and can’t be stopped from here. Nothing was changed. Close that tab, then press again.',
);
const NEVER_CAME = no(
  'next.never_arrived',
  'The network doesn’t show this transaction right now. It may still confirm. Retry if you still want it. It can’t take effect twice.',
);
const REPLACED = no(
  'next.replaced',
  'Another transaction from your wallet replaced this one, so it never took effect. Retry if you still want it.',
);
const REVERTED = no('next.reverted', 'The transaction failed on the network. Its fee was paid, and nothing was ordered.');
const PUT_AWAY = no('next.put_away', 'You continued or discarded this elsewhere, so nothing was ordered here.');
const JUST_CAME = no(
  'next.on_its_way',
  'An order you just placed has arrived and is in your list. Check it first. Place another only if you still want one.',
);
const FIGURE_MOVED = no('next.order_old', 'The amount your orders need has changed. Nothing was sent. Review it again, then allow it.');
const NOT_FINAL = no(
  'next.not_final',
  'The transaction failed and its fee was paid. That can still change for some minutes, so we don’t resend it until it is final. Check again then.',
);
/** Taken back while a wallet had been asked for it before. Nobody here can call back what was confirmed there. */
const MAY_COME =
  'Discarded. If you already confirmed it in your wallet, it can still arrive. It then shows in your list, where you can cancel it.';
const REFUSED =
  'It wasn’t placed, and your money is still in your wallet. But you signed it. To be certain it can’t be used before it expires, cancel it on the network.';
const RULED_OUT = 'It can no longer fill, whoever has it.';
/** Something of it went out before, and another tab may be at it too. So it says only what this page can know: what it did itself since. */
const nothingMore = (why: Refused): Refused =>
  no(
    why.refused,
    why.words.replace(
      /\b(N|n)othing (?:was (?:signed or )?(sent|ordered)(?: here)?|left(?: your wallet| it)?)\b/,
      (_, n: string, what = 'sent') => `${n === 'N' ? 'T' : 't'}his page ${what} nothing more`,
    ),
  );
const valueOf = <T>(k: Known<T>): T | null => ('value' in k ? k.value : null);
const LEFT = no('next.left', 'You went back before your wallet answered. Nothing was ordered.');
const refuse = (x: Refused, item?: string): WalletOutcome => ({
  result: 'refused',
  code: x.refused,
  words: x.words,
  ...(item ? { item } : {}),
});
/** Dollars and coins at a price, always rounded up: they get at least what they asked for. */
const upTo = (x: bigint, decimals: number): bigint => {
  const one = 10n ** BigInt(18 - decimals);
  return ((x + one - 1n) / one) * one;
};
const SCALE = 10n ** 18n;
/** The least of what is likely, once it may slip so far. Rounded down, as the order holds it. */
const slipped = (units: bigint, bps: number): bigint => (units * BigInt(10_000 - bps)) / 10_000n;
const share = (bps: number): Dec => str((BigInt(bps) * SCALE) / 10_000n);

const CANT_SEND = 'Your wallet can’t send this yet. Connect another wallet.';
export function createFromWallet(deps: FromWalletDeps): FromWallet {
  const { api, userId, address } = deps,
    wait = deps.wait ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms)));
  const call = <T>(schema: ZodType<T>, method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> =>
    api().scopedRest(PATH, path, schema, { method, ...(body === undefined ? {} : { body }), ...(signal ? { signal } : {}) });
  /** A call that takes nothing is sent with nothing: the service refuses an empty `{}` there. */
  const post = <T>(schema: ZodType<T>, path: string, body?: unknown): Promise<ApiResult<T>> => call(schema, 'POST', path, body);
  const lost = (r: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
    r.reason === 'uncertain' || r.reason === 'unreachable' || r.reason === 'invalid_response';
  /**
   * Only for what orders nothing: it is asked again after a lost answer, and while the last transaction is still being counted. For somebody who has left,
   * or opened another wallet, nothing is asked again.
   */
  const sure = async <T>(ask: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    const who = whoIs();
    let last = await ask();
    for (let n = 0; n < COUNTS && !last.ok; n += 1) {
      const counts = last.code === 'onchain_desk.still_counting';
      if (!counts && (!lost(last) || n >= WAITS_MS.length)) return last;
      await wait(counts ? COUNTS_MS : WAITS_MS[n]!);
      if (changed(who)) return last;
      last = await ask();
    }
    return last;
  };

  // ---- what there is
  const deskKey = (user: string): string => `next-from-wallet:${user}`,
    linkedKey = (user: string): string => `next-from-wallet-mine:${user}`,
    viewKey = (user: string, wallet: string): string => `next-from-wallet-view:${user} ${wallet}`,
    tradesKey = (user: string, wallet: string): string => `next-from-wallet-trades:${user} ${wallet}`;
  const deskOf = (user: string) =>
    deps.read(deskKey(user), (signal) => call(deskSchemas.desk, 'GET', '/v1/desk', undefined, signal), DESK_MS, AWAY_MS);
  const linkedOf = (user: string) =>
    deps.read(linkedKey(user), (signal) => call(deskSchemas.linked, 'GET', '/v1/wallets', undefined, signal), DESK_MS, AWAY_MS);
  const viewOf = (user: string, wallet: string) =>
    deps.read(
      viewKey(user, wallet),
      async (signal) => {
        const v = await call(deskSchemas.wallet, 'GET', `/v1/wallets/${wallet}`, undefined, signal);
        if (v.ok && userId.read() === user) {
          settle(v.data);
          void goneOnElsewhere(v.data);
        }
        return v;
      },
      VIEW_MS,
      AWAY_MS,
    );
  const answer = <T>(one: Reading<T>, why = AWAY): Answer<T> =>
    one.data ? { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) } : one.failure ? { missing: 'unread', why } : LOADING;
  const whose = (get: Get): string => `${get(userId) ?? ''} ${get(address) ?? ''}`;
  const desk = (get: Get): Answer<DeskView> => {
    const user = get(userId);
    return user === null ? { missing: 'unread', why: 'Sign in first.', over: true } : answer(get(deskOf(user)));
  };
  type Mine = { is: 'none' | 'unproven' } | { is: 'ready'; view: Answer<WalletView> };
  const mine = (get: Get): Answer<Mine> => {
    const [user, at] = [get(userId), get(address)];
    if (user === null) return { missing: 'unread', why: 'Sign in first.', over: true };
    if (at === null) return { value: { is: 'none' }, at: Date.now() };
    return map(answer(get(linkedOf(user))), ({ wallets }): Mine =>
      wallets.some((w) => same(w.wallet, at)) ? { is: 'ready', view: answer(get(viewOf(user, at))) } : { is: 'unproven' },
    );
  };
  const goings = (get: Get): readonly Going[] => (get(userId) === null ? [] : (valueOf(get(deps.goings)) ?? []));
  const here = derive((get): Known<boolean> => {
    const user = get(userId);
    // One that was here and fell silent stays: orders of theirs wait there, and that part says that it can't be read.
    const is = user !== null && (get(deps.runs) || goings(get).length > 0 || deskOf(user).read().data !== null);
    return { is: 'known', value: is, at: 0 };
  });
  const again = (): void => {
    const [user, at] = [userId.read(), address.read()];
    if (user !== null && at !== null) deps.again(viewKey(user, at), tradesKey(user, at));
  };

  // ---- what was confirmed and stands in no list yet
  const goingOf = (id: string): Going | undefined => valueOf(deps.goings.read())?.find((g) => g.id === id);
  /** Before anything is written there: another tab may have added to it. */
  const kept = (): readonly Going[] => {
    deps.goings.look();
    return valueOf(deps.goings.read()) ?? [];
  };
  const keep = (g: Going): Going => {
    deps.goings.set([...kept().filter((x) => x.id !== g.id), g]);
    return g;
  };
  const drop = (id: string): void => {
    const all = kept();
    if (all.some((g) => g.id === id)) deps.goings.set(all.filter((g) => g.id !== id));
  };
  function settle(v: WalletView): void {
    const all = kept(),
      there = new Set([...v.orders.map((o) => o.uid), ...v.plans.map((p) => p.id)].map((id) => id.toLowerCase())),
      still = all.filter((g) => !there.has(g.id.toLowerCase()) && Date.now() < g.ends + LATE_MS);
    if (still.length < all.length) deps.goings.set(still);
  }
  /** Of these the service is being asked right now. */
  const asking = new Set<string>();
  /**
   * One that is kept here and that the service's list doesn't name may have been gone on with or put away on another device. That it isn't named proves
   * nothing, so the service is asked by its number. Then it leaves this list too, unless what went out of it from here can still arrive.
   */
  async function goneOnElsewhere(v: WalletView): Promise<void> {
    const who = whoIs(),
      d = desk((one) => one.read()),
      named = new Set(v.begun.map((b) => b.id.toLowerCase()));
    if (!has(d) || who.wallet === null || !same(v.wallet, who.wallet)) return;
    const unnamed = kept().filter(
      (g) =>
        same(g.wallet, v.wallet) &&
        !named.has(g.id.toLowerCase()) &&
        !busy.has(g.id) &&
        !asking.has(g.id) &&
        // A signed order that went out is asked for by its own number, and one that takes the place of another isn't begun yet.
        g.sentAt === null &&
        g.refused === undefined &&
        g.instead === undefined &&
        Date.now() < g.ends,
    );
    await Promise.all(
      unnamed.map(async (g) => {
        asking.add(g.id);
        try {
          if ((await begins(g, d.value)) !== PUT_AWAY || changed(who) || (await mayArrive(g, d.value))) return;
          if (!changed(who) && !busy.has(g.id)) drop(g.id);
        } finally {
          asking.delete(g.id);
        }
      }),
    );
  }
  /** Whether what makes the order went out from here and is there, or can still get there. Not known is yes. */
  async function mayArrive(g: Going, d: DeskView): Promise<boolean> {
    const one = g.steps.at(-1);
    if (!one?.placed || (!one.done && one.nonce === null && one.hash === null)) return false;
    const node = deps.node(g.wallet, d.chainId);
    if (!node) return true;
    if (one.done || one.nonce === null) return (await isPlaced(node, one.placed)) !== false;
    return isOut(await fateOf(node, g.wallet, d.chainId, one));
  }
  /** What a press in this page is carrying through right now. */
  let busy: ReadonlySet<string> = new Set();
  const told = new Set<() => void>();
  const busyNow: Store<ReadonlySet<string>> = { read: () => busy, watch: (tell) => (told.add(tell), () => void told.delete(tell)) };
  const works = (id: string, on: boolean): void => {
    const next = new Set(busy);
    if (on) next.add(id);
    else next.delete(id);
    busy = next;
    for (const tell of told) tell();
  };
  /** The order as the service has it, asked for by its own number. Null: it isn't there. `asOf`: the same answer again is a newer one, and that counts. */
  const orderAt = async (uid: string, signal?: AbortSignal): Promise<ApiResult<{ order: OrderView | null; asOf: string }>> => {
    const o = await call(deskSchemas.order, 'GET', `/v1/orders/${uid}`, undefined, signal),
      asOf = new Date().toISOString();
    return o.ok
      ? { ok: true, data: { order: o.data, asOf } }
      : o.code === 'onchain_desk.order_not_found'
        ? { ok: true, data: { order: null, asOf } }
        : o;
  };
  const became = perKey((key) => deps.read(`next-from-wallet-one:${key}`, (signal) => orderAt(key.split(' ')[1]!, signal), ASKED_MS));
  const itemOfGoing = (get: Get, g: Going, d: DeskView | null): WalletOrder => {
    const item = (state: WalletState, words: string | null, may: readonly WalletAct[] = []): WalletOrder => ({
      id: g.id,
      do: g.ask.do,
      side: g.ask.side,
      coin: g.ask.coin,
      gives: g.gives,
      least: g.ask.do === 'repeat' ? null : g.least,
      price: 'price' in g.ask ? g.ask.price : null,
      at: g.at,
      ends: g.ends,
      state,
      final: false,
      words,
      got: null,
      may,
      stopping: g.order ? 'signature' : 'transaction',
      proof: null,
      ...(g.ask.do === 'repeat' ? { times: { done: 0, all: g.ask.times, next: null, gives: g.ask.give } } : {}),
    });
    if (g.ruledOut !== undefined) {
      const final = Date.now() > g.ruledOut + FINAL_MS;
      return { ...item(final ? 'stopped' : 'stopping', final ? RULED_OUT : TAKES_BACK, ['drop']), final };
    }
    if (g.refused !== undefined) {
      const past = Date.now() >= g.ends;
      return {
        ...item('refused', past ? g.refused : `${g.refused} ${REFUSED}`, past ? ['drop'] : ['rule out', 'drop']),
        final: true,
        stopping: 'transaction',
      };
    }
    if (get(busyNow).has(g.id)) return item('getting ready', null);
    if (g.heard) return item(g.ask.do === 'repeat' ? 'runs' : 'waits', null);
    const over = Date.now() >= g.ends;
    if (g.order && g.sentAt !== null) {
      const one = get(became(`${get(userId) ?? ''} ${g.id}`)),
        said = one.failure ? null : one.data;
      if (said?.order && d) return ofOrder(d, said.order, Date.now());
      const absent = g.never || (said !== null && one.at > g.sentAt + SETTLES_MS);
      if (!absent) return item('unsure', null);
      if (over) return item('ended', null, ['drop']);
      return item('not there', null, ['go on', ...(g.never || Date.now() > g.sentAt + LATE_MS ? (['drop'] as const) : [])]);
    }
    const last = g.steps.at(-1);
    // The transaction that makes it went out, so it can be there already. The list says it once the service has counted that far.
    if (!g.order && last && (last.done || last.hash !== null || last.nonce !== null))
      return !last.done
        ? item('unsure', null, ['go on'])
        : Date.now() < g.at + LATE_MS
          ? item('getting ready', null)
          : // So long after its block the list would name it.
            item('unsure', null, ['go on', 'drop']);
    return over ? item('ended', null, ['drop']) : item('half way', halfWay(g.steps.some((x) => x.done)), ['go on', 'drop']);
  };
  /** What was gone on with afresh, from its new number to the one it had. */
  const formerly = new Map<string, string>();
  const items = live(whose, (get): Answer<readonly WalletOrder[]> => {
    const [d, m, open] = [desk(get), mine(get), goings(get), get(busyNow)];
    const own = open.map((g) => itemOfGoing(get, g, has(d) ? d.value : null));
    const alone = (late: boolean): Answer<readonly WalletOrder[]> => ({
      value: sorted(own),
      at: Date.now(),
      ...(late ? { late: true } : {}),
    });
    if (!has(d) || !has(m)) return own.length ? alone(true) : !has(d) ? d : (m as Answer<never>);
    if (m.value.is !== 'ready') return alone(false);
    const v = m.value.view;
    if (!has(v)) return own.length ? alone(true) : v;
    const listed = itemsOf(d.value, v.value, Date.now()),
      there = new Set(listed.map((x) => x.id.toLowerCase())),
      mine_ = own.filter((x) => !there.has(x.id.toLowerCase())),
      // What this browser knows of it is more than what the service was told.
      known = new Set([...mine_, ...listed].map((x) => x.id.toLowerCase())),
      left = v.value.begun.flatMap((b) =>
        known.has(b.id.toLowerCase()) || awayHere.has(b.id.toLowerCase()) ? [] : ofBegun(d.value, v.value, b),
      );
    return {
      value: sorted([...mine_, ...left, ...listed]).map((x) => {
        const was = formerly.get(x.id.toLowerCase());
        return was === undefined ? x : { ...x, was };
      }),
      at: v.at,
      ...(v.late || v.value.late ? { late: true } : {}),
    };
  });
  const fromView = <T>(of: (d: DeskView, v: WalletView) => readonly T[]) =>
    live(whose, (get): Answer<readonly T[]> => {
      const [d, m] = [desk(get), mine(get)];
      if (!has(d)) return d;
      if (!has(m)) return m;
      if (m.value.is !== 'ready') return { value: [], at: m.at };
      const v = m.value.view;
      // Until it has caught up it tells no permission and no amount. What wasn't told is not none.
      if (has(v) && v.value.late && !v.value.balances.length) return { missing: 'unread', why: BEHIND };
      return map(v, (is) => of(d.value, is));
    });
  const permits = fromView<Permit>(permitsOf),
    aside = fromView<Put>(asideOf);
  const trades = live(whose, (get): Answer<WalletTrades> => {
    const [user, at, d, m] = [get(userId), get(address), desk(get), mine(get)];
    if (!has(d)) return d;
    if (!has(m)) return m;
    if (user === null || at === null || m.value.is !== 'ready') return { value: { list: [], more: false }, at: Date.now() };
    const read = deps.read(
      tradesKey(user, at),
      (signal) => call(deskSchemas.trades, 'GET', `/v1/wallets/${at}/trades`, undefined, signal),
      VIEW_MS,
      AWAY_MS,
    );
    return map(answer(get(read)), (said) => tradesOf(d.value, said));
  });
  /** They stay as the orders do while the wallet can't be read: a stop that sells nothing must not stand there without the words that say so. */
  const warns = live(whose, (get): Answer<readonly string[]> => {
    const [d, m] = [desk(get), mine(get)];
    if (!has(d)) return d;
    if (!has(m)) return m;
    return m.value.is === 'ready' ? map(m.value.view, (v) => notesOf(d.value, v)) : { value: [], at: m.at };
  });
  const now = live(whose, (get): Answer<WalletNow> => {
    const [d, m] = [desk(get), mine(get)];
    if (!has(d)) return d;
    if (!has(m)) return m;
    const v = m.value.is === 'ready' && has(m.value.view) ? m.value.view.value : null,
      missing = m.value.is === 'ready' && !has(m.value.view) ? m.value.view.missing : null,
      unread = missing === 'unread',
      late = v?.late ? BEHIND : null,
      have: Record<string, Dec> = {},
      needed: Record<string, Dec> = {};
    for (const t of d.value.tokens) {
      const b = v?.balances.find((x) => same(x.token, t.address));
      if (!b) continue;
      have[coinOf(t.symbol)] = b.wallet;
      needed[coinOf(t.symbol)] = str(add(dec(b.neededForOrders) ?? ZERO, dec(b.neededForPlans) ?? ZERO));
    }
    const nothing = v !== null && !v.late && v.balances.length > 0 && v.balances.every((b) => compare(dec(b.wallet) ?? ZERO, ZERO) === 0);
    return {
      value: {
        coins: coinsOf(d.value),
        network: networkOf(d.value),
        chainId: d.value.chainId,
        ...(v?.fuel === undefined ? {} : { fuel: v.fuel }),
        wallet: m.value.is,
        have,
        ...(missing === 'loading' ? { reading: true as const } : {}),
        calls: Object.fromEntries(d.value.tokens.flatMap((t) => (coinOf(t.symbol) === t.symbol ? [] : [[coinOf(t.symbol), t.symbol]]))),
        needed,
        notes: [...(late ? [late] : []), ...(valueOf(get(warns)) ?? [])],
        off: !get(deps.runs) ? AWAY : late ? late : unread ? AWAY : null,
        late,
        repeats: d.value.contracts.repeatOrder !== null && get(deps.sends),
        most: { days: MOST_DAYS, times: Math.min(MOST_TIMES, d.value.limits.maxParts) },
        fee: share(d.value.fee.bps),
        // What it gives to pay the network with comes along, and is no coin to trade.
        gift:
          nothing && d.value.practice
            ? d.value.practice.gives
                .filter((g) => d.value.tokens.some((t) => t.symbol === g.symbol))
                .map((g) => ({ asset: coinOf(g.symbol), amount: g.amount }))
            : null,
      },
      at: d.at,
      ...(d.late || (m.value.is === 'ready' && has(m.value.view) && m.value.view.late) ? { late: true } : {}),
    };
  });

  /** Whether signed orders may take so much more of it without a new permission. Null: nobody can say right now. */
  function isAllowed(asset: string, give: Dec): boolean | null {
    const all = valueOf(permits.read()),
      one = all?.find((x) => x.for === 'orders' && x.asset === asset);
    if (!all || one?.needed === null) return null;
    return one !== undefined && compare(sub(dec(one.most) ?? ZERO, dec(one.needed!) ?? ZERO), dec(give) ?? ZERO) >= 0;
  }
  // ---- what stands in the way, from what is known this moment
  function look(ask: WalletAsk): readonly WalletProblem[] {
    const all: WalletProblem[] = [],
      is = valueOf(now.read()),
      give = dec(ask.give),
      from = ask.side === 'buy' ? DOLLARS : ask.coin,
      have = is?.have[from],
      each = ask.do === 'repeat' ? BigInt(ask.times) : 1n;
    if (is?.off) all.push({ field: 'account', words: is.off, weight: 'stops' });
    if (is?.wallet === 'ready' && !deps.sends.read() && (ask.do === 'repeat' || ask.do === 'stop' || isAllowed(from, ask.give) === false))
      all.push({ field: 'account', words: CANT_SEND, weight: 'stops' });
    if (give !== null && have !== undefined && compare(give, dec(have) ?? ZERO) > 0)
      all.push({
        field: 'amount',
        words: ask.side === 'buy' ? 'Not enough dollars in this wallet.' : `Not enough ${ask.coin} in this wallet.`,
        weight: 'stops',
      });
    else if (give !== null && have !== undefined && each > 1n && compare(give * each, dec(have) ?? ZERO) > 0)
      all.push({
        field: 'times',
        words: 'This wallet doesn’t hold enough for all of them yet. An order is skipped if the balance is too low.',
        weight: 'warns',
      });
    // What waits already keeps its money in this wallet. Whichever trades first takes it, and the other one then does nothing.
    const free = have === undefined || is?.needed?.[from] === undefined ? null : sub(dec(have) ?? ZERO, dec(is.needed[from]!) ?? ZERO);
    if (give !== null && free !== null && dec(is!.needed![from]!) && compare(give, dec(have!) ?? ZERO) <= 0 && compare(give, free) > 0)
      all.push({
        field: 'amount',
        words: `Your open orders need ${from === DOLLARS ? 'these dollars' : `this ${ask.coin}`} too. The first to fill uses ${from === DOLLARS ? 'them' : 'it'}. The other waits until the balance is enough.`,
        weight: 'warns',
      });
    if (ask.do === 'at price' || ask.do === 'stop') {
      const at = dec(ask.price),
        mark = dec(deps.price(ask.coin));
      if (at !== null && mark !== null) {
        const over = compare(at, mark) >= 0;
        if (ask.do === 'stop' && over)
          all.push({
            field: 'price',
            words: 'The market is already below that price, so it would sell immediately. Choose a lower one.',
            weight: 'stops',
          });
        if (ask.do === 'at price' && (ask.side === 'buy' ? over : !over))
          all.push({ field: 'price', words: 'The market is already at that price, so it fills as soon as possible.', weight: 'warns' });
      }
    }
    return all;
  }

  // ---- the review
  /** Who began something. `turn`: how often the person had changed by then. */
  interface Who {
    readonly user: string | null;
    readonly wallet: string | null;
    readonly turn: number;
  }
  interface Sealed extends Who {
    readonly user: string;
    readonly wallet: string;
    readonly id: string;
    readonly desk: DeskView;
    readonly steps: readonly Step[];
    readonly order: { readonly body: CowOrderWire; readonly typed: TypedData } | null;
    /** The order account, where a repeated order or a stop stands. */
    readonly account: string;
    /** Every order that stood in the list or was on its way when this was reviewed. */
    readonly seen: ReadonlySet<string>;
    going: Promise<WalletOutcome> | null;
  }
  const sealed = new WeakMap<WalletReviewed, Sealed>();
  /** The block of the last transaction of each wallet: amounts worked out before it is counted would be wrong. */
  const lastBlock = new Map<string, number>();
  const after = (wallet: string) => {
    const block = lastBlock.get(wallet);
    return block === undefined ? {} : { after: block };
  };
  interface Ready extends Who {
    readonly user: string;
    readonly wallet: string;
    readonly desk: DeskView;
    readonly view: WalletView;
  }
  let [turn, person] = [0, userId.read()];
  userId.watch(() => {
    if (userId.read() !== person) [turn, person] = [turn + 1, userId.read()];
  });
  const whoIs = (): Who => ({ user: userId.read(), wallet: address.read(), turn });
  /** Whether somebody else is here by now. Whoever signed out and in again meanwhile begins anew as well: what this browser kept for them is gone. */
  const changed = (who: Who): boolean => userId.read() !== who.user || address.read() !== who.wallet || turn !== who.turn;
  /** Everything an order stands on, or why there can be none. */
  function readyNow(): Ready | Refused {
    const [user, wallet] = [userId.read(), address.read()];
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (wallet === null) return no('next.no_wallet', 'Open your wallet first.');
    const get: Get = (one) => one.read(),
      [d, m] = [desk(get), mine(get)];
    const away = (one: Answer<never>): Refused =>
      'missing' in one && one.missing === 'loading' ? READING : no('next.from_wallet_away', AWAY);
    if (!has(d)) return away(d);
    if (!has(m)) return away(m);
    if (!knownDesk(d.value)) return NOT_THERE;
    if (m.value.is !== 'ready')
      return no('next.wallet_unproven', 'Verify first that this wallet is yours. One signature, free, and it moves nothing.');
    return has(m.value.view) ? { user, wallet, turn, desk: d.value, view: m.value.view.value } : away(m.value.view);
  }
  /** On a page that has just been opened all of it is still being read. The press waits for that and then goes on, for the same person and wallet. */
  async function ready(): Promise<Ready | Refused> {
    const who = whoIs();
    let is = readyNow();
    if (is !== READING) return is;
    const off = now.watch(() => undefined);
    try {
      for (let n = 0; n < READS && is === READING; n += 1) {
        await wait(READ_MS);
        if (changed(who)) return OTHER;
        is = readyNow();
      }
      return is;
    } finally {
      off();
    }
  }
  /** What stands between these transactions and the wallet. When only a figure is another one, the page is read anew. */
  const held = (r: Ready, steps: readonly Step[], act: Act): Refused | null => {
    const wrong = refusedSteps(steps, act, r);
    if (wrong) again();
    return wrong;
  };

  async function quoteOf(r: Ready, ask: WalletAsk, sell: string, buy: string) {
    return sure(() =>
      post(deskSchemas.quote, '/v1/quotes', {
        wallet: r.wallet,
        sellToken: sell,
        buyToken: buy,
        sellAmount: ask.give,
        slippageBps: NOW_BPS,
      }),
    );
  }
  const pairOf = (d: DeskView, ask: WalletAsk) => {
    const [coin, dollars] = [tokenOf(d, ask.coin), tokenOf(d, DOLLARS)];
    return coin && dollars ? (ask.side === 'buy' ? { sell: dollars, buy: coin } : { sell: coin, buy: dollars }) : null;
  };
  /** What is likely for it, and the least of it, worked out here. Null: the answer is for something else, or its two figures don't fit each other. */
  function likely(
    q: QuoteView,
    ask: WalletAsk,
    { sell, buy }: NonNullable<ReturnType<typeof pairOf>>,
  ): { about: bigint; least: bigint } | null {
    const about = unitsOf(q.expected, buy.decimals);
    if (about === null || !same(q.sellToken, sell.address) || !same(q.buyToken, buy.address)) return null;
    const least = slipped(about, NOW_BPS);
    const fits = unitsOf(q.sellAmount, sell.decimals) === unitsOf(ask.give, sell.decimals) && unitsOf(q.atLeast, buy.decimals) === least;
    return fits && least > 0n ? { about, least } : null;
  }
  async function quote(ask: WalletAsk): Promise<{ about: Dec; least: Dec } | Refused> {
    const r = await ready();
    if ('refused' in r) return r;
    const pair = pairOf(r.desk, ask);
    if (!pair) return no('next.not_traded', 'This coin can’t be traded from your wallet.');
    const q = await quoteOf(r, ask, pair.sell.address, pair.buy.address);
    if (changed(r)) return OTHER;
    if (!q.ok) return refusalOf(q);
    const is = likely(q.data, ask, pair);
    return is ? { about: ofUnits(is.about, pair.buy.decimals), least: ofUnits(is.least, pair.buy.decimals) } : DIFFERS;
  }
  async function review(ask: WalletAsk): Promise<WalletReviewed | Refused> {
    let r = await ready();
    if ('refused' in r) return r;
    const stops = look(ask).find((p) => p.weight === 'stops');
    if (stops) return no('next.not_now', stops.words);
    const pair = pairOf(r.desk, ask),
      give = dec(ask.give);
    if (!pair) return no('next.not_traded', 'This coin can’t be traded from your wallet.');
    const units = unitsOf(ask.give, pair.sell.decimals);
    if (give === null || units === null || units <= 0n) return no('next.amount', 'Enter an amount.');
    const bySending = ask.do === 'repeat' || ask.do === 'stop',
      // Whoever only looks at an order that is signed isn't asked to change their network for that. It is asked for once they press.
      newest =
        bySending || deps.node(r.wallet, r.desk.chainId) ? await through(r, bySending, bySending || deps.quiet(r.wallet)) : CANT_TELL;
    if (changed(r)) return OTHER;
    if ('refused' in newest && (bySending || newest !== CANT_TELL)) return newest;
    // Everything of this wallet up to the network's newest block has to be counted, or the service drafts nothing yet.
    const known = bySending && 'hash' in newest ? { after: Math.max(newest.number, lastBlock.get(r.wallet) ?? 0) } : after(r.wallet);
    const base = { wallet: r.wallet, sellToken: pair.sell.address, buyToken: pair.buy.address, ...known },
      from = Date.now();
    let about: Dec | null = null,
      network: Dec | null = null,
      each: WalletReviewed['each'] = null,
      order: Sealed['order'] = null,
      id: string,
      terms: OrderTerms,
      steps: readonly Step[],
      seconds: number,
      total = units,
      least: bigint,
      act: Act;
    const sides = { sellToken: pair.sell.address as Hex, buyToken: pair.buy.address as Hex, receiver: r.wallet as Hex };
    if (ask.do === 'now' || ask.do === 'at price') {
      if (ask.do === 'now') {
        const q = await quoteOf(r, ask, pair.sell.address, pair.buy.address);
        if (changed(r)) return OTHER;
        if (!q.ok) return refusalOf(q);
        const is = likely(q.data, ask, pair);
        if (!is) return DIFFERS;
        about = ofUnits(is.about, pair.buy.decimals);
        network = q.data.networkCost;
        least = is.least;
        seconds = NOW_FOR;
      } else {
        const at = dec(ask.price);
        if (at === null || at <= 0n) return no('next.price', 'Enter a limit price.');
        const exact = ask.side === 'buy' ? (give * SCALE + at - 1n) / at : (give * at + SCALE - 1n) / SCALE;
        least = upTo(exact, pair.buy.decimals) / 10n ** BigInt(18 - pair.buy.decimals);
        seconds = ask.days * DAY;
      }
      const d = await sure(() =>
        post(deskSchemas.draft, '/v1/orders/draft', {
          ...base,
          sellAmount: ask.give,
          atLeast: ofUnits(least, pair.buy.decimals),
          validForSeconds: seconds,
        }),
      );
      if (changed(r)) return OTHER;
      if (!d.ok) return refusalOf(d);
      act = { does: 'order', token: sides.sellToken, units };
      ({ uid: id, terms, steps } = d.data);
      const body = orderOf({
        sellToken: sides.sellToken,
        buyToken: sides.buyToken,
        wallet: sides.receiver,
        sellUnits: units,
        buyUnits: least,
        validTo: terms.endsAt,
        appData: orderAppData(r.desk.fee).hash,
      });
      order = { body, typed: orderToSign(body) };
      // Its number is made of every field, the network and the wallet.
      if (!same(orderUid(body, sides.receiver), id) || !agrees(d.data.typedData, order.typed))
        return no('next.order_differs', 'The order to sign doesn’t match the one you reviewed. Nothing was signed.');
    } else if (ask.do === 'repeat') {
      const every = EVERY[ask.every],
        open = Math.min(REPEAT_OPEN, r.desk.limits.maxOpenForSeconds ?? REPEAT_OPEN),
        within = Math.min(REPEAT_BPS, r.desk.limits.maxToleranceBps ?? REPEAT_BPS);
      const d = await sure(() =>
        post(deskSchemas.repeat, '/v1/plans/repeat', {
          ...base,
          sellPerPart: ask.give,
          parts: ask.times,
          everySeconds: every,
          openForSeconds: open,
          toleranceBps: within,
          firstAt: null,
          leastPerPart: null,
        }),
      );
      if (changed(r)) return OTHER;
      if (!d.ok) return d.code === 'onchain_desk.still_counting' ? STILL_COUNTS : refusalOf(d);
      ({ planId: id, terms, steps } = d.data);
      total = units * BigInt(ask.times);
      seconds = every * (ask.times - 1) + open;
      const leastPerPart = unitsOf(d.data.leastPerPart, pair.buy.decimals) ?? 0n;
      if (leastPerPart <= 0n) return DIFFERS;
      least = leastPerPart * BigInt(ask.times);
      act = placesRepeat({
        id: id as Hex,
        fee: r.desk.fee,
        terms: {
          ...sides,
          sellPerPart: units,
          leastPerPart,
          parts: ask.times,
          firstAt: d.data.firstAt,
          every,
          openFor: open,
          toleranceBps: within,
        },
      });
      // The times it shows are the ones it goes by.
      if (terms.endsAt !== d.data.firstAt + seconds - 1) return DIFFERS;
      each = {
        gives: ask.give,
        least: ofUnits(leastPerPart, pair.buy.decimals),
        // The price is the one from the start of each hour, and it may have moved by as much again.
        within: share(within * 2),
        times: Array.from({ length: ask.times }, (_, i) => (d.data.firstAt + i * every) * 1000),
      };
    } else {
      const at = dec(ask.price);
      if (at === null || at <= 0n) return no('next.price', 'Enter a stop price.');
      seconds = ask.days * DAY;
      const d = await sure(() =>
        post(deskSchemas.stop, '/v1/plans/stop', {
          ...base,
          sellAmount: ask.give,
          trigger: ask.price,
          slippageBps: STOP_BPS,
          validForSeconds: seconds,
        }),
      );
      if (changed(r)) return OTHER;
      if (!d.ok) return d.code === 'onchain_desk.still_counting' ? STILL_COUNTS : refusalOf(d);
      ({ planId: id, terms, steps } = d.data);
      least = slipped((give * at) / SCALE / 10n ** BigInt(18 - pair.buy.decimals), STOP_BPS);
      act = placesStop({
        id: id as Hex,
        fee: r.desk.fee,
        terms: {
          ...sides,
          sellAmount: units,
          leastAmount: least,
          trigger: at,
          validTo: terms.endsAt,
        },
      });
    }
    // One that came in while this was drafted is in no list that they have seen.
    const now = await fresh(r);
    if (changed(r)) return OTHER;
    if (!now) return CANT_TELL;
    if (cameIn(now.view, new Set([...idsOf(r.view), ...listed()]))) return JUST_CAME;
    r = now;
    // The least they get is worked out here, from what they typed or from what was likely, and it is what gets signed. The service has to say the same.
    if (
      !same(terms.sellToken, pair.sell.address) ||
      !same(terms.buyToken, pair.buy.address) ||
      unitsOf(terms.sells, pair.sell.decimals) !== total ||
      unitsOf(terms.atLeast, pair.buy.decimals) !== least ||
      least <= 0n ||
      terms.feeBps !== r.desk.fee.bps ||
      terms.endsAt * 1000 > from + (seconds + 900) * 1000 ||
      // Nor is it over sooner than they typed, or before they have looked at it.
      terms.endsAt * 1000 < from + Math.max(60, seconds - 900) * 1000
    )
      return DIFFERS;
    const wrong = held(r, steps, act) ?? (bySending ? await ownAccount(r, pair.sell) : null);
    if (wrong) return wrong;
    if (changed(r)) return OTHER;
    const costs = await costOf(r, steps);
    if (changed(r)) return OTHER;
    const gives: Sum = { asset: ask.side === 'buy' ? DOLLARS : ask.coin, amount: ofUnits(total, pair.sell.decimals) },
      least_: Sum = { asset: ask.side === 'buy' ? ask.coin : DOLLARS, amount: ofUnits(least, pair.buy.decimals) };
    const fuelShort =
      steps.length > 0 &&
      costs.fuel &&
      (compare(dec(costs.fuel.amount)!, ZERO) === 0 || (costs.takes && compare(dec(costs.takes.amount)!, dec(costs.fuel.amount)!) > 0));
    const result = Object.assign({} as WalletReviewed, {
      id,
      ask,
      gives,
      least: least_,
      about: about === null ? null : { ...least_, amount: about },
      price: each ? null : ask.side === 'buy' ? priceOf(gives.amount, least_.amount) : priceOf(least_.amount, gives.amount),
      fee: share(terms.feeBps),
      network,
      transactions: steps.length,
      takes: costs.takes,
      fuel: costs.fuel,
      ends: terms.endsAt * 1000,
      permits: permitsIn(steps, r.desk, r.view),
      each,
      asks: steps.length + (order ? 1 : 0),
      stop:
        steps.length > 0 && !deps.sends.read()
          ? CANT_SEND
          : fuelShort
            ? `Your wallet has too little ${costs.fuel!.asset} to pay the network for ${steps.length === 1 ? 'this' : 'these'}. Add a little first.`
            : null,
      open: [
        ...(valueOf(items.read()) ?? []).filter(
          (x) =>
            x.id !== id &&
            x.do === ask.do &&
            x.side === ask.side &&
            x.coin === ask.coin &&
            ['getting ready', 'half way', 'unsure', 'not there'].includes(x.state),
        ),
        ...alike(r, ask, pair),
      ],
      until: Date.now() + REVIEW_MS,
    } satisfies Omit<WalletReviewed, symbol>);
    const seen = new Set([...idsOf(r.view), ...listed()]);
    sealed.set(result, {
      user: r.user,
      wallet: r.wallet,
      turn: r.turn,
      id,
      desk: r.desk,
      steps,
      order,
      account: r.view.account,
      seen,
      going: null,
    });
    return result;
  }
  const idsOf = (v: WalletView): string[] => [...v.orders.map((o) => o.uid), ...v.plans.map((p) => p.id)].map((id) => id.toLowerCase());
  /** What this page shows, what is only on its way included. */
  const listed = (): string[] =>
    [...(valueOf(items.read()) ?? []).filter((x) => !leftBehind(x.id)), ...kept()].map((x) => x.id.toLowerCase());
  /** It is listed because it was begun, and not because it is there. Should it arrive now, that is news. */
  const leftBehind = (id: string): boolean => {
    const [user, at] = [userId.read(), address.read()],
      v = user !== null && at !== null ? viewOf(user, at).read().data : null;
    return !goingOf(id) && (v?.begun.some((b) => same(b.id, id)) ?? false);
  };
  /** An order that nobody has seen here yet. The page reads its list again then, and shows it. */
  const cameIn = (v: WalletView, seen: ReadonlySet<string>): boolean => {
    const is = idsOf(v).some((id) => !seen.has(id));
    if (is) again();
    return is;
  };
  /**
   * Looked at once this tab has its turn, before anything is signed: whether an order went out since the review, from another tab or another device. Then
   * this may be the same one a second time, and its permission was worked out without that one. Null: nothing did.
   */
  async function sinceReview(s: Sealed, bySending: boolean): Promise<Refused | null> {
    if (kept().some((g) => g.wallet === s.wallet && g.refused === undefined && !s.seen.has(g.id.toLowerCase()))) return JUST_CAME;
    const newest = await through(s, bySending);
    if (changed(s)) return OTHER;
    if ('refused' in newest) return newest;
    const upTo: Counted[] = [];
    for (let n = 0; n <= COUNTS; n += 1) {
      if (n > 0) await wait(COUNTS_MS);
      if (changed(s)) return OTHER;
      const v = await viewNow(s.wallet);
      if (changed(s)) return OTHER;
      if (!v) return CANT_TELL;
      if (cameIn(v, s.seen)) return JUST_CAME;
      // A signed order stands in the list at once. One that a transaction places does so once its block is counted.
      if (!bySending) return null;
      // The wallet's own node may be a block behind our service. What an answer reached counts as soon as that node has the block as well.
      if (!upTo.some((c) => same(c.countedHash, v.countedHash))) upTo.push(v);
      for (const c of upTo) if (await reaches(s, c, newest)) return null;
    }
    return STILL_COUNTS;
  }
  /**
   * Whether this answer knows of everything up to that block. A number alone doesn't say so: the network may have put another block in its place, with an
   * order in it, and the service may still be at the first one. So both have to name the same block.
   */
  async function reaches(s: Sealed, { countedTo, countedHash }: Counted, newest: Newest): Promise<boolean> {
    if (countedTo < newest.number) return false;
    if (countedTo === newest.number) return same(countedHash, newest.hash);
    const node = deps.node(s.wallet, s.desk.chainId),
      there = node && (await blockAt(node, `0x${countedTo.toString(16)}`));
    return there !== null && same(countedHash, there.hash);
  }
  /**
   * The very same repeated order or stop that goes on already. It may have come into the list only while its form stood open, and then nobody has seen it
   * there. A second one is their own decision, but one that they know of.
   */
  function alike(r: Ready, ask: WalletAsk, pair: NonNullable<ReturnType<typeof pairOf>>): readonly WalletOrder[] {
    const equal = (a: string | null, b: string): boolean => a !== null && compare(dec(a) ?? ZERO, dec(b) ?? ZERO) === 0;
    if (ask.do === 'now' || ask.do === 'at price')
      return r.view.orders
        .filter((o) => same(o.sellToken, pair.sell.address) && same(o.buyToken, pair.buy.address) && equal(o.sellAmount, ask.give))
        .map((o) => ofOrder(r.desk, o, Date.now(), r.view))
        .filter((x) => x.state === 'waits' && x.do === ask.do && (ask.do === 'now' || equal(x.price, ask.price)));
    return r.view.plans
      .filter((p) => {
        const [one, two] = p.parts;
        return (
          p.kind === ask.do &&
          p.state === 'active' &&
          same(p.sellToken, pair.sell.address) &&
          same(p.buyToken, pair.buy.address) &&
          equal(p.sellPerPart, ask.give) &&
          (ask.do === 'stop'
            ? equal(p.trigger, ask.price)
            : p.partsInAll === ask.times && (!one || !two || two.from - one.from === (two.number - one.number) * EVERY[ask.every]))
        );
      })
      .map((p) => ofPlan(r.desk, p, Date.now(), r.view));
  }
  /** What the network takes for these transactions, and what there is to pay it with. */
  async function costOf(r: Ready, steps: readonly Step[], tries = 2): Promise<{ takes: Sum | null; fuel: Sum | null }> {
    // Where nobody answers, the wallet itself may once it is on that network. It is only asked to go there where the person isn't.
    const node = await (tries <= 1 && deps.quiet(r.wallet) ? deps.reach : deps.node)(r.wallet, r.desk.chainId),
      // Each of its networks is paid in ETH.
      symbol = 'ETH';
    if (!steps.length) return { takes: null, fuel: null };
    if (!node) {
      // On a page that has just been opened the wallet itself is still being read. A moment later somebody answers for it.
      if (tries <= 1) return { takes: null, fuel: null };
      await wait(LOOK_MS);
      return costOf(r, steps, tries - 1);
    }
    const [has_, ...fees] = await Promise.all([
      node('eth_getBalance', [r.wallet, 'latest']).then(
        (x) => (typeof x === 'string' && /^0x[0-9a-f]+$/i.test(x) ? BigInt(x) : null),
        () => null,
      ),
      ...steps.map((s) => estimateCallFee(node, r.desk.chainId, { from: r.wallet, to: s.to, data: s.data, value: '0x0' })),
    ]);
    // A network that didn't answer once usually does a moment later, and "not known" is a poor thing to agree to.
    if (tries > 1 && (has_ === null || fees.some((f) => !f.known))) {
      await wait(LOOK_MS);
      return costOf(r, steps, tries - 1);
    }
    return {
      fuel: has_ === null ? null : { asset: symbol, amount: ofUnits(has_, 18) },
      takes: fees.every((f) => f.known)
        ? {
            asset: symbol,
            amount: ofUnits(
              fees.reduce((n, f) => n + (f.known ? f.units : 0n), 0n),
              18,
            ),
          }
        : null,
    };
  }

  // ---- signing and sending
  const typedOf = (typed: TypedData) => walletTypedData(typed as Parameters<typeof walletTypedData>[0]);
  /** `left`: aborted once they went back. Left out where a late yes is as good as an early one, as for what ends an order. */
  async function signed(typed: TypedData, chainId: number, left?: AbortSignal): Promise<string | Refused> {
    const a = left?.aborted
      ? ({ status: 'rejected' } as const)
      : await deps.sign({ kind: 'typedData', typedData: typedOf(typed) }, chainId, undefined, left);
    if (left?.aborted) return LEFT;
    return a.status === 'signed'
      ? a.signature
      : a.status === 'rejected'
        ? no('next.wallet_rejected', 'Rejected in your wallet. Nothing was ordered.')
        : no('next.wallet_failed', a.status === 'failed' ? a.message : 'Your wallet didn’t sign it. Nothing was ordered.');
  }
  type Sent = { is: 'done'; block: number | null } | { is: 'no'; why: Refused } | { is: 'lost' };
  /** Whether it is still right to send this one. Null: the network didn't say. */
  async function stillRight(node: Node, { onlyIf }: Step): Promise<boolean | null> {
    if (!onlyIf) return true;
    const says = await node('eth_call', [{ to: onlyIf.to, data: onlyIf.data }, 'latest']).catch(() => null);
    return typeof says === 'string' ? says.toLowerCase() === onlyIf.result.toLowerCase() : null;
  }
  /** One word of 32 bytes that a contract answers now. Null: nobody said. */
  const asks =
    (node: Node | null) =>
    async ({ target, callData }: ReturnType<typeof accountCall>): Promise<string | null> => {
      const says = await node?.('eth_call', [{ to: target, data: callData }, 'latest']).catch(() => null);
      return typeof says === 'string' && /^0x[0-9a-f]{64}$/i.test(says) ? says.toLowerCase() : null;
    };
  /**
   * The same, asked of the one that answers for this wallet. For the wallet we made that may be nobody until it has gone to that network, as on a phone
   * that never sent anything there. So where nobody says, the wallet goes there once and is asked itself.
   */
  const asksAt = (wallet: string, chainId: number): ReturnType<typeof asks> => {
    const first = asks(deps.node(wallet, chainId));
    let there: ReturnType<FromWalletDeps['reach']> | null = null;
    return async (call) => (await first(call)) ?? asks(await (there ??= deps.reach(wallet, chainId).catch(() => null)))(call);
  };
  /** Asked of the network once for each wallet: which order account is its own never changes. */
  const accounts = new Map<string, string>();
  /**
   * Null: the order account that the service names is this wallet's own. What an order fetches goes there. `sells`: what it says that CoW may take of this coin
   * out of there is so too, where that is more than the orders on the page need. A new order puts its own on top of it.
   */
  async function ownAccount({ wallet, desk, view }: Ready, sells?: DeskView['tokens'][number]): Promise<Refused | null> {
    const ask = asksAt(wallet, desk.chainId),
      says = accounts.get(wallet) ?? (await ask(accountCall(lowerHex(wallet))));
    if (says === null) return NO_ACCOUNT;
    accounts.set(wallet, says);
    if (!same(says, `0x${view.account.slice(2).padStart(64, '0')}`)) return NOT_YOURS;
    const b = sells && view.balances.find((x) => same(x.token, sells.address));
    if (!b || !sells) return null;
    // Another app may have allowed it without a limit, and that is more than an amount of money can be here.
    const [allowed, needed] = [b.allowedFromAccount, b.neededFromAccount].map((x) => parseUnits(x, sells.decimals));
    if (allowed === needed) return null;
    const may = await ask(
      allowanceCall(lowerHex(sells.address), { owner: lowerHex(view.account), spender: lowerHex(desk.contracts.vaultRelayer) }),
    );
    if (may === null) return NO_ACCOUNT;
    if (BigInt(may) === allowed) return null;
    again();
    return NOT_YOURS;
  }
  interface Newest {
    readonly number: number;
    readonly hash: string;
  }
  const blockAt = async (node: Node, which: string): Promise<Newest | null> => {
    const block = await node('eth_getBlockByNumber', [which, false]).catch(() => null);
    if (typeof block !== 'object' || block === null || !('number' in block) || !('hash' in block)) return null;
    const { number, hash } = block;
    if (typeof number !== 'string' || !/^0x[0-9a-f]{1,12}$/i.test(number) || typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(hash))
      return null;
    return { number: parseInt(number, 16), hash };
  };
  /**
   * The network's newest block, once no transaction of this wallet waits outside of the blocks. One that places an order is in no list until it is, and
   * what this browser knew of it goes with a sign-out. So whatever can't be asked is a no: the wallet is even asked to go to that network, which it has
   * to for this order anyway. Not so without `asks`. An order that is only signed takes no number, so before it goes out nothing at all may still go in.
   */
  async function through(r: Who & Pick<Ready, 'wallet' | 'desk'>, bySending: boolean, asks = true): Promise<Newest | Refused> {
    let node = deps.node(r.wallet, r.desk.chainId);
    if (!node) {
      // On a page that has just been opened the wallet itself is still being read.
      await wait(LOOK_MS);
      node = deps.node(r.wallet, r.desk.chainId) ?? (asks ? await deps.reach(r.wallet, r.desk.chainId).catch(() => null) : null);
    }
    if (!node) return CANT_TELL;
    let asked = node;
    for (let n = 0; n < 3; n += 1) {
      if (n > 0) await wait(LOOK_MS);
      if (changed(r)) return OTHER;
      // The one for the wallet we made may answer for this network only once the wallet has gone there.
      if (n === 1 && asks) asked = (await deps.reach(r.wallet, r.desk.chainId).catch(() => null)) ?? asked;
      // The block is asked for last: whatever was through before that is in it, or in one before it.
      const out = await stillLands(r.wallet, r.desk.chainId, bySending),
        block = await blockAt(asked, 'latest');
      if (out === null || block === null) continue;
      return out ? beforeIt(deps.quiet(r.wallet)) : block;
    }
    return CANT_TELL;
  }
  /** Null: nobody can say. `bySending`: the next one takes a number, and what has that one can't go in beside it. */
  async function stillLands(wallet: string, chainId: number, bySending: boolean): Promise<boolean | null> {
    const taking = bySending ? await deps.next(wallet, chainId) : null;
    return bySending && taking === null ? null : deps.waits(wallet, chainId, taking);
  }
  /** What became of this step. `soon`: right after it left, when a network may not know it yet. */
  const fateOf = (node: Node, wallet: string, chainId: number, one: GoingStep, soon = false): Promise<Fate> => {
    const { to, data } = one.step,
      { nonce, hash } = one;
    return deps
      .became({ to, data, value: '0x0', chainId }, wallet, {
        nonce,
        hash,
        soon,
        there: () => isThere(node, one),
        // A step that is always right to do says nothing about whether it was done.
        ...((one.placed || one.step.onlyIf) && { stands: true }),
        // Under another number the same order could count twice.
        final: one.placed !== undefined,
      })
      .catch((): Fate => ({ is: 'waits', hash, words: null }));
  };
  /** Whether it is in, or can still go in. */
  const isOut = ({ is }: Fate): boolean => is === 'done' || is === 'waits';
  /** Whether the network has the order that a transaction places. Null: it didn't say. */
  async function isPlaced(node: Node, placed: NonNullable<GoingStep['placed']>): Promise<boolean | null> {
    const says = await node('eth_call', [placed, 'latest']).catch(() => null);
    return typeof says === 'string' && /^0x0{63}[01]$/.test(says) ? says.endsWith('1') : null;
  }
  /** Whether what this one does is there already. Null: the network didn't say. Of one that places an order its permission says nothing. */
  async function isThere(node: Node, { step, placed }: GoingStep): Promise<boolean | null> {
    const right = placed ? null : await stillRight(node, step);
    return placed ? isPlaced(node, placed) : right === null ? null : !right;
  }
  /** Sends one transaction and waits until it is in a block. `was`: what is known of it from before; `tell`: keeps what is learned, before it goes on. */
  async function sendStep(
    desk: DeskView,
    wallet: string,
    one: GoingStep,
    tell: (next: GoingStep) => void,
    /** Why nothing more may go out. Null: it may. */
    gone: () => Refused | null,
    /**
     * The same, asked of the service each time right before the wallet is: it alone knows what was done on another device. `number`: the one that the wallet is
     * about to be asked for. Null: it isn't asked, because this doesn't fit any more.
     */
    asks: (number: number | null) => Promise<Refused | null> = async () => null,
  ): Promise<Sent> {
    const node = await deps.reach(wallet, desk.chainId);
    if (!node) return { is: 'no', why: NO_NETWORK };
    const { step } = one;
    let now = one;
    const keeps = (next: Partial<GoingStep>): void => void ((now = { ...now, ...next }), tell(now));
    const did = (block: number | null): Sent => {
      if (block !== null) lastBlock.set(wallet, Math.max(block, lastBlock.get(wallet) ?? 0));
      keeps({ done: true });
      return { is: 'done', block };
    };
    const unread = no('next.unread', 'The network can’t be read right now. This page sent nothing more. Try again in a moment.');
    if (now.hash === null && now.nonce === null && now.placed) {
      // Its permission stays as it is once the order is there, so only the order itself tells that it is.
      const there = await isPlaced(node, now.placed);
      if (there === null) return { is: 'no', why: unread };
      if (there) return did(null);
    }
    if (now.hash === null && now.nonce !== null) {
      // The wallet never said whether it sent it.
      const fate = await fateOf(node, wallet, desk.chainId, now);
      if (fate.is === 'done') return did(fate.block);
      if (fate.is === 'waits' && !fate.again && fate.hash === null) return { is: 'lost' };
      if (fate.is === 'waits' && fate.hash !== null) keeps({ hash: fate.hash, nonce: fate.nonce ?? now.nonce });
      if (fate.is === 'turned down') return (keeps({ nonce: null, hash: null }), { is: 'no', why: REVERTED });
      // It can't go in any more, so the same thing takes a new number.
      if (fate.is === 'never' || fate.is === 'replaced') now = { ...now, nonce: null };
    }
    if (now.hash === null) {
      /** It goes out no more. What went out of it before may be in, or still arrive, and then nobody hears that it isn't there. */
      const stops = async (why: Refused): Promise<Sent> =>
        now.nonce !== null && isOut(await fateOf(node, wallet, desk.chainId, now)) ? { is: 'lost' } : { is: 'no', why };
      const before = gone();
      if (before) return before === PUT_AWAY ? stops(before) : { is: 'no', why: before };
      const right = await stillRight(node, step);
      if (right === null) return now.nonce === null ? { is: 'no', why: unread } : { is: 'lost' };
      const nonce = now.nonce ?? (await deps.next(wallet, desk.chainId));
      if (nonce === null) return { is: 'no', why: unread };
      // Asked last, whatever this browser had kept of it: from here on only the wallet can still say no.
      const why = gone() ?? (await asks(right ? nonce : null)),
        over = gone() ?? why;
      if (over) return over === PUT_AWAY || over === JUST_CAME ? stops(over) : { is: 'no', why: over };
      if (!right) {
        const said = await stops(
          no('next.order_old', 'Something in your wallet changed since you looked. This page sent nothing more. Review it again.'),
        );
        if (said.is === 'no') keeps({ nonce: null });
        return said;
      }
      const was = now;
      keeps({ nonce });
      const paid = await deps
        .pay({ to: step.to, data: step.data, value: '0x0', chainId: desk.chainId }, wallet, nonce)
        .catch((): Paid => ({ is: 'lost' }));
      if (paid.is === 'lost') return { is: 'lost' };
      if (paid.is === 'no') {
        // The wallet says so of this try alone, and not of what went out under the same number before it.
        now = was;
        const said = await stops(no(paid.refused, paid.words));
        if (said.is === 'no') keeps({ hash: null });
        return said;
      }
      keeps({ hash: paid.hash });
    }
    /** The look at which it is asked once more about one that the network didn't have. Null: it has it, as far as anybody knows. */
    let missing: number | null = null;
    for (let n = 0; n < LOOKS; n += 1) {
      // Not every transaction arrives. Whether this one still can is asked now and then, so nobody waits for one that never comes.
      const asked = missing === null ? n % ARRIVES_EVERY === ARRIVES_EVERY - 1 : n >= missing,
        fate = await fateOf(node, wallet, desk.chainId, now, !asked);
      if (fate.is === 'done') return did(fate.block);
      // It keeps its number until then: under another one the same order could count twice.
      if (fate.is === 'waits' && fate.isDown && now.placed) return { is: 'no', why: NOT_FINAL };
      if (fate.is === 'turned down') return (keeps({ nonce: null, hash: null }), { is: 'no', why: REVERTED });
      if (fate.is !== 'waits') {
        // Under the same number it can go in only once, so the same one may go out again. Where another one has that number it needs a new one.
        keeps({ nonce: fate.is === 'unseen' ? now.nonce : null, hash: null });
        return { is: 'no', why: fate.is === 'replaced' ? REPLACED : NEVER_CAME };
      }
      // Of a wallet that we made our service never says that it is gone, because it handed it in. That the network has nothing of it is as true there.
      if (asked && fate.again) {
        if (missing !== null) return (keeps({ hash: null }), { is: 'no', why: NEVER_CAME });
        missing = n + BROUGHT_BACK;
      } else if (asked) missing = null;
      if (fate.nonce !== undefined && fate.nonce !== now.nonce) keeps({ nonce: fate.nonce });
      await wait(LOOK_MS);
      if (gone()?.refused === OTHER.refused) return { is: 'lost' };
    }
    return { is: 'lost' };
  }
  /**
   * One wallet does one thing at a time, in all tabs of this browser. Else two transactions would want the same number, or the same order would go out
   * twice. `said`: how a refusal is told there. `ends`: it only ends something or takes a permission away. That waits a moment for another tab, which may be
   * asleep in the middle of an order, and then it goes out all the same. What that tab was at goes no further once it wakes: it sends nothing more by itself.
   */
  let hands: Promise<unknown> | null = null;
  const halts = (): Readonly<Record<string, string>> => {
    deps.halts.look();
    return valueOf(deps.halts.read()) ?? {};
  };
  /** Another word than any before it, and gives it back. Null: the browser didn't take it, so no other tab would ever read it. */
  const halt = (wallet: string): string | null => {
    const [word, before] = [`${Date.now()}-${crypto.randomUUID()}`, halts()];
    if (deps.halts.set({ ...before, [wallet]: word })) return word;
    deps.halts.set(before);
    return null;
  };
  /** The word that stood there when this tab got its turn. Null: what this tab is at doesn't stop for another one. */
  let since: { readonly wallet: string; readonly word: string } | null = null;
  const halted = (): Refused | null => (since !== null && halts()[since.wallet] !== since.word ? HALTED : null);
  /** What ends something also waits for its turn behind the others that do, and for them alone: two of them would take the same number for their transactions. */
  const ending = <T>(wallet: string, work: () => Promise<T>) => deps.alone(`${wallet}.end`, work);
  async function alone<T>(work: () => Promise<T>, said: (why: Refused) => T, ends = false): Promise<T> {
    if (hands) return said(BUSY);
    const it = (async (): Promise<T> => {
      const wallet = address.read();
      if (wallet === null) return work();
      const mine = async () => {
        deps.goings.look();
        const word = ends ? null : (halts()[wallet] ?? halt(wallet));
        // No other tab could stop this one then, so nothing is begun.
        if (!ends && word === null) return said(NO_ROOM);
        since = word === null ? null : { wallet, word };
        return work();
      };
      const turned = await deps.alone(wallet, async () => {
        // Something may still be ending here that didn't wait for the tab before this one.
        if (!ends) return (await ending(wallet, async () => undefined)) ? { is: await mine() } : null;
        return { is: await ((await ending(wallet, mine)) ?? { done: await mine() }).done };
      });
      if (turned?.done) return turned.done.is;
      if (!ends) return said(OTHER_TAB);
      const past = async () => (halt(wallet) === null ? said(ANOTHER_ASLEEP) : mine());
      if (halt(wallet) === null) return said(ANOTHER_ASLEEP);
      return ((await ending(wallet, past)) ?? { done: await past() }).done;
    })();
    hands = it.catch(() => null);
    try {
      return await it;
    } finally {
      hands = null;
    }
  }
  const BUSY = no('next.busy', 'Your wallet still has an earlier request open. Check it first.');

  const asIs = (why: Refused): Refused => why;

  // ---- told to the service before the first transaction: whoever signs out in the middle finds it again, here or on another device
  /**
   * `opens`: right after this the wallet is asked to place it, under this number. From then on no other device goes on with it, because that yes can't be called
   * back.
   */
  async function begins(g: Going, d: DeskView, opens?: { readonly number: number }): Promise<Refused | null> {
    const pair = pairOf(d, g.ask);
    if (!pair) return no('next.not_traded', 'This coin can’t be traded from your wallet.');
    const { ask } = g,
      said = await sure(() =>
        post(begunSchemas.begin, `/v1/wallets/${g.wallet}/begun`, {
          id: g.id,
          kind: ask.do === 'now' ? 'swap' : ask.do === 'at price' ? 'limit' : ask.do,
          sellToken: pair.sell.address,
          buyToken: pair.buy.address,
          sellAmount: ask.give,
          parts: ask.do === 'repeat' ? ask.times : 1,
          everySeconds: ask.do === 'repeat' ? EVERY[ask.every] : null,
          price: 'price' in ask ? ask.price : null,
          validForSeconds:
            ask.do === 'now' ? NOW_FOR : ask.do === 'repeat' ? Math.max(1, Math.round((g.ends - g.at) / 1000)) : ask.days * DAY,
          endsAt: Math.floor(g.ends / 1000),
          ...(g.instead === undefined ? {} : { instead: g.instead }),
          opens: opens !== undefined,
          ...opens,
        }),
      );
    if (said.ok) return null;
    return said.code === 'onchain_desk.put_away' ? PUT_AWAY : said.code === 'onchain_desk.order_is_there' ? JUST_CAME : refusalOf(said);
  }
  /** Put away in this page. What was read of the service a moment ago still names it. */
  const awayHere = new Set<string>();
  /** `mayStillCome`: a wallet was asked to place it before that. */
  const putsAway = async (wallet: string, id: string): Promise<Refused | { mayStillCome: boolean }> => {
    awayHere.add(id.toLowerCase());
    const said = await sure(() => post(begunSchemas.away, `/v1/wallets/${wallet}/begun/${id}/away`));
    if (said.ok) return said.data;
    awayHere.delete(id.toLowerCase());
    return said.code === 'onchain_desk.order_is_there' ? JUST_CAME : refusalOf(said);
  };

  /**
   * An order that is only signed takes no number of the wallet, so nothing of theirs that can still go in is ruled out by it. The permission before it can
   * have taken the place of such a one, and that holds only once its block stays. Null: nothing else can go in.
   */
  async function nothingElse(wallet: string, chainId: number, gone: () => Refused | null): Promise<Refused | null> {
    for (let n = 0; ; n += 1) {
      const out = await stillLands(wallet, chainId, false),
        over = gone();
      if (over || out === false) return over;
      if (n >= COUNTS) return out === null ? CANT_TELL : beforeIt(deps.quiet(wallet));
      await wait(COUNTS_MS);
    }
  }
  /**
   * Whether one that this goes on with is there after all, or can still get there beside what takes that number. The service put it away, and it can't
   * take back what stood in front of another wallet by then. Null: nothing comes of it any more.
   */
  async function stillComes(
    wallet: string,
    chainId: number,
    before: NonNullable<Going['before']>,
    nonce: number | null = null,
  ): Promise<Refused | null> {
    const node = deps.node(wallet, chainId),
      out = await deps.waits(wallet, chainId, nonce),
      // Asked last: whatever was out before that is in by now.
      there = await Promise.all(before.map(async (one) => node && (await isPlaced(node, one))));
    if (there.includes(true)) return JUST_CAME;
    return out ? beforeIt(deps.quiet(wallet)) : out === null || there.includes(null) ? CANT_TELL : null;
  }
  /** Carries a confirmed order on from wherever it stands, and never makes another one. */
  async function carry(by: Who, first: Going, d: DeskView, { say, back }: Carried = {}): Promise<WalletOutcome> {
    /** They went back while their wallet still asked for a transaction. What it then sent can't be taken back, but nothing follows it. */
    let quit = false;
    let g = keep(first);
    const { wallet } = g,
      left = () => changed({ ...by, wallet }),
      // Put away in another tab: its card is gone from where all tabs keep them. That can't be done any more once what makes the order has gone out.
      putAway = () => !kept().some((x) => x.id === g.id),
      /** Whether something of it is out that isn't settled, also what went out while somebody signed out. A permission that is in is only that. */
      isUnderWay = ({ nonce, done, placed }: GoingStep) => nonce !== null && (!done || placed !== undefined),
      underWay = g.steps.map(isUnderWay),
      other = () => (isPosted || underWay.includes(true) ? OTHER_LATER : OTHER),
      gone = () => (left() ? other() : putAway() ? PUT_AWAY : quit ? LEFT : halted());
    let isPosted = g.sentAt !== null && !g.never;
    works(g.id, true);
    try {
      const nobodyKnows: WalletOutcome = {
        result: 'unanswered',
        item: g.id,
        words: 'No response yet. It may already be placed, so don’t place it again.',
      };
      const { instead } = g;
      if (instead !== undefined) {
        // In one step the new one is kept and the old one put away. So one of the two is always found again, and of two devices only one goes on.
        const said = await begins(g, d),
          stays = said === PUT_AWAY && g.before ? ((await stillComes(wallet, d.chainId, g.before)) ?? said) : said;
        if (stays) {
          if (left()) return refuse(other());
          drop(g.id);
          if (stays === JUST_CAME) again();
          return refuse(stays);
        }
        if (left()) return refuse(other());
        const { instead: _, ...clean } = g;
        awayHere.add(instead.toLowerCase());
        formerly.set(g.id.toLowerCase(), instead);
        g = keep(clean);
      }
      for (const [i, one] of g.steps.entries()) {
        if (one.done) continue;
        const last = !g.order && i === g.steps.length - 1;
        say?.(
          last
            ? 'Confirm the order in your wallet. It costs a network fee.'
            : 'Confirm the permission in your wallet. It costs a network fee.',
        );
        let isAsked = one.hash === null;
        const sent = await sendStep(
          d,
          wallet,
          one,
          (next) => {
            if (isAsked && next.hash !== null) {
              isAsked = false;
              quit ||= back?.aborted === true;
            }
            underWay[i] = isUnderWay(next);
            const now = { ...g, steps: g.steps.map((x, n) => (n === i ? next : x)) };
            // Once somebody signed out, what is kept is of whoever signs in after that, they themselves too. This one was kept before it went out. A permission
            // doesn't bring back what was put away.
            if (turn === by.turn) g = !last && putAway() ? now : keep(now);
          },
          () => gone() ?? (back?.aborted ? LEFT : null),
          async (number) =>
            (last && number !== null && g.before ? await stillComes(wallet, d.chainId, g.before, number) : null) ??
            (await begins(g, d, last && number !== null ? { number } : undefined)),
        );
        if (sent.is === 'lost') return nobodyKnows;
        if (sent.is === 'no') {
          // What went in instead of it can be the very one that it went on with, and then nobody hears that they may do it again.
          const other = last && g.before && sent.why.refused.endsWith('.replaced') ? await stillComes(wallet, d.chainId, g.before) : null,
            why = other ?? sent.why,
            away = why === PUT_AWAY || why === JUST_CAME,
            // Pressed once more on the same page, it goes on where it stands.
            stands = !away && (why.refused === 'wallet.in_doubt' || why.refused === 'wallet.twice'),
            out = !away && (stands || g.steps.some((x) => x.done || x.nonce !== null));
          if (away || (!out && !left() && !g.resumed)) {
            drop(g.id);
            void putsAway(wallet, g.id);
          }
          if (why === JUST_CAME) again();
          return refuse(g.resumed || g.steps.some((x) => x.done) ? nothingMore(why) : why, out ? g.id : undefined);
        }
      }
      if (!g.order) {
        // Its last transaction is in a block, so it is there, whatever another tab ended meanwhile.
        if (left()) return refuse(other(), g.id);
        again();
        return { result: 'accepted', item: g.id };
      }
      const stopped = gone();
      if (stopped) return refuse(stopped, stopped === PUT_AWAY ? undefined : g.id);
      const waits = await nothingElse(wallet, d.chainId, gone);
      if (waits) return refuse(waits, waits === PUT_AWAY ? undefined : g.id);
      say?.('Sending your order.');
      const { never: _, ...clean } = g,
        isSecond = g.sentAt !== null && !g.never;
      g = keep({ ...clean, sentAt: Date.now() });
      isPosted = true;
      const go = () => post(deskSchemas.order, '/v1/orders', { wallet, order: g.order!.body, signature: g.order!.signature });
      let answer = await go();
      // The permission is in a block, and the service reads that a moment later. It took nothing, so the same order may go again.
      for (let n = 0; n < COUNTS && !answer.ok && answer.code === 'onchain_desk.not_approved' && !gone(); n += 1) {
        await wait(COUNTS_MS);
        if (!gone()) answer = await go();
      }
      if (answer.ok) {
        if (!left()) keep({ ...g, heard: true });
        again();
        return { result: 'accepted', item: g.id };
      }
      // After one that has no answer, what the door says is about this try alone.
      if (lost(answer) || (isSecond && !answer.code?.startsWith('onchain_desk.'))) {
        // It isn't sent a second time. What became of it is asked by its own number, here for a moment and then by its own page.
        for (const ms of WAITS_MS) {
          await wait(ms);
          if (left()) return refuse(other());
          const its = await orderAt(g.id);
          // Kept under whoever is signed in by now, or under nobody, it would stay in this browser.
          if (left()) return refuse(other());
          if (its.ok && its.data.order) {
            keep({ ...g, heard: true });
            again();
            return { result: 'accepted', item: g.id };
          }
        }
        return nobodyKnows;
      }
      if (left()) return refuse(other());
      if ((answer.status ?? 0) >= 500 && !answer.code?.startsWith('onchain_desk.')) {
        keep({ ...g, never: true });
        return refuse(no('next.never_arrived', 'It never arrived, so nothing was ordered. Try again in a moment.'), g.id);
      }
      const why = refusalOf(answer);
      // Something that passes: the order stays here with its signature. A no for good ends it: it goes to nobody a second time.
      keep((answer.status ?? 0) >= 500 || answer.status === 429 ? { ...g, never: true } : { ...g, order: null, refused: why.words });
      if (g.steps.length && !((answer.status ?? 0) >= 500 || answer.status === 429)) void putsAway(wallet, g.id);
      again();
      return refuse(why, g.id);
    } finally {
      works(first.id, false);
    }
  }
  async function send(r: WalletReviewed, agreed: readonly string[], say?: (words: string) => void): Promise<WalletOutcome> {
    const s = sealed.get(r);
    if (!s) return refuse(no('next.review_unknown', 'Review it again. Nothing was sent.'));
    s.going ??= press(deps, ({ left }) => alone<WalletOutcome>(() => go(r, s, { agreed, say, left }), refuse)).finally(
      () => (s.going = null),
    );
    return s.going;
  }
  interface Carried {
    readonly say?: ((words: string) => void) | undefined;
    /** Aborted once they went back from it. */
    readonly back?: AbortSignal | undefined;
  }
  interface Pressed {
    /** Aborted once they went back. A stop only protects, so a late yes to one still counts. */
    readonly left?: AbortSignal | undefined;
    readonly agreed: readonly string[];
    readonly say?: ((words: string) => void) | undefined;
    /** The one from before that this goes on with. */
    readonly instead?: string;
    /** Those that one had gone on with, one after the other. */
    readonly earlier?: readonly string[];
  }
  async function go(r: WalletReviewed, s: Sealed, { agreed, say, left, instead, earlier = [] }: Pressed): Promise<WalletOutcome> {
    const back = r.ask.do === 'stop' ? undefined : left;
    if (changed(s)) return refuse(OTHER);
    const was = goingOf(s.id);
    if (was) return onward(s, was, s.desk, { say, back });
    if (done.has(s.id)) return { result: 'accepted', item: s.id };
    if (Date.now() >= r.until) return refuse(no('next.review_old', 'Review expired. Nothing was sent. Review it again.'));
    if (r.stop) return refuse(no('next.no_fuel', r.stop));
    if (r.open.some((x) => x.id !== instead) && !agreed.includes(ORDER_ANYWAY))
      return refuse(no('next.one_is_open', 'An identical earlier order is still unconfirmed. Check it first. Nothing was sent.'));
    const came = await sinceReview(s, r.ask.do === 'repeat' || r.ask.do === 'stop');
    if (came) return refuse(came);
    const before = halted();
    if (before) return refuse(before);
    let order: Going['order'] = null;
    if (s.order) {
      // Signed first: whoever turns it down here hasn't paid the network for a permission yet.
      say?.('Sign the order in your wallet. It is free.');
      const signature = await signed(s.order.typed, s.desk.chainId, back);
      if (typeof signature !== 'string')
        // Whether the one from before is there isn't asked yet, so only this try is spoken of.
        return refuse(instead === undefined ? signature : nothingMore(signature));
      const over = changed(s) ? OTHER : halted();
      if (over) return refuse(over);
      order = { body: s.order.body, signature };
    }
    const o = await carry(
      s,
      {
        id: s.id,
        wallet: s.wallet,
        ask: r.ask,
        gives: r.gives,
        least: r.least,
        at: Date.now(),
        ends: r.ends,
        steps: s.steps.map((step, i) => ({
          step,
          nonce: null,
          hash: null,
          done: false,
          ...(order === null && i === s.steps.length - 1 ? { placed: placedAt(s, s.id) } : {}),
        })),
        order,
        sentAt: null,
        ...(instead === undefined
          ? {}
          : {
              instead,
              resumed: true as const,
              ...(order === null ? { before: [...earlier, instead].map((one) => placedAt(s, one)) } : {}),
            }),
      },
      s.desk,
      { say, back },
    );
    if (o.result === 'accepted') done.add(s.id);
    return o;
  }
  const placedAt = ({ account }: Sealed, id: string) => {
    const { target, callData } = isPlacedCall(account.toLowerCase() as Hex, id as Hex);
    return { to: target, data: callData };
  };
  /** What went out from this page. A second press on the same review is the same order. */
  const done = new Set<string>();
  /** The same order again: first it is asked for by its number, and only what isn't there goes out, with the signature it has. */
  async function onward(by: Who, g: Going, d: DeskView, how: Carried): Promise<WalletOutcome> {
    if (g.refused !== undefined) return refuse(no('next.refused', g.refused), g.id);
    if (g.order && g.sentAt !== null) {
      const its = await orderAt(g.id);
      if (changed({ ...by, wallet: g.wallet })) return refuse(OTHER);
      if (g.heard || (its.ok && its.data.order)) {
        keep({ ...g, heard: true });
        again();
        return { result: 'accepted', item: g.id };
      }
      if (!g.never && (!its.ok || Date.now() < g.sentAt + SETTLES_MS))
        return { result: 'unanswered', item: g.id, words: 'Unconfirmed. This page keeps checking.' };
    }
    if (Date.now() >= g.ends)
      return refuse(no('next.over', 'It expired and can no longer fill. Place it again if you still want it.'), g.id);
    return carry(by, g, d, how);
  }

  // ---- what can be done about it later
  /** Transactions that end, take back or lower something. None of them orders anything, so nothing has to be kept for them. */
  async function run(r: Ready, steps: readonly Step[], act: Act): Promise<{ ok: true; words?: string } | Refused> {
    const wrong = held(r, steps, act) ?? (steps.some((s) => same(s.to, r.desk.contracts.accounts)) ? await ownAccount(r) : null);
    if (wrong) return wrong;
    for (const [i, step] of steps.entries()) {
      const sent = await sendStep(
        r.desk,
        r.wallet,
        { step, nonce: null, hash: null, done: false },
        () => {},
        () => (changed(r) ? OTHER : halted()),
      );
      // Every order in it is over by now, also when they took more than one transaction. What is left is a permission.
      if (sent.is !== 'done' && act.does === 'end' && !changed(r) && refusedSteps(steps.slice(0, i), act, r) === null) {
        countedSoon(r);
        return sent.is === 'no' && sent.why.refused === 'next.order_old' ? lowers(r, act.plans) : STAYS;
      }
      if (sent.is === 'no') return i > 0 ? nothingMore(sent.why) : sent.why;
      if (sent.is === 'lost') return no('next.no_answer', 'We can’t confirm yet whether that went through. Check again in a moment.');
    }
    countedSoon(r);
    return { ok: true };
  }
  /** It stands in a block now, and the service counts that a moment later. So the page doesn't wait for its next turn to say it. */
  function countedSoon(r: Ready): void {
    void (async () => {
      for (let n = 0; n < COUNTED_SOON && !changed(r); n += 1) {
        again();
        await wait(COUNTS_MS);
      }
    })();
  }
  /** The wallet as the service has it at this moment. Null: it can't be asked. */
  const viewNow = async (wallet: string): Promise<WalletView | null> => {
    const v = await sure(() => call(deskSchemas.wallet, 'GET', `/v1/wallets/${wallet}`));
    return v.ok ? v.data : null;
  };
  const fresh = async (r: Ready): Promise<Ready | null> => {
    const view = await viewNow(r.wallet);
    return view && { ...r, view };
  };
  const over = (): Refused => {
    again();
    return no('next.over', 'It has already ended. Nothing was sent.');
  };
  /**
   * Ends these for good. When a part was fetched between the page and the draft, both are read once more: whoever wants to stop something shouldn't
   * have to press twice for that. What has to be in it stays the same.
   */
  async function ends(
    r: Ready,
    these: (view: WalletView, n: number) => Extract<Act, { does: 'end' }>['plans'] | Refused,
    [path, body]: readonly [path: string, body: object],
  ): Promise<{ ok: true; words?: string } | Refused> {
    let now = r;
    for (let n = 0; ; n += 1) {
      const plans = these(now.view, n);
      if ('refused' in plans) return plans;
      const d = await draftSteps(path, { ...body, ...after(r.wallet) });
      if (changed(r)) return OTHER;
      if ('refused' in d) return d;
      const act = { does: 'end', plans } as const,
        wrong = refusedSteps(d.steps, act, now);
      if (!wrong || wrong.refused === 'next.order_differs' || n >= 2) return run(now, d.steps, act);
      if (n > 0) await wait(COUNTS_MS);
      const next = await fresh(r);
      if (changed(r)) return OTHER;
      if (!next) return run(now, d.steps, act);
      now = next;
    }
  }
  /**
   * The permission isn't what it was when the end of an order was drafted, because a part was fetched meanwhile. So it is drafted anew and held against
   * what the page would show now. It may only be lowered, only for the coin of that order, and never below what the others need.
   */
  async function lowers(r: Ready, plans: Extract<Act, { does: 'end' }>['plans']): Promise<{ ok: true; words?: string } | Refused> {
    for (let n = 0; n < 3; n += 1) {
      const d = await draftSteps(`/v1/wallets/${r.wallet}/approval`, { to: 'needed', ...after(r.wallet) }),
        now = await fresh(r);
      if (changed(r)) return OTHER;
      if ('refused' in d || !now) break;
      const coins = plans.map((p) => p.sellToken),
        steps = lowering(d.steps, coins, r.desk),
        act = { does: 'lower', plans } as const;
      if (!steps.length && now.view.balances.every((b) => !coins.some((c) => same(c, b.token)) || TIGHT.includes(b.planApproval))) {
        again();
        return { ok: true };
      }
      if (!refusedSteps(steps, act, now)) {
        const sent = await run(now, steps, act);
        if (!('refused' in sent)) return sent;
        if (sent.refused !== 'next.order_old') break;
      }
      await wait(COUNTS_MS);
    }
    again();
    return STAYS;
  }
  const draftSteps = async (path: string, body: object): Promise<{ steps: readonly Step[] } | Refused> => {
    const d = await sure(() => post(deskSchemas.steps, path, body));
    return d.ok ? d.data : refusalOf(d);
  };
  const act = (id: string, what: WalletAct): Promise<{ ok: true; words?: string } | Refused> => {
    // Putting a card away sends nothing, so it waits for nobody. Should another tab be at that order after all, it orders nothing any more.
    if (what === 'go on') return press(deps, ({ left }) => alone<{ ok: true; words?: string } | Refused>(() => acts(id, what, left), asIs));
    if (what !== 'drop') return alone<{ ok: true; words?: string } | Refused>(() => acts(id, what), asIs, true);
    deps.goings.look();
    return acts(id, what);
  };
  async function acts(id: string, what: WalletAct, left?: AbortSignal): Promise<{ ok: true; words?: string } | Refused> {
    const user = userId.read(),
      g = goingOf(id),
      x = (valueOf(items.read()) ?? []).find((one) => one.id === id);
    if (user === null || !x || !x.may.includes(what)) return GONE;
    if (what === 'drop') {
      const wallet = g?.wallet ?? address.read(),
        asked = wallet === null ? null : putsAway(wallet, id);
      drop(id);
      works(id, true);
      const said = await asked;
      works(id, false);
      again();
      // Here it is gone either way. One that only the service knows of is still there when that didn't hear it.
      if (said && 'refused' in said) return !g || said === JUST_CAME ? said : { ok: true };
      return { ok: true, ...(said?.mayStillCome ? { words: MAY_COME } : {}) };
    }
    const r = await ready();
    if ('refused' in r) return r;
    if (what === 'go on') {
      if (!g) return goesOnWith(r, id, left);
      if (g.wallet !== r.wallet) return no('next.other_wallet', 'This order belongs to another wallet. Open that one first.');
      // While the page was still being read, the list may have come to name it, or said that it is gone.
      const now = goingOf(id);
      if (!now) return GONE;
      const o = await onward(r, now, r.desk, { back: now.ask.do === 'stop' ? undefined : left });
      return o.result === 'refused' ? no(o.code, o.words) : { ok: true, ...(o.result === 'unanswered' ? { words: o.words } : {}) };
    }
    if (x.do === 'repeat' || x.do === 'stop') {
      const itself = (view: WalletView, n: number) => {
        const plans = view.plans.filter((p) => p.id === id);
        return !plans.length ? GONE : n > 0 && plans.every((p) => !p.canStop) ? over() : plans;
      };
      return ends(r, itself, [`/v1/plans/${id}/stop`, { wallet: r.wallet }]);
    }
    if (g?.refused !== undefined) {
      if (g.wallet !== r.wallet) return no('next.other_wallet', 'This order belongs to another wallet. Open that one first.');
      // The service never kept it, so the step is written here, from its number.
      const { target, callData } = invalidateCall(id as Hex),
        done = await run(r, [{ label: '', to: target, data: callData, value: '0', onlyIf: null }], { does: 'rule out', uid: id as Hex });
      if ('ok' in done && !changed(r)) keep({ ...g, ruledOut: Date.now() });
      return done;
    }
    const c = await sure(() => post(deskSchemas.cancellation, `/v1/orders/${id}/cancellation`));
    if (changed(r)) return OTHER;
    if (!c.ok) return refusalOf(c);
    if (what === 'rule out') return run(r, [c.data.onChain], { does: 'rule out', uid: id as Hex });
    const typedData = cancellationToSign(id as Hex);
    if (!agrees(c.data.typedData, typedData))
      return no('next.order_differs', 'The request to sign doesn’t cancel this order. Nothing was signed.');
    const signature = await signed(typedData, r.desk.chainId);
    if (typeof signature !== 'string') return no(signature.refused, signature.words.replace('Nothing was ordered.', 'Nothing changed.'));
    if (changed(r)) return OTHER;
    const back = await sure(() => post(deskSchemas.order, `/v1/orders/${id}/cancel`, { signature }));
    again();
    if (!back.ok) return lost(back) ? no('next.no_answer', 'No response yet. Check again in a moment.') : refusalOf(back);
    return { ok: true };
  }
  /**
   * Nothing of it is in this browser any more: they signed out in the middle, or it was another device. It is worked out and checked anew from what they
   * asked for, by the very way a new one goes, and the old one is put away before anything goes out. So there is never more than one of the two.
   */
  async function goesOnWith(r: Ready, id: string, left: AbortSignal | undefined): Promise<{ ok: true; words?: string } | Refused> {
    const b = r.view.begun.find((one) => same(one.id, id)),
      ask = b && askOf(r.desk, b);
    if (!b || !ask) return GONE;
    const x = await review(ask);
    if ('refused' in x) return nothingMore(x);
    const s = sealed.get(x);
    if (!s || changed(r)) return OTHER;
    const o = await go(x, s, { agreed: [], left, instead: b.id, earlier: b.before });
    return o.result === 'refused'
      ? nothingMore(no(o.code, o.words))
      : { ok: true, ...(o.result === 'unanswered' ? { words: o.words } : {}) };
  }
  const allow = (to: 'needed' | 'nothing') =>
    alone<{ ok: true } | Refused>(
      async () => {
        const r = await ready();
        if ('refused' in r) return r;
        const d = await draftSteps(`/v1/wallets/${r.wallet}/approval`, { to, ...after(r.wallet) });
        if (changed(r)) return OTHER;
        return 'refused' in d ? d : run(r, d.steps, { does: 'allow', to });
        // Neither of the two ever lets more be taken.
      },
      asIs,
      true,
    );
  /**
   * Lets just so much be taken again as the orders on the page need. Both figures were read there, and the step is written here from them: nobody else
   * says how much. It goes out only while the wallet still allows what it did.
   */
  const raise = (id: string, to: Dec) =>
    alone<{ ok: true } | Refused>(async () => {
      const r = await ready();
      if ('refused' in r) return r;
      const x = itemsOf(r.desk, r.view, Date.now()).find((one) => one.id === id),
        token = x && tokenOf(r.desk, x.gives.asset);
      if (!x || !token) return GONE;
      const [before, units] = [x.raise?.now, x.raise?.to].map((amount) => (amount === undefined ? null : unitsOf(amount, token.decimals)));
      if (x.raise?.to !== to || before == null || units == null) return (again(), FIGURE_MOVED);
      const of = x.do === 'repeat' || x.do === 'stop' ? 'plans' : 'orders',
        spender = of === 'plans' ? r.desk.contracts.poller : r.desk.contracts.vaultRelayer,
        step = permissionStep(token.address as Hex, { wallet: r.wallet as Hex, spender: spender as Hex, now: before, units, label: '' });
      return run(r, [step], { does: 'raise', token: token.address as Hex, of, units });
    }, asIs);
  /** The same way down. What the rest is for is known to nobody here, so only the person can say that it isn't needed. */
  const cut = (permit: Pick<Permit, 'asset' | 'for'>, to: Dec) =>
    alone<{ ok: true } | Refused>(
      async () => {
        const r = await ready();
        if ('refused' in r) return r;
        const x = permitsOf(r.desk, r.view).find((one) => one.asset === permit.asset && one.for === permit.for),
          token = x && tokenOf(r.desk, x.asset);
        if (!x || !token) return GONE;
        const [before, units] = [x.most, x.others?.cut ?? null].map((amount) => (amount === null ? null : unitsOf(amount, token.decimals)));
        if (x.others?.cut !== to || before == null || units == null) return (again(), FIGURE_MOVED);
        const spender = x.for === 'plans' ? r.desk.contracts.poller : r.desk.contracts.vaultRelayer,
          step = permissionStep(token.address as Hex, { wallet: r.wallet as Hex, spender: spender as Hex, now: before, units, label: '' });
        return run(r, [step], { does: 'cut', token: token.address as Hex, of: x.for, units });
      },
      asIs,
      true,
    );
  /**
   * Null: none of these can trade any more, says the network. The service says so of each order that ends with money that comes home, and nobody would hear
   * it otherwise if that were a stop that still protects something.
   */
  async function noneTrades({ wallet, desk, view }: Ready, ids: ReadonlySet<string>): Promise<Refused | null> {
    const ask = asksAt(wallet, desk.chainId),
      account = lowerHex(view.account),
      trades = view.plans
        // Its number holds its end as well. What is past that is over, whoever says so.
        .filter((p) => ids.has(p.id.toLowerCase()) && !(provenPlan(p, view) && p.endsAt * 1000 < Date.now()))
        .map(async (p): Promise<boolean | null> => {
          const [coin, there] = [desk.tokens.find((t) => same(t.address, p.sellToken)), await ask(isPlacedCall(account, lowerHex(p.id)))];
          if (there === null || !coin) return null;
          if (BigInt(there) === 0n) return false;
          if (p.state !== 'active') return true;
          // It goes on, and CoW may take less than a part of it out of the order account: so it says.
          const may = await ask(allowanceCall(lowerHex(coin.address), { owner: account, spender: lowerHex(desk.contracts.vaultRelayer) }));
          return may === null ? null : BigInt(may) >= (unitsOf(p.sellPerPart, coin.decimals) ?? 0n);
        });
    const says = await Promise.all(trades);
    return says.includes(true) ? STOP_FIRST : says.includes(null) ? NOBODY_SAYS : null;
  }
  const bringBack = (named: readonly string[]) =>
    alone<{ ok: true } | Refused>(async () => {
      const r = await ready();
      if ('refused' in r) return r;
      const ending = new Set(asideOf(r.desk, r.view).flatMap((x) => (x.ends ?? []).map((id) => id.toLowerCase())));
      // They read which orders end with it, and those are all that may.
      if ([...ending].some((id) => !named.some((x) => same(x, id)))) {
        again();
        return ENDS_MOVED;
      }
      const d = await draftSteps(`/v1/wallets/${r.wallet}/withdrawal`, after(r.wallet));
      if (changed(r)) return OTHER;
      if ('refused' in d) return d;
      const trades = ending.size ? await noneTrades(r, ending) : null;
      if (changed(r)) return OTHER;
      return trades ?? run(r, d.steps, { does: 'bring home' });
    }, asIs);
  async function wayHome(): ReturnType<FromWallet['wayHome']> {
    const r = await ready();
    if ('refused' in r) return r;
    return { name: 'recovery-file.txt', type: 'text/plain', text: wayHomeFile({ ...r, at: Date.now() }) };
  }
  const endAll = (elsewhere: boolean) =>
    alone<{ ok: true } | Refused>(
      async () => {
        const r = await ready();
        if ('refused' in r) return r;
        // Whatever buys, by the time or at a price. A stop that sells a coin protects somebody, and a transaction that would end one isn't signed here.
        const dollars = tokenOf(r.desk, DOLLARS)?.address ?? '',
          buying = (view: WalletView) => {
            const plans = [
              ...view.plans.filter((p) => p.canStop && (p.kind === 'repeat' || same(p.sellToken, dollars))),
              // What another app's order sells or still uses is known to nobody here, so no permission is lowered for it.
              ...(elsewhere
                ? view.elsewhere.map(({ id }) => ({ id, schedule: null, sellToken: dollars, stillTakes: '0', stillUses: '0' }))
                : []),
            ];
            return plans.length ? plans : over();
          },
          done = await ends(r, buying, [`/v1/wallets/${r.wallet}/acting/end`, elsewhere ? { elsewhere } : {}]);
        return elsewhere && 'refused' in done && done.refused === 'next.order_differs'
          ? no('next.order_differs', 'One of them can only be cancelled in the app that created it. Nothing was sent.')
          : done;
      },
      asIs,
      true,
    );

  async function prove(): Promise<{ ok: true } | Refused> {
    const who = whoIs(),
      { user, wallet } = who,
      d = desk((one) => one.read());
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (wallet === null) return no('next.no_wallet', 'Open your wallet first.');
    if (!has(d)) return no('next.from_wallet_away', AWAY);
    if (!knownDesk(d.value)) return NOT_THERE;
    const p = await sure(() => post(deskSchemas.proof, `/v1/wallets/${wallet}/proof`));
    if (changed(who)) return OTHER;
    if (!p.ok) return refusalOf(p);
    const { at } = p.data;
    const typedData = proofToSign({ person: user.toLowerCase(), wallet: wallet as Hex, at });
    if (!agrees(p.data.typedData, typedData))
      return no('next.order_differs', 'The request to sign does more than verify your wallet. Nothing was signed.');
    const signature = await signed(typedData, d.value.chainId);
    if (typeof signature !== 'string') return no(signature.refused, signature.words.replace('Nothing was ordered.', 'Nothing changed.'));
    if (changed(who)) return OTHER;
    const done = await sure(() => post(deskSchemas.linked, `/v1/wallets/${wallet}/prove`, { at, signature }));
    deps.again(linkedKey(user));
    return done.ok ? { ok: true } : refusalOf(done);
  }
  async function gift(): Promise<{ ok: true } | Refused> {
    const r = await ready();
    if ('refused' in r) return r;
    const g = await sure(() => post(deskSchemas.gift, `/v1/wallets/${r.wallet}/practice-money`));
    again();
    return !g.ok ? refusalOf(g) : g.data.given ? { ok: true } : no('next.given', 'You already received it today.');
  }

  return {
    here,
    now,
    items,
    permits,
    aside,
    trades,
    prove,
    gift,
    look,
    quote,
    review,
    send,
    act,
    allow,
    raise,
    cut,
    bringBack,
    wayHome,
    endAll,
  };
}
