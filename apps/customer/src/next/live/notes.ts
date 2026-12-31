/** Why each trade was taken, as our service keeps it for this person and the account that stands here. */
import { TRADE_NOTES_LIST, TRADE_NOTES_WRITE } from '@intafaced/contracts/trade-notes-procedures';
import { reloadVenueReads } from '../../features/trade/venue/shared-read';
import { isPlan, notedOf } from '../base/trade-notes';
import type { MarketId, Position, Refused, Time, Trade } from '../plug';
import { CHANGED, type Noted, type Notes, type Opened, type TradeNote } from '../plug/notes';
import * as account from './account';
import { asKnown } from './market';
import { isUnconnected } from './money/copied';
import { accountOf } from './money/months-kept';
import { everyTrade, everyUntold } from './money/rooms';
import { answered, api, owner, read, userId } from './services';
import { all, derive, has, kept, live, LOADING, map, perKey, perObject, type Answer, type Store } from './store';

/** What another device wrote is here after this long. */
const EVERY_MS = 60_000;
const AGAIN_MS = 15_000;
const readKey = (whose: string) => `next-notes:${whose}`;
const accountIn = (whose: string) => whose.slice(whose.indexOf(' ') + 1);

interface Read {
  readonly notes: readonly TradeNote[];
  /** When it was asked for: what was written here after that isn't in it. */
  readonly asked: number;
}
const lists = perKey((whose) =>
  read<{ value: Read; asOf: string }>(
    readKey(whose),
    async (signal) => {
      const asked = Date.now();
      const page = await api.read().call(TRADE_NOTES_LIST, { account: accountIn(whose) }, { signal });
      return page.ok ? { ok: true, data: { value: { notes: page.data.notes, asked }, asOf: new Date().toISOString() } } : page;
    },
    EVERY_MS,
    undefined,
    AGAIN_MS,
  ),
);

/** What was written here since the list was asked for. Null: that note is gone. */
interface Wrote {
  readonly whose: string;
  readonly of: ReadonlyMap<string, { readonly note: TradeNote | null; readonly at: number }>;
}
let last: Wrote = { whose: '', of: new Map() };
const watchers = new Set<() => void>();
const wrote: Store<Wrote> = {
  read: () => last,
  watch(onChange) {
    watchers.add(onChange);
    return () => void watchers.delete(onChange);
  },
};
function say(whose: string, trade: string, note: TradeNote | null): void {
  last = { whose, of: new Map([...(last.whose === whose ? last.of : []), [trade, { note, at: Date.now() }]]) };
  for (const tell of watchers) tell();
}

/** The person and the account. */
const whose = derive((get): string | null => {
  const [user, { address }] = [get(userId), get(owner)];
  const one = user === null || address === null ? null : accountOf(get, address);
  return one === null ? null : `${user} ${one}`;
});
const standing = derive((get): Answer<readonly TradeNote[]> => {
  if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see your notes.' };
  const one = get(whose);
  if (one === null) return isUnconnected(get) ? { value: [], at: Date.now() } : LOADING;
  const now = answered(get(lists(one)));
  const { whose: of, of: changed } = get(wrote);
  if (of !== one) return map(now, (value) => value.notes);
  return map(now, ({ notes, asked }) => {
    const mine = [...changed].filter(([, { at }]) => at >= asked);
    const names = new Set(mine.map(([name]) => name));
    return [...mine.flatMap(([, { note }]) => note ?? []), ...notes.filter((one) => !names.has(one.trade))];
  });
});

type Gone = readonly { readonly market: MarketId; readonly at: Time }[];
interface From {
  readonly whose: string;
  readonly notes: readonly TradeNote[];
  readonly trades: readonly Opened[] | null;
  readonly untold: Gone;
}
const placed = kept(({ whose, notes, trades, untold }: From): Noted => ({ whose, ...notedOf(notes, trades, untold) }));
const NONE: readonly never[] = [];
const began = ({ market, openedAt }: { market: MarketId; openedAt: Time }): Opened => ({ market, openedAt });
/** All trades there were, and those that are open now: their list comes anew with every price, and when they began stays the same. */
const everyOpened = perObject((trades: readonly Trade[]) => trades.map(began));
const openNow = kept(({ positions }: { positions: readonly Position[] }) => ({
  began: positions.flatMap(({ market, openedAt }) => (openedAt === null ? [] : [{ market, openedAt }])),
  // The exchange doesn't list how it began, so a note from before now may be about it.
  blind: positions.flatMap(({ market, openedAt }) => (openedAt === null ? [{ market, at: Infinity }] : [])),
}));
const joined = kept(({ was, now }: { was: readonly Opened[]; now: readonly Opened[] }) => [...was, ...now]);
const lost = kept(({ untold, blind }: { untold: Gone; blind: Gone }) => [...untold, ...blind]);

const noted: Notes['read'] = live<Noted>(account.whose, (get) => {
  const now = get(standing);
  const of = get(whose) ?? '';
  // Every trade there ever was is a long list, so it is asked for only where a note waits for its trade.
  if (!has(now) || !now.value.some(isPlan)) return map(now, (notes) => placed({ whose: of, notes, trades: null, untold: NONE }));
  const every = all(
    [asKnown(get(everyTrade)), asKnown(get(everyUntold)), asKnown(get(account.positions))],
    (trades, untold, positions) => ({ was: everyOpened(trades), untold, open: openNow({ positions }) }),
  );
  return map(now, (notes) => {
    if (!has(every)) return placed({ whose: of, notes, trades: null, untold: NONE });
    const { was, untold, open } = every.value;
    return placed({ whose: of, notes, trades: joined({ was, now: open.began }), untold: lost({ untold, blind: open.blind }) });
  });
});

const no = (what: string, words: string): Refused => ({ refused: `next.note_${what}`, words });
async function write(note: Parameters<Notes['write']>[0], was: TradeNote | null, typedFor: string): ReturnType<Notes['write']> {
  const one = whose.read();
  if (one === null) return no('sign_in', 'Sign in to write a note.');
  if (one !== typedFor) return no('other_account', 'You are on another account now, so this wasn’t saved.');
  const input = {
    account: accountIn(one),
    trade: note.trade,
    market: note.market,
    setup: note.setup?.trim().replace(/\s+/g, ' ') || null,
    words: note.words.trim(),
    was: was?.at ?? null,
  };
  const done = await api
    .read()
    .call(TRADE_NOTES_WRITE, input)
    .catch(() => null);
  if (done?.ok) {
    // A note that waits for its trade is named there, by our service's clock: this device's may be wrong.
    say(one, done.data.note?.trade ?? note.trade, done.data.note);
    return { ok: true };
  }
  if (done?.code === 'trade.note_changed') {
    reloadVenueReads(readKey(one));
    return { refused: CHANGED, words: 'It was changed on another device.' };
  }
  if (done?.code === 'trade.notes_full') return no('full', 'This account has all the notes it can hold. Take an old one away first.');
  // Sent once more it changes nothing where the first one arrived.
  return no('unsaved', 'That wasn’t saved. Try again.');
}
export const notes: Notes = { read: noted, write };
