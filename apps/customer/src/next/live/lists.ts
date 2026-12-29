/**
 * A person's lists of markets, kept with their account: the same record the rest of the app keeps them in, so a list made here is there
 * too. What changes is said, never the whole record, so another tab or machine loses nothing. The first list is the watchlist.
 */
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import {
  WATCHLIST_HARD_SYMBOL_MAX,
  WATCHLIST_MAX_LISTS,
  WATCHLISTS_NAMESPACE,
  watchlistsPreferenceSchema,
  watchlistsRequestId,
  watchlistsValueSchema,
  type WatchlistsValue,
  type WatchlistValue,
} from '@intafaced/contracts/watchlists-preferences';
import { z } from 'zod';
import { addSymbol, createList, defaultSectionOf, deleteList, removeSymbol, renameList, symbolsOf } from '../../features/watchlists/model';
import { CONFLICT, rebaseAndWrite, type RecordIo } from '../../features/watchlists/rebase';
import { joinSharedRecord } from '../../features/watchlists/shared-record';
import { callAs, type ApiClient, type ApiResult } from '../../shared/api';
import type { Live, MarketId, Refused } from '../plug';
import type { Done, List, ListChange, MarketsPart } from '../plug/markets';
import { noAnswer } from './orders/words';
import { has, live, map, type Answer, type Get, type Store } from './store';

export interface ListsRecord {
  readonly version: number;
  readonly value: WatchlistsValue | null;
}
export interface ListsDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** The markets this browser keeps: for a visitor, and for an account that has no list of its own yet. */
  readonly here: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): void };
  readonly read: (user: string) => Store<Answer<ListsRecord>>;
  /** Asks for the record again, now. */
  readonly again: (user: string) => void;
}

/** Reads the record of whoever is signed in. */
export const readLists = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<ListsRecord>> =>
  callAs(api, IDENTITY_PREFERENCES_GET, { namespace: WATCHLISTS_NAMESPACE }, watchlistsPreferenceSchema, { signal });
const stored = watchlistsPreferenceSchema.extend({ outcome: z.literal('stored') });

const FIRST = { id: 'watchlist', name: 'Watchlist' } as const;
const NAME_MAX = 40;
const NO_ANSWER = 'next.lists_no_answer';
const no = (what: string, words: string): Refused => ({ refused: `next.list_${what}`, words });
const WORDS: Readonly<Record<string, Refused>> = {
  [CONFLICT]: no('changed', 'It was changed somewhere else at the same moment. Try again.'),
  [NO_ANSWER]: no('unanswered', 'No answer came, so it may be saved. Look at the list before you try again.'),
};
const UNREAD = no('unread', 'Your lists can’t be read right now, so they can’t be changed.');
const NOT_SAVED = no('kept', 'That wasn’t saved, so nothing changed. Try again.');

type Update = (latest: WatchlistsValue) => WatchlistsValue;

/** The markets of a list in this order; what the order leaves out goes last. Each stays in the part of the list it is in. */
function inOrder(list: WatchlistValue, order: readonly MarketId[]): WatchlistValue {
  const at = (symbol: string) => {
    const seat = order.indexOf(symbol);
    return seat < 0 ? order.length : seat;
  };
  return { ...list, sections: list.sections.map((one) => ({ ...one, symbols: [...one.symbols].sort((a, b) => at(a) - at(b)) })) };
}

function changed(lists: WatchlistsValue, id: string, { name, add = [], remove = [], order }: ListChange): WatchlistsValue {
  let next = name === undefined ? lists : renameList(lists, id, name);
  for (const one of remove) next = removeSymbol(next, id, one);
  for (const one of add) {
    const list = next.find((each) => each.id === id);
    if (list) next = addSymbol(next, id, defaultSectionOf(list).id, one);
  }
  return order ? next.map((list) => (list.id === id ? inOrder(list, order) : list)) : next;
}

/** Why this can't be kept, worked out on what would be written. */
function tooMuch(next: WatchlistsValue): Refused | null {
  if (next.length > WATCHLIST_MAX_LISTS) return no('many', `You can have ${WATCHLIST_MAX_LISTS} lists. Remove one first.`);
  if (next.some((list) => list.name === '')) return no('name', 'Give the list a name.');
  if (next.some((list) => list.name.length > NAME_MAX)) return no('name', `A name has at most ${NAME_MAX} letters.`);
  if (next.some((list) => symbolsOf(list).length > WATCHLIST_HARD_SYMBOL_MAX))
    return no('full', `A list holds at most ${WATCHLIST_HARD_SYMBOL_MAX} markets.`);
  return watchlistsValueSchema.safeParse(next).success ? null : no('market', 'One of these isn’t the name of a market.');
}

export function createLists({ api, userId, here, read, again }: ListsDeps) {
  /** The newest record this page has seen, or wrote. An older answer that comes in late doesn't take its place. */
  let newest: { user: string; version: number; value: WatchlistsValue; at: number } | null = null;
  /** Said and not saved yet: a screen shows it at once, and it leaves again when it couldn't be saved. */
  let unsaved: { user: string; update: Update }[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const watchers = new Set<() => void>();
  let stamp = {};
  const local: Store<object> = {
    read: () => stamp,
    watch: (onChange) => {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
  };
  const tell = () => {
    stamp = {};
    for (const watcher of watchers) watcher();
  };

  const markets = (get: Get): readonly MarketId[] => {
    const now = get(here);
    return 'value' in now ? now.value : [];
  };
  /** An account without a list gets the watchlist of this browser as its first one. Nothing is written before a person changes something. */
  const withFirst = (lists: WatchlistsValue, first: readonly MarketId[]): WatchlistsValue =>
    lists.length > 0 ? lists : changed(createList([], FIRST.name), FIRST.id, { add: first });

  function record(get: Get, user: string): Answer<{ version: number; value: WatchlistsValue }> {
    get(local);
    const now = get(read(user));
    if (newest?.user !== user) newest = null;
    if (has(now) && now.value.version >= (newest?.version ?? 0))
      newest = { user, version: now.value.version, value: now.value.value ?? [], at: now.at };
    if (!newest) return map(now, ({ version, value }) => ({ version, value: value ?? [] }));
    return { value: newest, at: newest.at, ...(!has(now) || now.late ? { late: true } : {}) };
  }
  function kept(get: Get): Answer<WatchlistsValue> {
    const user = get(userId);
    if (user === null) return { value: withFirst([], markets(get)), at: Date.now() };
    return map(record(get, user), ({ value }) =>
      unsaved.filter((one) => one.user === user).reduce((lists, { update }) => update(lists), withFirst(value, markets(get))),
    );
  }

  const list = live<readonly List[]>(
    (get) => get(userId) ?? 'visitor',
    (get) => map(kept(get), (lists) => lists.map((one) => ({ id: one.id, name: one.name, markets: symbolsOf(one) }))),
  );
  const first = live<readonly MarketId[]>(
    (get) => get(userId) ?? 'visitor',
    (get) => map(kept(get), (lists) => symbolsOf(lists[0]!)),
  );
  const peek: Get = (one) => one.read();

  /** Writes one change on the newest record. Two machines that change it at once both keep what they did. */
  async function write(user: string, update: Update): Promise<{ lists: WatchlistsValue } | Refused> {
    const start = record(peek, user);
    if (!has(start)) return UNREAD;
    const why = tooMuch(update(start.value.value));
    if (why) return why;
    const io: RecordIo<WatchlistsValue> = {
      read: async () => {
        const now = await readLists(api());
        return now.ok ? now.data : null;
      },
      write: async (next, ifVersion) => {
        const answer = await callAs(
          api(),
          IDENTITY_PREFERENCES_SET,
          { namespace: WATCHLISTS_NAMESPACE, value: next, ifVersion, clientRequestId: watchlistsRequestId(user, ifVersion, next) },
          stored,
        );
        if (answer.ok) return { ok: true, version: answer.data.version, value: answer.data.value };
        if (answer.message.includes(CONFLICT)) return { ok: false, code: CONFLICT };
        return { ok: false, code: noAnswer(answer) ? NO_ANSWER : 'refused' };
      },
    };
    const { outcome, record: now } = await rebaseAndWrite(start.value, io, update, []);
    if (now) newest = { user, ...now, at: Date.now() };
    if (!outcome.ok) {
      again(user);
      return WORDS[outcome.code] ?? NOT_SAVED;
    }
    const seat = joinSharedRecord(
      `${user}:${WATCHLISTS_NAMESPACE}`,
      () => undefined,
      () => undefined,
    );
    seat.tellOtherTabs(now!.version);
    seat.leave();
    return { lists: now!.value };
  }

  function commit(change: Update): Promise<{ lists: WatchlistsValue } | Refused> {
    const user = userId.read();
    if (user === null) return Promise.resolve(no('sign_in', 'Sign in to keep more than the watchlist.'));
    const now = here.read();
    const mine = 'value' in now ? now.value : [];
    const entry = { user, update: (lists: WatchlistsValue) => change(withFirst(lists, mine)) };
    unsaved = [...unsaved, entry];
    tell();
    const run = queue.then(() => write(user, entry.update)).catch(() => NOT_SAVED);
    queue = run;
    return run.finally(() => {
      unsaved = unsaved.filter((one) => one !== entry);
      tell();
    });
  }

  const known = (id: string): boolean => {
    const now = list.read();
    return 'value' in now && now.value.some((one) => one.id === id);
  };
  const GONE = no('gone', 'That list is gone. It was removed somewhere else.');

  async function change(id: string, what: ListChange): Promise<Done> {
    const asked = structuredClone(what);
    if (userId.read() === null) {
      if (id !== FIRST.id || asked.name !== undefined) return no('sign_in', 'Sign in to keep more than the watchlist.');
      here.set(symbolsOf(changed(withFirst([], markets(peek)), FIRST.id, asked)[0]!));
      return { done: true };
    }
    if (!known(id)) return GONE;
    let there = true;
    const answer = await commit((lists) => {
      there = lists.some((one) => one.id === id);
      return changed(lists, id, asked);
    });
    if ('refused' in answer) return answer;
    return there ? { done: true } : GONE;
  }

  const lists: MarketsPart['lists'] = {
    read: list.read,
    watch(onChange) {
      const stop = list.watch(onChange);
      // Another tab, or today's front in one, says that it wrote: then this page looks again at once.
      let seat: { leave(): void } | null = null;
      const join = () => {
        seat?.leave();
        const user = userId.read();
        seat =
          user === null
            ? null
            : joinSharedRecord(
                `${user}:${WATCHLISTS_NAMESPACE}`,
                () => again(user),
                () => again(user),
              );
      };
      join();
      const other = userId.watch(join);
      return () => {
        stop();
        other();
        seat?.leave();
      };
    },
    async make(name, first = []) {
      const add = [...first];
      const answer = await commit((all) => {
        const next = createList(all, name);
        return changed(next, next.at(-1)!.id, { add });
      });
      if ('refused' in answer) return answer;
      const made = answer.lists.at(-1)!;
      return { id: made.id, name: made.name, markets: symbolsOf(made) };
    },
    change,
    async drop(id) {
      const now = list.read();
      if ('value' in now && now.value[0]?.id === id) return no('first', 'The first list is your watchlist, and it stays.');
      if (!known(id)) return GONE;
      const answer = await commit((all) => (all[0]?.id === id ? all : deleteList(all, id)));
      return 'refused' in answer ? answer : { done: true };
    },
  };

  const watchlist: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): Promise<Done> } = {
    read: first.read,
    watch: first.watch,
    async set(next) {
      const [now, one] = [first.read(), list.read()];
      if (!('value' in now) || !('value' in one)) return UNREAD;
      const remove = now.value.filter((id) => !next.includes(id));
      return change(one.value[0]!.id, { remove, add: next.filter((id) => !now.value.includes(id)), order: next });
    },
  };
  return { lists, watchlist };
}
