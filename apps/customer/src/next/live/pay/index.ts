/**
 * Payments between people, joined to their service. Each form makes one id out of who is signed in, when it was opened and what it says, so whatever is
 * pressed, repeated or lost is the same payment. It is made, looked at, signed and then sent once. When the answer to that gets lost it isn't sent again:
 * the service is asked what became of it, also after a reload (`waits`). Only what it hasn't got can be tried again, and that is the very same request:
 * the same id and the same signature, never a new one, because the first one can still come in for an hour and an id can't pay twice. A payment to somebody
 * for whom another one is still open, from here or from another device of theirs, is agreed to by name first. What the wallet signs is held against what was reviewed first, and is signed by nobody but the wallet it leaves from.
 */
import {
  PAYMENT_STOP_WORDS,
  billSchema,
  linkOpenedSchema,
  linkSchema,
  linkToSignSchema,
  lookupSchema,
  outcomeSchema,
  overviewSchema,
  paymentSchema,
  paymentToSignSchema,
  repeatSchema,
  repeatToSignSchema,
  type Bill,
  type Link,
  type Outcome,
  type Overview,
  type Payment,
  type Repeat,
  type Signed,
  type ToSign,
} from '@intafaced/personal-pay-contract';
import { payWithSavings, type Overview as SavingsOverview } from '@intafaced/savings-contract';
import type { infer as ZodInfer, ZodType } from 'zod';
import { compare, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { keccak256Text } from '../../../features/protocol/wallet/address';
import type { SignRequest, SignResult } from '../../../features/protocol/plain';
import { walletTypedData } from '../../../features/trade/venue-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { someRead } from '../../base/known';
import { dateWords, timeWords } from '../../base/locale';
import { unsentIn } from '../../base/unsent.ts';
import { dollars, freesOf, limitSays, raiseOf } from './limit-says';
import { raiseSays } from '../../base/raise.ts';
import { STOPPED } from '../../base/stopped.ts';
import { cantOf, cutWords, onceFrom, onlyOurs } from '../../base/brought.ts';
import type { Dec, Known, Refused } from '../../plug';
import type {
  AskDraft,
  Every,
  Pay,
  PayAct,
  PayCame,
  PayDraft,
  Payee,
  PayItem,
  PayNow,
  PayOutcome,
  PayProblem,
  PayReviewed,
  PayState,
} from '../../plug/pay';
import { cell } from '../cell';
import { pageGoes } from '../page-goes';
import { inSavings } from '../money/savings';
import { asksSavings } from '../rooms/savings/reading';
import type { Reading } from '../services';
import { derive, has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import {
  isBack,
  itemsOf,
  ofBill,
  ofLink,
  ofPayment,
  ofRepeat,
  onceOf,
  paidBy,
  payee,
  peopleOf,
  signsUntil,
  undoableOf,
  unsignedOf,
} from './items';
import { forElse, otherThanLast, paidBefore, sentSince, withArrived, withSigned, type PaidAt, type Sent } from './paid-at';
import { between, tellBetween, tellLinksAt } from './whose-payment';
import {
  linksAt,
  numberOfLink,
  wrongAnswer,
  wrongClaim,
  wrongEnd,
  wrongRepeat,
  wrongStop,
  wrongTakeBack,
  wrongWith,
  wrongWithLink,
} from './may-sign';
import { addressOfSecret, cameLink, forgetLink, letLinkGo, makeSecret, signClaim, urlOf, type Secrets } from './link';
import { AWAY, otherWallet, refusalOf } from './words';

const PATH = 'people-pay';
const ASK_DAYS = 7;
const OVERVIEW_MS = 12_000;
/** A review is of the moment: what is in the wallet changes. */
const REVIEW_MS = 240_000;
/** The same amount to the same person within this time is asked about, also when the first one is there for good. */
const JUST_NOW_MS = 900_000;
const WAITS_MS = [800, 2500];
/** For so long nothing is offered: what was sent is most likely still on its way. That it can't be paid twice rests on the id and never on this. */
const SETTLES_MS = 20_000;
const ASKED_MS = 4000;
/** So long a review waits for the network's list. It is good to know, and nothing is held up by it. */
const LISTS_MS = 3000;
const GONE = 'personal_pay.not_found';

export interface PayDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** The wallet that is open in this tab, in lower case. */
  readonly address: Store<string | null>;
  /** `left`: whoever was asked has gone back, so nobody waits for the answer any more. */
  readonly sign: (request: SignRequest, chainId: number, by?: undefined, left?: AbortSignal) => Promise<SignResult>;
  /** The wallet they brought shows them each thing it signs. */
  readonly asksThem: () => boolean;
  /** Its name, while that one is open. */
  readonly brought?: Store<string | null>;
  /** The one they chose lets nobody in, and none is open. `asks`: it is being asked right now. */
  readonly shut?: Store<{ readonly name: string; readonly asks: boolean } | null>;
  /** Connects that one to their account: it signs one message, and then it can pay. `detail`: why it didn't, where somebody said so. */
  readonly connect?: (address: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string | null }>;
  readonly read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** Money of theirs arrived somewhere or left, so what shows the wallet reads it now and not at its next turn. */
  readonly moved?: () => void;
  readonly secrets: Keeps<Secrets>;
  /** What was confirmed here and has no answer yet. */
  readonly waits: Keeps<readonly Waiting[]>;
  /** What was made in this browser. Of one that isn't here nobody can say whether it was confirmed on another device. */
  readonly made: Keeps<readonly MadeHere[]>;
  /** At which wallet each friend was paid from this browser. */
  readonly paidAt: Keeps<readonly PaidAt[]>;
  /** What left their own wallets in those dollars, as the network's list has it. */
  readonly sent?: (on: { readonly chainId: number; readonly token: string }, open: string) => Promise<readonly Sent[]>;
  /** The front door says that its service runs. */
  readonly runs: Store<boolean>;
  /** The same of the savings. Where they run, what can come out of them this second can be paid with too. */
  readonly saves?: Store<boolean>;
  readonly wait?: (ms: number) => Promise<void>;
}
/** `look`: takes what another tab of this browser has written since. */
type Keeps<T> = { read(): Known<T>; watch(tell: () => void): () => void; set(next: T): void; look?(): void };
export interface MadeHere {
  readonly id: string;
  readonly ends: number;
  /** Since when a tab of this browser is about to send it: from the press until it is kept with its signature, or turned down. */
  readonly pressed?: number;
}
type Kind = 'payments' | 'repeats' | 'links';
/** Confirmed and sent, and nobody has said what became of it. Kept before it goes out, so that a reload in between still knows of it. */
export interface Waiting {
  readonly kind: Kind;
  readonly id: string;
  /** Where the service has it: the id, or the code of a link. */
  readonly at: string;
  readonly who: string | null;
  readonly amount: Dec;
  readonly note: string | null;
  readonly sentAt: number;
  readonly ends: number;
  readonly every?: Every;
  /** What went out, so that trying again is the same request. Each one allows this one payment and nothing else, and the token takes it once. */
  readonly signatures: readonly Signed[];
  /** The wallet they brought that signed it. Left out: the one we made. */
  readonly from?: string;
  /** The front door said that it never got there. */
  readonly never?: true;
  /** The service has it and its signature, so what becomes of it stands in its own lists. It is kept until that is final. */
  readonly heard?: true;
  /** When that was. A no that was read before it is about an earlier try. */
  readonly heardAt?: number;
  /** They saw that it was kept back in a freeze, and wanted it then. */
  readonly payNow?: true;
  /** What the service was asked for first, and what it gave to sign, should it no longer know of it. */
  readonly made: { readonly path: string; readonly body: Readonly<Record<string, unknown>>; readonly words: string } | null;
}
interface Sealed {
  readonly user: string;
  /** The wallet it was read under, and the only one that signs it. */
  readonly address: string;
  readonly kind: Kind;
  /** Where it is signed: the id, or the code of a link. */
  readonly at: string;
  readonly toSign: readonly ToSign[];
  readonly made: { path: string; body: Readonly<Record<string, unknown>> } | null;
  /** Since when it stands in front of them as kept back in a freeze. Null: it isn't. */
  readonly heldAt: number | null;
  /** What there is to pay with has its amount beside it, kept for this very one. */
  readonly aside: boolean;
  signed: readonly Signed[] | null;
  going: Promise<PayOutcome> | null;
}
const no = (refused: string, words: string): Refused => ({ refused, words });
const UNCOLLECTED = no('next.not_loaded', 'A part of the app didn’t load, so this press did nothing. Reload the page and try again.');
const PUT_AWAY = no('next.gone', 'This isn’t here any more.');
const OTHER = no('next.other_account', 'Another account is open now. Nothing was sent.');
const LEFT = no('next.left', 'You went back before it was signed. Nothing was sent.');
/** The wallet isn't connected to their account any more, or is again under another connection. What it signed before counts for nothing. */
const UNSTANDS = new Set(
  ['not_your_wallet', 'other_account', 'held_back', 'wallet_is_contract', 'over'].map((one) => `personal_pay.${one}`),
);
const GONE_SINCE = 'Not paid: the wallet was disconnected before it went out. Nothing was sent. Make a new payment.';
const FROZEN_SINCE = 'Not paid: your account was frozen. Nothing was sent. Open it again to pay it now.';
const valueOf = <T>(k: Known<T>): T | null => ('value' in k ? k.value : null);

export function idOf(user: string, ...terms: readonly unknown[]): string {
  const hex = keccak256Text(`people-pay:${user}:${JSON.stringify(terms)}`).replace(/^0x/, '');
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}
export function createPay(deps: PayDeps): Pay {
  const { api, userId } = deps,
    wait = deps.wait ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms)));
  const call = <T>(schema: ZodType<T>, method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> =>
    api().scopedRest(PATH, path, schema, { method, ...(body === undefined ? {} : { body }), ...(signal ? { signal } : {}) });
  const post = <T>(schema: ZodType<T>, path: string, body: unknown = {}): Promise<ApiResult<T>> => call(schema, 'POST', path, body);
  /** The same words again are the same thing, so an answer that got lost is asked for again. */
  const sure = async <T>(ask: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    let last = await ask();
    for (const ms of WAITS_MS) {
      if (last.ok || (last.reason !== 'uncertain' && last.reason !== 'unreachable')) return last;
      await wait(ms);
      last = await ask();
    }
    return last;
  };
  const lost = (r: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
    r.reason === 'uncertain' || r.reason === 'unreachable' || r.reason === 'invalid_response';

  // ---- what there is
  /** The wallet they brought, while that one is open: then it pays, and what there is to pay with is its own. Null: the one we made does. */
  const nameNow = (get: Get): string | null => (deps.brought ? get(deps.brought) : null);
  const fromNow = (get: Get): string | null => (nameNow(get) === null ? null : get(deps.address));
  const shutNow = (get: Get) => (deps.shut ? get(deps.shut) : null);
  /** Why what was read under one wallet isn't signed now. */
  const isOther = (from?: string): Refused =>
    otherWallet(shutNow((one) => one.read()) ?? (from !== undefined && deps.address.read() === null ? { name: from } : null));
  const fromHere = (): { from?: string } => {
    const from = fromNow((one) => one.read());
    return from === null ? {} : { from };
  };
  const pathOf = (from: string | null): string => `/v1/overview${from === null ? '' : `?from=${from}`}`;
  const keyOf = (user: string, from: string | null): string => `next-people-pay:${user}${from === null ? '' : ` ${from}`}`;
  const reading = (user: string, from: string | null) =>
    deps.read(
      keyOf(user, from),
      async (signal) => {
        const o = await call(overviewSchema, 'GET', pathOf(from), undefined, signal);
        if (o.ok && userId.read() === user) {
          if (tellBetween(user, o.data)) deps.moved?.();
          settle(itemsOf(o.data, () => null));
          void dropReplaced(o.data).catch(() => undefined);
        }
        return o;
      },
      // After no answer too: whoever opens this while the service starts again would look at "Loading balance" for a whole minute.
      OVERVIEW_MS,
    );
  const whose = (get: Get): string => get(userId) ?? '';
  /** What there is to pay with belongs to one wallet as well, and is never shown under another one. */
  const whoseWallet = (get: Get): string => `${whose(get)} ${fromNow(get) ?? shutNow(get)?.name ?? ''}`;
  const overview = (get: Get): Answer<Overview> => {
    const user = get(userId);
    if (user === null) return { missing: 'unread', why: 'Sign in to pay people.', over: true };
    const one = get(reading(user, fromNow(get)));
    if (one.data) return { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) };
    return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
  };
  /** One that was here and fell silent stays: somebody's money can be under way there, and that part says that it can't be read. */
  const here = derive((get): Known<boolean> => {
    const user = get(userId);
    const is = user !== null && (get(deps.runs) || waiting(get).length > 0 || reading(user, fromNow(get)).read().data !== null);
    return { is: 'known', value: is, at: 0 };
  });
  const again = (): void => {
    const user = userId.read();
    if (user === null) return;
    const from = fromNow((one) => one.read());
    deps.again(keyOf(user, null), ...(from === null ? [] : [keyOf(user, from)]));
  };
  /** What just happened here, until the list has it. It belongs to one person. */
  let fresh: { user: string; items: ReadonlyMap<string, PayItem> } = { user: '', items: new Map() };
  const told = new Set<() => void>();
  const freshOf: Store<typeof fresh> = { read: () => fresh, watch: (tell) => (told.add(tell), () => void told.delete(tell)) };
  const note = (user: string, item: PayItem | null): void => {
    if (!item || userId.read() !== user) return;
    fresh = { user, items: new Map(fresh.user === user ? fresh.items : []).set(item.id, item) };
    for (const tell of told) tell();
  };
  const secretsOf = (get: Get): Secrets => valueOf(get(deps.secrets)) ?? {};

  // ---- what was confirmed and has no answer
  const waiting = (get: Get): readonly Waiting[] => (get(userId) === null ? [] : (valueOf(get(deps.waits)) ?? []));
  /** Each tab reads and writes the same two lists, so a page looks before it writes, and before it says that nothing is open. */
  const lookInBrowser = (): void => {
    deps.waits.look?.();
    deps.made.look?.();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', lookInBrowser);
  const keep = (w: Waiting): void => {
    lookInBrowser();
    deps.waits.set([...(valueOf(deps.waits.read()) ?? []).filter((x) => x.id !== w.id), w]);
  };
  const drop = (id: string): void => {
    lookInBrowser();
    const all = valueOf(deps.waits.read()) ?? [];
    if (all.some((x) => x.id === id)) deps.waits.set(all.filter((x) => x.id !== id));
  };
  /** Signed as the service knows it. An ask stays "asked" until then. */
  const signedIn = (x: PayItem | null | undefined): x is PayItem => !!x && x.state !== 'asked' && x.state !== 'not paid';
  /** A freeze kept it back after this was sent: what was confirmed then counts no more, and only a new yes does. */
  const isPast = (w: Waiting, x: PayItem): boolean => !!x.heldBack && !signedIn(x) && (!!w.heard || !w.payNow);
  const isSettled = (x: PayItem): boolean => x.final || !['on its way', 'unsure', 'arrived'].includes(x.state);
  const paidRows = (): readonly PaidAt[] => [...someRead(deps.paidAt.read())];
  const seeArrived = (listed: readonly PayItem[]): void => {
    deps.paidAt.look?.();
    const was = paidRows(),
      now = withArrived(was, listed);
    if (now !== was) deps.paidAt.set(now);
  };
  function settle(listed: readonly PayItem[]): void {
    lookInBrowser();
    seeArrived(listed);
    const all = valueOf(deps.waits.read()) ?? [],
      still = all.filter(
        (w) => !listed.some((x) => x.id === w.id && (isPast(w, x) || (signedIn(x) && isSettled(x)))) && Date.now() < w.ends + SETTLES_MS,
      );
    if (still.length < all.length) deps.waits.set(still);
  }
  /** What became of it, by the id it was made with. This only reads. */
  const readAny = async (kind: Kind, at: string, signal?: AbortSignal): Promise<ApiResult<PayItem | null>> => {
    const path = `/v1/${kind}/${at}`;
    const now =
      kind === 'links'
        ? mapped(await call(linkOpenedSchema, 'GET', path, undefined, signal), (x) => itemOf.links(x.link))
        : kind === 'repeats'
          ? mapped(await call(repeatSchema, 'GET', path, undefined, signal), itemOf.repeats)
          : mapped(await call(paymentSchema, 'GET', path, undefined, signal), itemOf.payments);
    return !now.ok && now.code === GONE ? { ok: true, data: null } : now;
  };
  const readOne = async (...one: Parameters<typeof readAny>) => mapped(await readAny(...one), (x) => (signedIn(x) ? x : null));
  /** What became of the call that carried this id. The service says it itself, for payments, repeats and links alike. */
  const outcomeOf = (id: string, signal?: AbortSignal): Promise<ApiResult<Outcome>> =>
    call(outcomeSchema, 'GET', `/v1/outcomes/${id}`, undefined, signal);
  /** It has the signature: it left, or nobody can say yet whether it does. */
  const hasIt = (o: Outcome): boolean => o.what !== null && o.answer !== 'not_paid';
  const became = perKey((key) => {
    const [, id] = key.split(' ') as [string, string];
    // What counts is whether it was asked long enough after the press, and the same answer again would tell no newer time. So that goes along.
    return deps.read(
      `next-people-pay-one:${key}`,
      async (signal) => {
        const asOf = new Date().toISOString();
        return mapped(await outcomeOf(id, signal), (is) => ({ ...is, asOf }));
      },
      ASKED_MS,
    );
  });
  const itemOfWaiting = (get: Get, w: Waiting): PayItem => {
    const one = get(became(`${whose(get)} ${w.id}`)),
      said = one.failure ? null : one.data,
      left = said?.answer === 'paid',
      over = said?.answer === 'not_paid' && said.final,
      absent = w.never || (said?.answer === 'not_paid' && one.at > w.sentAt + SETTLES_MS),
      // It had it, and turned it down since. So it isn't on its way any more, and whoever wants it has to press again.
      isNo = !!w.heard && !over && !!said?.refused && Date.parse(said.asOf) > (w.heardAt ?? w.sentAt + SETTLES_MS),
      why = isNo && said?.refused ? refusalOf({ code: said.refused.code, message: said.refused.words }).words : undefined;
    return {
      id: w.id,
      kind: w.kind === 'links' ? 'link' : w.kind === 'repeats' ? 'repeat' : 'payment',
      way: 'out',
      who: w.who === null ? null : { handle: w.who, was: null, lastPaid: null },
      amount: w.amount,
      note: w.note,
      ...(w.made?.body['supplier'] === true ? { supplier: true as const } : {}),
      at: w.sentAt,
      state: left
        ? w.kind === 'links'
          ? 'waits'
          : w.kind === 'repeats'
            ? 'runs'
            : 'arrived'
        : over || isNo
          ? 'never left'
          : absent && !w.heard
            ? 'not there'
            : 'unsure',
      final: over || (left && said.final),
      waits: null,
      // Until then the first try can still come in. What the door turned away can't.
      ends: w.never ? null : w.ends,
      // The service drops what it hasn't got a signature of, if they made it themselves. What they were asked for belongs to whoever asked.
      may: isNo ? ['again'] : absent && !over && !left && !w.heard ? (w.made && !w.payNow ? ['again', 'drop'] : ['again']) : [],
      ...(why ? { refused: why } : {}),
      proof: null,
      ...(w.every ? { every: w.every, each: [] } : {}),
    };
  };
  const items = live(whose, (get): Answer<readonly PayItem[]> => {
    const now = overview(get),
      lost = waiting(get),
      secrets = secretsOf(get),
      mine = get(freshOf),
      user = whose(get);
    return map(now, (o) => {
      const all = itemsOf(o, (l) => urlOf(secrets, l)),
        open = new Map(lost.map((w) => [w.id, w] as const)),
        // What they were asked for and have confirmed can't be answered a second time before the service has said that it hasn't got the first.
        listed = all.map((x) => {
          const asks = x.state === 'asked' || x.state === 'not paid',
            w = asks ? open.get(x.id) : undefined,
            is = w && !isPast(w, x) ? itemOfWaiting(get, w) : undefined;
          return !is
            ? x
            : is.state === 'not there'
              ? { ...is, may: [...is.may, ...x.may.filter((k) => k !== 'yes' && k !== 'finish')] }
              : is;
        }),
        there = new Set(listed.map((x) => x.id)),
        turnedDown = new Set(lost.flatMap((w) => (itemOfWaiting(get, w).refused ? [w.id] : []))),
        // What was said right after the press isn't so any more once it was turned down.
        fresh = new Map([...(mine.user === user ? mine.items : [])].filter(([at]) => !turnedDown.has(at))),
        gone = lost.filter((w) => !there.has(w.id) && !fresh.has(w.id)).map((w) => itemOfWaiting(get, w)),
        more = [...fresh.values()].filter((x) => !there.has(x.id)),
        // Whoever pressed for a link reads what became of it, also when it went back a moment before it was theirs and so stands in no list of theirs.
        code = valueOf(get(pressed)),
        its = code?.user === user ? get(opened(linkKey(user, code.is))).data?.link : undefined;
      if (its && !there.has(its.id)) more.push(...[ofLink(its, null)].flatMap((x) => x ?? []));
      return more.length || gone.length ? [...gone, ...more, ...listed].sort((a, b) => b.at - a.at) : listed;
    });
  });
  /** What was pressed in this page and isn't over. Its own review shows that one. */
  const pressing = new Set<string>();
  /**
   * What was pressed in a page that went before it was signed. A signature is kept before it goes out, so one that is pressed, has none here and is in no
   * open tab any more was never sent. The browser says which tabs still are at it: it gives a tab's locks back when that tab goes.
   */
  let cut: ReadonlySet<string> = new Set();
  const cutTold = new Set<() => void>();
  const cutOff: Store<ReadonlySet<string>> = { read: () => cut, watch: (tell) => (cutTold.add(tell), () => void cutTold.delete(tell)) };
  const lockOf = (id: string): string => `intafaced.pay.${id}`;
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const isNowhere = (id: string): boolean =>
    !pressing.has(id) && !waitingFor(id) && !!valueOf(deps.made.read())?.some((x) => x.id === id && x.pressed !== undefined);
  async function lookForCut(): Promise<void> {
    if (!locks || userId.read() === null) return;
    lookInBrowser();
    for (const { id } of someRead(deps.made.read())) {
      if (cut.has(id) || !isNowhere(id)) continue;
      const isFree = await locks.request(lockOf(id), { ifAvailable: true }, (lock) => {
        lookInBrowser();
        return lock !== null && isNowhere(id);
      });
      if (!isFree) continue;
      cut = new Set([...cut, id]);
      for (const tell of cutTold) tell();
    }
    const now = overview((one) => one.read());
    if (has(now)) await dropReplaced(now.value);
  }
  /**
   * They paid it another way since: the same person, the same amount and the same words, signed after this one was cut off. Nothing of the first can go any
   * more, so it says nothing that somebody still has to settle, and the service drops it.
   */
  const dropping = new Set<string>();
  async function dropReplaced(o: Overview): Promise<void> {
    const same = (x: PayItem): string => JSON.stringify([x.who?.handle.toLowerCase(), str(dec(x.amount)!), x.note ?? '']),
      went = itemsOf(o, () => null).filter((x) => x.way === 'out' && x.kind === 'payment' && ['on its way', 'arrived'].includes(x.state));
    for (const x of unsignedOf(o, Date.now())) {
      if (x.kind !== 'payment' || !cut.has(x.id) || !isNowhere(x.id) || dropping.has(x.id)) continue;
      if (!went.some((y) => y.id !== x.id && y.at > x.at && same(y) === same(x))) continue;
      dropping.add(x.id);
      const r = await post(outcomeSchema, `/v1/reviews/${x.id}/leave`);
      dropping.delete(x.id);
      if (r.ok) again();
    }
  }
  /**
   * What was made elsewhere and isn't signed as far as the service knows. Nobody here can say whether it was confirmed there, so it may still come in.
   * One that a tab of this browser is about to send counts as such too.
   */
  const loose = (o: Overview, isElse: (id: string) => boolean = () => true): PayItem[] => {
    const goes = (x: MadeHere): boolean =>
        x.pressed !== undefined && !cut.has(x.id) && Date.now() - x.pressed < JUST_NOW_MS && isElse(x.id),
      made = (valueOf(deps.made.read()) ?? []).filter((x) => !goes(x)),
      here = new Set([...made, ...(valueOf(deps.waits.read()) ?? [])].map((x) => x.id));
    return unsignedOf(o, Date.now()).filter((x) => !here.has(x.id));
  };
  const elsewhere = live(whose, (get): Answer<readonly PayItem[]> => {
    const pressed = valueOf(get(deps.made)) ?? [],
      sent = new Set((valueOf(get(deps.waits)) ?? []).map((x) => x.id)),
      off = get(cutOff);
    // Not after a sign-out or on another device: only what this browser wrote down says that nobody signed it.
    const isCut = (id: string): boolean =>
      off.has(id) && !pressing.has(id) && !sent.has(id) && pressed.some((x) => x.id === id && x.pressed !== undefined);
    return map(overview(get), (o) => [
      ...unsignedOf(o, Date.now()).flatMap((x): PayItem[] =>
        isCut(x.id) ? [{ ...x, cut: true, ends: null, may: x.kind === 'payment' ? ['finish', 'drop'] : ['drop'] }] : [],
      ),
      ...loose(o, (id) => !pressing.has(id)),
    ]);
  });
  /**
   * What is still open towards the same person, and the same amount that has just reached them: so that nobody pays them twice because an answer got lost,
   * here or on another device, or because they asked twice for the same money.
   */
  const openTo = (
    who: Payee | null,
    { id: but, amount }: { id: string; amount: Dec },
    now: Overview | null,
  ): { open: readonly PayItem[]; runs: readonly PayItem[] } => {
    if (!who) return { open: [], runs: [] };
    lookInBrowser();
    const same = (x: PayItem): boolean => x.id !== but && x.who?.handle.toLowerCase() === who.handle.toLowerCase(),
      all = valueOf(items.read()) ?? [],
      listed = now ? itemsOf(now, () => null) : [],
      // What this page knows comes first: it has what the service hasn't got.
      both = [
        ...all,
        ...listed.filter((x) => !all.some((y) => y.id === x.id)),
        ...(now ? loose(now) : (valueOf(elsewhere.read()) ?? []).filter((x) => !x.cut)),
      ];
    const equal = (x: PayItem): boolean => dec(x.amount) === dec(amount),
      justNow = (x: PayItem): boolean => x.state === 'arrived' && equal(x) && (!x.final || Date.now() - x.at < JUST_NOW_MS),
      // One time of a repeat is a payment like any other while it goes out, and for a moment after it.
      goesNow = ({ at, state }: { at: number; state: PayState }): boolean =>
        state === 'on its way' || state === 'unsure' || (state === 'arrived' && Date.now() - at < JUST_NOW_MS),
      theirs = both.filter((x) => same(x) && x.way === (x.kind === 'ask' ? 'in' : 'out')),
      isOpen = (x: PayItem): boolean => ['on its way', 'unsure', 'not there'].includes(x.state) || justNow(x),
      // A time that a freeze kept back and that was paid late stands in the list by itself too. Named there, it isn't named again as its repeat.
      named = new Set(theirs.filter(isOpen).map((x) => x.id)),
      going = new Map<string, PayItem>(),
      runs: PayItem[] = [];
    for (const x of theirs) {
      if (x.kind !== 'repeat' || isOpen(x) || !equal(x)) continue;
      const each = x.each?.filter((e) => !named.has(e.id));
      // Also of one that was stopped since, or is over: what went by it a moment ago went.
      if (each?.some(goesNow)) going.set(x.id, { ...x, each });
      else if (x.state === 'runs') runs.push(x);
    }
    return { open: theirs.flatMap((x) => going.get(x.id) ?? (isOpen(x) ? [x] : [])), runs };
  };
  const undoable = live(whose, (get): Answer<readonly string[]> => map(overview(get), undoableOf));
  const people = live(whose, (get): Answer<readonly Payee[]> => map(overview(get), (o) => peopleOf(itemsOf(o, () => null))));

  // ---- what there is to pay with
  /**
   * What is there and isn't signed away yet, as the service says it of one block: two answers of two moments would take a payment off twice, or not at all.
   * What was confirmed here and stands in no answer yet may be on its way, so it is taken off as well. What a later answer of the savings says has come in
   * since is there: it has left them already.
   */
  const free = (get: Get): Dec | null => {
    const o = overview(get);
    return has(o) && get(deps.address) !== null ? freeOf(o.value, get, savedNow(get)) : null;
  };
  const savedNow = (get: Get): SavingsOverview | null => {
    const user = get(userId);
    // Savings fill the wallet we made, and no other one.
    return user !== null && fromNow(get) === null && deps.saves && get(deps.saves) ? get(savings.reading(user)).data : null;
  };
  const stateOfSavings = (get: Get): Pick<PayNow, 'savings' | 'refills'> => {
    if (get(userId) === null || fromNow(get) !== null || !deps.saves || !get(deps.saves)) return {};
    const one = savedNow(get);
    if (!one) return { savings: 'reading' };
    if (one.state !== 'on' && one.state !== 'starting') return {};
    // Frozen, or while nobody can say whether they are, nothing moves by itself.
    return { savings: 'on', ...(one.plan && one.held === null ? { refills: { to: one.plan.keep, least: one.offers.leastMove } } : {}) };
  };
  /** An older service answers about the wallet we made, whatever it was asked. */
  const isAbout = (o: Overview, from: string | null): boolean => from === null || o.wallet?.address.toLowerCase() === from;
  const freeOf = (o: Overview, get: Get, saved: SavingsOverview | null): Dec | null => {
    const said = dec(o.free ?? null),
      from = fromNow(get);
    if (said === null || !isAbout(o, from)) return null;
    const there = sumOf([said, dec(savings.cameSince(saved, o))!]);
    const signed = new Set(itemsOf(o, () => null).flatMap((x) => (x.setAside || signedIn(x) ? [x.id] : []))),
      out = waiting(get).filter(
        (w) => (w.from ?? null) === from && !signed.has(w.id) && !['not there', 'never left'].includes(itemOfWaiting(get, w).state),
      ),
      left = out.reduce((sum, w) => sub(sum, dec(w.amount) ?? ZERO), there);
    return str(left < ZERO ? ZERO : left);
  };
  const keepsOf = (o: Overview): Pick<PayNow, 'stopped' | 'today' | 'keeps'> => {
    const { day } = o;
    if (day?.off) return { stopped: true, keeps: { left: '0', words: STOPPED } };
    if (!day?.limited || day.left === null) return {};
    const unsent = unsentIn(itemsOf(o, () => null));
    const today = {
      left: day.left,
      ...(day.limit ? { limit: day.limit } : {}),
      ...(day.everybodys ? { everybodys: true as const } : {}),
      ...freesOf(day.frees),
      ...raiseOf(day.raise),
      ...(unsent ? { unsent } : {}),
    };
    return { today, keeps: { left: day.left, words: limitSays(today) } };
  };
  /** The wallet they brought, and why it can't pay, or that it has to be connected first. */
  const named = (o: Overview, get: Get): Pick<PayNow, 'brought' | 'shut' | 'cant' | 'connects'> => {
    const brought = nameNow(get),
      shut = shutNow(get);
    if (shut) return { brought: shut.name, shut: true, cant: cutWords(shut.name, shut.asks) };
    if (brought === null) return {};
    const why = isAbout(o, fromNow(get)) ? o.wallet?.cant : 'other';
    if (why === 'not_connected' && deps.connect) return { brought, connects: true };
    return { brought, ...(why ? { cant: cantOf(brought, why) } : {}) };
  };
  /** What the wallet we made has, while another one is open that pays instead. */
  const oursNow = (get: Get): Pick<PayNow, 'ours'> => {
    const user = get(userId),
      said = user === null || (nameNow(get) === null && !shutNow(get)) ? null : dec(get(reading(user, null)).data?.free ?? null);
    return said === null ? {} : { ours: str(said) };
  };
  /** The wallet we made pays. What fills that one, and what only that one can do, helps no other. */
  const isOurs = (get: Get): boolean => nameNow(get) === null && !shutNow(get);
  const now = live(whoseWallet, (get): Answer<PayNow> =>
    map(overview(get), ({ standing: s, held, day, ...o }) => ({
      ...keepsOf({ standing: s, held, day, ...o }),
      most: withSavings(get),
      ...(isOurs(get) ? asSaved(joins(get)) : {}),
      ...(s.fromSavings && isOurs(get) ? { beside: true as const } : {}),
      ...(isOurs(get) ? stateOfSavings(get) : {}),
      ...((dec(held) ?? ZERO) > ZERO ? { promised: held } : {}),
      chainId: s.chainId,
      ...named({ standing: s, held, day, ...o }, get),
      ...oursNow(get),
      // A wallet that somebody brought pays an address by itself (`moves/sending`).
      ...(s.addresses && isOurs(get) && !deps.asksThem() ? { addresses: true as const } : {}),
      ...(!get(deps.runs) || (s.service !== 'off' && !s.seesNetwork) ? { away: true as const } : {}),
      ...(get(deps.runs) && s.stopped ? { halted: true as const } : {}),
      off: !get(deps.runs)
        ? AWAY
        : s.service === 'off'
          ? 'Payments between people are stopped right now. Asking still works.'
          : s.seesNetwork
            ? s.stopped
              ? 'Payments are paused for everybody right now. You can still ask for money, and send to an address.'
              : null
            : 'The network can’t be read right now, so nothing can be paid. Asking still works.',
      // A link is put in and taken back by the wallet we made.
      links: s.links && isOurs(get),
    })),
  );
  /** What the wallet itself has for a payment, and what can join it from the savings this second. */
  const unread = (one: Answer<unknown> | null): boolean => one !== null && !has(one) && one.missing === 'unread',
    savings = asksSavings(deps),
    /** Null: they have some, and nobody can say how much of it can come. Whoever has none doesn't hear that it can't be read. */
    joins = (get: Get): Dec | null => {
      const user = get(userId);
      if (user === null || fromNow(get) !== null || !deps.saves) return '0';
      // Their service isn't among those that run now. Whoever may have some hears that nobody can say how much, and never that it is nothing.
      if (!get(deps.saves)) return unread(inSavings(get)) ? null : '0';
      const [said, mine] = [get(savings.reading(user)), free(get)];
      // Before the first answer nothing of them is counted, and nobody is told yet that they can't be read.
      if ((!said.data && !said.failure) || mine === null) return '0';
      const o = overview(get);
      return (
        savings.canCome(
          { ...said, at: savings.heardAt(user, said) },
          mine,
          said.data && has(o) ? savings.spare(said.data, o.value) : undefined,
        ) ?? (inSavings(get) === null ? '0' : null)
      );
    };
  /** What has to come out of their savings before so much can go. Null: nothing, or they haven't got it. */
  const comesFirst = (amount: Dec | null): Dec | null => {
    const [mine, all, n] = [inWallet.read(), freeNow.read(), amount === null ? null : dec(amount)];
    if (mine === null || all === null || n === null || compare(n, dec(all)!) > 0 || compare(n, dec(mine)!) <= 0) return null;
    return str(sub(n, dec(mine)!));
  };
  /** What was kept in the wallet for this very one lacks nothing. */
  const isAside = (d: PayDraft): boolean => d.do === 'answer' && !!find(d.item)?.setAside,
    lacks = (d: PayDraft): Dec | null => (isAside(d) ? null : comesFirst(totalOf(d)));
  /**
   * Both asked anew, for the review of a payment that savings help with: what there is, and what it takes out of savings and leaves in each, by the
   * calculation the service moves it by. Null: one of them doesn't answer, so nobody could say what the yes would do.
   * It is asked with the number this payment is signed with. What the service keeps under that one is its own, also after a lost answer or a new page.
   */
  const withSavingsNow = async (
    amount: Dec,
    list: Promise<ApiResult<Overview>>,
  ): Promise<((pays: string | undefined) => Pick<PayReviewed, 'have' | 'saved'> & { readonly isWaitedFor?: boolean }) | null> => {
    const [there, wallet] = await Promise.all([savings.ask(), list]),
      free = wallet.ok ? freeOf(wallet.data, (one) => one.read(), there.ok ? there.data : null) : null;
    if (!there.ok || !there.data.savings || there.data.spokenFor === null || free === null) return null;
    const { savings: s, plan } = there.data,
      leaving = savings.comingOut(there.data),
      notHere = savings.notHere(there.data);
    if (notHere === null || !wallet.ok) return null;
    // What the wallet has more than the savings know of came from what was on its way first.
    const joined = savings.canCome({ data: there.data, failure: null, at: Date.now() }, free, notHere),
      came = sub(dec(wallet.data.free ?? null) ?? ZERO, dec(there.data.free) ?? ZERO);
    if (joined === null) return null;
    const can = compare(dec(joined)!, dec(s.canLeaveNow)!) > 0 ? s.canLeaveNow : joined;
    const [need, mine, more, all, worth, keep, spoken] = [
        amount,
        free,
        can,
        s.canLeaveNow,
        s.worth,
        plan?.keep ?? '0',
        there.data.spokenFor,
      ].map((x) => dec(x)!) as [Scaled, Scaled, Scaled, Scaled, Scaled, Scaled, Scaled],
      over = (a: Scaled, b: Scaled): Scaled => (a > b ? sub(a, b) : ZERO),
      coming = over(notHere, over(came, ZERO));
    /** `others`: what other payments still need. It is taken from what is coming, and from the wallet only where that isn't enough. */
    const split = (others: Scaled) => {
      const spare = over(coming, others),
        has = over(mine, over(others, coming)),
        after = payWithSavings({
          need,
          wallet: has,
          keep,
          can: more,
          worth: sub(sub(worth, sub(all, more)), sub(leaving, spare)),
          coming: spare,
        });
      // What stands as "in your wallet" is the wallet's own, unless savings pay a part.
      return after && { after, before: after.out === ZERO ? has : sumOf([has, more, spare]) };
    };
    // Whoever was told longest ago that their money is there, and still hasn't paid, gives way when there is too little for both. Who still waits for what
    // comes out for them doesn't, also with what they take from the wallet, and the service says no to whoever wants it. It doesn't say who of them waits,
    // so while anything comes out nobody gives way here: rather a no for a moment than a yes that isn't kept.
    const isLeaving = there.data.moves.some((m) => m.way === 'out' && m.state === 'sending'),
      { spokenBy } = there.data;
    return (pays) => {
      const own = dec(spokenBy?.find((one) => one.pays === pays)?.need ?? null) ?? ZERO,
        one = split(over(spoken, own)) ?? (isLeaving ? null : split(ZERO));
      if (one === null) return { have: null, isWaitedFor: isLeaving && split(ZERO) !== null };
      const { after, before } = one;
      return {
        have: { before: str(before), after: str(sub(before, need)) },
        ...(after.out === ZERO ? {} : { saved: { out: str(after.out), cash: str(after.wallet), earning: str(after.earning) } }),
      };
    };
  };
  const asSaved = (saved: Dec | null): { saved?: Dec | null } => (saved !== null && dec(saved) === ZERO ? {} : { saved });
  const withSavings = (get: Get): Dec | null => {
    const [has, more] = [free(get), joins(get)];
    return has === null || more === null ? has : str(sumOf([dec(has)!, dec(more)!]));
  };
  const freeNow = derive(withSavings),
    inWallet = derive(free);

  const totalOf = (d: PayDraft): Dec | null => (d.do === 'answer' ? (find(d.item)?.amount ?? null) : d.amount);
  const find = (id: string): PayItem | null => {
    for (const x of [...(valueOf(items.read()) ?? []), ...(valueOf(elsewhere.read()) ?? [])]) {
      if (x.id === id) return x;
      const part = x.parts?.find((p) => p.id === id);
      if (part) return part;
    }
    return null;
  };
  /** Signed for later days, or kept in our contract until somebody takes it. */
  const isOnlyOurs = (d: PayDraft): d is Extract<PayDraft, { do: 'repeat' | 'link' }> => d.do === 'repeat' || d.do === 'link';
  function look(d: PayDraft): readonly PayProblem[] {
    const all: PayProblem[] = [],
      here = valueOf(now.read()),
      amount = totalOf(d),
      n = amount === null ? null : dec(amount),
      most = freeNow.read();
    // Before any amount, and alone: no other one goes either.
    if (here?.stopped) return [{ field: 'account', words: STOPPED, weight: 'stops' }];
    if (here?.off) all.push({ field: 'account', words: here.off, weight: 'stops' });
    else if (here?.cant) all.push({ field: 'account', words: here.cant, weight: 'stops' });
    else if (here?.brought && isOnlyOurs(d)) all.push({ field: 'account', words: onlyOurs(d.do), weight: 'stops' });
    // Before what is missing: more dollars don't help against a limit.
    if (n !== null && here?.today && compare(n, dec(here.today.left)!) > 0)
      all.push({ field: 'amount', words: limitSays(here.today) + raiseSays(here.today.raise, amount), weight: 'stops' });
    else if (n !== null && most !== null && compare(n, dec(most)!) > 0)
      all.push({
        field: 'amount',
        words:
          most === '0'
            ? `There are no dollars in ${here?.brought ?? 'your wallet'}.`
            : inWallet.read() === most
              ? `${here?.brought ?? 'Your wallet'} has ${dollars(most)}.`
              : `You can pay with ${dollars(most)} now, your savings included.`,
        weight: 'stops',
      });
    return all;
  }

  // ---- the review
  const sealed = new WeakMap<PayReviewed, Sealed>();
  type Made = {
    kind: Kind;
    at: string;
    id: string;
    toSign: ToSign[];
    amount: Dec;
    to: Payee | null;
    once?: string | undefined;
    note: string | null;
    ends: number;
    times?: number[];
    repeat?: Repeat;
    /** What of the answer isn't in the words themselves, held against them. */
    wrong: (at: { from: string; chainId: number; token: string }) => string | null | Promise<string | null>;
    made?: { path: string; body: Readonly<Record<string, unknown>> };
  };
  const made = {
    payment: ({ payment: p, paidTo, toSign }: ZodInfer<typeof paymentToSignSchema>): Made => ({
      kind: 'payments',
      at: p.id,
      id: p.id,
      toSign,
      amount: p.amount,
      to: paidBy(p),
      ...onceOf(p.to),
      note: p.note || p.bill?.title || null,
      ends: Date.parse(p.payBefore),
      wrong: (at) => {
        // One time of a repeat that a freeze kept back: its day has come, so it can be taken at once like any other.
        const from = p.startsAt && Date.parse(p.startsAt) <= Date.now() ? Date.parse(p.startsAt) : null;
        return wrongWith(toSign, { ...at, amount: p.amount, times: 1, to: paidTo, when: [{ from, until: Date.parse(p.payBefore) }] });
      },
    }),
    repeat: ({ repeat: r, paidTo, toSign }: ZodInfer<typeof repeatToSignSchema>): Made => ({
      kind: 'repeats',
      at: r.id,
      id: r.id,
      toSign,
      amount: r.amount,
      to: payee(r.to),
      note: r.note || null,
      ends: signsUntil(r),
      times: r.payments.map((p) => Date.parse(p.startsAt)),
      repeat: r,
      wrong: (at) =>
        wrongWith(toSign, {
          ...at,
          amount: r.amount,
          times: r.times,
          to: paidTo,
          when: r.payments.map((p) => ({ from: Date.parse(p.startsAt), until: Date.parse(p.payment.payBefore) })),
        }),
    }),
    link: ({ link: l, toSign }: ZodInfer<typeof linkToSignSchema>, days: number): Made => ({
      kind: 'links',
      at: l.code,
      id: l.id,
      toSign,
      amount: l.amount,
      to: null,
      note: l.note || null,
      ends: Date.parse(l.openUntil),
      wrong: async (at) => {
        const secret = valueOf(deps.secrets.read())?.[l.id];
        if (!secret) return 'The secret of this link isn’t in this browser. Open the form again. Nothing was signed.';
        const no = await wrongWithLink(toSign, {
          ...at,
          amount: l.amount,
          key: await addressOfSecret(secret),
          openUntil: Date.parse(l.openUntil),
          days,
        });
        if (no === null) tellLinksAt(await linksAt(at.token));
        return no;
      },
    }),
  };
  const mapped = <T, R>(r: ApiResult<T>, f: (x: T) => R): ApiResult<R> => (r.ok ? { ok: true, data: f(r.data) } : r);
  /** One form is one payment, however often it is reviewed. */
  const idFor = (user: string, d: Exclude<PayDraft, { do: 'answer' }>): string =>
    // Personal Pay scopes each supplied id to its creator. Opening a proposal on a second device reviews the same payment.
    d.do === 'pay' && d.assistantJob
      ? d.assistantJob
      : idOf(
          user,
          d.opened,
          d.do,
          d.amount,
          d.note ?? '',
          ...(d.do === 'link' ? [d.days] : [d.to.handle.toLowerCase()]),
          ...(d.do === 'repeat' ? [d.every, d.times] : []),
          ...(d.do === 'pay' && d.supplier ? ['supplier'] : []),
        );
  /** Makes it. Nothing leaves for it before it is signed. */
  async function make(user: string, d: PayDraft, saw: string | undefined): Promise<ApiResult<Made>> {
    const first = lacks(d) === null ? {} : { savingsFirst: true };
    if (d.do === 'answer')
      return mapped(
        await post(paymentToSignSchema, `/v1/payments/${d.item}/words`, { ...(saw ? { sawChange: saw } : {}), ...first, ...fromHere() }),
        made.payment,
      );
    const id = idFor(user, d),
      base = { id, amount: d.amount, note: d.note ?? '', ...first };
    if (d.do === 'link') {
      const kept = valueOf(deps.secrets.read())?.[id];
      const key = kept ? { secret: kept, address: await addressOfSecret(kept) } : await makeSecret();
      if (userId.read() !== user) return { ok: false, reason: 'aborted', message: OTHER.words, code: OTHER.refused };
      // Kept before anything is signed: a page that closes in between still has the link.
      if (!kept) deps.secrets.set({ ...valueOf(deps.secrets.read()), [id]: key.secret });
      return makeAt('/v1/links', { ...base, claimKey: key.address, openForDays: d.days });
    }
    const to = { ...base, to: d.to.handle, ...(saw ? { sawChange: saw } : {}) };
    return d.do === 'pay'
      ? makeAt('/v1/sends', { ...to, ...(d.supplier ? { supplier: true } : {}), ...fromHere() })
      : makeAt('/v1/repeats', { ...to, every: d.every, times: d.times });
  }
  /** The same call again gives the same answer. */
  async function makeAt(path: string, body: Readonly<Record<string, unknown>>): Promise<ApiResult<Made>> {
    const is = <T>(schema: ZodType<T>, of: (x: T) => Made) =>
      sure(() => post(schema, path, body)).then((x) => mapped(x, (y) => ({ ...of(y), made: { path, body } })));
    return path === '/v1/links'
      ? is(linkToSignSchema, (x) => made.link(x, Number(body['openForDays'])))
      : path === '/v1/repeats'
        ? is(repeatToSignSchema, made.repeat)
        : is(paymentToSignSchema, made.payment);
  }
  const keepMade = (one: MadeHere): void => {
    lookInBrowser();
    const all = (valueOf(deps.made.read()) ?? []).filter((x) => x.id !== one.id && x.ends > Date.now());
    deps.made.set([...all, one]);
  };
  /** By the id of what it would send: the reviews that stand in front of somebody, those that are being made, the holds, and those that are being dropped. */
  const shown = new Set<string>(),
    making = new Map<string, Promise<unknown>>(),
    holding = new Map<string, Promise<unknown>>(),
    leaving = new Map<string, Promise<unknown>>(),
    /** The holds that ask a wallet they brought. Its question can't be taken back, so going back makes the answer to it worthless. */
    asked = new Set<{ readonly id: string; readonly left: AbortController }>();
  const during = async <T>(all: Map<string, Promise<unknown>>, id: string, what: Promise<T>): Promise<T> => {
    all.set(id, what);
    try {
      return await what;
    } finally {
      if (all.get(id) === what) all.delete(id);
    }
  };
  async function review(d: PayDraft): Promise<PayReviewed | Refused> {
    const user = userId.read();
    if (user === null || d.do === 'answer') return reviewOf(d);
    const id = idFor(user, d);
    shown.add(id);
    // It was left a moment ago and is dropped just now. Made anew before that is over, it would go with the old one.
    await leaving.get(id);
    return during(making, id, reviewOf(d));
  }
  /**
   * They went back without confirming it. Nobody signed it, so the service drops it, and no other device of theirs takes it for one that may still go out.
   * What may have been signed stays: a hold that isn't over, one without an answer, and whatever was made elsewhere or asked for by somebody else. A hold
   * that still waits for the yes of a wallet they brought is over with this: a yes that comes later is thrown away.
   */
  function leave(d: PayDraft): void {
    const user = userId.read();
    if (user === null) return;
    const id = d.do === 'answer' ? d.item : idFor(user, d);
    for (const one of asked) if (one.id === id) one.left.abort();
    if (d.do === 'answer') return;
    if (!shown.delete(id)) return;
    const drops = async (): Promise<void> => {
      await making.get(id)?.catch(() => undefined);
      await holding.get(id)?.catch(() => undefined);
      if (shown.has(id) || userId.read() !== user) return;
      lookInBrowser();
      if (waitingFor(id)) return;
      const r = await post(outcomeSchema, `/v1/reviews/${id}/leave`);
      if (r.ok) again();
    };
    void during(
      leaving,
      id,
      drops().catch(() => undefined),
    );
  }
  async function reviewOf(d: PayDraft): Promise<PayReviewed | Refused> {
    const user = userId.read(),
      address = deps.address.read(),
      stands = valueOf(standing.read());
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (address === null) return shutNow((one) => one.read()) ? isOther() : no('next.no_wallet', 'Open your wallet first.');
    if (!stands) return no('next.pay_away', AWAY);
    const name = nameNow((one) => one.read()),
      from = name === null ? null : address;
    if (name !== null && isOnlyOurs(d)) return no('next.only_ours', `${onlyOurs(d.do)} Nothing was sent.`);
    /** Another person, or another wallet of theirs, since they pressed. */
    const moved = (): Refused | null => (userId.read() !== user ? OTHER : deps.address.read() !== address ? isOther() : null);
    let to = 'to' in d ? d.to : null;
    // What stood in front of them when they pressed.
    const asked = d.do === 'answer' ? find(d.item) : null;
    if (d.do === 'answer' && !asked) return no('next.gone', 'This isn’t here any more.');
    // Another device may have paid the same person a moment ago, so the list is read anew.
    const takes = totalOf(d),
      aside = isAside(d),
      helps = lacks(d) !== null,
      readNow = () => call(overviewSchema, 'GET', pathOf(from));
    let reads = d.do === 'link' && !helps ? null : readNow();
    const split = helps && takes !== null && reads ? withSavingsNow(takes, reads) : null;
    const lists = d.do === 'link' ? null : listsFor(reads, [to, asked?.who].flatMap(namesOf), asked?.kind === 'ask', stands, address);
    let one = await make(user, d, to?.saw);
    // The first time it signs twice: that this wallet is theirs, and then the payment.
    if (!one.ok && one.code === 'personal_pay.not_your_wallet' && from !== null && name !== null && deps.connect && !moved()) {
      const stands = await deps.connect(from);
      const other = moved();
      if (other) return other;
      if (!stands.ok) return no('next.not_connected', `${stands.detail ?? `${name} wasn’t connected.`} Nothing was sent.`);
      again();
      reads = readNow();
      one = await make(user, d, to?.saw);
    }
    // The same form was made for another wallet before. Confirmed there, it is that payment and never a second one.
    if (!one.ok && one.code === 'personal_pay.id_used' && d.do === 'pay') {
      const id = idFor(user, d),
        was = await readOne('payments', id);
      if (userId.read() !== user) return OTHER;
      if ((was.ok && was.data) || waitingFor(id)) {
        if (was.ok) note(user, was.data);
        again();
        return no('next.signed_before', onceFrom);
      }
      // Nobody signed it: the service drops it, unless a signature has come in since, and then it is made for the wallet that is open.
      if (was.ok && (await post(outcomeSchema, `/v1/reviews/${id}/leave`)).ok && !moved()) one = await make(user, d, to?.saw);
    }
    // The name is another one than when they last paid it. Who has it now is said here, and agreed to by name before anything is signed.
    if (!one.ok && one.code === NAME_CHANGED) {
      const is = d.do === 'answer' ? await asker(d.item) : to && (await lookUp(to.handle));
      if (is && !('refused' in is) && is.saw) {
        if (to) to = is;
        one = await make(user, to ? ({ ...d, to } as PayDraft) : d, is.saw);
      }
    }
    const since = moved();
    if (since) return since;
    if (!one.ok) return refusalOf(one);
    const m = one.data,
      list = await reads,
      later = moved();
    if (later) return later;
    if (d.do !== 'answer') keepMade({ id: m.id, ends: m.ends });
    const wrong =
      (await m.wrong({ from: address, chainId: stands.chainId, token: stands.token })) ??
      (asked
        ? wrongAnswer(
            { amount: m.amount, to: whom({ who: m.to, once: m.once }), ends: m.ends },
            { amount: asked.amount, to: whom(asked), ends: asked.ends, asked: asked.kind === 'ask' || !!asked.heldBack },
          )
        : d.do === 'pay'
          ? wrongEnd(m.ends)
          : d.do === 'repeat' && m.repeat
            ? wrongRepeat(m.repeat, d)
            : null);
    if (userId.read() !== user) return OTHER;
    if (wrong) {
      // What it was held against may be a moment old.
      again();
      return no('next.pay_differs', wrong);
    }
    // What was asked for stands in the ask. What was typed here has to come back as it was typed.
    if (d.do !== 'answer' && compare(dec(m.amount)!, dec(d.amount)!) !== 0)
      return no('next.pay_differs', 'The amount doesn’t match what you entered. Nothing was signed.');
    // The same for the name. A new one is agreed to above, and then `to` has it.
    if (to && m.to?.handle.toLowerCase() !== to.handle.toLowerCase())
      return no('next.pay_differs', 'The name doesn’t match the one you chose. Nothing was signed.');
    const shared = split && ((await split)?.(numberOf(m.toSign)) ?? null);
    if (userId.read() !== user) return OTHER;
    if (split && !shared)
      return no('next.savings_unread', 'Your savings can’t be read right now. Nothing was sent. Try again in a moment.');
    if (shared && !shared.have) {
      again();
      return no(
        'next.pay_short',
        shared.isWaitedFor
          ? 'Another payment of yours is waiting for its money from your savings, and there isn’t enough for both. Nothing was sent. Pay less, or try again once that one has gone.'
          : 'There is less to pay with than a moment ago. Nothing was sent. Look at the amount again.',
      );
    }
    const who: Payee | null = to ? { ...to, ...(m.to ? { handle: m.to.handle } : {}) } : m.to,
      // One that was connected a moment ago stands in no reading yet.
      free = from === null ? inWallet.read() : list?.ok ? freeOf(list.data, (x) => x.read(), null) : null,
      most = free !== null && aside ? str(sumOf([dec(free)!, dec(m.amount)!])) : free,
      total = m.times ? str(dec(m.amount)! * BigInt(m.times.length)) : undefined,
      after = most === null ? null : sub(dec(most)!, dec(m.amount)!);
    const { o, sent } = (m.kind === 'links' ? null : await lists) ?? { o: null, sent: [] };
    if (userId.read() !== user) return OTHER;
    const opens = openTo(who, m, list?.ok ? list.data : null);
    const result = {
      id: m.id,
      draft: d,
      to: who,
      ...(who === null && m.once ? { once: m.once } : {}),
      amount: m.amount,
      ...(name === null ? {} : { from: name }),
      note: m.note,
      fee: '0',
      have: most === null || after === null || after < ZERO ? null : { before: most, after: str(after) },
      ...shared,
      must: mustOf(who),
      ...opens,
      ...(m.kind === 'links' ? {} : walletSays(m, who, asked, { o, sent }, opens.open)),
      ...(m.times && total ? { times: m.times, total } : {}),
      ends: m.ends,
      asks: deps.asksThem() ? m.toSign.length : 0,
      until: Date.now() + REVIEW_MS,
    } as PayReviewed;
    sealed.set(result, {
      user,
      address,
      kind: m.kind,
      at: m.at,
      toSign: m.toSign,
      made: m.made ?? null,
      heldAt: asked?.heldBack ? Date.now() : null,
      aside,
      signed: null,
      going: null,
    });
    return result;
  }
  /** What they are called, and what they were called the last time. Another person under the same name was never paid. */
  const namesOf = (who: Payee | null | undefined): readonly string[] =>
    !who || who.other ? [] : [who.handle, ...(who.was ? [who.was] : [])].map((one) => one.toLowerCase());
  /** The list of the service, and the network's own where somebody was paid before or asks for it. Without an answer in time nothing is said of it. */
  async function listsFor(
    reads: Promise<ApiResult<Overview>> | null,
    names: readonly string[],
    isAsked: boolean,
    on: { readonly chainId: number; readonly token: string },
    open: string,
  ): Promise<{ readonly o: Overview | null; readonly sent: readonly Sent[] }> {
    const list = await reads,
      o = list?.ok ? list.data : null;
    if (!deps.sent || !o || !(isAsked || paidBefore(o, names).size)) return { o, sent: [] };
    const late = new Promise<readonly Sent[]>((go) => setTimeout(() => go([]), LISTS_MS));
    return { o, sent: await Promise.race([deps.sent(on, open).catch(() => []), late]) };
  }
  /** What the payer should know of the wallet that the words really pay, and of what it has had from them already. */
  function walletSays(
    m: Made,
    who: Payee | null,
    asked: PayItem | null,
    { o, sent }: Awaited<ReturnType<typeof listsFor>>,
    said: readonly PayItem[],
  ): Pick<PayReviewed, 'otherWallet' | 'sentAlready'> {
    const to = m.toSign[0]?.typedData.message['to'],
      names = who ? namesOf(who) : m.once ? [m.once.toLowerCase()] : [];
    if (!to) return {};
    if (o) seeArrived(itemsOf(o, () => null));
    const rows = paidRows(),
      otherWallet = otherThanLast(to, names, { rows, sent, before: o ? paidBefore(o, names) : new Set() }),
      theirs = [to, ...rows.flatMap((x) => (x.came && names.includes(x.who) ? [x.to] : []))],
      others = o ? forElse(o, said) : new Set<string>(),
      bought = between.read(),
      sentAlready =
        asked?.kind === 'ask' ? sentSince(asked, theirs, sent, (tx) => others.has(tx) || typeof (bought[tx] ?? '') !== 'string') : null;
    return { ...(otherWallet ? { otherWallet } : {}), ...(sentAlready ? { sentAlready } : {}) };
  }
  const standing = live(whose, (get) => map(overview(get), (o) => o.standing));

  // ---- signing, and what comes of it
  async function signAll(
    all: readonly ToSign[],
    user: string,
    address: string,
    { from, left }: { from?: string | undefined; left?: AbortSignal | undefined } = {},
  ): Promise<Signed[] | Refused> {
    const done: Signed[] = [];
    /** Asked before each question and after each yes: one that comes when they have gone back, or opened another wallet, counts for nothing. */
    const since = (): Refused | null =>
      userId.read() !== user ? OTHER : left?.aborted ? LEFT : deps.address.read() !== address ? isOther(from) : null;
    for (const { id, typedData } of all) {
      const before = since();
      if (before) return before;
      const answer = await deps.sign(
        { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
        typedData.domain.chainId,
        undefined,
        left,
      );
      const after = answer.status === 'signed' || left?.aborted ? since() : null;
      if (after) return after;
      if (answer.status === 'signed') done.push({ id, signature: answer.signature });
      else if (answer.status === 'rejected') return no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.');
      else return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign it. Nothing was sent.');
    }
    return userId.read() === user ? done : OTHER;
  }
  const itemOf = {
    payments: (x: unknown): PayItem | null => ofPayment(x as Payment),
    repeats: (x: unknown): PayItem | null => ofRepeat(x as Repeat),
    links: (x: unknown): PayItem | null => ofLink(x as Link, urlOf(valueOf(deps.secrets.read()) ?? {}, x as Link)),
  };
  const SCHEMA: Record<Kind, ZodType<unknown>> = { payments: paymentSchema, repeats: repeatSchema, links: linkSchema };
  /** What this page itself is at, by the names below. */
  const mine = new Set<string>();
  /**
   * What only one tab of this browser may be at: this very payment, and one to this person. Whoever saw the one that is open and pays anyway wants two, so
   * for them it is the payment alone. Its own names, because looking for a press that was cut off takes the lock of a payment for a moment.
   */
  const underWay = (r: PayReviewed, user: string, agreed: readonly string[]): readonly string[] => [
    `intafaced.paying.${user}.${r.id}`,
    ...(r.to && !agreed.includes(PAY_ANYWAY) ? [`intafaced.paying.${user}.@${r.to.handle.toLowerCase()}`] : []),
  ];
  /** Held from before anything is marked or signed until it is over. The browser gives it to one tab alone, and takes it back from a tab that goes. */
  async function alone(names: readonly string[], r: PayReviewed, work: () => Promise<PayOutcome>): Promise<PayOutcome> {
    const [name, ...others] = names;
    if (!locks || name === undefined) return work();
    return await locks.request(name, { ifAvailable: true }, async (lock) => {
      if (lock === null) {
        // What the other tab is at stands in the list then, to be looked at.
        again();
        const what = r.to ? `A payment to @${r.to.handle}` : 'This',
          where = mine.has(name) ? '' : ' in another tab';
        return refuse(no('next.under_way', `${what} is already under way${where}. Check that one first. Nothing was sent from here.`));
      }
      mine.add(name);
      try {
        return await alone(others, r, work);
      } finally {
        mine.delete(name);
      }
    });
  }
  async function send(r: PayReviewed, agreed: readonly string[]): Promise<PayOutcome> {
    const s = sealed.get(r);
    if (!s) return { result: 'refused', code: 'next.review_unknown', words: 'Review it again. Nothing was sent.' };
    if (s.going) return s.going;
    // Held for as long as this tab is at it, so that no other one takes it for a press whose page has gone.
    const goes = async (): Promise<PayOutcome> =>
      locks ? await locks.request(lockOf(r.id), { ifAvailable: true }, () => go(r, s, agreed, left.signal)) : go(r, s, agreed, left.signal);
    const left = new AbortController();
    const mine = { id: r.id, left };
    if (r.from !== undefined) asked.add(mine);
    s.going = alone(underWay(r, s.user, agreed), r, goes).finally(() => {
      s.going = null;
      asked.delete(mine);
      // By now it is kept with its signature, or it was turned down. Of one that ends because the page does, the next page says it.
      if (pressing.delete(r.id) && userId.read() === s.user && !pageGoes()) keepMade({ id: r.id, ends: r.ends });
    });
    void during(holding, r.id, s.going).catch(() => undefined);
    return s.going;
  }
  async function go(r: PayReviewed, s: Sealed, agreed: readonly string[], left: AbortSignal): Promise<PayOutcome> {
    if (userId.read() !== s.user) return refuse(OTHER);
    // Confirmed before, and nobody has said yet what became of it: that one goes on, and nothing is signed a second time.
    const open = waitingFor(r.id);
    if (open && !(s.heldAt !== null && open.sentAt < s.heldAt)) return dropsOld(s, await resend(s.user, open));
    if (deps.address.read() !== s.address) return refuse(isOther());
    if (Date.now() >= r.until) return refuse(no('next.review_old', 'Review expired. Nothing was sent. Review it again.'));
    if (r.must.some((m) => !agreed.includes(m.id))) return refuse(no('next.not_agreed', 'Accept the change first. Nothing was sent.'));
    if (r.open.length && !agreed.includes(PAY_ANYWAY))
      return refuse(no('next.one_is_open', 'Another payment to them is still open. Check that one first. Nothing was sent.'));
    // Said before the look, so that of two tabs that are pressed together at least one sees the other.
    if (r.to) {
      pressing.add(r.id);
      keepMade({ id: r.id, ends: r.ends, pressed: Date.now() });
    }
    // The review is minutes old by now, and the same person can have been paid from another tab or device since. The service notes the press before it
    // answers, and until it has, the wallet is asked for nothing: what stands there without that note was only looked at.
    if (r.to || r.draft.do !== 'answer') {
      const now =
        r.draft.do === 'answer'
          ? await call(overviewSchema, 'GET', pathOf(r.from ? s.address : null))
          : await post(overviewSchema, `/v1/reviews/${r.id}/pressed`, r.from ? { from: s.address } : {});
      if (userId.read() !== s.user) return refuse(OTHER);
      if (!now.ok)
        return refuse(
          r.to
            ? no('next.pay_away', 'We couldn’t check whether they were just paid. Nothing was sent. Try again.')
            : no('next.pay_away', `${AWAY} Nothing was sent. Try it again.`),
        );
      if (r.to && openTo(r.to, r, now.data).open.some((x) => !r.open.some((y) => y.id === x.id))) {
        again();
        return refuse(
          no('next.one_is_open', `Another payment to @${r.to.handle} came up just now. Nothing was sent. Check that one first.`),
        );
      }
    }
    // The yes is given, so what the wallet lacks comes back from their savings now: what goes out at once, and not what a repeat takes later.
    if (!s.aside && comesFirst(r.amount) !== null) {
      // Of a repeat that is its first one: the others are signed after it, and go on a later day.
      const short = await savings.bring(r.id, r.amount, numberOf(s.toSign));
      if (userId.read() !== s.user) return refuse(OTHER);
      if (short) return refuse(short);
    }
    if (!s.signed) {
      const signed = await signAll(s.toSign, s.user, s.address, { from: r.from, left });
      if ('refused' in signed) return refuse(signed);
      s.signed = signed;
    }
    const [pays, name] = [s.toSign[0]?.typedData.message['to'], r.to?.handle ?? r.once];
    if (s.kind !== 'links' && pays && name) {
      deps.paidAt.look?.();
      const repeats = s.kind === 'repeats' ? { repeats: true as const } : {};
      deps.paidAt.set(withSigned(paidRows(), { id: r.id, who: name.toLowerCase(), to: pays.toLowerCase(), at: Date.now(), ...repeats }));
    }
    const outcome = await deliver(s.user, {
      kind: s.kind,
      id: r.id,
      at: s.at,
      who: r.to?.handle ?? null,
      amount: r.amount,
      note: r.note,
      sentAt: Date.now(),
      ends: r.ends,
      ...(r.draft.do === 'repeat' ? { every: r.draft.every } : {}),
      signatures: s.signed,
      ...(r.from ? { from: s.address } : {}),
      ...(s.heldAt === null ? {} : { payNow: true as const }),
      made: s.made && { ...s.made, words: wordsOf(s.toSign) },
    });
    return dropsOld(s, outcome);
  }
  const dropsOld = (s: Sealed, outcome: PayOutcome): PayOutcome => {
    if (outcome.result === 'refused' && UNSTANDS.has(outcome.code)) s.signed = null;
    return outcome;
  };
  const refuse = (x: Refused): PayOutcome => ({ result: 'refused', code: x.refused, words: x.words });
  const wordsOf = (all: readonly ToSign[]): string => keccak256Text(JSON.stringify(all));
  const waitingFor = (id: string): Waiting | undefined => valueOf(deps.waits.read())?.find((w) => w.id === id);
  /** They put it away meanwhile, here or in another tab. */
  const isLeft = (id: string): boolean => (lookInBrowser(), !waitingFor(id));
  const nobodyKnows = (w: Waiting): PayOutcome => ({
    result: 'unanswered',
    item: w.id,
    words: 'No response yet. It may be on its way, so don’t pay again.',
  });
  /** The service has it. Its id stays here until that is final. */
  const arrived = (user: string, w: Waiting, item: PayItem | null): PayOutcome => {
    if (userId.read() === user) {
      const { never: _, ...it } = w;
      if (item && isSettled(item)) drop(w.id);
      else keep({ ...it, heard: true, heardAt: Date.now() });
    }
    note(user, item);
    again();
    return { result: 'accepted', item: w.id };
  };
  /**
   * Sends it once. It is kept before it goes out, so that a page that closes in between still knows of it. `isSecond`: one before it has no answer, so only
   * the service itself can end it. What the door says is about this try alone.
   */
  async function deliver(user: string, w: Waiting, isSecond = false): Promise<PayOutcome> {
    if (userId.read() !== user) return refuse(OTHER);
    keep(w);
    const go = () =>
      post(SCHEMA[w.kind], `/v1/${w.kind}/${w.at}/sign`, { signatures: w.signatures, ...(w.payNow ? { payNow: true } : {}) });
    let answer = await go();
    // The service doesn't know of it any more: it is made once more with its own id, and goes only if that gives the very words that were signed.
    if (!answer.ok && answer.code === GONE && w.made) {
      // Unless they left it while this was on its way: then it never goes out.
      if (isLeft(w.id)) return refuse(PUT_AWAY);
      const same = await makeAt(w.made.path, w.made.body);
      if (userId.read() !== user) return refuse(OTHER);
      if (isLeft(w.id)) return refuse(PUT_AWAY);
      if (same.ok && same.data.at === w.at && wordsOf(same.data.toSign) === w.made.words) answer = await go();
    }
    if (answer.ok) return arrived(user, w, itemOf[w.kind](answer.data));
    if (!lost(answer) && (!isSecond || answer.code?.startsWith('personal_pay.'))) {
      const never = (answer.status ?? 0) >= 500;
      // What the door says never arrived stays with its signature, so that the next press is the same request.
      if (!never && userId.read() === user) drop(w.id);
      if (never && userId.read() === user) keep({ ...w, never: true });
      return refuse(never ? no('next.never_arrived', 'It never arrived, so nothing left. Try it again in a moment.') : refusalOf(answer));
    }
    // It isn't sent a second time. What became of it is asked by its id, here for a moment and then by its own page.
    for (const ms of WAITS_MS) {
      await wait(ms);
      if (userId.read() !== user) return refuse(OTHER);
      const now = await outcomeOf(w.id);
      if (now.ok && hasIt(now.data)) return found(user, w);
    }
    again();
    return nobodyKnows(w);
  }
  const found = async (user: string, w: Waiting): Promise<PayOutcome> => {
    const its = await readAny(w.kind, w.at);
    if (userId.read() !== user) return refuse(OTHER);
    const item = its.ok ? its.data : null,
      isIn: boolean = signedIn(item);
    // It had the signature and threw it away since: nothing of it goes.
    if (item?.heldBack && !isIn) {
      drop(w.id);
      note(user, item);
      again();
      return refuse(no('personal_pay.held_back', item.heldFor ? GONE_SINCE : FROZEN_SINCE));
    }
    return arrived(user, w, isIn ? item : null);
  };
  /** The same request as the first time. It goes out only once the service has said that it hasn't got the first one. */
  async function resend(user: string, w: Waiting): Promise<PayOutcome> {
    const now = await outcomeOf(w.id);
    if (userId.read() !== user) return refuse(OTHER);
    const isNo = !!w.heard && now.ok && !hasIt(now.data) && !!now.data.refused;
    if (!isNo && (w.heard || (now.ok && hasIt(now.data)))) return found(user, w);
    if (now.ok && now.data.final) {
      drop(w.id);
      again();
      return refuse(no('next.over', 'It expired before it went out. Nothing was sent.'));
    }
    if (isLeft(w.id)) return refuse(PUT_AWAY);
    if (!w.never && !isNo && (!now.ok || Date.now() < w.sentAt + SETTLES_MS)) return nobodyKnows(w);
    const { never: _, heard: __, heardAt: ___, ...same } = w;
    return deliver(user, { ...same, sentAt: Date.now() }, !w.never && !isNo);
  }
  const resending = new Map<string, Promise<PayOutcome>>();
  async function tryAgain(id: string): Promise<PayOutcome> {
    const user = userId.read(),
      w = user === null ? undefined : waitingFor(id);
    if (user === null || !w) return refuse(no('next.gone', 'This isn’t here any more.'));
    const key = `${user} ${id}`,
      going = resending.get(key) ?? resend(user, w).finally(() => resending.delete(key));
    resending.set(key, going);
    return going;
  }

  // ---- asking
  async function ask(d: AskDraft): Promise<PayOutcome> {
    const user = userId.read(),
      [first, ...others] = d.from;
    if (user === null || !first) return { result: 'refused', code: 'next.signed_out', words: 'Sign in first.' };
    const id = idOf(user, d.opened, 'ask', d.total, d.note ?? '', ...d.from.map((f) => [f.who.handle.toLowerCase(), f.amount])),
      shares = sumOf(d.from.map((f) => dec(f.amount)!));
    // Goes along for whoever is somebody else now than the one they knew: the form said so before the press.
    const saw = (who: Payee) => (who.other && who.saw ? { sawChange: who.saw } : {});
    const answer = others.length
      ? await sure(() =>
          post(billSchema, '/v1/bills', {
            id,
            title: d.note || 'Shared bill',
            total: d.total,
            includeMe: compare(shares, dec(d.total)!) < 0,
            shares: d.from.map((f) => ({ of: f.who.handle, amount: f.amount, ...saw(f.who) })),
            payWithinDays: ASK_DAYS,
          }),
        )
      : compare(shares, dec(d.total)!) === 0
        ? await sure(() =>
            post(paymentSchema, '/v1/asks', {
              id,
              of: first.who.handle,
              amount: first.amount,
              note: d.note ?? '',
              payWithinDays: ASK_DAYS,
              ...saw(first.who),
            }),
          )
        : // One friend and oneself: still a bill, so that both parts stand on it.
          await sure(() =>
            post(billSchema, '/v1/bills', {
              id,
              title: d.note || 'Shared bill',
              total: d.total,
              includeMe: true,
              shares: [{ of: first.who.handle, amount: first.amount, ...saw(first.who) }],
              payWithinDays: ASK_DAYS,
            }),
          );
    if (answer.ok) {
      note(user, 'shares' in answer.data ? ofBill(answer.data as Bill) : ofPayment(answer.data as Payment));
      again();
      return { result: 'accepted', item: answer.data.id };
    }
    if (lost(answer)) return { result: 'unanswered', item: id, words: 'No response yet. Press again: nobody is asked twice.' };
    const { refused, words } = refusalOf(answer);
    if (refused !== NAME_CHANGED) return { result: 'refused', code: refused, words };
    // The names in the list are older than the change.
    again();
    return { result: 'refused', code: refused, words: 'Nobody was asked yet. Check who has this name now, then press again.' };
  }

  // ---- what can be done about it later
  async function act(id: string, what: Exclude<PayAct, 'yes' | 'again' | 'finish'>): Promise<{ ok: true } | Refused> {
    // Another tab may be sending it again right now.
    if (what === 'drop') lookInBrowser();
    const user = userId.read(),
      x = find(id);
    if (user === null || !x) return no('next.gone', 'This isn’t here any more.');
    if (what === 'drop') {
      const sent = waitingFor(id);
      if (sent && !x.may.includes('drop')) return no('next.no_answer', 'No response yet. Check again in a moment.');
      const r = await post(outcomeSchema, `/v1/reviews/${id}/leave`);
      if (!r.ok) return refusalOf(r);
      if (userId.read() !== user) return OTHER;
      // Its signature got there a moment before this. So it goes, and its page says so.
      if (sent && r.data.what !== null && !(r.data.answer === 'not_paid' && r.data.final)) {
        again();
        return no('next.left_late', 'It was sent a moment ago, so it can’t be left any more.');
      }
      drop(id);
      keepMade({ id, ends: x.ends ?? Date.now() });
      again();
      return { ok: true };
    }
    const done = (r: ApiResult<unknown>, kind: Kind): { ok: true } | Refused => {
      again();
      if (!r.ok) return lost(r) ? no('next.no_answer', 'No response yet. Check again in a moment.') : refusalOf(r);
      // The list says it too, a moment later. A part of a bill stands in its bill.
      if (!x.parts && valueOf(items.read())?.some((one) => one.id === id)) note(user, itemOf[kind](r.data));
      return { ok: true };
    };
    if (what === 'no' || what === 'no for good')
      return done(await sure(() => post(paymentSchema, `/v1/payments/${id}/decline`, { forGood: what === 'no for good' })), 'payments');
    // Asked again after a lost answer it is the same ask: our service raises one payment in its own place, and never sends another.
    if (what === 'hurry') return done(await sure(() => post(paymentSchema, `/v1/payments/${id}/hurry`)), 'payments');
    if (what === 'remind') return done(await post(paymentSchema, `/v1/payments/${id}/remind`), 'payments');
    if (what === 'take back' && x.kind !== 'link')
      return done(await sure(() => post(paymentSchema, `/v1/payments/${id}/withdraw`)), 'payments');
    const kind: Kind = x.kind === 'link' ? 'links' : x.kind === 'repeat' ? 'repeats' : 'payments',
      link = kind === 'links' ? linkBy(id) : null,
      at = kind === 'links' ? (link?.code ?? null) : id;
    if (at === null) return no('next.gone', 'This isn’t here any more.');
    const [words, last] = kind === 'links' ? ['back-words', 'take-back'] : ['stop-words', 'stop'];
    const asked = await sure(() => post(PAYMENT_STOP_WORDS.output, `/v1/${kind}/${at}/${words}`));
    if (!asked.ok) return refusalOf(asked);
    const from = deps.address.read(),
      stands = valueOf(standing.read());
    if (from === null) return no('next.no_wallet', 'Open your wallet first.');
    if (!stands) return no('next.pay_away', AWAY);
    const own = { from, chainId: stands.chainId, token: stands.token },
      wrong = link
        ? await wrongTakeBack(asked.data.toSign, { ...own, number: await numberHere(link, own) })
        : await wrongStop(asked.data.toSign, partsOf(id), { ...own, person: user });
    if (userId.read() !== user) return OTHER;
    // Only the wallet that pays it can stop it, and everything else of it fits.
    const payer = link ? undefined : asked.data.toSign[0]?.typedData.message['authorizer'];
    if (wrong && payer && !(await wrongStop(asked.data.toSign, partsOf(id), { ...own, from: payer, person: user })))
      return no('next.pay_differs', `${payer.slice(0, 6)}…${payer.slice(-4)} pays this one. Open that wallet to stop it. Nothing changed.`);
    if (wrong) return no('next.pay_differs', wrong);
    const signatures = await signAll(asked.data.toSign, user, from);
    if ('refused' in signatures)
      return no(
        signatures.refused,
        signatures.refused === 'next.wallet_rejected' ? 'Rejected in your wallet. Nothing changed.' : signatures.words,
      );
    return done(await sure(() => post(SCHEMA[kind], `/v1/${kind}/${at}/${last}`, { signatures })), kind);
  }
  const linksNow = derive((get) => {
    const o = overview(get);
    return has(o) ? o.value.links : [];
  });
  const linkBy = (id: string): Link | null => linksNow.read().find((l) => l.id === id) ?? null;
  /** The number of this link, from what stands on it and its own secret. In another browser the service says which key it has. */
  const numberHere = async (l: Link, own: { from: string; chainId: number; token: string }): Promise<string> => {
    const secret = valueOf(deps.secrets.read())?.[l.id],
      key = secret ? await addressOfSecret(secret) : l.claimKey;
    return key === null ? '' : numberOfLink({ ...own, amount: l.amount, key, openUntil: Date.parse(l.openUntil) });
  };
  const repeating = derive((get) => {
    const o = overview(get);
    return has(o) ? o.value.repeats : [];
  });
  /** The payments that stopping this one is about: itself, or each time of a repeat. */
  const partsOf = (id: string): ReadonlySet<string> => {
    const all = repeating.read().find((r) => r.id === id);
    return new Set([id, ...(all?.payments.map((p) => p.payment.id) ?? [])]);
  };

  // ---- who
  /** Who is paid by what was asked for, as the service knows them now. */
  async function asker(id: string): Promise<Payee | null> {
    const now = await call(paymentSchema, 'GET', `/v1/payments/${id}`);
    return now.ok ? paidBy(now.data) : null;
  }
  async function lookUp(handle: string): Promise<Payee | null | Refused> {
    const user = userId.read(),
      r = await call(lookupSchema, 'GET', `/v1/people/${encodeURIComponent(handle.replace(/^@/, ''))}`);
    if (userId.read() !== user) return OTHER;
    if (!r.ok) return refusalOf(r);
    if (!r.data.found || r.data.person.handle === null) return null;
    if (r.data.person.me) return no('personal_pay.yourself', 'That is you.');
    const { person, canBePaid, changed } = r.data,
      before = (valueOf(people.read()) ?? []).find((p) => p.handle.toLowerCase() === person.handle!.toLowerCase());
    return {
      handle: person.handle!,
      was: changed?.what === 'renamed' ? changed.typed : null,
      ...(changed?.what === 'other_person' ? { other: true as const } : {}),
      ...(changed ? { saw: changed.sawChange } : {}),
      ...(canBePaid ? {} : { noWallet: true as const }),
      lastPaid: changed?.what === 'other_person' ? null : (before?.lastPaid ?? null),
      ...(changed?.what !== 'other_person' && before?.lastGot ? { lastGot: before.lastGot } : {}),
    };
  }

  // ---- the link this page was opened with
  const opened = perKey((code) =>
    deps.read(
      `next-people-pay-link:${code}`,
      (signal) => call(linkOpenedSchema, 'GET', `/v1/links/${code.split(' ')[1]}`, undefined, signal),
      OVERVIEW_MS,
    ),
  );
  /** Read again as soon as their wallet is there: until then the link has nobody to go to. */
  const linkKey = (user: string, code: string): string => `${user} ${code}${deps.address.read() === null ? ' no wallet' : ''}`;
  const came = derive((get): Known<PayCame | null> => {
    const link = get(cameLink),
      user = get(userId);
    if (!link) return { is: 'known', value: null, at: 0 };
    if (user === null)
      return {
        is: 'known',
        value: { item: null, from: null, words: 'Sign in to collect it. It stays here until then.', can: false },
        at: 0,
      };
    get(deps.address);
    const one = get(opened(linkKey(user, link.code)));
    if (!one.data) {
      if (!one.failure) return { is: 'loading' };
      const gone = one.failure.code === 'personal_pay.not_found';
      return {
        is: 'known',
        value: {
          item: null,
          from: null,
          words: gone ? 'This link doesn’t exist. Ask the sender for a new one.' : AWAY,
          can: false,
          ...(gone ? { over: true as const } : {}),
        },
        at: 0,
      };
    }
    const { link: l, claim } = one.data;
    return {
      is: one.failure ? 'old' : 'known',
      value: {
        item: ofLink(l, null),
        from: payee(l.from),
        words: l.from.me
          ? 'This is your own link.'
          : (cameWords(l) ??
            (claim || !l.can.includes('collect') ? null : 'Your wallet isn’t ready yet. Once it is, you can take it here.')),
        can: l.can.includes('collect') && claim !== null,
        ...(isOver(l) ? { over: true as const } : {}),
      },
      at: one.at,
    };
  });
  /** The link that they pressed for here. */
  const pressed = cell<{ user: string; is: string } | null>({ is: 'known', value: null, at: 0 });
  let collecting: Promise<PayOutcome> | null = null;
  /** The code of the link whose yes went out with this press. Until then a part that doesn't load, as after a new version, has done nothing. */
  let wentOut: string | null = null;
  const notCertain = (code: string): PayOutcome => ({
    result: 'unanswered',
    item: code,
    words: 'Not confirmed yet. This page keeps checking.',
  });
  async function collectNow(): Promise<PayOutcome> {
    wentOut = null;
    const link = cameLink.read(),
      user = userId.read();
    if (!link || user === null) return refuse(no('next.gone', 'There is no link open here.'));
    const key = linkKey(user, link.code),
      claim = opened(key).read().data?.claim;
    if (!claim) return refuse(no('next.gone', 'It can’t be collected right now.'));
    const own = deps.address.read(),
      stands = valueOf(standing.read());
    if (own === null) return refuse(no('next.no_wallet', 'Open your wallet first.'));
    if (!stands) return refuse(no('next.pay_away', AWAY));
    const wrong = await wrongClaim(claim, { from: own, chainId: stands.chainId, token: stands.token });
    if (wrong) return refuse(no('next.pay_differs', wrong));
    if (userId.read() !== user) return refuse(OTHER);
    const signature = await signClaim(link.secret, claim);
    if (userId.read() !== user) return refuse(OTHER);
    pressed.set({ is: 'known', value: { user, is: link.code }, at: Date.now() });
    wentOut = link.code;
    const answer = await post(linkSchema, `/v1/links/${link.code}/collect`, { signature });
    if (answer.ok || lost(answer)) {
      deps.again(`next-people-pay-link:${key}`);
      again();
    }
    if (answer.ok) return { result: 'accepted', item: answer.data.id };
    if (lost(answer)) {
      // The link itself says whether it was collected. It pays once, and only to this wallet with these words.
      for (const ms of WAITS_MS) {
        await wait(ms);
        const now = await call(linkOpenedSchema, 'GET', `/v1/links/${link.code}`);
        if (!now.ok) continue;
        const l = now.data.link;
        if (l.collectedBy?.me && !isBack(l)) return { result: 'accepted', item: l.id };
        // Somebody else has it, or it went back. While it is open or nobody can say, theirs may still be on its way.
        if (l.state === 'collected' || l.state === 'leaving' || isBack(l)) return refuse(no('personal_pay.link_not_open', cameWords(l)!));
      }
      return notCertain(link.code);
    }
    return refuse(refusalOf(answer));
  }

  const looksForCut = (): void => void lookForCut().catch(() => undefined);
  looksForCut();
  userId.watch(looksForCut);
  // What this browser keeps is read a moment after the page began.
  deps.made.watch(looksForCut);

  return {
    here,
    now,
    people,
    items,
    elsewhere,
    undoable,
    find: lookUp,
    look,
    review,
    leave,
    send,
    again: tryAgain,
    ask,
    act,
    came,
    collect: () =>
      (collecting ??= collectNow()
        .catch(() => (wentOut === null ? refuse(UNCOLLECTED) : notCertain(wentOut)))
        .finally(() => (collecting = null))),
    forget: forgetLink,
    shown: letLinkGo,
    reread: again,
  };
}
/** Nothing is left to do with it for whoever opened it: it is their own, they have its money, or nobody can collect it any more. */
const isOver = (l: Link): boolean =>
  l.from.me || isBack(l) || l.state === 'collected' || (l.state === 'leaving' && (l.arrived || !l.collectedBy?.me));
/** The number the payment itself is signed with: of a repeat the first one's, which goes out at once. Savings keep its money under it. */
const numberOf = (all: readonly ToSign[]): string | undefined => all[0]?.typedData.message['nonce'];
/** "at 18:24" today, "on 30 Dec" later. */
const whenOf = (at: number): string =>
  new Date(at).toDateString() === new Date().toDateString()
    ? `at ${timeWords(at, { hour: '2-digit', minute: '2-digit' })}`
    : `on ${dateWords(at, { day: 'numeric', month: 'short' })}`;
/** Why a link that came can't be collected now. Null: it can, or the service hasn't said why not. */
const cameWords = (l: Link): string | null =>
  l.state === 'open'
    ? null
    : l.collectedBy?.me && !isBack(l)
      ? l.state === 'collected' || (l.state === 'leaving' && l.arrived)
        ? `You collected it${l.collectedAt ? ` ${whenOf(Date.parse(l.collectedAt))}` : ''}. It is in your wallet.`
        : 'It is on its way to your wallet.'
      : l.state === 'sending'
        ? 'Not ready yet. This page updates once it is.'
        : l.state === 'unclear'
          ? 'We can’t check right now whether it can still be collected.'
          : 'No longer available: it was collected or went back.';
/** The name an answer is held against. One that is somebody else's now is never the same as that name. */
const whom = ({ who, once }: { who: Payee | null; once?: string | undefined }): string | null =>
  who?.handle ?? (once ? `the former ${once}` : null);
const NAME_CHANGED = 'personal_pay.name_changed';
/** Agreed to by name where another payment to the same person is still open. */
const PAY_ANYWAY = 'pay anyway';
const mustOf = (who: Payee | null): PayReviewed['must'] =>
  !who
    ? []
    : who.other
      ? [{ id: 'other', words: `I know that @${who.handle} is somebody else now than the one I knew.` }]
      : who.was
        ? [{ id: 'renamed', words: `I mean @${who.handle}, who was called @${who.was}.` }]
        : [];
