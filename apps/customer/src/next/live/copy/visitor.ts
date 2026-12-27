/**
 * Somebody without an account reads a public account, sees all of it, and has it as play money as soon as they have an account: they paste it
 * once. Until then nothing is copied and nothing is saved. Our service keeps the reading for a quarter of an hour, for whoever knows the name this
 * tab made up. The tab keeps that name, because a phone often loads the page anew when they come back from their mail with the code.
 */
import { ACCOUNT_LOOK_BEFORE, ACCOUNT_LOOK_READ } from '@intafaced/contracts/trade-account-copy-procedures';
import type { ApiClient } from '../../../shared/api';
import { offeredOf } from '../../base/first-look';
import type { Book, CopyFailed, CopyFrom, CopyNow, CopyPart, Found } from '../../plug/copy';
import { cell } from '../cell';
import { derive, type Store } from '../store';
import { beforeOfOwn, type AskBefore } from './before';
import { foundOf } from './index';
import { keep, KEPT_MS, keptOne, type Kept } from './kept';
import { lookOnly } from './look-only';
import { failed, LENT_LATE, LENT_OFTEN, NONE_LENT, NOT_LENT, NOT_SENT, STANDS_ASKS, type Reading } from './words';

export interface VisitorDeps {
  api(): ApiClient;
  /** Null: nobody can say yet. */
  readonly who: Store<'visitor' | 'person' | null>;
  /** The copy of somebody who is signed in, and whether the account it goes into is there. */
  readonly theirs: CopyPart;
  readonly owner: Store<{ readonly address: string | null }>;
}

const EVERY_MS = 300;
/** One answer that got lost says nothing. So many in a row do. */
const LOST_MOST = 5;
/** The line of the past comes a moment behind the account. After that long nobody waits for it any more, and it joins what they see when it comes. */
const PAST_MS = 2_500;
const PAST_EVERY_MS = 1_000;
const PAST_MOST = 20;
/** Public history waits behind active accounts. Keep the same request cap but cover the next minute of the exchange's queue. */
const PAST_LATER_MS = 5_000;
/** Hyperliquid was silent, or very many people read at once: asked again by itself. For a visitor once, because each time they wait longer. */
const AGAIN_MS = 2_500;
const AGAIN_MOST = 4;
/** So long somebody who borrows waits for the list of the lent accounts to fill, for the list to come at all, and for the account itself. */
const LIST_MS = 8_000;
const LIST_LATE_MS = 25_000;
const LENT_MS = 45_000;
const PASSES: ReadonlySet<CopyFailed> = new Set(['no answer', 'too many people', 'not sent']);

const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));
const NOTHING: CopyNow = { at: 'none' };

export function forVisitors({ api, who, theirs, owner }: VisitorDeps): CopyPart {
  /** What they see of it. "none" as soon as it is somebody's own copy, or was closed. */
  const mine = cell<CopyNow>({ is: 'known', value: NOTHING, at: 0 });
  const say = (value: CopyNow): CopyNow => {
    mine.set({ is: 'known', value, at: Date.now() });
    return value;
  };
  const shown = (): CopyNow => {
    const now = mine.read();
    return 'value' in now ? now.value : NOTHING;
  };
  const no = (why: CopyFailed, words: string) => say({ at: 'failed', why, words, others: [], made: null });
  let kept: Kept | null = null;
  /** A newer press makes every older answer late. */
  let turn = 0;
  let was: 'visitor' | 'person' | null = null;
  let carrying = false;
  /** Signed in, and something may stand in their account already: what they pasted stays, and asks them before it takes its place. */
  let asks: string | null = null;
  let taking: Promise<CopyNow | null> | null = null;

  const put = (one: Kept | null) => {
    asks = null;
    keep((kept = one));
  };
  const drop = () => {
    turn += 1;
    put(null);
    return say(NOTHING);
  };
  const told = (reading: Reading, { looks }: Pick<Kept, 'looks'>): CopyNow => {
    if (reading.state === 'waiting' || reading.state === 'reading') return { at: 'reading', ahead: reading.ahead, made: null };
    const found = foundOf(reading);
    if (found) return { at: 'read', found, asks, refused: null, made: null, visiting: true, ...(looks && { looks }) };
    return { at: 'failed', ...failed(reading), others: reading.others, made: null };
  };

  /** Asks how far it is until it is there, and a moment longer for its past. `anew`: they just pressed. Else our service may still have it. */
  async function follow(of: Kept, anew: boolean): Promise<CopyNow | null> {
    const at = ++turn;
    const ask = (what: CopyFrom | null) => api().call(ACCOUNT_LOOK_READ, { visitor: of.visitor, ...what });
    let [answer, asked, again, lost, since] = [await ask(anew ? of.from : null), anew, false, 0, 0];
    for (;;) {
      if (at !== turn) return null;
      if (answer.ok && !answer.data.reading && !asked) {
        asked = true;
        answer = await ask(of.from);
        continue;
      }
      // What is lent changes with the day, and the number of one from before names nothing then. They typed no address, so none is called wrong.
      if (answer.ok && 'book' in of.from && answer.data.reading?.failure === 'not_an_address')
        return anew ? no('no answer', NOT_LENT) : drop();
      if (answer.ok && answer.data.reading) {
        lost = 0;
        if (anew && !again && answer.data.reading.failure === 'no_answer') {
          again = true;
          say({ at: 'reading', ahead: 0, again, made: null });
          await pause(AGAIN_MS);
          if (at !== turn) return null;
          answer = await ask(of.from);
          continue;
        }
        const next = told(answer.data.reading, of);
        const now = say(next.at === 'reading' && again ? { ...next, again } : next);
        if (now.at === 'failed') return now;
        if (now.at === 'read') {
          since ||= Date.now();
          if (now.found.history) return now;
          if (Date.now() - since > PAST_MS) {
            void past(of, at);
            return now;
          }
        }
      } else if (shown().at === 'read') return shown();
      else if (answer.ok || (lost += 1) >= LOST_MOST) return no('not sent', NOT_SENT);
      await pause(EVERY_MS);
      if (at !== turn) return null;
      answer = await ask(null);
    }
  }

  /** While many people read, the past waits behind their accounts. */
  async function past(of: Kept, at: number): Promise<void> {
    for (let asked = 0; asked < PAST_MOST; asked++) {
      await pause(asked < 6 ? PAST_EVERY_MS : PAST_LATER_MS);
      if (at !== turn) return;
      const answer = await api().call(ACCOUNT_LOOK_READ, { visitor: of.visitor });
      if (at !== turn) return;
      const now = answer.ok && answer.data.reading ? told(answer.data.reading, of) : null;
      if (now?.at === 'read' && now.found.history) return void say(now);
    }
  }

  /** The same account is read for them, and the copy comes by itself where nobody has traded yet. `yes`: they were asked already, and pressed. */
  async function bring(of: Kept, at: number, yes: boolean): Promise<CopyNow | null> {
    for (let again = 0; ; again++) {
      const then = await theirs.read(of.from);
      if (at !== turn || then === null) return null;
      if (then.at === 'read' && then.asks !== null && yes) return theirs.copy();
      if (then.at !== 'failed' || !PASSES.has(then.why) || again >= AGAIN_MOST) return then;
      await pause(AGAIN_MS);
      if (at !== turn || who.read() === 'visitor') return null;
    }
  }

  /** Signed in: what they saw stays until their copy is there. */
  async function carry(of: Kept): Promise<void> {
    if (carrying) return;
    carrying = true;
    const at = turn;
    // Watched, so that it is asked for at all.
    const stop = theirs.now.watch(() => undefined);
    const settled = async (): Promise<CopyNow | null> => {
      for (;;) {
        if (at !== turn || who.read() === 'visitor' || of.until < Date.now()) return null;
        const now = theirs.now.read();
        if (owner.read().address !== null && now.is !== 'loading') return 'value' in now ? now.value : null;
        await pause(EVERY_MS);
      }
    };
    try {
      const stands = await settled();
      if (at !== turn || owner.read().address === null) return;
      // Somebody who only looked at an account and has a copy already, or may have one, didn't press for another: neither goes without a word.
      if (stands?.at !== 'none' && !of.wants) {
        asks = STANDS_ASKS;
        const seen = shown();
        if (seen.at === 'read') say({ ...seen, asks });
        return;
      }
      await bring(of, at, false);
    } finally {
      carrying = false;
      stop();
      if (at === turn && asks === null) drop();
    }
  }

  /** Their yes to that question. */
  async function take(of: Kept): Promise<CopyNow | null> {
    const at = turn;
    const stop = theirs.now.watch(() => undefined);
    try {
      return await bring(of, at, true);
    } finally {
      stop();
      if (at === turn) drop();
    }
  }

  /** Who they are changed, or the page was just opened. */
  function look(): void {
    const now = who.read();
    if (now === null) return;
    const before = was;
    was = now;
    if (now === before) return;
    // Whoever signed out leaves nothing behind for the next one.
    if (before === 'person') return void drop();
    // The page began anew, such as on the way back from their mail: what they saw is there again.
    if (before === null && (kept = keptOne())) {
      // Their sign-in ended meanwhile: they are a visitor like any other, who may also want to keep it.
      if (now === 'visitor' && kept.looks) kept = { visitor: kept.visitor, from: kept.from, wants: kept.wants, until: kept.until };
      if (now === 'visitor') say({ at: 'reading', ahead: 0, made: null });
      void follow(kept, false);
    }
    if (now === 'person' && kept && !kept.looks) void carry(kept);
  }

  const now = derive((get) => {
    const own = get(mine);
    const is = get(who);
    if (is === 'visitor') return own;
    // On their way in they still look at what they read before.
    if ('value' in own && own.value.at === 'read') return own;
    return get(theirs.now);
  });
  let watching = 0;
  let stop: () => void = () => undefined;
  const visits = () => who.read() === 'visitor';
  const ofOwn = beforeOfOwn(api, owner);
  const looking = () => !!kept?.looks && shown().at === 'read';
  const asking = () => asks !== null && shown().at === 'read';
  /** For a reading that our service forgot, the one it made of the same account since: it takes a new version while somebody looks around. */
  const since = new Map<string, { readonly visitor: string; readonly id: string; readonly done: boolean }>();
  /** Whose reading it is counts, not who they are: on their way in they still look at what they read as a visitor. */
  const before =
    (found: Found): AskBefore =>
    async (reading) => {
      const of = shown().at === 'read' ? kept : null;
      const from: CopyFrom | null = of?.from ?? (found.book ? { book: found.book } : found.address ? { address: found.address } : null);
      // Read again it gets a name of its own, and never that of the account they have here: a reading for that one may become a copy.
      const last = since.get(reading) ?? { visitor: of?.visitor ?? crypto.randomUUID(), id: reading, done: true };
      const { visitor } = last;
      const answer =
        !of && last.id === reading ? await ofOwn(reading) : await api().call(ACCOUNT_LOOK_BEFORE, { visitor, reading: last.id });
      const stands = now.read();
      const shows = 'value' in stands && stands.value.at === 'read' && stands.value.found.reading === reading;
      if (!answer?.ok || answer.data.before || !from || !shows) return answer;
      let next = await api().call(ACCOUNT_LOOK_READ, { visitor });
      if (next.ok && !next.data.reading) next = await api().call(ACCOUNT_LOOK_READ, { visitor, ...from });
      if (!next.ok) return next;
      const one = next.data.reading;
      const done = one?.state === 'done';
      if (!one || one.state === 'failed' || (done && last.done && one.id === last.id)) return answer;
      since.set(reading, { visitor, id: one.id, done });
      return { ok: true, data: { before: { state: 'coming', lent: 'book' in from, from: null, closed: [], fills: [] } } };
    };
  /** One of those that are lent now, and another one than they look at already. They are asked for only while somebody waits for them. */
  async function lent(): Promise<Book | null | undefined> {
    const stop = theirs.books?.watch(() => undefined);
    try {
      let empty = Number.POSITIVE_INFINITY;
      for (const late = Date.now() + LIST_LATE_MS; ; await pause(EVERY_MS)) {
        const list = theirs.books?.read();
        const all = list && 'value' in list ? list.value : [];
        const stands = kept && 'book' in kept.from ? kept.from.book : null;
        const one = offeredOf(all.filter(({ id }) => id !== stands)) ?? offeredOf(all);
        if (one || !list) return one;
        // Nobody can say that none is offered before the list has come.
        if ('value' in list) empty = Math.min(empty, Date.now() + LIST_MS);
        if (Date.now() >= empty) return undefined;
        if (Date.now() >= late) return null;
      }
    } finally {
      stop?.();
    }
  }
  return {
    ...theirs,
    desk: (plug, found) => lookOnly(plug, found, { mayRead: visits, before: before(found) }),
    now: {
      read: now.read,
      watch(onChange) {
        if (watching++ === 0) {
          stop = who.watch(look);
          look();
        }
        const own = now.watch(onChange);
        return () => {
          own();
          if (--watching === 0) stop();
        };
      },
    },
    async read(from) {
      if (!visits()) {
        drop();
        return theirs.read(from);
      }
      const what: CopyFrom = 'book' in from ? { book: from.book } : { address: from.address.slice(0, 200) };
      const next = { visitor: kept?.visitor ?? crypto.randomUUID(), from: what, wants: false, until: Date.now() + KEPT_MS };
      put(next);
      say({ at: 'reading', ahead: 0, made: null });
      return follow(next, true);
    },
    async borrow(back) {
      const book = await lent();
      if (!book) return { words: book === null ? LENT_LATE : NONE_LENT };
      const visitor = crypto.randomUUID();
      const from = { book: book.id };
      const until = Date.now() + LENT_MS;
      let [what, again, lost]: [CopyFrom | null, boolean, number] = [from, false, 0];
      for (;;) {
        const answer = await api().call(ACCOUNT_LOOK_READ, { visitor, ...what });
        what = null;
        const reading = answer.ok ? answer.data.reading : null;
        lost = answer.ok ? 0 : lost + 1;
        if (reading?.failure === 'no_answer' && !again) [what, again] = [from, true];
        else if (reading?.failure) {
          const { failure } = reading;
          return { words: failure === 'not_an_address' ? NOT_LENT : failure === 'too_often' ? LENT_OFTEN : failed(reading).words };
        }
        if (reading?.found) {
          const of: Kept = { visitor, from, wants: false, looks: { back }, until: Date.now() + KEPT_MS };
          return {
            show() {
              turn += 1;
              put(of);
              say(told(reading, of));
              void follow(of, false);
            },
          };
        }
        if (lost >= LOST_MOST) return { words: NOT_SENT };
        if (Date.now() >= until) return { words: LENT_LATE };
        await pause(EVERY_MS);
      }
    },
    async copy() {
      // Only a look: what our service last read for their own account is another one, and this is no yes to that.
      if (looking()) return shown();
      // What our service last read for their own account isn't the one on this page.
      if (kept && asking()) return (taking ??= take(kept).finally(() => (taking = null)));
      if (!visits()) return theirs.copy();
      if (kept && shown().at === 'read') put({ ...kept, wants: true, until: Date.now() + KEPT_MS });
      return shown();
    },
    async clear(yes) {
      return visits() || looking() || asking() ? drop() : theirs.clear(yes);
    },
    async forget() {
      return visits() ? drop() : theirs.forget();
    },
  };
}
