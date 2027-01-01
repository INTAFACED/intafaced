/**
 * What a person calls the addresses they pay. The names are kept with their account, in the one private list of addresses our service has
 * for it, so they stand on every machine they sign in on, and nobody else can read them. A name never decides where money goes: that is
 * always the address.
 */
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import {
  ADDRESS_WATCHES_NAMESPACE,
  addressWatchesPreferenceSchema,
  PROTOCOL_WATCH_MAX,
  protocolWatchRequestId,
  upsertAddressWatch,
  WATCH_TAG_MAX,
  type AddressWatchesPreference,
  type AddressWatchesValue,
} from '@intafaced/contracts/protocol-watch-preferences';
import { z } from 'zod';
import { CONFLICT, rebaseAndWrite, type RecordIo } from '../../../features/watchlists/rebase';
import { callAs, type ApiClient, type ApiResult } from '../../../shared/api';
import { plain } from '../../base/command/match';
import type { Refused } from '../../plug';
import { has, type Answer, type Get, type Store } from '../store';

/** By address, in small letters. */
export type Names = ReadonlyMap<string, string>;
export const NOBODY: Names = new Map();

export type NamesRecord = Pick<AddressWatchesPreference, 'version' | 'value'>;
interface NamesDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  readonly read: (user: string) => Store<Answer<NamesRecord>>;
  /** Asks for the list again, now. */
  readonly again: (user: string) => void;
}

/** Reads the list of whoever is signed in. */
export const readNames = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<NamesRecord>> =>
  callAs(api, IDENTITY_PREFERENCES_GET, { namespace: ADDRESS_WATCHES_NAMESPACE }, addressWatchesPreferenceSchema, { signal });
const stored = addressWatchesPreferenceSchema.extend({ outcome: z.literal('stored') });

const ADDRESS = /^0x[0-9a-f]{40}$/;
/** What the search box reads as one of their own places, so "send 50 to savings" never means two things. */
const A_PLACE = /^(my |your )?(wallet|trading|trading account|spending|card|exchange)$/i;
const no = (what: string, words: string): Refused => ({ refused: `next.name_${what}`, words });
const NOT_SAVED = no('kept', 'That name wasn’t saved. Try again.');
/** Two names that a search reads as one are one. */
const same = (a: string, b: string) => plain(a) === plain(b);

/** Why somebody can't be called that. */
function wrong(name: string, address: string, list: AddressWatchesValue): Refused | null {
  // a name that looks like an address could be read as where the money goes
  if (/\p{Cc}/u.test(name) || /^0x/i.test(name)) return no('odd', 'Type a name, not an address.');
  if ([...name].length > WATCH_TAG_MAX) return no('long', `A name has at most ${WATCH_TAG_MAX} letters.`);
  if (plain(name) === '') return no('odd', 'A name needs a letter or a number.');
  if (A_PLACE.test(name)) return no('place', 'That name is used for one of your own accounts. Choose another.');
  if (list.some((one) => one.address !== address && same(one.tag, name))) return no('twice', `${name} is already used for somebody else.`);
  if (list.length >= PROTOCOL_WATCH_MAX && !list.some((one) => one.address === address))
    return no('full', `You can save up to ${PROTOCOL_WATCH_MAX} names. Remove one first.`);
  return null;
}

export function createNames({ api, userId, read, again }: NamesDeps) {
  /** The newest list this page has seen, or wrote. An older answer that comes in late doesn't take its place. */
  let newest: { user: string; version: number; value: AddressWatchesValue } | null = null;
  let made: { readonly from: AddressWatchesValue; readonly is: Names } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let stamp = {};
  const watchers = new Set<() => void>();
  const wrote: Store<object> = {
    read: () => stamp,
    watch: (onChange) => {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
  };

  function list(get: Get): { user: string; version: number; value: AddressWatchesValue } | null {
    get(wrote);
    const user = get(userId);
    if (user === null) return null;
    const now = get(read(user));
    if (newest?.user !== user) newest = null;
    if (has(now) && now.value.version >= (newest?.version ?? 0))
      newest = { user, version: now.value.version, value: now.value.value ?? [] };
    return newest;
  }
  /** A list that can't be read names nobody: then everybody is shown by their address, which is always right. */
  const names = (get: Get): Names => {
    const now = list(get);
    if (!now || now.value.length === 0) return NOBODY;
    // the same map for as long as no name changed: the long lists are worked out again for a new one
    if (made?.from !== now.value) made = { from: now.value, is: new Map(now.value.map((one) => [one.address, one.tag])) };
    return made.is;
  };

  async function write(address: string, name: string): Promise<{ ok: true } | Refused> {
    const start = list((one) => one.read());
    if (!start) return no('unread', 'Your saved names are unavailable right now and can’t be changed.');
    const why = name === '' ? null : wrong(name, address, start.value);
    if (why) return why;
    const { user } = start;
    const update = (latest: AddressWatchesValue): AddressWatchesValue => {
      if (name === '') return latest.filter((one) => one.address !== address);
      return upsertAddressWatch(latest, { address, tag: name, note: latest.find((one) => one.address === address)?.note ?? '' });
    };
    const io: RecordIo<AddressWatchesValue> = {
      read: async () => {
        const now = await readNames(api());
        return now.ok ? now.data : null;
      },
      write: async (value, ifVersion) => {
        const clientRequestId = protocolWatchRequestId(user, ADDRESS_WATCHES_NAMESPACE, ifVersion, value);
        const asked = { namespace: ADDRESS_WATCHES_NAMESPACE, value, ifVersion, clientRequestId };
        const now = await callAs(api(), IDENTITY_PREFERENCES_SET, asked, stored);
        if (now.ok) return { ok: true, version: now.data.version, value: now.data.value };
        return { ok: false, code: now.message.includes(CONFLICT) ? CONFLICT : 'refused' };
      },
    };
    const { outcome, record } = await rebaseAndWrite(start, io, update, []);
    if (record && userId.read() === user) newest = { user, ...record };
    stamp = {};
    for (const watcher of watchers) watcher();
    if (outcome.ok) return { ok: true };
    again(user);
    return NOT_SAVED;
  }

  /** One after the other, so that two names given quickly both stay. An empty name takes it away. */
  function call(address: string, name: string): Promise<{ ok: true } | Refused> {
    const to = address.trim().toLowerCase();
    if (!ADDRESS.test(to)) return Promise.resolve(no('address', 'Only an address can get a name.'));
    if (userId.read() === null) return Promise.resolve(no('sign_in', 'Sign in to give somebody a name.'));
    const run = queue.then(() => write(to, name.trim().replace(/\s+/g, ' '))).catch(() => NOT_SAVED);
    queue = run;
    return run;
  }
  return { names, call };
}
