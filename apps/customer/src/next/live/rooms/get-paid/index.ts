/**
 * Getting paid, joined to its service. Who does something is whoever is signed in, and what they sign is held against what stood on the page first: the
 * amount, whose wallet it goes to, the days and the numbers. Every call can be made twice: a form has one id from the moment it was opened, and a payment
 * is known to the service before anybody signs it, so a lost answer is asked for again and never makes a second one.
 */
import {
  BACKS_CREATE,
  BACK_CANCEL,
  BACK_SEND,
  BACK_SIGN,
  BUYS_CREATE,
  BUY_RECEIPT,
  CAME_RECEIPT,
  BUY_DOOR,
  BUY_SIGN,
  BUY_STAY,
  BUY_STOP,
  BUY_STOP_SIGN,
  BUY_WORDS,
  GROUP_ARRIVE,
  GROUPS_CREATE,
  MORNING_READ,
  MEMBERS_BRING,
  OFFERS_CREATE,
  OFFER_SIGN,
  offerData,
  MEMBERS_READ,
  MEMBER_INVITE,
  OFFER_CHANGE,
  PAGE_READ,
  OPEN_ARRIVE,
  PRACTICE_CHAT,
  PRACTICE_DOLLARS,
  PRACTICE_PEOPLE,
  BY_HAND_TAKE,
  SALE_READ,
  TRADING_HIDE,
  TRADING_SHOW,
  tradingData,
  agreeData,
  LINKS_PAUSE,
  paidIntoData,
  PAID_INTO_AGREE,
  PAID_INTO_OURS,
  PAID_INTO_SET,
  PAID_INTO_STOP,
  type Back,
  type Came,
  type Member,
  type Morning,
  type Offer,
  type Page,
  type Purchase,
  type Signed,
  type ToSign,
} from '@intafaced/get-paid-contract';
import type { HttpTransport, ProcedureRecord } from '@intafaced/contracts/procedure';
import { openSchema } from '@intafaced/money-contract/schemas';
import type { ZodType } from 'zod';
import { walletTypedData } from '../../../../features/trade/venue-api';
import type { ApiResult } from '../../../../shared/api';
import { CONFIRM_IN_BROWSER } from '../../../../shared/passkeys-here';
import { beginsAt, isKeptBack, toGoOn, wrongToBuy, wrongToGiveBack, wrongToSend, wrongToStop, type Read } from '../../../get-paid/may-sign';
import { someRead } from '../../../base/known';
import { staysFor } from '../../../base/renews';
import { asksSix, isLarge, isSwapped, isTheirs, linkWith, scannedWith } from '../../../get-paid/whose';
import { shortOf } from '../../../get-paid/trading-says';
import { freeUsed, INVITE_USED, isAhead, isBought } from '../../../get-paid/words';
import type { Live, Refused } from '../../../plug';
import type { Done, GetPaidPart } from '../../../plug/rooms/get-paid';
import { cell } from '../../cell';
import { keeper } from '../../kept';
import { wardSays } from '../../pay/limit-says';
import { said } from '../../orders/words';
import type { Reading } from '../../services';
import { live, LOADING, perKey, reached, type Answer, type Get, type Store } from '../../store';
import type { RoomDeps } from '../index';
import { press } from '../../pay/asked';
import { webOf } from './web';

const MODULE = 'get-paid',
  AWAY = 'Get paid can’t be reached right now.',
  /** Between two reads while somebody looks. A payment has arrived within seconds, and that is what they wait for. */
  EVERY_MS = 3_000,
  AWAY_MS = 20_000,
  /** The network needs a moment after a press, so it is read again then and not at its next turn. */
  AFTER_MS = [700, 2_000],
  TRIES_MS = [800, 2_500],
  MOST_AGAIN = 20,
  /** Our service sees a refund on the network seconds after the wallet sent it. After this long without it, it may never have got there. */
  SEEN_MS = 60_000,
  /** A sale that a refund waits for is read again this often, and given up after so many reads in a row that failed. */
  FOLLOW_MS = 5_000,
  MOST_SILENT = 60;
/** What may still come by itself: the sale isn't final everywhere yet, or nobody answered. Every other no is theirs to read. */
const COMES = new Set(['get_paid.refund_waits', 'get_paid.network_unseen', 'next.refund_unread', 'next.uncertain', 'next.unreachable']);
const no = (refused: string, words: string): Refused => ({ refused, words });
const OTHER = no('next.other_account', 'You switched accounts. Nothing was sent.');
/** Of a wallet they brought: its question stays there when they leave, and a yes that comes later moves nothing. */
const LEFT = no('next.left', 'You went back before it was signed. Nothing was sent.');
/** The same where it is signed already, and only their own wallet still has to send it. */
const LEFT_UNSENT = no('next.left_unsent', 'You went back before it was sent. Nothing left your wallet.');
const NO_WALLET = no('next.no_wallet', 'Open your wallet first. Nothing was signed.');

/**
 * The refunds that their wallet said it sent, each with the moment until which that counts. Our network may never have seen one, so until it has, it is being
 * sent and never on its way. The till and Get paid are two rooms, and both ask here.
 */
const wentOut = cell<Readonly<Record<string, number>>>({ is: 'known', value: {}, at: 0 });
const went = (back: string): void => {
  const was = wentOut.read();
  wentOut.set({ is: 'known', value: { ...('value' in was ? was.value : {}), [back]: Date.now() + SEEN_MS }, at: 0 });
};
/** The refunds that leave from this page by themselves, and the sales that it looks at for them. */
const leaving = cell<readonly string[]>({ is: 'known', value: [], at: 0 });
const leaves = (back: string, is: boolean): void => {
  const others = [...someRead(leaving.read())].filter((one) => one !== back);
  leaving.set({ is: 'known', value: is ? [...others, back] : others, at: 0 });
};
/** Those, and the ones that their wallet said it sent a moment ago. */
const sending: Live<readonly string[]> = live(
  () => '',
  (get) => {
    const now = get(wentOut),
      just = Object.entries('value' in now ? now.value : {}).flatMap(([back, until]) => (get(reached(until)) ? [] : [back]));
    return { value: [...new Set([...someRead(get(leaving)), ...just])], at: 0 };
  },
);
type MayAsk = { readonly back: string; readonly name: string };
/**
 * The refunds that a wallet they brought was asked to send by itself. One without an answer stays, also when the page is loaded anew: a yes may still come.
 * The till and Get paid are two rooms, and both ask here.
 */
const mayAsk = new WeakMap<Store<string | null>, ReturnType<typeof keptAsks>>();
const keptAsks = (userId: Store<string | null>) => keeper(userId, { visitor: false })<readonly MayAsk[]>('refunds-asked', []);
function asksOf(userId: Store<string | null>): ReturnType<typeof keptAsks> {
  const one = mayAsk.get(userId) ?? keptAsks(userId);
  mayAsk.set(userId, one);
  return one;
}
const followed = new Set<string>();
// They were told that it leaves by itself while the app is open, in whatever room they are by then.
staysFor(() => followed.size > 0);
type Call<T> = ProcedureRecord & HttpTransport & { readonly output: ZodType<T> };
const unknown = (r: ApiResult<unknown>): boolean => !r.ok && (r.reason === 'uncertain' || r.reason === 'unreachable');

/** One id for one form of one person. */
async function idOf(...of: readonly unknown[]): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:form:${JSON.stringify(of)}`)),
    hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}

export function createGetPaid(
  deps: Pick<
    RoomDeps,
    | 'api'
    | 'userId'
    | 'address'
    | 'sign'
    | 'reach'
    | 'finds'
    | 'next'
    | 'pay'
    | 'quiet'
    | 'alone'
    | 'read'
    | 'again'
    | 'moved'
    | 'choose'
    | 'brought'
  >,
  { origin = () => location.origin, wait = (ms: number) => new Promise<void>((go) => setTimeout(go, ms)) } = {},
): GetPaidPart {
  const { userId } = deps,
    inWallet = asksOf(userId);
  const ask = async <T>(call: Call<T>, params: Record<string, string> = {}, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> =>
    deps.api().scopedRest(
      MODULE,
      call.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? '')),
      call.output,
      { method: call.method, ...(call.method === 'POST' ? { body: body ?? {} } : {}), ...(signal ? { signal } : {}) },
    );
  /** The same call again is the same thing, so an answer that got lost is asked for again. */
  const sure = async <T>(call: Call<T>, params: Record<string, string>, body?: unknown): Promise<Done<T>> => {
    let last = await ask(call, params, body);
    for (const ms of TRIES_MS) {
      if (!unknown(last)) break;
      await wait(ms);
      last = await ask(call, params, body);
    }
    return last.ok
      ? { done: last.data }
      : no(last.code ?? `next.${last.reason}`, said(last.message, 'Can’t connect right now. Try again in a moment.'));
  };

  // ---- what there is
  const whose = (get: Get): string => get(userId) ?? '';
  const keyOf = (user: string, what: string): string => `next-get-paid:${user}:${what}`;
  const answer = <T>(one: Reading<T>): Answer<T> =>
    one.data !== null
      ? { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) }
      : one.failure
        ? { missing: 'unread', why: said(one.failure.message, AWAY) }
        : LOADING;
  const reading = <T>(user: string, what: string, call: Call<T>, params: Record<string, string> = {}): Store<Reading<T>> =>
    deps.read(keyOf(user, what), (signal) => ask(call, params, undefined, signal), EVERY_MS, undefined, AWAY_MS);
  const theirs = <T>(what: string, call: Call<T>, params?: Record<string, string>): Live<T> =>
    live(whose, (get): Answer<T> => {
      const user = get(userId);
      return user === null
        ? { missing: 'unread', why: 'Sign in to get paid.', over: true }
        : answer(get(reading(user, what, call, params)));
    });
  const morning: Live<Morning> = theirs('morning', MORNING_READ);
  const membersOf = perKey((offer) => {
    const all = theirs(`members:${offer}`, MEMBERS_READ, { id: offer });
    return live(whose, (get): Answer<readonly Member[]> => {
      const now = get(all);
      return 'value' in now
        ? { value: now.value.members, at: now.at, late: now.is === 'old' }
        : now.is === 'loading'
          ? LOADING
          : { missing: 'unread', why: now.why };
    });
  });
  const saleOf = perKey((code) => theirs(`sale:${code}`, SALE_READ, { code }));
  const pageOf = perKey((code) =>
    live(
      () => code,
      (get) => answer(get(reading('', `page:${code}`, PAGE_READ, { code }))),
    ),
  );
  const look = (...more: string[]): void => {
    const user = userId.read();
    if (user !== null) deps.again(...['morning', 'moved', 'waits', 'waits-now', 'into', ...more].map((what) => keyOf(user, what)));
  };
  const lookSoon = (...more: string[]): void => {
    look(...more);
    for (const ms of AFTER_MS) void wait(ms).then(() => look(...more));
  };

  // ---- one thing at a time
  const doing = cell<string | null>({ is: 'known', value: null, at: 0 });
  const does = (words: string | null): void => doing.set({ is: 'known', value: words, at: 0 });
  let busy = false;
  const act = <T>(words: string, work: (user: string, left?: AbortSignal) => Promise<Done<T>>): Promise<Done<T>> =>
    press(deps, async ({ user, left }) => {
      if (user === null) return no('next.sign_in', 'Sign in first.');
      if (busy) return no('next.busy', 'Another action is in progress. Wait a moment.');
      busy = true;
      does(words);
      try {
        return await work(user, left);
      } catch {
        return no('next.broke', 'Something went wrong. Check the status before you try again.');
      } finally {
        busy = false;
        does(null);
      }
    });
  /** Whoever signs is alone at it with this wallet, in every tab. */
  const withWallet = async <T>(work: (wallet: string) => Promise<Done<T>>): Promise<Done<T>> => {
    const wallet = deps.address.read();
    if (wallet === null) return NO_WALLET;
    const was = await deps.alone(wallet, () => work(wallet));
    return was === null ? no('next.busy', 'Your wallet is busy in another tab. Finish there first.') : was.done;
  };
  /** `left`: aborted once they went back. Left out where a late yes is as good as an early one, as for a stop. */
  async function signAll(all: readonly ToSign[], user: string, wallet: string, left?: AbortSignal): Promise<readonly Signed[] | Refused> {
    const done: Signed[] = [],
      /** Before each question and after each yes. */
      since = (): Refused | null => (userId.read() !== user || deps.address.read() !== wallet ? OTHER : left?.aborted ? LEFT : null);
    for (const [i, { id, typedData }] of all.entries()) {
      const before = since();
      if (before) return before;
      does(all.length === 1 ? 'Approve in your wallet' : `Approve in your wallet, ${i + 1} of ${all.length}`);
      const is = await deps.sign(
        { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
        typedData.domain.chainId,
        undefined,
        left,
      );
      const after = is.status === 'signed' || left?.aborted ? since() : null;
      if (after) return after;
      if (is.status === 'signed') done.push({ id, signature: is.signature });
      else if (is.status === 'rejected') return no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.');
      else if (is.status === 'failed' && is.message === CONFIRM_IN_BROWSER) return no('wallet.no_passkeys', CONFIRM_IN_BROWSER);
      else return no('next.wallet_failed', is.status === 'failed' ? is.message : 'Your wallet didn’t sign. Nothing was sent.');
    }
    return since() ?? done;
  }

  /** Why nothing of it may leave their wallet now, before it is asked for its yes. `much` null: no limit counts it. The service has the last word. */
  const ward = async (much: string | null): Promise<Refused | null> => {
    const now = await deps.api().scopedRest('money', '/v1/open', openSchema),
      why = now.ok ? wardSays(now.data.ward, much) : null;
    return why === null ? null : no('next.ward', why);
  };

  // ---- whoever buys
  const freshPage = async (code: string): Promise<Done<Page>> => sure(PAGE_READ, { code });
  /** What it says is signed is what the person read, or nothing is signed. */
  const signed = async ({
    user,
    wallet,
    purchase,
    toSign,
    read,
    left,
  }: {
    user: string;
    wallet: string;
    left: AbortSignal | undefined;
    purchase: Purchase;
    toSign: readonly ToSign[];
    read: Read;
  }): Promise<Done<Purchase>> => {
    // It is paid from the wallet of their account, and one that they brought is open. Nothing is asked of that one.
    if (deps.brought?.read() && toSign.some(({ typedData: { message } }) => message['from']?.toLowerCase() !== wallet.toLowerCase()))
      return no('next.ours_pays', 'This is paid from your INTAFACED wallet. Open that one, then pay. Nothing was signed.');
    const wrong = await wrongToBuy(toSign, purchase, read);
    if (wrong !== null) return no('next.differs', wrong);
    const [first] = purchase.payments,
      isNow = first !== undefined && toSign.some(({ id }) => id === first.id) && Date.parse(first.startsAt) <= Date.now() + 60_000,
      kept = await ward(isNow ? purchase.amount : null);
    if (kept !== null) return kept;
    const signatures = await signAll(toSign, user, wallet, left);
    if ('refused' in signatures) return signatures;
    does('Sending');
    const payNow = toSign.some(({ id }) => isKeptBack(purchase, id)),
      done = await sure(BUY_SIGN, { id: purchase.id }, { signatures, ...(payNow ? { payNow } : {}) });
    lookSoon();
    if ('done' in done) deps.moved();
    return done;
  };
  const create = async (user: string, { code }: Page, { opened, invite }: { opened: number; invite?: string | undefined }) => {
    const id = await idOf(user, 'buy', code, opened),
      made = await sure(BUYS_CREATE, { code }, { id, ...(invite === undefined ? {} : { invite }) });
    return invite !== undefined && 'refused' in made && made.refused === 'get_paid.not_found' ? no(made.refused, INVITE_USED) : made;
  };
  const place: GetPaidPart['place'] = (page, how) =>
    act('Finding your place', (user) =>
      withWallet(async () => {
        const made = await create(user, page, how);
        return 'done' in made ? { done: made.done.purchase } : made;
      }),
    );
  const buy: GetPaidPart['buy'] = (page, { months, opened, six = '', ...kept }) =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        if (await isSwapped(page, scannedWith(page.code)))
          return no(
            'next.swapped',
            'This page names another address than the seller gave. Nothing was signed. Ask the seller for a new code.',
          );
        if (asksSix(page, scannedWith(page.code)) && !isTheirs(page.leader.wallet, six))
          return no(
            'next.six',
            'Those aren’t the last 6 characters of the address this pays. Don’t pay before the seller has read them to you.',
          );
        const { invite } = kept,
          made = await create(user, page, { opened, invite });
        if (!('done' in made)) return made;
        const { purchase } = made.done;
        // It was pressed before, and only the answer got lost.
        if (isBought(purchase) || purchase.state === 'over') return { done: purchase };
        if (purchase.amount !== page.amount) {
          deps.again(keyOf('', `page:${page.code}`));
          return no('next.price_changed', 'The price just changed. Review it again. Nothing was signed.');
        }
        // Free days are given once, and only the service knows whether they had them. What stands on their screen is read anew first.
        if (invite === undefined && (purchase.freeDays ?? 0) < page.freeDays) return no('next.free_used', freeUsed(page.amount));
        return signed({
          user,
          wallet,
          left,
          purchase,
          toSign: made.done.toSign.slice(0, page.kind === 'member' ? Math.max(1, months) : 1),
          read: {
            wallet,
            to: page.leader.wallet,
            amount: page.amount,
            every: page.every,
            network: page.network,
            freeDays: page.freeDays,
            ...(kept.invite === undefined ? {} : { begins: kept.begins }),
          },
        });
      }),
    );
  const readOf = async (purchase: Purchase, wallet: string, begins: number | undefined): Promise<Done<Read>> => {
    const page = await freshPage(purchase.code);
    if (!('done' in page)) return page;
    const { network } = page.done;
    // Whose link it is was read when it was bought. A page that names another wallet now is somebody else's.
    if (page.done.leader.wallet.toLowerCase() !== purchase.leader.wallet.toLowerCase())
      return no('next.differs', 'The seller’s wallet has changed. Nothing was signed.');
    return {
      done: {
        wallet,
        to: purchase.leader.wallet,
        amount: purchase.amount,
        every: purchase.every,
        network,
        freeDays: 0,
        waits: purchase.address !== null,
        ...(begins === undefined ? {} : { begins }),
      },
    };
  };
  const renew: GetPaidPart['renew'] = (purchase, months) =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const words = await sure(BUY_WORDS, { id: purchase.id });
        if (!('done' in words)) return words;
        const { purchase: now, toSign: all } = words.done;
        if (now.amount !== purchase.amount) {
          look();
          return no('next.price_changed', 'The price just changed. Review it again. Nothing was signed.');
        }
        if (isAhead(now, purchase)) {
          look();
          return { done: now };
        }
        const toSign = toGoOn(all, { now, shown: purchase, months });
        if (toSign.length === 0) {
          look();
          return { done: now };
        }
        const read = await readOf(now, wallet, beginsAt(purchase));
        return 'done' in read ? signed({ user, wallet, left, purchase: now, toSign, read: read.done }) : read;
      }),
    );
  const mine = (id: string): Purchase | null => {
    const now = morning.read();
    return 'value' in now ? (now.value.buys.find((p) => p.id === id) ?? null) : null;
  };
  const stop: GetPaidPart['stop'] = (purchase) =>
    act<Purchase | null>('Canceling', async (user) => {
      // From this call on nothing more is sent, whatever the wallet says.
      const words = await sure(BUY_STOP, { id: purchase.id });
      if (!('done' in words)) return words;
      lookSoon();
      const { toSign } = words.done;
      if (toSign.length === 0) return { done: mine(purchase.id) };
      const done = await withWallet(async (wallet) => {
        // Taking back asks nothing of the seller's page: whatever became of that, a stop is a stop.
        const now = morning.read();
        if (!('value' in now)) return no('next.unread', AWAY);
        const wrong = await wrongToStop(toSign, purchase, { wallet, network: now.value.network });
        if (wrong !== null) return no('next.differs', wrong);
        const signatures = await signAll(toSign, user, wallet);
        return 'refused' in signatures ? signatures : sure(BUY_STOP_SIGN, { id: purchase.id }, { signatures });
      });
      lookSoon();
      return 'done' in done
        ? done
        : no(done.refused, 'Canceled here, and we send nothing more of it. Your wallet hasn’t confirmed it yet.');
    });

  // ---- whoever gets paid
  const make: GetPaidPart['make'] = ({ opened, ...offer }) =>
    act<Offer>('Creating link', async (user, left) => {
      const { dueAt, ...rest } = { dueAt: undefined, ...offer };
      const id = await idOf(user, 'offer', opened, offer),
        done = await sure(OFFERS_CREATE, {}, { id, ...rest, ...(dueAt === undefined ? {} : { dueAt: new Date(dueAt).toISOString() }) });
      look();
      return 'done' in done && wantsSigning(done.done) ? { done: await signOffer(user, done.done, left) } : done;
    });
  /** At a till the buyer stands in front of the code, so a small sale asks the seller for nothing. Months go by another way, and nobody signs those. */
  const wantsSigning = ({ kind, amount }: Offer): boolean =>
    kind !== 'member' && (kind !== 'sale' || isLarge({ kind, amount, sends: 'buyer' }));
  /** Their wallet says where the money goes, how much and for what. Without it the link works all the same, so a no changes nothing. */
  const signOffer = async (user: string, offer: Offer, left: AbortSignal | undefined): Promise<Offer> => {
    const wallet = deps.address.read();
    if (offer.signed === true || wallet === null || offer.wallet?.toLowerCase() !== wallet.toLowerCase()) return offer;
    const page = await freshPage(offer.code);
    if (!('done' in page)) return offer;
    const { code, title, amount } = offer,
      signatures = await signAll(
        [{ id: offer.id, typedData: offerData({ wallet, code, title, amount, network: page.done.network }) }],
        user,
        wallet,
        left,
      );
    if ('refused' in signatures) return offer;
    const done = await sure(OFFER_SIGN, { id: offer.id }, { signature: signatures[0]?.signature });
    look();
    return 'done' in done ? done.done : offer;
  };
  const change: GetPaidPart['change'] = (offer, to) =>
    act('Saving', async () => {
      const done = await sure(OFFER_CHANGE, { id: offer }, to);
      look(`members:${offer}`, ...('done' in done ? [`sale:${done.done.code}`] : []));
      return done;
    });
  const connect: GetPaidPart['connect'] = (chat, opened) =>
    act('Connecting the bot', async (user) => {
      const done = await sure(GROUPS_CREATE, {}, { id: await idOf(user, 'group', chat, opened), chat });
      look();
      return done;
    });
  const arrive: GetPaidPart['arrive'] = (chat, back) =>
    act('Connecting the bot', async () => {
      const done = await sure(GROUP_ARRIVE, {}, { chat, ...back });
      look();
      return done;
    });
  const bring: GetPaidPart['bring'] = (offer, people) =>
    act('Importing members', async () => {
      const done = await sure(
        MEMBERS_BRING,
        { id: offer },
        { people: people.map(({ name, paidUntil }) => ({ name, paidUntil: new Date(paidUntil).toISOString() })) },
      );
      look(`members:${offer}`);
      return 'done' in done ? { done: done.done.members } : done;
    });
  const inviteAgain: GetPaidPart['inviteAgain'] = (offer, member) =>
    act('Creating a new link', async () => {
      const done = await sure(MEMBER_INVITE, { id: member });
      look(`members:${offer}`);
      return 'done' in done ? { done: done.done.members } : done;
    });
  const showTrading: GetPaidPart['showTrading'] = () =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const now = morning.read(),
          leader = 'value' in now ? now.value.trading?.leader : null;
        if (!('value' in now) || !leader) return no('next.unread', AWAY);
        const at = Math.floor(Date.now() / 1000),
          signatures = await signAll(
            [{ id: 'trading', typedData: tradingData({ wallet, leader, at, network: now.value.network }) }],
            user,
            wallet,
            left,
          );
        if ('refused' in signatures) return signatures;
        const done = await sure(TRADING_SHOW, {}, { wallet, at, signature: signatures[0]?.signature });
        look();
        return done;
      }),
    );
  const hideTrading: GetPaidPart['hideTrading'] = () =>
    act('Hiding your record', async () => {
      const done = await sure(TRADING_HIDE, {});
      look();
      return done;
    });
  const payInto: GetPaidPart['payInto'] = () =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const now = morning.read(),
          seller = 'value' in now ? now.value.paidInto?.seller : null;
        if (!('value' in now) || !seller) return no('next.unread', AWAY);
        const at = Math.floor(Date.now() / 1000),
          signatures = await signAll(
            [{ id: 'paid-into', typedData: paidIntoData({ wallet, seller, at, network: now.value.network }) }],
            user,
            wallet,
            left,
          );
        if ('refused' in signatures) return signatures;
        const done = await sure(PAID_INTO_SET, {}, { wallet, at, signature: signatures[0]?.signature });
        look();
        return done;
      }),
    );
  const payIntoOurs: GetPaidPart['payIntoOurs'] = () =>
    act('Saving', async () => {
      // One id for this press, so that one whose answer got lost asks once.
      const done = await sure(PAID_INTO_OURS, {}, { id: crypto.randomUUID() });
      look();
      return done;
    });
  const agreeInto: GetPaidPart['agreeInto'] = ({ id, wallet: to }) =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const now = morning.read(),
          into = 'value' in now ? now.value.paidInto : null;
        if (!('value' in now) || !into?.seller) return no('next.unread', AWAY);
        if (into.wallet?.toLowerCase() !== wallet.toLowerCase())
          return no('next.differs', 'Open the wallet you’re paid into now. Nothing was signed.');
        const typedData = agreeData({ ask: id, from: wallet, wallet: to, seller: into.seller, network: now.value.network }),
          signatures = await signAll([{ id, typedData }], user, wallet, left);
        if ('refused' in signatures) return signatures;
        const done = await sure(PAID_INTO_AGREE, {}, { id, signature: signatures[0]?.signature });
        look();
        return done;
      }),
    );
  const stopInto: GetPaidPart['stopInto'] = ({ id }) =>
    act('Stopping', async () => {
      const done = await sure(PAID_INTO_STOP, {}, { id });
      look();
      return done;
    });
  const pauseLinks: GetPaidPart['pauseLinks'] = (paused) =>
    act('Saving', async () => {
      const done = await sure(LINKS_PAUSE, {}, { paused });
      look();
      return done;
    });
  const byHand: GetPaidPart['byHand'] = (code, { tx, log }, as) =>
    act('Saving', async () => {
      const done = await sure(BY_HAND_TAKE, { code }, { tx, log, as });
      look(`sale:${code}`);
      return done;
    });
  /** One that nobody signed in time is over, and the next one of the same amount has the next number. On two devices it is the same one. */
  const backFor = async (user: string, { id: payment, left, backComing }: Came, amount: string) => {
    for (let again = 0; ; again++) {
      const id = await idOf(user, 'back', payment, amount, left, backComing, again),
        made = await sure(BACKS_CREATE, { id: payment }, { id, amount, left });
      if (!('done' in made) || again === MOST_AGAIN) return made;
      const { back, toSign } = made.done,
        until = Number(toSign[0]?.typedData.message['validBefore'] ?? Infinity) * 1000;
      if (back.state !== 'missed' && back.state !== 'stopped' && until > Date.now()) return made;
    }
  };
  /** Their own wallet sends what they signed. The token takes its number once, so a press after a lost answer never sends it a second time. */
  const handOver = async (
    { user, wallet, left }: { user: string; wallet: string; left?: AbortSignal | undefined },
    { back, to, amount, network }: { back: string; to: string; amount: string; network: Morning['network'] },
    say: (words: string) => void = does,
  ): Promise<Done<Back>> => {
    const last = await sure(BACK_SEND, { id: back });
    if (!('done' in last)) return last;
    const { send } = last.done;
    // It is there already.
    if (send === null) return { done: last.done.back };
    const wrong = await wrongToSend(send, { wallet, to, amount, network });
    if (wrong !== null) return no('next.differs_send', wrong);
    if (userId.read() !== user || deps.address.read() !== wallet) return OTHER;
    say('Sending the refund');
    await deps.reach(wallet, send.chainId);
    // Another network can have the same name and number. What it confirms there never gets here, and no second press would help.
    if ((await deps.finds?.(wallet, send.chainId, send.to)) === false)
      return no('next.elsewhere', 'Your wallet has another network under the same name, so it can’t send the refund. Nothing was sent.');
    const count = await deps.next(wallet, send.chainId);
    if (count === null)
      return no('next.refund_unread', 'Can’t reach the network right now. The refund isn’t sent yet. Try again in a moment.');
    if (userId.read() !== user || deps.address.read() !== wallet) return OTHER;
    if (left?.aborted) return LEFT_UNSENT;
    // What a wallet they brought sends by itself nobody can take back from here, so the page goes on saying that it asks, also once they left.
    const name = deps.brought?.read(),
      // Another tab may have asked for another one meanwhile.
      asked = (): readonly MayAsk[] => (inWallet.look(), [...someRead(inWallet.read())]),
      others = (): readonly MayAsk[] => asked().filter((one) => one.back !== back),
      // A question for the same refund that nobody answered. A no to this one leaves it standing.
      before = asked().find((one) => one.back === back);
    if (name) inWallet.set([...others(), { back, name }]);
    const sent = await deps.pay({ chainId: send.chainId, to: send.to, data: send.data, value: '0x0' }, wallet, count);
    // Without an answer it may still stand there. Once it went out its number is used, so an older question can send nothing more.
    if (userId.read() === user && (sent.is === 'sent' || (sent.is === 'no' && before === undefined))) inWallet.set(others());
    deps.moved();
    if (sent.is === 'no') return no(sent.refused, sent.words);
    if (sent.is === 'sent') {
      went(back);
      return { done: last.done.back };
    }
    return no('next.refund_lost', 'Your wallet didn’t say whether the refund went out. You can press again: it goes back only once.');
  };
  const otherOne = (wallet: string) =>
    no('next.other_wallet', `This refund leaves your wallet ${shortOf(wallet)}. Open that one and press again. Nothing was sent.`);
  const sendBack: GetPaidPart['sendBack'] = (payment) =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const { toSend, wallet: to } = payment,
          now = morning.read();
        if (!toSend || to === null) return no('next.no_refund', 'There is no refund to send here.');
        if (!('value' in now)) return no('next.unread', AWAY);
        if (toSend.from !== undefined && toSend.from.toLowerCase() !== wallet.toLowerCase()) return otherOne(toSend.from);
        const done = await handOver({ user, wallet, left }, { back: toSend.back, to, amount: toSend.amount, network: now.value.network });
        lookSoon(`sale:${payment.code}`);
        return done;
      }),
    );
  /** The wallet that the app made signs and sends without a window, so what they said yes to can leave without them. */
  const leavesByItself = ({ toSend, ownBack }: Came): boolean => {
    if (!ownBack) return true;
    const wallet = deps.address.read();
    return (
      wallet !== null && deps.quiet?.(wallet) === true && (toSend?.from === undefined || toSend.from.toLowerCase() === wallet.toLowerCase())
    );
  };
  /** True: there is nothing more to do for it here. It went out, or they have to read why it didn't. */
  const sendsNow = async (user: string, payment: Came): Promise<boolean> => {
    const { toSend, wallet: to } = payment,
      wallet = deps.address.read();
    if (!toSend || to === null) return true;
    if (wallet === null) return false;
    if (!leavesByItself(payment)) return true;
    const comes = (done: Done<unknown>): boolean => 'refused' in done && COMES.has(done.refused);
    // Our service can take seconds to say that it may go. Their wallet is free for the next customer meanwhile.
    const may = await sure(BACK_SEND, { id: toSend.back });
    if (!('done' in may)) return !comes(may);
    const now = morning.read(),
      read = 'value' in now ? null : await ask(MORNING_READ),
      network = 'value' in now ? now.value.network : read?.ok ? read.data.network : null;
    if (network === null) return false;
    const was = await deps.alone(wallet, () =>
      handOver({ user, wallet }, { back: toSend.back, to, amount: toSend.amount, network }, () => undefined),
    );
    lookSoon(`sale:${payment.code}`);
    return was !== null && !comes(was.done);
  };
  const follow = (code: string): void => {
    const user = userId.read(),
      wallet = deps.address.read(),
      key = `${user}:${code}`;
    if (user === null || followed.has(key) || (wallet !== null && deps.quiet?.(wallet) !== true)) return;
    followed.add(key);
    const tried = new Set<string>(),
      mine = new Set<string>();
    const going = async (): Promise<void> => {
      for (let silent = 0; userId.read() === user && silent < MOST_SILENT; await wait(FOLLOW_MS)) {
        const now = await ask(SALE_READ, { code });
        if (!now.ok) {
          silent++;
          continue;
        }
        silent = 0;
        const came = now.data.came,
          next = came.find(({ toSend }) => toSend && !toSend.over && !tried.has(toSend.back));
        const ours = came
          .filter((c) => c.ownBack && leavesByItself(c))
          .flatMap((c) => [...(c.waiting ?? []).map((one) => one.back), ...(c === next && c.toSend ? [c.toSend.back] : [])]);
        for (const back of ours) {
          mine.add(back);
          leaves(back, true);
        }
        if (next?.toSend) {
          const { back } = next.toSend;
          if (await sendsNow(user, next)) {
            tried.add(back);
            leaves(back, false);
          }
        } else if (!came.some((c) => c.ownBack && c.waiting?.length)) return;
      }
    };
    void going()
      .catch(() => undefined)
      .finally(() => {
        followed.delete(key);
        for (const back of mine) leaves(back, false);
      });
  };
  const cancelBack: GetPaidPart['cancelBack'] = (payment, back) =>
    act('Cancelling', async () => {
      const done = await sure(BACK_CANCEL, { id: back });
      if ('done' in done) deps.moved();
      lookSoon(`sale:${payment.code}`);
      return done;
    });
  const giveBack: GetPaidPart['giveBack'] = (payment, amount) =>
    act('Preparing', (user, left) =>
      withWallet(async (wallet) => {
        const to = payment.wallet;
        if (to === null) return no('next.by_card', 'Paid by card. Refund it in Take a payment.');
        const made = await backFor(user, payment, amount);
        if (!('done' in made)) {
          lookSoon(`sale:${payment.code}`);
          return made;
        }
        const { back, toSign } = made.done;
        // They only sign, and our service takes it to the network. Where it can't, their own wallet sends it: once the sale is final, from here where that
        // wallet asks nothing, or with one more press.
        const waits = payment.ownBack === true && payment.final === false;
        if (toSign.length === 0 && waits) follow(payment.code);
        if (toSign.length === 0 && (waits || !payment.ownBack)) return { done: back };
        const now = morning.read();
        if (!('value' in now)) return no('next.unread', AWAY);
        const own = { back: back.id, to, amount, network: now.value.network };
        if (toSign.length === 0) return handOver({ user, wallet, left }, own);
        const paid = String(toSign[0]?.typedData.message['from']).toLowerCase();
        if (paid !== wallet.toLowerCase()) return otherOne(paid);
        const wrong = await wrongToGiveBack(toSign, { wallet: to }, { wallet, amount, network: now.value.network });
        if (wrong !== null) return no('next.differs', wrong);
        const kept = await ward(null);
        if (kept !== null) return kept;
        const signatures = await signAll(toSign, user, wallet, left);
        if ('refused' in signatures) return signatures;
        does(payment.ownBack && !waits ? 'Sending the refund' : 'Saving');
        const signed = await sure(BACK_SIGN, { id: back.id }, { signatures });
        // From here on the page says that it isn't sent yet, also to whoever closed the form.
        look(`sale:${payment.code}`);
        const done = 'done' in signed && payment.ownBack && !waits ? await handOver({ user, wallet, left }, own) : signed;
        lookSoon(`sale:${payment.code}`);
        if ('done' in done) deps.moved();
        if ('done' in done && waits) follow(payment.code);
        return done;
      }),
    );

  // ---- where the money isn't real
  /** Whoever leads a group and whoever buys on the page without an account aren't one person in the chat, also in one browser. */
  const accountOf = async (user: string): Promise<string> => {
    const { chatAccount } = await import('../../../pay-page/calls');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:chat:${chatAccount()}:${user}`));
    return btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
  };
  const signedInAs = async <T>(work: (user: string) => Promise<Done<T>>): Promise<Done<T>> => {
    const user = userId.read();
    return user === null ? no('next.sign_in', 'Sign in first.') : work(user);
  };

  return {
    user: userId,
    wallet: deps.address,
    morning,
    members: membersOf,
    sale: saleOf,
    page: pageOf,
    freshPage,
    web: webOf({ theirs, sure, act, idOf, look, no, origin, morning }),
    doing,
    urlOf: ({ code, wallet }, invite) => {
      const open = deps.address.read();
      return `${origin()}/pay/${code}${invite ? `?for=${encodeURIComponent(invite)}` : ''}${open !== null && wallet?.toLowerCase() === open.toLowerCase() ? linkWith(open) : ''}`;
    },
    make,
    change,
    connect,
    arrive,
    bring,
    inviteAgain,
    showTrading,
    hideTrading,
    otherWallet: deps.choose,
    payInto,
    payIntoOurs,
    agreeInto,
    stopInto,
    pauseLinks,
    byHand,
    giveBack,
    sendBack,
    cancelBack,
    follow,
    leaving: sending,
    inWallet,
    leavesByItself,
    receipt: (of) => ('sold' in of ? sure(CAME_RECEIPT, { id: of.sold }) : sure(BUY_RECEIPT, { id: of.bought })),
    place,
    buy,
    renew,
    stop,
    stay: (purchase) =>
      act('One moment', async () => {
        const done = await sure(BUY_STAY, { id: purchase.id });
        look();
        return done;
      }),
    newDoor: (purchase) =>
      act('One moment', async () => {
        const done = await sure(BUY_DOOR, { id: purchase.id });
        look();
        return done;
      }),
    practice: {
      chat: (door, what) =>
        signedInAs(async (user) => {
          const [account, looks] = [await accountOf(user), (): void => void (what !== 'look' && lookSoon())];
          const done = await sure(PRACTICE_CHAT, {}, { door, account, do: what });
          if (!('done' in done) || done.done.back === null) return (looks(), done);
          // As if the chat had opened our page again: a leader's link lets the bot in, and any other is somebody coming in.
          const came = await sure(
            new URL(door).searchParams.get('scope')?.split(' ').includes('bot') ? GROUP_ARRIVE : OPEN_ARRIVE,
            {},
            done.done.back,
          );
          looks();
          if (!('done' in came)) return came;
          const now = await sure(PRACTICE_CHAT, {}, { door, account, do: 'look' });
          return 'done' in now ? { done: { ...now.done, says: came.done.says } } : now;
        }),
      people: (offer) =>
        signedInAs(async () => {
          const done = await sure(PRACTICE_PEOPLE, { id: offer });
          lookSoon(`members:${offer}`);
          return 'done' in done ? { done: done.done.coming } : done;
        }),
      dollars: (amount) =>
        signedInAs(async () => {
          const wallet = deps.address.read();
          if (wallet === null) return NO_WALLET;
          const done = await sure(PRACTICE_DOLLARS, {}, { wallet, ...(amount === undefined ? {} : { amount }) });
          deps.moved();
          return 'done' in done ? { done: done.done.has } : done;
        }),
    },
  };
}
