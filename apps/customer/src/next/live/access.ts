import {
  answerSessionKeyAsks,
  bindLiveKey,
  connectWallet,
  createTradingSessionApi,
  createVenueWalletApi,
  heldKey,
  letGo,
  joinLiveSession,
  keyFor,
  type ExpectedOwnerAction,
  type HeldKey,
  type SessionView,
} from '../../features/protocol/plain';
import { SESSION_KEY_NAME } from '@intafaced/contracts/trade-venue-door';
import { compare, dec, ZERO } from '../../data/decimal';
import {
  createVenueActions,
  draftId,
  preparedAnswerSchema,
  keys,
  noOrders,
  NOT_WHAT_WAS_ASKED,
  startClosing,
  startSession,
  venueApi,
  type Acting,
  type ActionResult,
  type ClosingKey,
  type SessionSigning,
  type SignedOn,
  type VenueStatus,
  type VenueUp,
} from '../../features/trade/plain';
import type { Known, Refused } from '../plug';
import { closesFrozen, feeFirst, notSent, refusedAs } from './orders/words';
import { mostOfOurs } from './our-fee';
import { cell } from './cell';
import { wentNowhere, type ApiClient, type ApiResult } from '../../shared/api';
import { accountTurn, watchAccountTurns } from '../../shared/account-stands';
import { inCompany, untilBeat } from '../../shared/together';
import type { SignRequest, SignResult } from '../../features/protocol/plain';
import type { Reading } from './services';
import type { Store } from './store';

export interface Person {
  userId(): string | null;
  api(): ApiClient;
  watch(onChange: () => void): () => void;
  /** Shared `/venue/status` read when signed in, so access never opens a second poll beside `services.statusRead`. */
  status?: () => Store<Reading<{ value: VenueStatus }>> | null;
  /** Whether their account is frozen. `ask`: it may be waited for, or is asked anew whatever was read before. Null: nobody could say. */
  frozen?: (ask: boolean | 'anew') => Promise<boolean | null>;
}
export interface Wallet {
  address(): string | null;
  sign(request: SignRequest, chainId: number, by?: string, left?: AbortSignal): Promise<SignResult>;
  watch(onChange: () => void): () => void;
}

/** What a person still has to allow before an order can go out, each asked for once. */
export type Allow = 'trading' | 'fee' | 'stops';
/** What can be offered where something stops. `balance`: their dollars for coins and those behind trades become one balance. Never missing by itself. */
export type Offered = Allow | 'balance' | Both;
/** Two in one press: the wallet is asked for one after the other, because the exchange wants each signed by itself. */
export type Both = 'trading and fee' | 'stops and fee';
export const partsOf = (what: Allow | Both): readonly Allow[] =>
  what === 'trading and fee' ? ['trading', 'fee'] : what === 'stops and fee' ? ['stops', 'fee'] : [what];
/**
 * What is asked for next. One press can give both, and the exchange takes them one after the other: while the second is on its way (`giving`: what that
 * press asked for), both stay on the screen as they were read. Half of it would look like another question.
 */
export const askedNext = (
  missing: readonly { readonly what: Allow }[],
  giving: Offered | null,
): 'trading' | 'fee' | 'trading and fee' | null => {
  // The permission for stops isn't asked for here: only what needs it asks, and says why.
  const left = missing.flatMap(({ what }) => (what === 'stops' ? [] : [what]));
  if (left.length > 1 || (left[0] === 'fee' && giving === 'trading and fee')) return 'trading and fee';
  return left[0] ?? null;
};
/** What was allowed and can place orders without asking the wallet each time, as the exchange says it. */
export interface Given {
  readonly what: Exclude<Allow, 'fee'>;
  /** Null: it doesn't end by itself. */
  readonly until: number | null;
  /** False: given to this sign-in, but its key is not in this browser any more. */
  readonly here: boolean;
  /** How many exits stand on it right now. Null: nobody could say. */
  readonly uses: number | null;
}
/** What another device of theirs was allowed. Every device has a permission of its own. */
export interface Elsewhere {
  /** The sign-in it belongs to, a dot, and which one of that sign-in's. */
  readonly session: string;
  readonly until: number | null;
  /** False: signed out there, so we take no order from it any more. Null: nobody could say. */
  readonly signedIn: boolean | null;
}
/** The device that loses its permission when this one gets one, because every place is taken: the one used longest ago, as our service picks it. */
export interface MakesRoom {
  /** Its sign-in. */
  readonly device: string;
  /** Its last order or last visit. Null: our service didn't say. */
  readonly used: number | null;
}
export interface Access {
  readonly wallet: string | null;
  readonly missing: readonly { readonly what: Allow; readonly words: string }[];
  /** Permissions the exchange hasn't answered yet. A form waits only for the ones it needs. */
  readonly unread: readonly Allow[];
  /** Something about this wallet was never answered yet, so nobody can say that it may trade. */
  readonly unsure: boolean;
  /** Null: not answered yet, or no wallet is here to ask about, so nobody can say that there is none. */
  readonly given: readonly Given[] | null;
  /** Null: not answered yet, or our service hasn't seen this wallet's proof, so it didn't look. */
  readonly elsewhere: readonly Elsewhere[] | null;
  /** A permission of a program that isn't ours. It takes a place at the exchange too. Null as with `elsewhere`. */
  readonly others: readonly OtherProgram[] | null;
  /** For each that is missing. `none`: every place is taken by something that runs. Null: nobody has to, or it isn't known yet. */
  readonly makesRoom: Readonly<Record<Given['what'], MakesRoom | 'none' | null>>;
}
/** Whether INTAFACED may cancel for them while they are away: the same permission as for their stops. Null: nobody could read it. */
export const mayCancelAway = (now: Known<Pick<Access, 'missing' | 'unread'>>): boolean | null =>
  !('value' in now) || now.value.unread.includes('stops') ? null : now.value.missing.every(({ what }) => what !== 'stops');
export interface OtherProgram {
  readonly address: string;
  readonly name: string;
  readonly until: number | null;
}

export const ALLOW: Readonly<Record<Exclude<Allow, 'fee'>, string>> = {
  trading: 'Allow this browser to trade for you, only this once. It can never withdraw.',
  stops:
    'Allow INTAFACED to run your stops, only this once: on each part of an order that fills in parts, and on coins you own. It can trade for you, and never withdraw.',
};
const SAY: Readonly<Record<Parameters<Acting['say']>[0], string>> = {
  'Connect declined': 'The wallet was not connected. Nothing was sent.',
  'Signer not on venue network': 'Connect your trading wallet first. Nothing was sent.',
  'Session needed': 'Allow trading in this tab first. Nothing was sent.',
  'Session key gone': 'Trading is no longer allowed in this tab. Allow it again. Nothing was sent.',
  'Approve our fee': 'Agree to the INTAFACED fee',
  'Not what was asked': 'Your wallet was asked for something else than this. Nothing was signed or sent.',
  'Prepare unread': 'Our service returned an unreadable response, so nothing was sent. Try again in a moment.',
};
/** What the page says before it is asked, and what it is told when it asks. */
export const inUse = (uses: number): string =>
  `${uses === 1 ? 'One exit still needs it' : `${uses} exits still need it`}. Close that trade or remove its stop loss and take profit first.`;
const endOf = (iso: string | null): number | null => {
  const at = iso === null ? NaN : Date.parse(iso);
  return Number.isNaN(at) ? null : at;
};
/** Null as soon as one of the three wasn't counted: a missing number is no zero. */
const usesOf = (one: { activeUses?: number; otherUses?: number; waitingExits?: number }): number | null =>
  one.activeUses === undefined || one.otherUses === undefined || one.waitingExits === undefined
    ? null
    : one.activeUses + one.otherUses + one.waitingExits;
const roomOf = (one: { readonly sessionId: string; readonly lastUsedAt?: string | undefined } | null | undefined): MakesRoom | null =>
  one ? { device: one.sessionId.slice(0, one.sessionId.lastIndexOf('.')), used: endOf(one.lastUsedAt ?? null) } : null;
const signedOn = ({ venue, test }: VenueUp): SignedOn => ({ venueId: venue.id, test });
const LOOK_MS = 4_000;
/** What the wallet is to sign is only asked for here, nothing is signed or sent yet. The same key gets the same answer, however often it is asked. */
const START_AGAIN_MS = [1_000, 2_000, 4_000] as const;
/** After that long nobody waits for another try. */
const START_MOST_MS = 12_000;
const NOT_STARTED = 'Our own service didn’t answer, so trading isn’t allowed and nothing was sent. Try again in a moment.';
const ALLOWED_MS = 60_000;
/** A close has to arrive before its key ends. */
const CLOSES_STILL_MS = 15_000;
const NOT_CONFIRMED = 'The exchange hasn’t confirmed it. Nothing was closed. Try again in a moment.';
const ALL = ['trading', 'fee', 'stops'] as const;

export function createAccess(person: Person, wallet: Wallet) {
  const now = cell<Access>();
  const up = cell<VenueUp>();
  let held: HeldKey | null = null;
  let current: SessionView | null = null;
  let running: Promise<void> | null = null;
  let visit = { user: person.userId() };

  /** It was for one wallet, and until it ends the exchange takes an order from whoever has it. */
  function forgetKey(userId: string): void {
    const key = held ?? heldKey(userId);
    held = null;
    if (key) letGo(userId, key);
  }

  const status = (): VenueUp | null => {
    const known = up.read();
    return known.is === 'known' || known.is === 'old' ? known.value : null;
  };
  const onNow = (): Pick<Acting, 'on'> => {
    const on = status();
    return on ? { on: signedOn(on) } : {};
  };
  const owner = () => (person.userId() ? wallet.address() : null);
  const chain = () => status()?.chainId ?? 0;
  const byKey = () => status()?.tradesSignedBy === 'session_key';
  /** The wallet signs a close by itself (`closesByWallet`), as it was found out last. */
  let byWallet: 'frozen' | 'unread' | null = null;
  /** Our service said that it is frozen when a permission was asked for, whatever was read a minute ago. */
  let saidFrozen = false;
  /** After that word only what is asked anew says that it is open again. */
  async function isFrozen(ask: boolean): Promise<boolean | null> {
    const said = saidFrozen;
    const is = (await person.frozen?.(said ? 'anew' : ask)) ?? null;
    if (said && is === false) saidFrozen = false;
    return saidFrozen || is;
  }
  /**
   * Whether a close goes with the wallet's own signature for that one order. A freeze ends every key and gives no new one, and somebody still has to get
   * out of a trade that loses. `lacks`: no key is here that could sign it. Where nobody can say whether it is frozen it goes that way too: such a
   * signature lets nobody do anything else, so it is never the riskier one.
   */
  async function closesByWallet(lacks: boolean): Promise<boolean> {
    const bySelf = status()?.ownerSignsCloses === true;
    const is = closesFrozen(status()) && owner() !== null && (await isFrozen(lacks));
    // Our service closes only for an account that it knows is frozen.
    byWallet = is ? 'frozen' : bySelf && lacks && is === null ? 'unread' : null;
    // What holds the order against its review is there before the press, and says itself when it isn't.
    if (byWallet) void import('../../features/protocol/embedded-wallet/own-close').catch(() => undefined);
    return byWallet !== null;
  }
  /** Whether it is known to be frozen, asked where a permission would be offered that a freeze refuses. */
  const frozenNow = async (): Promise<boolean> => (await isFrozen(true)) === true;
  const session = (): SessionSigning => ({
    tradesSignedBy: status()?.tradesSignedBy ?? 'owner_wallet',
    live: byKey() && keyFor(current, held) === 'use' ? held : null,
    ...(byWallet
      ? { closesByWallet: true, freezeUnread: byWallet === 'unread', ...(status()?.ownerSignsCloses ? {} : { serviceCloses: true }) }
      : {}),
  });
  const connect: Acting['connect'] = async (address, left) => {
    const answer = await connectWallet(createVenueWalletApi(person.api()), address, (request) =>
      wallet.sign(request, chain(), undefined, left),
    );
    if (answer.status === 'connected') return { ok: true };
    if (answer.status === 'refused') return { ok: false, detail: refusedAs(answer.failure).words };
    return { ok: false, detail: answer.status === 'failed' ? answer.message : null };
  };
  /** The key our service closes with while the account is frozen, and whose it is. One press of the wallet is enough for several closes. */
  let closer: { readonly who: string; readonly key: Promise<ClosingKey | ActionResult> } | null = null;
  const closing = async (): Promise<Awaited<ReturnType<NonNullable<Acting['closing']>>>> => {
    const [mine, userId, on] = [owner(), person.userId(), status()];
    if (!mine || !userId || !on) return { kind: 'wallet_failed', message: SAY['Signer not on venue network'] };
    const who = whose(userId, mine);
    const had = closer?.who === who ? closer : null;
    const was = had && (await had.key);
    const isOver = !was || 'kind' in was || was.until <= Date.now() + CLOSES_STILL_MS;
    // Closes of several markets go out together, and whoever was first has asked for all of them.
    if (isOver && (closer === had || closer?.who !== who)) closer = { who, key: confirmClosing(mine, on) };
    const key = await closer!.key;
    return 'kind' in key ? key : { role: 'agent', address: key.address };
  };
  async function confirmClosing(mine: string, on: VenueUp): Promise<ClosingKey | ActionResult> {
    const sessions = createTradingSessionApi(person.api());
    const given = await startClosing({
      sessions,
      submit: venueApi(person.api()).submit,
      sign: (typedData) => wallet.sign({ kind: 'typedData', typedData }, chain()),
      connect,
      owner: mine,
      on: signedOn(on),
    });
    if ('key' in given) {
      // The exchange lists a new key a moment later, and takes nothing from it before.
      for (let tries = 0; tries < 20; tries += 1) {
        const now = await sessions.session(mine);
        if (now.ok && now.data.current?.state === 'live' && now.data.current.agentAddress.toLowerCase() === given.key.address) break;
        await new Promise((go) => setTimeout(go, 700));
      }
      return given.key;
    }
    if (given.kind === 'rejected' || (given.kind === 'unconnected' && given.detail === null)) return { kind: 'rejected' };
    const code = 'code' in given ? (given.code ?? undefined) : undefined;
    const message = code === NOT_WHAT_WAS_ASKED ? SAY['Not what was asked'] : 'message' in given ? given.message : NOT_CONFIRMED;
    return { kind: 'refused', code, message: message || NOT_CONFIRMED, beforeWallet: false };
  }
  const acting = (): Acting => ({
    owner: owner(),
    venue: venueApi(person.api()),
    sign: (request, left) => wallet.sign(request, chain(), undefined, left),
    connect,
    ...onNow(),
    session,
    closing,
    say: (words) => SAY[words],
  });
  const actions = createVenueActions(acting, noOrders('Only the ticket sends orders. Nothing was sent.'));

  /** What this wallet has allowed, as it was answered last. Null: nobody could say yet. */
  let of: {
    who: string;
    has: Record<Allow, boolean | null>;
    at: Record<Allow, number>;
    /** The most of our fee they agreed to, which may be less than we ask now. Null: not answered. */
    most: string | null;
    /** Absent: not answered yet. Null: nothing was allowed. */
    given: { [K in Given['what']]?: Given | null };
    elsewhere: readonly Elsewhere[] | null;
    others: readonly OtherProgram[] | null;
    makesRoom: { [K in Given['what']]: MakesRoom | 'none' | null };
  } | null = null;
  const asks: Record<Allow, number> = { trading: 0, fee: 0, stops: 0 };
  /** The last question whose answer counts: whatever was asked up to it, and answers later, is out of date. */
  const settled: Record<Allow, number> = { trading: 0, fee: 0, stops: 0 };

  /** Null when it isn't answered, or answered `late`: that takes nothing back. */
  async function allowed(
    what: Allow,
    on: VenueUp,
    userId: string,
    mine: string,
    late: () => boolean,
    signal?: AbortSignal,
  ): Promise<boolean | null> {
    const venue = venueApi(person.api());
    if (what === 'trading') {
      if (!byKey()) {
        gave(userId, mine, 'trading', null);
        others(userId, mine, []);
        return true;
      }
      const answer = await createTradingSessionApi(person.api()).session(mine, signal);
      if (late()) return null;
      if (!answer.ok) return current ? session().live !== null : null;
      current = answer.data.current;
      held ??= heldKey(userId);
      const key = bindLiveKey(userId, current, held) ?? (await joinLiveSession(userId, current, held));
      if (late()) return null;
      held = key ?? held;
      const here = session().live !== null;
      gave(userId, mine, 'trading', current?.state === 'live' ? { what, until: endOf(current.validUntil), here, uses: 0 } : null);
      others(
        userId,
        mine,
        answer.data.elsewhere?.map(({ sessionId, validUntil, signedIn }) => ({ session: sessionId, until: endOf(validUntil), signedIn })) ??
          null,
      );
      if (of?.who === whose(userId, mine)) {
        of.others =
          answer.data.others?.map(({ agentAddress, name, validUntil }) => ({ address: agentAddress, name, until: endOf(validUntil) })) ??
          null;
        of.makesRoom.trading = answer.data.places?.full ? 'none' : roomOf(answer.data.next?.replaces);
      }
      return here;
    }
    if (what === 'fee') {
      if (!on.builder) return true;
      const answer = await venue.builderFeeApproval(mine, signal);
      if (!answer.ok) return null;
      if (!late() && of?.who === whose(userId, mine)) of.most = answer.data.value;
      return compare(dec(answer.data.value) ?? ZERO, dec(mostOfOurs(on)) ?? ZERO) >= 0;
    }
    const answer = await venue.protectionAgent(mine, signal);
    if (!answer.ok) return null;
    const { approved, validUntil } = answer.data;
    if (!late() && of?.who === whose(userId, mine))
      of.makesRoom.stops = answer.data.placesFull ? 'none' : roomOf(answer.data.makesRoom?.replaces);
    if (!late()) gave(userId, mine, 'stops', approved ? { what, until: endOf(validUntil), here: true, uses: usesOf(answer.data) } : null);
    return approved;
  }
  const whose = (userId: string, mine: string) => `${userId} ${mine}`;
  function gave(userId: string, mine: string, what: Given['what'], one: Given | null): void {
    if (of?.who === whose(userId, mine)) of.given[what] = one;
  }
  function others(userId: string, mine: string, all: readonly Elsewhere[] | null): void {
    if (of?.who === whose(userId, mine)) of.elsewhere = all;
  }
  /** `given`: the wallet just gave this permission, so a yes also counts over every question that is still open. */
  async function learn(
    what: Allow,
    on: VenueUp,
    userId: string,
    mine: string,
    given = false,
    signal?: AbortSignal,
  ): Promise<boolean | null> {
    const turn = (asks[what] += 1);
    const account = of;
    const late = () => account !== of || turn <= settled[what];
    const yes = await allowed(what, on, userId, mine, late, signal);
    if (!late() && of?.who === whose(userId, mine) && yes !== null) {
      settled[what] = given && yes ? asks[what] : turn;
      of.has[what] = yes;
      of.at[what] = Date.now();
    }
    if (what === 'trading' && account === of) heard();
    return yes;
  }
  /** Whoever waits to hear whether this tab may trade. */
  const waiting = new Set<() => void>();
  function heard(): void {
    for (const go of waiting) go();
    waiting.clear();
  }
  /**
   * Whether this tab may trade, as soon as that is answered: its key is in no hand before, so nothing could go out either. The fee and the
   * stops may still be open then, because a close waits for neither. Null: nobody could say.
   */
  async function mayTrade(): Promise<boolean | null> {
    const now = () => {
      const mine = owner();
      const userId = person.userId();
      return mine && userId && of?.who === whose(userId, mine) ? of.has.trading : null;
    };
    if (now() === null && owner()) {
      const answered = new Promise<void>((go) => waiting.add(go));
      void look();
      await answered;
    }
    return now();
  }
  function tell(userId: string, mine: string) {
    if (of?.who !== whose(userId, mine)) return;
    const {
      has,
      given: { trading, stops },
      elsewhere,
      others: programs,
      makesRoom,
    } = of;
    const missing = ALL.filter((what) => has[what] === false).map((what) => ({
      what,
      words: what === 'fee' ? feeFirst(status()).words : ALLOW[what],
    }));
    const unread = ALL.filter((what) => has[what] === null);
    const given = trading === undefined || stops === undefined ? null : [trading, stops].filter((one) => one !== null);
    now.set({
      is: 'known',
      value: { wallet: mine, missing, unread, unsure: unread.length > 0, given, elsewhere, others: programs, makesRoom: { ...makesRoom } },
      at: Date.now(),
    });
  }

  async function readStatus(signal?: AbortSignal): Promise<ApiResult<VenueStatus>> {
    const shared = person.status?.() ?? null;
    if (shared) {
      const first = shared.read();
      if (!first.failure && first.data && first.data.value.enabled && first.data.value.available) {
        return { ok: true, data: first.data.value };
      }
      if (!first.data && !first.failure) {
        return new Promise<ApiResult<VenueStatus>>((resolve) => {
          let done = false;
          const finish = (answer: ApiResult<VenueStatus>) => {
            if (done) return;
            done = true;
            stop();
            stopPerson();
            signal?.removeEventListener('abort', onAbort);
            resolve(answer);
          };
          const onAbort = () => finish({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
          const check = () => {
            const seen = shared.read();
            if (seen.data && !seen.failure) finish({ ok: true, data: seen.data.value });
            else if (seen.failure) finish(seen.failure);
          };
          const stop = shared.watch(check);
          const stopPerson = person.watch(() => {
            if ((person.status?.() ?? null) !== shared) onAbort();
          });
          if (signal?.aborted) return onAbort();
          signal?.addEventListener('abort', onAbort, { once: true });
          check();
        });
      }
    }
    return venueApi(person.api()).status(signal);
  }

  /** Even a return to the same wallet starts with no answers from the previous sign-in. */
  function syncPerson() {
    const user = person.userId();
    if (user === visit.user) return;
    visit = { user };
    running = null;
    of = null;
    held = null;
    current = null;
    byWallet = null;
    closer = null;
    saidFrozen = false;
    up.set({ is: 'loading' });
    now.set({ is: 'loading' });
    heard();
  }

  /** One look at a time per sign-in; whoever asks meanwhile waits for that one. */
  function look(signal?: AbortSignal): Promise<void> {
    syncPerson();
    const started = visit;
    if (started.user === null) return Promise.resolve();
    return (running ??= read(started, signal).finally(() => {
      if (visit !== started) return;
      running = null;
      heard();
    }));
  }
  async function read(started: typeof visit, signal?: AbortSignal): Promise<void> {
    const answer = await readStatus(signal);
    if (visit !== started || person.userId() !== started.user) return;
    if (answer.ok && answer.data.enabled && answer.data.available) up.set({ is: 'known', value: answer.data, at: Date.now() });
    else if (!answer.ok && status()) {
      // one unanswered question takes nothing back: what was allowed stays allowed until the exchange says otherwise
      const was = up.read();
      if ('value' in was) up.set({ ...was, is: 'old' });
    } else {
      const why = !answer.ok
        ? refusedAs(answer).words
        : answer.data.enabled && !answer.data.available
          ? answer.data.refusal.detail
          : 'Trading is switched off.';
      up.set({ is: 'unknown', why });
    }
    const on = status();
    const mine = owner();
    const userId = person.userId();
    if (!on) return;
    if (!mine || !userId)
      return now.set({
        is: 'known',
        value: {
          wallet: wallet.address(),
          missing: [],
          unread: ALL,
          unsure: true,
          given: null,
          elsewhere: null,
          others: null,
          makesRoom: { trading: null, stops: null },
        },
        at: Date.now(),
      });
    const who = whose(userId, mine);
    if (of?.who !== who) {
      if (of) forgetKey(userId);
      of = {
        who,
        has: { trading: null, fee: null, stops: null },
        at: { trading: 0, fee: 0, stops: 0 },
        most: null,
        given: {},
        elsewhere: null,
        others: null,
        makesRoom: { trading: null, stops: null },
      };
      current = null;
      held = null;
    }
    // What the exchange keeps itself is asked again once a minute; the key of this tab every time, because it runs out.
    const { has, at } = of;
    const due = ALL.filter((what) => what === 'trading' || !has[what] || Date.now() - at[what] > ALLOWED_MS);
    await Promise.all(due.map((what) => learn(what, on, userId, mine, false, signal)));
    if (visit === started && owner() === mine) tell(userId, mine);
  }

  const asking = new Map<Offered, Promise<Refused | null>>();
  /** Two presses ask the wallet once: a second session would end the first. */
  function allow(what: Offered): Promise<Refused | null> {
    const now =
      asking.get(what) ??
      (what === 'balance' ? oneBalance() : what === 'trading and fee' || what === 'stops and fee' ? each(what) : ask(what)).finally(() =>
        asking.delete(what),
      );
    asking.set(what, now);
    return now;
  }
  /** Whoever turns the first one down isn't asked for the second. */
  async function each(both: Both): Promise<Refused | null> {
    for (const what of partsOf(both)) {
      const no = await allow(what);
      if (no) return no;
    }
    return null;
  }

  /**
   * Trades that are open stay as they are, and their stops with them. Only dollars that lie apart are put together: any other way of
   * keeping them was the person's own choice.
   */
  async function oneBalance(): Promise<Refused | null> {
    const mine = owner();
    if (!mine || !person.userId() || !status()) return { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' };
    const { accountMode } = venueApi(person.api());
    const apart = await accountMode(mine);
    if (!apart.ok) return refusedAs(apart);
    if (apart.data.value.mode !== 'standard') return null;
    const changeKey = keys.accountMode(mine, 'unified', draftId());
    const no = notSent(await actions.run({ kind: 'set_account_mode', mode: 'unified', changeKey }));
    if (no) return no;
    for (let tries = 0; tries < 20; tries += 1) {
      if (tries > 0) await new Promise((go) => setTimeout(go, 700));
      const now = await accountMode(mine);
      if (now.ok && now.data.value.mode !== 'standard') return null;
    }
    return { refused: 'next.not_confirmed', words: 'The exchange hasn’t confirmed yet that it is one balance. Look again in a minute.' };
  }

  /** They name us as the one who brought them to the exchange. Only their own yes comes here, and the exchange takes it once. */
  async function refer(): Promise<Refused | null> {
    const mine = owner();
    const code = status()?.referralCode;
    if (!mine || !person.userId() || !code) return { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' };
    const no = notSent(await actions.run({ kind: 'set_referrer', code }, { actionKey: keys.referrer(mine, draftId()) }));
    if (no) return no;
    const { referral } = venueApi(person.api());
    for (let tries = 0; tries < 20; tries += 1) {
      if (tries > 0) await new Promise((go) => setTimeout(go, 700));
      const now = await referral(mine);
      if (now.ok && now.data.value.referredBy) return null;
    }
    return { refused: 'next.not_confirmed', words: 'The exchange hasn’t confirmed it yet. Look again in a minute.' };
  }

  async function ask(what: Allow): Promise<Refused | null> {
    const mine = owner();
    const userId = person.userId();
    const on = status();
    if (!mine || !userId || !on) return { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' };
    const venue = venueApi(person.api());
    let done = false;
    const ended = (refusal: Refused | null) => {
      done = refusal === null;
      return refusal;
    };
    try {
      if (what === 'trading') {
        const sessions = createTradingSessionApi(person.api());
        const silent = (answer: Awaited<ReturnType<typeof sessions.start>>) =>
          !answer.ok && (answer.reason === 'uncertain' || wentNowhere(answer));
        const start: typeof sessions.start = async (address, agent) => {
          const began = Date.now();
          let answer = await sessions.start(address, agent);
          for (const wait of START_AGAIN_MS) {
            if (!silent(answer) || Date.now() - began > START_MOST_MS) break;
            await new Promise((go) => setTimeout(go, wait));
            if (person.userId() !== userId || owner() !== mine) break;
            answer = await sessions.start(address, agent);
          }
          return !answer.ok && silent(answer) ? { ...answer, message: NOT_STARTED } : answer;
        };
        const result = await startSession({
          sessions: { start },
          submit: venue.submit,
          sign: (typedData) => wallet.sign({ kind: 'typedData', typedData }, chain()),
          connect,
          userId,
          owner: mine,
          on: signedOn(on),
          current,
          held,
          hold: (key) => void (held = key),
          forget: () => void (held = null),
        });
        if (result.kind === 'joined' || (result.kind === 'sent' && result.answer !== 'refused')) {
          saidFrozen = false;
          return ended(null);
        }
        // A no to connecting the wallet for trading comes back without words. Nothing went to the exchange then.
        if (result.kind === 'rejected' || (result.kind === 'unconnected' && result.detail === null))
          return { refused: 'next.wallet_rejected', words: 'Rejected in your wallet.' };
        if ('code' in result && result.code === NOT_WHAT_WAS_ASKED) return { refused: result.code, words: SAY['Not what was asked'] };
        if ('code' in result && result.code === 'trade.account_frozen_self') saidFrozen = true;
        const detail = 'message' in result ? result.message : (result.detail ?? '');
        return { refused: ('code' in result ? result.code : null) ?? 'next.not_allowed', words: detail || 'The exchange did not take it.' };
      }
      if (what === 'fee') {
        if (!on.builder) return null;
        const { address } = on.builder;
        const feeBps = mostOfOurs(on) ?? on.builder.feeBps;
        const key = keys.builderApproval(mine, address, feeBps, undefined, draftId());
        return ended(notSent(await actions.run({ kind: 'approve_builder_fee', builder: address, maxFeeBps: feeBps }, { actionKey: key })));
      }
      const asked = await venue.prepareProtectionAgent(mine);
      if (!asked.ok) return refusedAs(asked);
      return ended(notSent(await actions.sendPrepared(asked.data, { intent: null })));
    } finally {
      // The step is over when the screen can say so. Only what was asked for is read again, until the exchange shows it: a
      // step that looked open again too soon would ask the wallet a second time.
      for (let tries = 0; tries < 20; tries += 1) {
        if (tries > 0) await new Promise((go) => setTimeout(go, 700));
        if (!done || (await learn(what, on, userId, mine, true))) break;
      }
      // One more place is taken now, so another browser may be the one that makes room for the next permission. That is read before it is offered.
      const other = what === 'trading' ? 'stops' : what === 'stops' ? 'trading' : null;
      if (done && other && of?.who === whose(userId, mine) && of.has[other] === false) await learn(other, on, userId, mine);
      tell(userId, mine);
    }
  }

  /**
   * Takes back what the wallet allowed. The wallet signs that too. What stands on the exchange stays there, so the stops' own permission stays as
   * long as an exit needs it: without it nobody would place that exit. `session`: the one of another device, by its name in `elsewhere`, or of another program, by its address in `others`.
   */
  async function end(what: Given['what'], session?: string): Promise<Refused | null> {
    const mine = owner();
    const userId = person.userId();
    const on = status();
    if (!mine || !userId || !on) return { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' };
    const venue = venueApi(person.api());
    const taken = async (): Promise<Refused | null> => {
      if (what === 'trading') {
        const asked = await createTradingSessionApi(person.api()).end(mine, session);
        if (!asked.ok) return refusedAs(asked);
        const step = preparedAnswerSchema.safeParse(asked.data);
        if (!step.success)
          return { refused: 'next.unread', words: 'Our service’s answer couldn’t be read, so nothing changed. Try again.' };
        // Of another device's key the page knows no address, so only this tab's own can be held against it.
        const expects: ExpectedOwnerAction | undefined =
          session === undefined && current
            ? { kind: 'revoke_agent', agentAddress: current.agentAddress, agentName: current.agentName ?? SESSION_KEY_NAME }
            : undefined;
        return notSent(await actions.sendPrepared(step.data, { intent: null, ...(expects ? { expects } : {}) }));
      }
      // Asked now, and not taken from what the page has: an exit may have been added since.
      const is = await venue.protectionAgent(mine);
      if (!is.ok) return refusedAs(is);
      const uses = usesOf(is.data);
      if (uses === null)
        return {
          refused: 'next.uses_unread',
          words: 'Nobody could say whether a stop still needs it, so it stays. Try again in a minute.',
        };
      if (uses > 0) return { refused: 'next.in_use', words: inUse(uses) };
      const asked = await venue.revokeProtectionAgent(mine);
      if (!asked.ok) return refusedAs(asked);
      return asked.data.revoke ? notSent(await actions.sendPrepared(asked.data.revoke, { intent: null })) : null;
    };
    const no = await taken();
    if (no) return no;
    if (what === 'trading' && session === undefined && owner() === mine) forgetKey(userId);
    const over = () =>
      session === undefined
        ? of?.given[what] === null
        : of?.elsewhere?.some((one) => one.session === session) === false && !of.others?.some((one) => one.address === session);
    for (let tries = 0; tries < 20; tries += 1) {
      if (tries > 0) await new Promise((go) => setTimeout(go, 700));
      await learn(what, on, userId, mine);
      if (over()) break;
    }
    tell(userId, mine);
    return over()
      ? null
      : { refused: 'next.not_confirmed', words: 'The exchange hasn’t confirmed yet that it ended. Look again in a minute.' };
  }

  /** What the exchange said last about our fee and this wallet, read ahead of any order. Null: not answered yet, so nobody says that it was agreed to. */
  const feeAgreed = (mine: string): boolean | null => {
    const userId = person.userId();
    return userId && of?.who === whose(userId, mine) ? of.has.fee : null;
  };
  /** The most of our fee this wallet agreed to: what it sells a coin at while that is less than we ask now. Null: not answered yet, or there is none. */
  const feeMost = (mine: string): string | null => {
    const userId = person.userId();
    return userId && of?.who === whose(userId, mine) ? of.most : null;
  };
  /** Another account stands behind the address, as after a copy: what it agreed to is asked at once, and nothing said before counts for it. */
  let turned = { mine: '', turn: 0 };
  function onTurn(): void {
    const mine = owner();
    if (!mine) return;
    const turn = accountTurn(mine);
    const another = turned.mine === mine && turned.turn !== turn;
    turned = { mine, turn };
    if (!another) return;
    if (of) {
      for (const what of ['fee', 'stops'] as const) {
        of.has[what] = null;
        settled[what] = asks[what];
      }
      of.most = null;
    }
    void (running ?? Promise.resolve()).finally(() => look());
  }

  return {
    now,
    up,
    status,
    acting,
    feeAgreed,
    feeMost,
    allow,
    refer,
    end,
    look,
    mayTrade,
    closesByWallet,
    frozenNow,
    start(): () => void {
      const stopAnswering = answerSessionKeyAsks();
      const page = typeof document === 'undefined' ? null : document;
      const hidden = () => page?.visibilityState === 'hidden';
      let next: ReturnType<typeof setTimeout> | undefined;
      let stopStatus: (() => void) | null = null;
      let watchedStatus: Store<Reading<{ value: VenueStatus }>> | null = null;
      const syncStatus = () => {
        const target = person.userId() === null ? null : (person.status?.() ?? null);
        if (target === watchedStatus) return;
        stopStatus?.();
        watchedStatus = target;
        stopStatus = target ? target.watch(() => void look()) : null;
      };
      const schedule = () => {
        clearTimeout(next);
        next = undefined;
        if (hidden() || person.userId() === null) return;
        next = setTimeout(again, untilBeat(LOOK_MS));
      };
      const again = () => {
        next = undefined;
        if (hidden()) return;
        schedule();
        void look(inCompany());
      };
      const onVisibility = () => {
        if (hidden()) {
          clearTimeout(next);
          next = undefined;
          return;
        }
        schedule();
        void look();
      };
      const onPerson = () => {
        syncPerson();
        syncStatus();
        onVisibility();
      };
      page?.addEventListener('visibilitychange', onVisibility);
      onTurn();
      const stops = [person.watch(onPerson), wallet.watch(() => void look()), watchAccountTurns(onTurn)];
      onPerson();
      return () => {
        clearTimeout(next);
        page?.removeEventListener('visibilitychange', onVisibility);
        stopStatus?.();
        stopAnswering();
        for (const stop of stops) stop();
      };
    },
  };
}
