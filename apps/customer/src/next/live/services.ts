import { fetchMe } from '../../data/identity';
import { defaultPoller } from '../../data/poll';
import type { Source } from '../../data/source';
import type { DataEnv, Loadable } from '../../data/types';
import { createEmbeddedWalletApi } from '../../features/protocol/embedded-wallet/embedded-wallet-api';
import { createWalletConnection } from '../../features/protocol/wallet/connection';
import { browserStore } from '../../features/protocol/wallet/remembered';
import { sessionApi } from '../../features/session/session-api';
import { pageSession } from '../../features/session/page-session';
import { heldReadSeconds, venueApi, type VenueApi, type VenueStatus, type VenueUp } from '../../features/trade/venue-api';
import { reloadVenueReads } from '../../features/trade/venue/shared-read';
import { publicVenueApi } from '../../features/trade/venue/public-reads';
import { liveMarks } from '../../features/trade/venue/live-updates';
import { asOfOf, clockOf, venueRead, type LiveRead, type Load } from '../../features/trade/venue/venue-reads';
import { UNCONNECTED } from '../../shared/account-stands';
import { isVerifyFirst, type ApiClient, type ApiResult } from '../../shared/api';
import { isOpening } from '../../shared/together';
import { chosenOf } from './chosen';
import { keeper } from './kept';
import { EXCHANGE_AWAY } from './orders/words';
import { forgetTyped } from '../../shared/typed-names';
import { derive, has, LOADING, perKey, type Answer, type Get, type Store } from './store';
import { isShut, shutWallet, walletName } from './wallet-shut';

// ---------------------------------------------------------------- who

/** The one sign-in of this browser. */
const session = pageSession;
export const signIn: Store<ReturnType<typeof session.getState>> = { read: session.getState, watch: session.subscribe };
export const userId = derive((get) => get(signIn).session?.userId ?? null);
let frozeHere = false;
/** They freeze their account in this very tab, and its own page tells them what comes next. */
export const freezesHere = (is: boolean): void => void (frozeHere = is);
/** A freeze signed this device out from somewhere else. */
export const endedByFreeze = derive((get) => get(signIn).notice === 'freeze' && !frozeHere);
let someoneIn = false;
session.subscribe(() => {
  const is = session.getState().session !== null;
  // Whoever signs in now is told of the next freeze like everybody else.
  if (is && !someoneIn) frozeHere = false;
  someoneIn = is;
});
let visitorSoFar = false;
/** Nobody has said yet who this is. In a page opened ahead, in a browser where nobody was ever signed in, that is a visitor until the server says otherwise. */
export const asking = derive((get) => get(signIn).restoring && !visitorSoFar);
export const beginAsVisitor = (): void => void (visitorSoFar = true);
const accessToken = derive((get) => get(signIn).session?.accessToken);
export const api = derive((get) => sessionApi(session, get(accessToken)));

// ---------------------------------------------------------------- reads

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export interface Reading<T> {
  data: T | null;
  failure: Failure | null;
  at: number;
  /** About an account: from before this page was seen again, or too long ago. It is being asked for again. */
  unsure?: boolean;
  /** Its stream brings it at this moment. Absent: it is only asked for, or it has no stream. */
  up?: true;
}

/** The reads that somebody watches, or left less than `HANDOVER_MS` ago, and the newest of those that nobody watched yet. */
const readings = new Map<string, Store<Reading<unknown>>>();
const unwatched = new Set<string>();
const MOST_UNWATCHED = 40;
/** Short handover window so Home <-> Desk and Room <-> Room switches never drop shared live subscriptions 1 -> 0 -> 1. */
const HANDOVER_MS = 350;
const handovers = new Set<() => void>();
let scopeVersion = 0;
/** Immediately closes all lingering handover subscriptions and invalidates active scopes so sign-out/account/wallet switches tear down at 0 ms. */
export function flushHandovers(): void {
  scopeVersion += 1;
  for (const end of Array.from(handovers)) end();
}
userId.watch(flushHandovers);
let whoseNames = userId.read();
userId.watch(() => {
  const was = whoseNames;
  whoseNames = userId.read();
  if (was !== null && was !== whoseNames) forgetTyped();
});

/**
 * A newer time over the same figures changes nothing anybody can see, and every read brings one every few seconds. So it wakes whoever
 * watches only this often, and all of them at once. Who asks gets the exact time at any moment: a review or an order judges by that one.
 */
export const TIME_ALONE_MS = 10_000;
const untold = new Set<() => void>();
let telling: ReturnType<typeof setTimeout> | undefined;
function tellLater(tell: () => void) {
  untold.add(tell);
  telling ??= setTimeout(() => {
    telling = undefined;
    const all = [...untold];
    untold.clear();
    for (const one of all) one();
  }, TIME_ALONE_MS);
}

const heard = new Set<() => void>();
/** At most this long, whatever the last telling took. */
const REST_MS = 100;
let tellingHeard: ReturnType<typeof setTimeout> | undefined;
let restsUntil = -Infinity;
function tellHeard() {
  tellingHeard = undefined;
  const from = performance.now();
  try {
    for (const tell of heard) {
      heard.delete(tell);
      tell();
    }
  } finally {
    const now = performance.now();
    restsUntil = now + Math.min(REST_MS, now - from);
    // one that failed keeps nobody else from hearing it
    if (heard.size > 0) tellSoon();
  }
}
const tellSoon = () => void (tellingHeard ??= setTimeout(tellHeard, Math.max(0, restsUntil - performance.now())));
/**
 * One message often brings several answers: what an account is worth, its trades and its coins. The first of them that was told had everything counted that
 * stands on any of them, and so did the second and the third. Now they are told together, and that counts once. After a telling the page has as long for
 * itself as that took, so what comes one right after the other is heard as one too. The first after a quiet moment is told at once.
 */
function tellTogether(tell: () => void) {
  heard.add(tell);
  tellSoon();
}

/**
 * One read of our services, repeated for as long as somebody watches it. Whoever watches the same key shares it.
 */
export function read<T>(
  key: string,
  load: Load<T>,
  everyMs: number,
  live?: LiveRead<T>,
  retryMs?: number,
  keepsLastAnswer = false,
): Store<Reading<T>> {
  const kept = readings.get(key);
  if (kept) return kept as Store<Reading<T>>;
  const one = venueRead(key, load, everyMs, live, retryMs, keepsLastAnswer);
  let made: Reading<T> = { data: null, failure: null, at: 0 };
  let of: string | null = null;
  const { changes } = one;
  /** The count of `changes` when `made` was last compared. Every figure on the page asks here at every price, and nearly always nothing has changed. */
  let comparedAt = -1;
  const readingNow = (): Reading<T> => {
    if (changes) {
      if (changes.count === comparedAt) return made;
      comparedAt = changes.count;
    }
    const { data, failure, unsure = false, live: up = false } = one.getSnapshot();
    const stamp = asOfOf(data as { asOf: string } | null);
    if (
      made.data === data &&
      made.failure === failure &&
      (made.unsure ?? false) === unsure &&
      (made.up ?? false) === up &&
      (of === stamp || stamp === null)
    )
      return made;
    // A clock somewhere can be a little ahead of this one. Such an answer is of the moment it came, not of every moment it is looked at.
    const at = stamp === null ? 0 : stamp === of ? made.at : Math.min(Date.parse(stamp), Date.now()) || Date.now();
    of = stamp;
    return (made = { data, failure, at, ...(unsure ? { unsure } : {}), ...(up ? { up } : {}) });
  };
  let watchers = new Set<() => void>();
  let activeStop: (() => void) | null = null;
  let lingerTimer: ReturnType<typeof setTimeout> | null = null;
  let flushSelf: (() => void) | null = null;
  let watchScope = scopeVersion;
  let clock: () => void = () => undefined;
  let trackedData: unknown;
  let told = readingNow();
  const tell = () => {
    untold.delete(tell);
    heard.delete(tell);
    told = readingNow();
    if (watchers.size === 0) return;
    for (const watcher of Array.from(watchers)) if (watchers.has(watcher)) watcher();
  };
  const newer = () => {
    if (watchers.size === 0) return;
    const now = readingNow();
    if (now === told) return;
    if (now.data === told.data && now.failure === told.failure && now.unsure === told.unsure && now.up === told.up) tellLater(tell);
    // A page that opens hears some forty first answers within a second. Each was told by itself, and all of the page was counted and drawn for each.
    else if (told.data === null && now.data !== null && isOpening()) tellTogether(tell);
    else tell();
  };
  const follow = () => {
    const { data } = one.getSnapshot();
    if (data === trackedData) return;
    trackedData = data;
    clock();
    clock = clockOf(data as { asOf: string } | null).watch(newer);
  };
  const teardown = () => {
    if (lingerTimer !== null) {
      clearTimeout(lingerTimer);
      lingerTimer = null;
    }
    if (flushSelf) {
      handovers.delete(flushSelf);
      flushSelf = null;
    }
    untold.delete(tell);
    heard.delete(tell);
    activeStop?.();
    activeStop = null;
    clock();
    clock = () => undefined;
    trackedData = undefined;
    // whoever still holds this one doesn't hold its last answer with it
    told = readingNow();
    if (readings.get(key) === store) readings.delete(key);
  };
  const store: Store<Reading<T>> = {
    read: readingNow,
    watch(onChange) {
      const own = () => onChange();
      watchers.add(own);
      // one that was let go and is watched again is shared again
      if (!readings.has(key)) readings.set(key, store);
      if (readings.get(key) === store) unwatched.delete(key);
      watchScope = scopeVersion;
      if (lingerTimer !== null) {
        clearTimeout(lingerTimer);
        lingerTimer = null;
      }
      if (flushSelf) {
        handovers.delete(flushSelf);
        flushSelf = null;
      }
      if (activeStop === null) {
        told = readingNow();
        activeStop = one.subscribe(() => {
          follow();
          tellTogether(tell);
        });
        follow();
      }
      let gone = false;
      return () => {
        if (gone) return;
        gone = true;
        watchers.delete(own);
        if (watchers.size > 0) return;
        untold.delete(tell);
        // If user/wallet/choice changed while this read was watched, tear down at 0 ms so stale reads never poll under a new session.
        if (watchScope !== scopeVersion) {
          teardown();
          return;
        }
        flushSelf = teardown;
        handovers.add(teardown);
        lingerTimer = setTimeout(teardown, HANDOVER_MS);
      };
    },
  };
  readings.set(key, store);
  unwatched.add(key);
  for (const oldest of unwatched) {
    if (unwatched.size <= MOST_UNWATCHED) break;
    unwatched.delete(oldest);
    readings.delete(oldest);
  }
  return store;
}

export const own = <T>(name: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number, why: string) => {
  const key = (user: string) => `next-${name}:${user}`;
  return {
    key,
    now: derive((get): Answer<T> => {
      const user = get(userId);
      return user === null ? { missing: 'unread', why: 'Sign in to see it.' } : told(get(read(key(user), load, everyMs)), why);
    }),
    again() {
      const user = userId.read();
      if (user !== null) reloadVenueReads(key(user));
    },
  };
};

/** One of a person's own reads as it is now. `why` is said when nobody could read it. */
export function told<T>(one: Reading<T>, why: string): Answer<T> {
  if (one.data) return { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) };
  return one.failure ? { missing: 'unread', why } : LOADING;
}

/** What an exchange or its adapter says about a failed read is for us ("info clearinghouseState failed"), and never for a person. */
const readWords = ({ code, message }: { code?: string; message: string }, why: string): string =>
  code === 'trade.venue.venue_down' ? EXCHANGE_AWAY : code?.startsWith('trade.venue.') ? why : message || why;

/**
 * A venue answer (`{ value, asOf }`) as this front counts it. A failed newest read makes the last good one late, and so does a time in which
 * nobody looked: what is late is shown, and never says that something isn't there. One that has to wait its turn is still loading: the exchange is there, and the read comes back by itself.
 */
export function answered<T>(one: Reading<{ value: T }>, why = 'It could not be read.'): Answer<T> {
  if (one.data) return { value: one.data.value, at: one.at, ...(one.failure || one.unsure ? { late: true } : {}) };
  if (!one.failure || heldReadSeconds(one.failure) !== null) return LOADING;
  const unread = { missing: 'unread', why: readWords(one.failure, why) } as const;
  return one.failure.code === UNCONNECTED ? { ...unread, unconnected: true } : unread;
}

/** One of the app's shared sources (`data/poll.ts`). */
export function polled<T>(make: (env: DataEnv) => Source<T>, why: string): Store<Answer<T>> {
  let made: { api: ApiClient; source: Source<T> } | null = null;
  const own = () => {
    const now = api.read();
    if (made?.api !== now) made = { api: now, source: make({ poller: defaultPoller(), api: now, userId: userId.read() }) };
    return made.source;
  };
  const watchers = new Set<() => void>();
  let activeStop: (() => void) | null = null;
  let lingerTimer: ReturnType<typeof setTimeout> | null = null;
  let flushSelf: (() => void) | null = null;
  let watchScope = scopeVersion;
  const notify = () => {
    for (const watcher of Array.from(watchers)) if (watchers.has(watcher)) watcher();
  };
  const teardown = () => {
    if (lingerTimer !== null) {
      clearTimeout(lingerTimer);
      lingerTimer = null;
    }
    if (flushSelf) {
      handovers.delete(flushSelf);
      flushSelf = null;
    }
    activeStop?.();
    activeStop = null;
  };
  const snapshot: Store<Loadable<T>> = {
    read: () => own().getSnapshot(),
    watch(onChange) {
      const ownCb = () => onChange();
      watchers.add(ownCb);
      watchScope = scopeVersion;
      if (lingerTimer !== null) {
        clearTimeout(lingerTimer);
        lingerTimer = null;
      }
      if (flushSelf) {
        handovers.delete(flushSelf);
        flushSelf = null;
      }
      if (activeStop === null) {
        let current = own();
        let stopSource = current.subscribe(notify);
        const stopApi = api.watch(() => {
          const next = own();
          if (next !== current) {
            current = next;
            stopSource();
            stopSource = next.subscribe(notify);
            notify();
          }
        });
        activeStop = () => {
          stopApi();
          stopSource();
        };
      }
      let gone = false;
      return () => {
        if (gone) return;
        gone = true;
        watchers.delete(ownCb);
        if (watchers.size > 0) return;
        if (watchScope !== scopeVersion) {
          teardown();
          return;
        }
        flushSelf = teardown;
        handovers.add(teardown);
        lingerTimer = setTimeout(teardown, HANDOVER_MS);
      };
    },
  };
  return derive((get) => {
    const one = get(snapshot);
    if (one.status === 'ready') return { value: one.data, at: one.asOf };
    return one.status === 'loading' ? LOADING : { missing: 'unread', why };
  });
}

// ---------------------------------------------------------------- the venue

const MARKETS_MS = 5_000;
/**
 * Every market with its rules and figures, as the desk reads it. Only a confirmed person gets it. The marks in it come live, the rest once a minute,
 * and all of it every 5 seconds while the live marks are away.
 */
const privateListing = read('venue-markets', (signal) => venueApi(api.read()).markets(signal), MARKETS_MS, liveMarks());
// Account views can stay mounted through sign-out. Drop their shared subscription, leaving public quotes alone.
export const listing = derive((get) => (get(userId) === null ? { data: null, failure: null, at: 0 } : get(privateListing)));

/** What this person must do first before the services show them more than the public market: nothing when null. */
export const firstStep = derive((get): 'sign-in' | 'verify' | null => {
  if (get(userId) === null) return 'sign-in';
  const { data, failure } = get(listing);
  return !data && failure && isVerifyFirst(failure) ? 'verify' : null;
});
export const venue: Store<VenueApi> = derive((get) => (get(firstStep) ? publicVenueApi(get(api)) : venueApi(get(api))));

const STATUS_RETRY_MS = 4_000;
export const statusRead = (user: string) =>
  read(
    `next-venue-status:${user}`,
    async (signal) => {
      const now = await venue.read().status(signal);
      if (!now.ok) return now;
      // it is there and its exchange isn't yet, as in the first seconds after a start: nobody waits a minute to trade again
      const soon = now.data.enabled && !now.data.available ? { againMs: STATUS_RETRY_MS } : {};
      return { ok: true, data: { value: now.data, asOf: new Date().toISOString() }, ...soon };
    },
    60_000,
    undefined,
    STATUS_RETRY_MS,
  );
/** The venue as it is now, or null while nobody knows or when it takes nothing. `closed` says why. */
export const venueStatus = derive((get): { up: VenueUp | null; closed: string | null } => {
  const user = get(userId);
  if (user === null) return { up: null, closed: null };
  const { data } = get(statusRead(user));
  if (!data) return { up: null, closed: null };
  if (!data.value.enabled) return { up: null, closed: 'Trading is switched off here.' };
  return data.value.available ? { up: data.value, closed: null } : { up: null, closed: data.value.refusal.detail };
});

/**
 * What the exchange said of itself last, for what doesn't change because it is silent or closed for a moment: which dollars it takes and pays
 * out, and where. Null: trading is switched off here. While nobody knows it, the dollars in a wallet can't be told from a coin that calls itself so.
 */
export const describedBy = (status: (get: Get) => Answer<VenueStatus>): Store<Answer<VenueUp | null>> => {
  let last: { value: VenueUp; at: number } | null = null;
  return derive((get) => {
    const now = status(get);
    if (!has(now)) return now;
    if (!now.value.enabled) return { ...now, value: null };
    if (now.value.available) return (last = { ...now, value: now.value });
    return last ? { ...last, late: true } : { missing: 'unread', why: now.value.refusal.detail };
  });
};
const described = perKey((user) => describedBy((get) => answered(get(statusRead(user)))));
export const venueSays = derive((get): Answer<VenueUp | null> => {
  const user = get(userId);
  return user === null ? LOADING : get(described(user));
});

const meRead = (user: string) =>
  read(
    `next-me:${user}`,
    async () => {
      const me = await fetchMe(api.read());
      if (me.kind !== 'ok') return { ok: false, reason: 'error', message: 'Your name could not be read.' };
      return { ok: true, data: { value: me, asOf: new Date().toISOString() } };
    },
    300_000,
    undefined,
    10_000,
  );
export const me = derive((get) => {
  const user = get(userId);
  const one = user === null ? null : get(meRead(user)).data?.value;
  return one && one.userId === user ? one : null;
});

// ---------------------------------------------------------------- the wallet

/** The wallet this tab signs with: the same connection, remembered in the same place, as always. */
export const wallet = createWalletConnection(browserStore());
export const walletNow: Store<ReturnType<typeof wallet.getState>> = { read: wallet.getState, watch: wallet.subscribe };
let lastWalletAddress = walletNow.read().address;
walletNow.watch(() => {
  const next = walletNow.read().address;
  if (next !== lastWalletAddress) {
    lastWalletAddress = next;
    flushHandovers();
  }
});

const keptChoice = keeper(userId)<string | null>('wallet', null);
/** The other wallet they chose to trade with on this device, by the name it signs with; null: the one we made. */
export const choice: Store<string | null> & { set(next: string | null): void } = {
  read() {
    const now = keptChoice.read();
    return 'value' in now ? now.value : null;
  },
  watch: keptChoice.watch,
  set: keptChoice.set,
};
let lastChoice = choice.read();
choice.watch(() => {
  const next = choice.read();
  if (next !== lastChoice) {
    lastChoice = next;
    flushHandovers();
  }
});

const keptPasskey = keeper(userId)<string | null>('wallet-passkey', null);
/** The wallet of ours whose passkey this device has, as far as this browser knows: it opened here before, or they said so. */
export const passkeyHere = {
  is: (address: string): boolean => {
    const now = keptPasskey.read();
    return 'value' in now && now.value === address.toLowerCase();
  },
  set: (address: string): void => void keptPasskey.set(address.toLowerCase()),
};

const keptAddress = keeper(userId, { visitor: false })<string | null>('made-wallet', null);
export const madeWallet = (user: string) =>
  read(
    `next-made-wallet:${user}`,
    async (signal) => {
      const now = await createEmbeddedWalletApi(api.read()).status(signal);
      if (!now.ok) return now;
      const address = now.data.wallet?.address.toLowerCase() ?? null;
      if (userId.read() === user && lastAddress((one) => one.read()) !== address) keptAddress.set(address);
      return { ok: true, data: { value: now.data, asOf: new Date().toISOString() } };
    },
    60_000,
    undefined,
    5_000,
  );

/** The wallet INTAFACED made for this person, with who signs for it. */
export const made = derive((get) => {
  const user = get(userId);
  return user === null ? null : (get(madeWallet(user)).data?.value ?? null);
});

const lastAddress = (get: Get): string | null => {
  const was = get(keptAddress);
  return 'value' in was ? was.value : null;
};
/**
 * The address of the last visit, for as long as nobody has said yet which one it is: what their account needs is asked for meanwhile. Only to ask: no
 * answer about it counts, is shown or goes into an order before `owner` names the same address.
 */
export const probably = derive((get): string | null => {
  const user = get(userId);
  const { status, wallets } = get(walletNow);
  if (user === null || status !== 'disconnected' || chosenOf(wallets, get(choice))) return null;
  const { data, failure } = get(madeWallet(user));
  return data || failure ? null : lastAddress(get);
});

/**
 * The address this person trades from: the connected wallet, or else the one made for them. `unknown` while that is
 * still being read, so that nobody is told they have no positions before we know whose to read.
 */
/**
 * `shut`: the wallet they chose, by name, which isn't open and won't open by itself. `unread`: nobody could say which wallet is theirs. Both end
 * the waiting: what hangs on the address says why it isn't there.
 */
export interface Owner {
  readonly address: string | null;
  readonly unknown: boolean;
  readonly shut?: string;
  readonly unread?: true;
}
export const owner = derive((get): Owner => {
  const user = get(userId);
  if (user === null) return { address: null, unknown: get(asking) };
  // Whatever network it is on: it is the one an order goes out from, and signing asks it to change its network.
  const { status, address, wallets } = get(walletNow);
  if (status === 'connected' && address) return { address: address.toLowerCase(), unknown: false };
  // Theirs isn't open yet: the money of the one we made isn't what they asked to see.
  const theirs = chosenOf(wallets, get(choice));
  if (theirs) {
    get(shutWallet);
    const shut = (status === 'connecting' || status === 'disconnected') && isShut(theirs.info.rdns);
    return { address: null, unknown: true, ...(shut ? { shut: walletName(theirs.info.name) } : {}) };
  }
  const { data, failure } = get(madeWallet(user));
  const own = data?.value.wallet?.address;
  if (own) return { address: own.toLowerCase(), unknown: false };
  const unread = !data && !!failure && heldReadSeconds(failure) === null;
  return { address: null, unknown: !data || status === 'restoring', ...(unread ? { unread } : {}) };
});
