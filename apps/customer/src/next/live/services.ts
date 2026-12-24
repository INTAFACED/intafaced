import { fetchMe } from '../../data/identity';
import { defaultPoller } from '../../data/poll';
import type { DataEnv } from '../../data/queries';
import type { Source } from '../../data/source';
import type { Loadable } from '../../data/types';
import { createEmbeddedWalletApi } from '../../features/protocol/embedded-wallet/embedded-wallet-api';
import { createWalletConnection } from '../../features/protocol/wallet/connection';
import { browserStore } from '../../features/protocol/wallet/remembered';
import { sessionApi } from '../../features/session/session-api';
import { pageSession } from '../../features/session/page-session';
import { heldReadSeconds, venueApi, type VenueApi, type VenueStatus, type VenueUp } from '../../features/trade/venue-api';
import { publicVenueApi } from '../../features/trade/venue/public-reads';
import { clockOf, venueRead, type LiveRead } from '../../features/trade/venue/venue-reads';
import { isVerifyFirst, type ApiClient, type ApiResult } from '../../shared/api';
import { chosenOf } from './chosen';
import { keeper } from './kept';
import { EXCHANGE_AWAY } from './orders/words';
import { derive, has, LOADING, perKey, type Answer, type Get, type Store } from './store';

// ---------------------------------------------------------------- who

/** The one sign-in of this browser: the same cookie, the same tabs and the same rules as the old front. */
const session = pageSession;
export const signIn: Store<ReturnType<typeof session.getState>> = { read: session.getState, watch: session.subscribe };
export const userId = derive((get) => get(signIn).session?.userId ?? null);
const accessToken = derive((get) => get(signIn).session?.accessToken);
export const api = derive((get) => sessionApi(session, get(accessToken)));

// ---------------------------------------------------------------- reads

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export interface Reading<T> {
  data: T | null;
  failure: Failure | null;
  at: number;
}

const readings = new Map<string, Store<Reading<unknown>>>();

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

/** Whoever listens hears it after this long at most, also in a window nobody sees, where no frame comes. */
const FRAME_LATE_MS = 50;
const unheard = new Set<() => void>();
let frame: number | undefined;
let frameLate: ReturnType<typeof setTimeout> | undefined;
/**
 * Answers that come within one frame wake the page once. Nothing can be drawn before that frame anyway, and an account's own reads come
 * together: each of them alone would have the same sums done again. Whoever reads in the meantime already gets the new answer.
 */
function tellWithFrame(tell: () => void) {
  unheard.add(tell);
  if (unheard.size === 1) waitForFrame();
}
function waitForFrame() {
  if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tellAll);
  frameLate = setTimeout(tellAll, FRAME_LATE_MS);
}
function tellAll() {
  if (frame !== undefined) cancelAnimationFrame(frame);
  clearTimeout(frameLate);
  frame = undefined;
  try {
    for (const one of unheard) {
      unheard.delete(one);
      one();
    }
  } finally {
    // one that failed keeps nobody else from hearing it
    if (unheard.size > 0) waitForFrame();
  }
}

/**
 * One read of our services, repeated for as long as somebody watches it. The old front's desk uses the same reads under
 * the same keys, so both fronts ask the same question in the same way.
 */
export function read<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<ApiResult<T>>,
  everyMs: number,
  live?: LiveRead<T>,
  retryMs?: number,
): Store<Reading<T>> {
  const kept = readings.get(key);
  if (kept) return kept as Store<Reading<T>>;
  const one = venueRead(key, load, everyMs, live, retryMs);
  let made: Reading<T> = { data: null, failure: null, at: 0 };
  let of: string | null = null;
  const readingNow = (): Reading<T> => {
    const { data, failure } = one.getSnapshot();
    const stamp = clockOf(data as { asOf: string } | null).asOf();
    if (made.data === data && made.failure === failure && (of === stamp || stamp === null)) return made;
    // A clock somewhere can be a little ahead of this one. Such an answer is of the moment it came, not of every moment it is looked at.
    const at = stamp === null ? 0 : stamp === of ? made.at : Math.min(Date.parse(stamp), Date.now()) || Date.now();
    of = stamp;
    return (made = { data, failure, at });
  };
  const store: Store<Reading<T>> = {
    read: readingNow,
    watch(onChange) {
      let clock: () => void = () => undefined;
      let of: unknown;
      let told = readingNow();
      const tell = () => {
        untold.delete(tell);
        unheard.delete(tell);
        told = readingNow();
        onChange();
      };
      const newer = () => {
        const now = readingNow();
        if (now === told) return;
        if (now.data === told.data && now.failure === told.failure) tellLater(tell);
        else tellWithFrame(tell);
      };
      const follow = () => {
        const { data } = one.getSnapshot();
        if (data === of) return;
        of = data;
        clock();
        clock = clockOf(data as { asOf: string } | null).watch(newer);
      };
      const stop = one.subscribe(() => {
        follow();
        // what an exchange pushes comes with a frame already (`paint-pace.ts`)
        if (one.getSnapshot().live) tell();
        else tellWithFrame(tell);
      });
      follow();
      return () => {
        untold.delete(tell);
        unheard.delete(tell);
        stop();
        clock();
      };
    },
  };
  readings.set(key, store);
  return store;
}

/** What an exchange or its adapter says about a failed read is for us ("info clearinghouseState failed"), and never for a person. */
const readWords = ({ code, message }: { code?: string; message: string }, why: string): string =>
  code === 'trade.venue.venue_down' ? EXCHANGE_AWAY : code?.startsWith('trade.venue.') ? why : message || why;

/**
 * A venue answer (`{ value, asOf }`) as this front counts it. A failed newest read makes the last good one late. One that has to
 * wait its turn is still loading: the exchange is there, and the read comes back by itself.
 */
export function answered<T>(one: Reading<{ value: T }>, why = 'It could not be read.'): Answer<T> {
  if (one.data) return { value: one.data.value, at: one.at, ...(one.failure ? { late: true } : {}) };
  return one.failure && heldReadSeconds(one.failure) === null ? { missing: 'unread', why: readWords(one.failure, why) } : LOADING;
}

/** One of the app's shared sources (`data/poll.ts`), which Home and Markets read in the old front. */
export function polled<T>(make: (env: DataEnv) => Source<T>, why: string): Store<Answer<T>> {
  let made: { api: ApiClient; source: Source<T> } | null = null;
  const own = () => {
    const now = api.read();
    if (made?.api !== now) made = { api: now, source: make({ poller: defaultPoller(), api: now, userId: userId.read() }) };
    return made.source;
  };
  const snapshot: Store<Loadable<T>> = {
    read: () => own().getSnapshot(),
    watch: (onChange) => own().subscribe(onChange),
  };
  return derive((get) => {
    const one = get(snapshot);
    if (one.status === 'ready') return { value: one.data, at: one.asOf };
    return one.status === 'loading' ? LOADING : { missing: 'unread', why };
  });
}

// ---------------------------------------------------------------- the venue

const MARKETS_MS = 5_000;
/** Every market with its rules and figures, as the desk reads it. Only a confirmed person gets it. */
export const listing = read('venue-markets', (signal) => venueApi(api.read()).markets(signal), MARKETS_MS);

/** What this person must do first before the services show them more than the public market: nothing when null. */
export const firstStep = derive((get): 'sign-in' | 'verify' | null => {
  if (get(userId) === null) return 'sign-in';
  const { data, failure } = get(listing);
  return !data && failure && isVerifyFirst(failure) ? 'verify' : null;
});
export const venue: Store<VenueApi> = derive((get) => (get(firstStep) ? publicVenueApi(get(api)) : venueApi(get(api))));

export const statusRead = (user: string) =>
  read(
    `next-venue-status:${user}`,
    async (signal) => {
      const now = await venue.read().status(signal);
      return now.ok ? { ok: true, data: { value: now.data, asOf: new Date().toISOString() } } : now;
    },
    60_000,
    undefined,
    4_000,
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

/** The wallet this tab signs with: the same connection, remembered in the same place, as in the old front. */
export const wallet = createWalletConnection(browserStore());
export const walletNow: Store<ReturnType<typeof wallet.getState>> = { read: wallet.getState, watch: wallet.subscribe };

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

export const madeWallet = (user: string) =>
  read(
    `next-made-wallet:${user}`,
    async (signal) => {
      const now = await createEmbeddedWalletApi(api.read()).status(signal);
      return now.ok ? { ok: true, data: { value: now.data, asOf: new Date().toISOString() } } : now;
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

/**
 * The address this person trades from: the connected wallet, or else the one made for them. `unknown` while that is
 * still being read, so that nobody is told they have no positions before we know whose to read.
 */
export const owner = derive((get): { address: string | null; unknown: boolean } => {
  const user = get(userId);
  if (user === null) return { address: null, unknown: get(signIn).restoring };
  // Whatever network it is on: it is the one an order goes out from, and signing asks it to change its network.
  const { status, address, wallets } = get(walletNow);
  if (status === 'connected' && address) return { address: address.toLowerCase(), unknown: false };
  // Theirs isn't open yet: the money of the one we made isn't what they asked to see.
  if (chosenOf(wallets, get(choice))) return { address: null, unknown: true };
  const { data } = get(madeWallet(user));
  const own = data?.value.wallet?.address;
  if (own) return { address: own.toLowerCase(), unknown: false };
  return { address: null, unknown: !data || status === 'restoring' };
});
