/** A public account of the real exchange as this person's play money (`plug/copy.ts`). Our service does it. This follows it and says how far it is. */
import {
  ACCOUNT_COPY_CLEAR,
  ACCOUNT_COPY_FORGET,
  ACCOUNT_COPY_GET,
  ACCOUNT_COPY_READ,
  ACCOUNT_COPY_TAKE,
  ACCOUNT_LOOK_BOOKS,
} from '@intafaced/contracts/trade-account-copy-procedures';
import { accountChanged, accountStanding, accountTurn, UNCONNECTED, watchAccountTurns } from '../../../shared/account-stands';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Known, Live, Time } from '../../plug';
import type { Book, Copied, CopyNow, CopyPart, Found } from '../../plug/copy';
import { cell } from '../cell';
import type { Which } from '../money/copied';
import { noAnswer } from '../orders/words';
import type { Store } from '../store';
import { beforeOfOwn } from './before';
import { lookOnly } from './look-only';
import { readBook } from './read-book';
import {
  ALL_HERE,
  ASKS,
  bookOf,
  BY_KEY,
  CLEAR_ASKS,
  failed,
  historyOf,
  leftOf,
  lineOf,
  NO_ANSWER,
  NO_WALLET,
  NONE_YET,
  NOT_SENT,
  pastOf,
  REFUSED,
  ORDERS_CUT,
  RESTLESS,
  TRYING,
  turnedOf,
  type Reading,
  type View,
} from './words';

export interface CopyDeps {
  /** A deposit made by this browser can arrive on an account after it was set aside. */
  pendingElsewhere?(address: string, stands: string, paid: readonly string[]): boolean;
  api(): ApiClient;
  /** Whose play-money account it is. */
  readonly owner: Store<{ readonly address: string | null; readonly unknown: boolean }>;
  /** Another account stands there now, or its past has come, so everything that was read before is over. */
  changed(): void;
  /** Since then everything that happened is with our service. What was before is still being read. */
  coming(from: Time): void;
  /** More of it came, and nothing else changed. */
  grew(): void;
  /** How many of the times a page tells sums of are whole when everything since then is known. */
  whole(from: Time): number;
}

/** The first who asks waits while they are picked. After that they stay for half an hour. */
const BOOKS_MS = 3_000;
const BOOKS_LATER_MS = 60_000;
/** While it is being read, and while the copy is made behind it. */
const EVERY_MS = 300;
/** The last days and the line from the first day come with the account, or some seconds later while many people copy. Somebody looks at them. */
const SOON_ASKED = 40;
/** The oldest comes behind it in a minute or two, and nobody waits for it. */
const PAST_EVERY_MS = 2_000;
const PAST_ASKED = 150;
const PAST_LATE_MS = 15_000;
const LINE_ASKED_MOST = 60;
/** One answer that got lost says nothing. So many in a row do. */
const LOST_MOST = 5;
/** So long a press goes on by itself while our service doesn't answer. Its door is closed for some seconds whenever a new version of it starts. */
const INSIST_MS = 45_000;
const INSIST_EVERY_MS = 1_000;
/** The total needs this answer. Retry soon after a brief outage, then back off while the venue stays unavailable. */
const AGAIN_MS = 5_000;
const UNAVAILABLE_MS = 5 * 60_000;

/** Sleeps `ms`, pausing while the tab is hidden and waking immediately once visible again. */
export async function waitVisible(ms: number): Promise<void> {
  await new Promise((go) => setTimeout(go, ms));
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden' || typeof document.addEventListener !== 'function') return;
  await new Promise<void>((go) => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', onVis);
      go();
    };
    document.addEventListener('visibilitychange', onVis);
  });
}

type Source = Pick<
  NonNullable<View['copy']>,
  'address' | 'at' | 'steady' | 'ordersCut' | 'there' | 'here' | 'elsewhere' | 'left' | 'leftInAll' | 'turned'
>;
const sourceOf = (one: Source, reading: Reading | null) => ({
  address: one.address,
  byKey: reading?.byKey ? BY_KEY : null,
  others: reading?.others ?? [],
  at: Date.parse(one.at),
  restless: one.steady ? null : RESTLESS,
  ordersCut: one.ordersCut ? ORDERS_CUT : null,
  there: one.there,
  here: one.here,
  elsewhere: one.elsewhere,
  left: one.left.map(leftOf),
  leftInAll: one.leftInAll,
  turned: one.turned.map(turnedOf),
  line: lineOf(one),
});

export function foundOf(reading: Reading): Found | null {
  const { found } = reading;
  if (!found) return null;
  return {
    ...sourceOf(found, reading),
    reading: reading.id,
    book: reading.book ?? null,
    history: historyOf(reading),
    dollars: found.dollars,
    trades: found.positions.map(({ symbol, leverage, ...trade }) => ({ ...trade, market: symbol, leverage: String(leverage) })),
    orders: found.orders.map(({ symbol, price, limit, placedAt, ...order }) => ({
      ...order,
      market: symbol,
      price: limit ? price : null,
      placed: Date.parse(placedAt),
    })),
    coins: found.coins,
  };
}

const running = ({ reading, copy, refused }: View): boolean =>
  reading !== null &&
  (reading.state === 'waiting' ||
    reading.state === 'reading' ||
    (reading.state === 'done' && refused === null && copy?.reading !== reading.id));

const comes = (view: View | null): boolean => view?.copy?.past?.state === 'coming';
const older = (view: View | null): boolean => view?.copy?.past?.older === true;
function hereFrom(view: View | null): Time {
  if (comes(view)) return NONE_YET;
  const from = older(view) ? view?.copy?.past?.fundingFrom : null;
  return from ? Date.parse(from) : ALL_HERE;
}
/** A borrowed account can have a public line even though its address is withheld. */
const lacksLine = (view: View | null): boolean => {
  return view?.reading?.found?.history === null;
};

type Press = 'read' | 'copy' | 'clear' | 'forget';

/** Nobody knows whether it arrived, or it never reached our service. A refusal is an answer. */
export const lost = (answer: ApiResult<unknown>): boolean =>
  noAnswer(answer) || (!answer.ok && answer.reason === 'error' && (answer.status ?? 0) >= 500);

function madeOf({ reading, copy, chart }: View): Copied | null {
  if (!copy) return null;
  const { positions: trades, orders, coins, copiedAt, past } = copy;
  const of = reading?.id === copy.reading ? reading : null;
  return {
    ...sourceOf(copy, of),
    ...(copy.address === null && chart ? { chart: historyOf({ found: { ...copy, history: chart }, others: [] }) } : {}),
    copied: Date.parse(copiedAt),
    trades,
    orders,
    coins,
    past: past && pastOf(past),
  };
}

/** `pressed`: the last press on this page. Without one, a reading that failed on an earlier visit is no news any more. */
function nowOf(view: View, pressed: Press | null): CopyNow {
  const { reading, copy, refused } = view;
  const made = madeOf(view);
  const no = refused === null || refused === 'has_traded' ? null : REFUSED[refused];
  // What the service refuses belongs to the press it answers, also while another account is waiting for its yes.
  if (reading && copy?.reading !== reading.id && !(pressed === 'clear' && made)) {
    if (reading.state === 'waiting' || reading.state === 'reading') return { at: 'reading', ahead: reading.ahead, made };
    const found = foundOf(reading);
    if (found) return { at: 'read', found, asks: refused === 'has_traded' ? ASKS : null, refused: no, made };
    if (pressed) return { at: 'failed', ...failed(reading), others: reading.others, made };
  }
  if (pressed === 'copy' && refused === 'read_again')
    return { at: 'failed', why: 'too long ago', words: REFUSED.read_again, others: [], made };
  if (!made) return { at: 'none' };
  const found = reading && copy?.reading === reading.id ? foundOf(reading) : null;
  const clearing = pressed === 'clear';
  return { at: 'copied', made, found, asks: clearing && refused === 'has_traded' ? CLEAR_ASKS : null, refused: clearing ? no : null };
}

/** `which`: the account our service last said stands there. It is asked for as long as somebody watches this or `now`. */
export function createCopy({
  api,
  owner,
  changed,
  coming,
  grew,
  whole,
  pendingElsewhere,
}: CopyDeps): CopyPart & { readonly which: Store<Known<Which | null>> } {
  const now = cell<CopyNow>();
  const which = cell<Which | null>();
  let whose: string | null = null;
  let view: View | null = null;
  let pressed: Press | null = null;
  let last: CopyNow = { at: 'none' };
  /** A newer press, or another person, makes every older answer late. */
  let turn = 0;
  let revision = 0;
  let again = AGAIN_MS;
  let watching = 0;
  /** The last change of the account behind this address that was looked into, and how many presses are on their way. */
  let changedAt = 0;
  let pressing = 0;
  /** The exchange had named an account behind this address when our service was asked for the last time. */
  let hadAccount = false;

  const say = (value: CopyNow) => now.set({ is: 'known', value: (last = value), at: Date.now() });
  /** The account they were asked about, or the copy they wanted to clear, still stands there. */
  const stays = (words: string) => {
    if (last.at === 'copied' || last.at === 'read') say({ ...last, refused: words });
  };
  const notSent = (words: string) => say({ at: 'failed', why: 'not sent', words, others: [], made: view && madeOf(view) });
  const show = (next: View, history = false) => {
    const before = view;
    const [came, waits] = [comes(before), comes(next)];
    view = next;
    const value = {
      account: next.stands,
      copy: next.copy !== null,
      paidElsewhere: next.paidElsewhere ?? null,
      ...(next.copy ? { readAt: Date.parse(next.copy.at) } : {}),
    };
    which.set({ is: 'known', value, at: Date.now() });
    // the total of the one before doesn't stand until the exchange answers again
    if (whose !== null && before && before.stands !== next.stands) accountChanged(whose, next.stands);
    if (waits) coming(NONE_YET);
    // A late chart for the same account leaves the question in place. Another account or reading needs its own yes.
    const result = nowOf(next, pressed);
    if (
      !before ||
      before.stands !== next.stands ||
      before.copy?.reading !== next.copy?.reading ||
      (result.at === 'read' && before.reading?.id !== next.reading?.id)
    )
      revision++;
    const state = result.at === 'read' || result.at === 'copied' ? { ...result, revision } : result;
    // Only the Clear response carries the question. A later history read cannot answer it.
    if (history && last.at === 'copied' && last.revision === revision && state.at === 'copied' && !state.refused && !last.refused)
      state.asks = last.asks;
    // The public read expires independently of the copy. A later poll about the old fills can no longer
    // return the line. Keep it for this copy only, without putting the expired reading back into the API view.
    const prior = last.at === 'copied' || last.at === 'read' ? last.found : null;
    const reading = last.at === 'copied' ? before?.copy?.reading : before?.reading?.id;
    if (
      state.at === 'copied' &&
      !state.found?.history &&
      prior?.history &&
      prior.address &&
      prior.address === state.made.address &&
      reading === next.copy?.reading &&
      (last.at !== 'copied' || last.made.copied === state.made.copied)
    ) {
      say({ ...state, found: { ...(state.found ?? prior), history: prior.history } });
    } else say(state);
    // once its past is there, everything that shows it is read again
    if (before && (before.stands !== next.stands || (came && !waits))) changed();
    // only now: until everything was read again, what stands there is still without that past
    if (!waits) coming(hereFrom(next));
    if (before?.stands === next.stands && !came && hereFrom(next) < hereFrom(before)) grew();
  };

  /** The line can arrive after the positions, even on a copy that came by itself. */
  async function awaitPast(mine: number, of: string): Promise<void> {
    const looked = (asked: number) =>
      comes(view) || (asked < LINE_ASKED_MOST && (last.at === 'read' || last.at === 'copied') && lacksLine(view));
    const waitingForDeposit = () => view?.paidElsewhere && pendingElsewhere?.(of, view.stands, view.paidElsewhere);
    for (let asked = 0; looked(asked) || older(view) || (asked < PAST_ASKED && waitingForDeposit()); asked++) {
      const everyMs = asked < SOON_ASKED && looked(asked) ? EVERY_MS : asked < PAST_ASKED ? PAST_EVERY_MS : PAST_LATE_MS;
      await waitVisible(everyMs);
      if (mine !== turn) return;
      const answer = await api().call(ACCOUNT_COPY_GET, { owner: of });
      if (mine !== turn) return;
      if (!answer.ok) continue;
      // the newest comes first, so a week is whole long before a year is
      const came = [comes, older, lacksLine].some((misses) => misses(view) && !misses(answer.data));
      const deposited =
        answer.data.stands === view?.stands && answer.data.paidElsewhere?.some((ref, i) => view?.paidElsewhere?.[i] !== ref);
      if (deposited || came || whole(hereFrom(answer.data)) > whole(hereFrom(view))) show(answer.data, true);
    }
  }

  /** Asks how far it is until nothing more happens by itself. `most`: so many lost answers in a row are the end of it. */
  async function follow(mine: number, of: string, most = view ? LOST_MOST : 1): Promise<void> {
    for (let lost = 0; ;) {
      const answer = await api().call(ACCOUNT_COPY_GET, { owner: of });
      if (mine !== turn) return;
      if (answer.ok) {
        again = AGAIN_MS;
        lost = 0;
        show(answer.data);
        if (!running(answer.data)) return;
      } else if ((lost += 1) >= most) {
        coming(ALL_HERE);
        // it said so itself: an account that this wallet isn't connected to can't stand here, copied or not
        if (view === null && !answer.ok && answer.code === UNCONNECTED) which.set({ is: 'known', value: null, at: Date.now() });
        if (pressed) notSent(NOT_SENT);
        else now.set({ is: 'unknown', why: NOT_SENT });
        if (!pressed || view?.stands !== accountStanding(of)) void later(mine, of);
        return;
      }
      await new Promise((go) => setTimeout(go, EVERY_MS));
      if (mine !== turn) return;
    }
  }

  async function later(mine: number, of: string): Promise<void> {
    if (which.read().is === 'loading') which.set({ is: 'unknown', why: NOT_SENT });
    await waitVisible(again);
    if (mine !== turn) return;
    again = Math.min(again * 2, UNAVAILABLE_MS);
    await follow(mine, of);
    if (mine === turn) void awaitPast(mine, of);
  }

  /**
   * A press whose answer got lost. What our service shows says whether it arrived, and until it did it is sent again: it names the copy or the
   * reading it is about, so it does its thing once. Null: a newer press counts. `heard`: our service answered in the end.
   */
  async function insist(
    mine: number,
    of: string,
    send: (api: ApiClient, of: string) => Promise<ApiResult<View>>,
    arrived: (then: View) => boolean,
  ): Promise<{ readonly answer: ApiResult<View>; readonly heard: boolean } | null> {
    const until = Date.now() + INSIST_MS;
    for (let asked = 0; ; asked++) {
      const now = await api().call(ACCOUNT_COPY_GET, { owner: of });
      if (mine !== turn) return null;
      if (now.ok && arrived(now.data)) return { answer: now, heard: true };
      // it is there again, and the press isn't: that goes at once, and a second time only after a while
      if (!now.ok || asked > 0) {
        stays(TRYING);
        await new Promise((go) => setTimeout(go, INSIST_EVERY_MS));
        if (mine !== turn) return null;
      }
      const answer = await send(api(), of);
      if (mine !== turn) return null;
      if (!lost(answer) || Date.now() >= until) return { answer, heard: now.ok || !lost(answer) };
    }
  }

  /**
   * Every call here may be sent twice and does its thing once. So a lost answer is looked up, and only a reading is never sent again by itself: it
   * would be another one. `arrived`: what our service shows then is the work of this press, and not what stood there already.
   */
  async function press(
    how: Press,
    send: (api: ApiClient, of: string) => Promise<ApiResult<View>>,
    arrived: (then: View) => boolean,
  ): Promise<CopyNow | null> {
    look();
    const of = whose;
    again = AGAIN_MS;
    pressed = how;
    if (of === null) {
      notSent(NO_WALLET);
      return last;
    }
    const mine = ++turn;
    pressing += 1;
    let answer = await send(api(), of);
    let heard = true;
    if (mine === turn && how !== 'read' && lost(answer)) {
      const end = await insist(mine, of, send, arrived);
      if (end) ({ answer, heard } = end);
    }
    if (mine === turn && answer.ok) show(answer.data);
    if (mine === turn && heard && (!answer.ok || ((how === 'read' || how === 'copy') && running(answer.data)))) await follow(mine, of);
    pressing -= 1;
    if (mine !== turn) return null;
    if (!answer.ok && last.at !== 'failed' && !(view && arrived(view))) {
      // What they were asked, or the copy they wanted to clear, still stands there for another press.
      if ((how === 'copy' && last.at === 'read') || ((how === 'clear' || how === 'forget') && last.at === 'copied'))
        stays(heard ? NOT_SENT : NO_ANSWER);
      else notSent(heard ? NOT_SENT : NO_ANSWER);
    }
    void awaitPast(mine, of);
    if (heard) return last;
    const said = last;
    coming(hereFrom(view));
    // the exchange may have named another account while our service was silent
    look();
    return said;
  }

  /**
   * Another person signed in, or another wallet: what was known belongs to somebody else. The same when another tab or device copied an account or
   * cleared one: until our service has said what stands here now, nobody knows whether its past is still on its way. A press hears that by itself.
   */
  function look(): void {
    const { address } = owner.read();
    const changes = address === null ? 0 : accountTurn(address);
    const elsewhere = address === whose;
    if (elsewhere) {
      if (address === null) return;
      // a wallet that was just connected: what our service said before was about none, and its next try can be minutes away
      const said = which.read();
      const isFirst = 'value' in said && said.value === null && !hadAccount && accountStanding(address) !== null;
      if (changes === changedAt && !isFirst) return;
      if (pressing > 0) return coming(NONE_YET);
      changedAt = changes;
      if (view?.stands === accountStanding(address)) return;
    }
    [whose, changedAt] = [address, changes];
    hadAccount = address !== null && accountStanding(address) !== null;
    again = AGAIN_MS;
    view = null;
    pressed = null;
    last = { at: 'none' };
    const mine = ++turn;
    coming(elsewhere ? NONE_YET : ALL_HERE);
    now.set({ is: 'loading' } satisfies Known<CopyNow>);
    which.set({ is: 'loading' });
    if (address === null) return;
    const most = elsewhere ? LOST_MOST : 1;
    void follow(mine, address, most).then(() => (mine === turn ? awaitPast(mine, address) : undefined));
  }

  const books = cell<readonly Book[]>();
  let readers = 0;
  let asking = false;
  async function askBooks(): Promise<void> {
    if (asking) return;
    asking = true;
    while (readers > 0) {
      // Anybody may ask for them, so they are there before somebody signs in, and stay while they do.
      const answer = await api().call(ACCOUNT_LOOK_BOOKS, {});
      if (answer.ok) books.set({ is: 'known', value: answer.data.books.map(bookOf), at: Date.now() });
      else if (books.read().is !== 'known') books.set({ is: 'unknown', why: NOT_SENT });
      await waitVisible(answer.ok && answer.data.books.length === 0 ? BOOKS_MS : BOOKS_LATER_MS);
    }
    asking = false;
  }

  let stop: () => void = () => undefined;
  const watched = <T>(one: Live<T>): Live<T> => ({
    read: one.read,
    watch(onChange) {
      if (watching++ === 0) {
        const stops = [owner.watch(look), watchAccountTurns(look)];
        stop = () => stops.forEach((each) => each());
        look();
      }
      const own = one.watch(onChange);
      return () => {
        own();
        if (--watching === 0) stop();
      };
    },
  });
  return {
    which: watched(which),
    view: readBook,
    desk: (plug, found) => lookOnly(plug, found, { mayRead: () => false, before: beforeOfOwn(api, owner) }),
    books: {
      read: books.read,
      watch(onChange) {
        const own = books.watch(onChange);
        readers += 1;
        void askBooks();
        return () => {
          own();
          readers -= 1;
        };
      },
    },
    now: watched(now),
    async read(from) {
      const before = view?.reading?.id;
      const what = 'book' in from ? { book: from.book } : { address: from.address.slice(0, 200) };
      return press(
        'read',
        (to, of) => {
          say({ at: 'reading', ahead: 0, made: view && madeOf(view) });
          return to.call(ACCOUNT_COPY_READ, { owner: of, ...what });
        },
        ({ reading }) => reading !== null && reading.id !== before,
      );
    },
    async copy() {
      if (!view?.reading?.found) return last;
      const [reading, over] = [view.reading.id, last.at === 'read' && last.asks !== null ? view.stands : null];
      return press(
        'copy',
        (to, of) => to.call(ACCOUNT_COPY_TAKE, { owner: of, reading, over }),
        ({ copy }) => copy?.reading === reading,
      );
    },
    async clear(yes = false) {
      if (!view?.copy) return last;
      const { stands } = view;
      return press(
        'clear',
        (to, of) => to.call(ACCOUNT_COPY_CLEAR, { owner: of, stands, evenTraded: yes }),
        (then) => then.stands !== stands,
      );
    },
    async forget() {
      if (!view?.copy) return last;
      const { stands } = view;
      return press(
        'forget',
        (to, of) => to.call(ACCOUNT_COPY_FORGET, { owner: of, stands }),
        (then) => then.copy?.address == null,
      );
    },
  };
}
