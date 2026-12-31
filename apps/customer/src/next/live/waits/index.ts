/**
 * Orders that wait for the market. Our service keeps them and follows the price, also while no page is open, and when the moment comes
 * it asks. The order goes through the one review like any other, and may be looked at as often as somebody likes: only a clear no, or the
 * order itself, ends it. Right before it leaves, our service gives it to one try, so no second tab and no other device sends it too.
 */
import { createWait, deletePriceAlert, listAlerts, type NewWait, type PriceAlert } from '../../../features/notifications/screen/notify-api';
import { settleFailure } from '../../../features/notifications/screen/alerts-model';
import {
  giveBackUnsent,
  heardOfWaits,
  inWaitTurn,
  ownTryOf,
  passWait,
  takeWaitHere,
  type WaitTry,
  waitTries,
  watchWaitTries,
} from '../../../features/notifications/plain';
import {
  behindSince,
  decidesAt,
  findOutWaits,
  isWait,
  waitState,
  type Proof,
  type VenueApi,
  type WaitProof,
  type WaitRow,
} from '../../../features/trade/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { isOld } from '../../base/old';
import type { Draft, Known, Live, Market, MarketId, Outcome, Preview, Refused, Reviewed, Underway } from '../../plug';
import type { AlertAsk } from '../../plug/markets';
import type { Wait, WaitAsk, WaitLook, Waits, When } from '../../plug/waits';
import { clock, MOVE_UNFINISHED } from '../orders/words';
import { text, type Look, type Mine } from '../say/seen';
import { sameWatch, type Watch } from '@intafaced/contracts/alert-watch';
import { live, map, type Answer, type Get, type Store } from '../store';
import { awayOf, draftOf, isMore, no, stillThere, whenOf, type Held } from './plan';
import { happensAt } from './happens';
import type { toKeep } from './keep';
import type { readThen, readWait } from './read';
import { actWords, came, waitsFor } from './words';

type Words = typeof import('../../base/conditions').whenOfWatch;
/** The words of a condition know every indicator, so they come once an order waits for one, and nobody else loads them. */
function wordsLater(): Store<Words | null> & { ask(): void } {
  let words: Words | null = null,
    asked = false;
  const hear = new Set<() => void>();
  return {
    read: () => words,
    watch: (one) => {
      hear.add(one);
      return () => hear.delete(one);
    },
    ask() {
      if (asked) return;
      asked = true;
      import('../../base/conditions').then(
        (came) => {
          words = came.whenOfWatch;
          for (const one of [...hear]) one();
        },
        () => (asked = false),
      );
    },
  };
}

/** One whose time ran out stays to be read for a day. */
const SHOWN_MS = 86_400_000;

export interface WaitsDeps {
  readonly api: () => ApiClient;
  readonly venue: () => VenueApi;
  readonly userId: () => string | null;
  readonly owner: () => string | null;
  readonly whose: (get: Get) => string;
  /** Every alert the service keeps for this person. A waiting order is one of them. */
  readonly kept: Store<Answer<readonly PriceAlert[]>>;
  /** Asks for that list again, now. */
  readonly again: () => void;
  readonly seen: () => { readonly mine: Mine; readonly look: Look; readonly all: readonly Market[] } | null;
  /** Reads one line, also while its reader is still on its way (`say/coming.ts`). */
  readonly read: typeof readWait;
  readonly readThen: typeof readThen;
  readonly toKeep: typeof toKeep;
  readonly positions: Live<readonly Held[]>;
  /** What the last read of the exchange found in this market: a review has just asked for it. Undefined: nobody knows. */
  readonly holds: (market: MarketId) => readonly Held[] | undefined;
  readonly preview: (draft: Draft) => Preview;
  readonly previewAt: (draft: Draft, market: MarketId, price: string) => Preview;
  readonly review: (draft: Draft) => Promise<Reviewed | Refused>;
  /** `first` runs right before it leaves. What it refuses doesn't go out. `leaves` hears what the exchange shows of it if it arrives. */
  readonly send: (
    reviewed: Reviewed,
    first?: () => Promise<Refused | null>,
    leaves?: (proof: Proof) => void,
    underway?: Underway,
  ) => Promise<Outcome>;
  /** A message without an order is an alert, and stands among the alerts. */
  readonly alerts: {
    make(ask: AlertAsk): Promise<{ id: string } | Refused>;
    remove(id: string): Promise<{ done: true } | Refused>;
  };
  /** What `does` is worked out from, so that it is worked out again when that changes. */
  readonly from: readonly Store<unknown>[];
}

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
const short = (owner: string): string => `${owner.slice(0, 6)}…${owner.slice(-4)}`;
const GONE = 'Its position is closed, so there is nothing left to do.';
const OVER = no(
  'over',
  'This one is over already: it was sent, or it may have been, or it was taken off the list. Nothing was sent now. Look at your orders and your position before you type it again.',
);
const MOVED_WHY =
  'You wrote it when we traded on another exchange. Its prices and your position there don’t count here, so it ended and nothing was sent.';
const MOVED = no('moved', `${MOVED_WHY} Type it again if you still want it.`);
const UNHEARD = no(
  'over',
  'This one left, and no answer came, so it may have gone out. We are finding out. Nothing was sent now: if it never arrived, it asks you again.',
);
const UNSURE = no('unread', 'Our service didn’t confirm that this order may go now, so nothing was sent. It still asks. Review it again.');
const WENT = no('sent', 'This one was sent, or it may have been, so it can’t be taken back here. Look at your orders and your position.');
const KEPT = no('kept', 'That wasn’t saved, so it may still wait. Try again.');
const FIND_OUT_MS = 3_000;

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
function failed(answer: Failed): Refused {
  const settled = settleFailure(answer);
  if (settled.kind === 'unknown')
    return no('unanswered', 'No answer came, so it may be waiting. Look at what waits before you type it again.');
  switch (settled.refusal) {
    case 'signedOut':
      return no('sign_in', 'Sign in first. Nothing waits.');
    case 'quotaReached':
      return no('many', 'You have as many alerts and waiting orders as you may have. Take one away first.');
    case 'notFound':
      return no('gone', 'It doesn’t wait any more.');
    default:
      return no('refused', 'Our service didn’t take it, so nothing waits. Try again in a moment.');
  }
}

export function createWaits(deps: WaitsDeps) {
  const words = wordsLater();
  /** Orders with a stop so far from the price, as this page worked them out. The list isn't drawn at every price, so such a stop may be an old one. */
  const reckoned = new Set<string>();
  const nameOf = (id: string, draft: Draft): string => ('stop' in draft && 'target' in draft ? `${id}|${draft.stop}|${draft.target}` : id);
  /** Alerts that were asked for in the same line as an order would be. */
  const told = new Set<string>();
  const { api, userId, owner, kept, again, positions, holds, preview, previewAt, from } = deps;
  /** Every try of this browser to send one, kept for all its tabs and past a reload. */
  const tries = (): readonly WaitTry[] => {
    const user = userId();
    return user === null ? [] : waitTries(user).list();
  };
  const tried: Store<string> = { read: () => JSON.stringify(tries()), watch: watchWaitTries };
  /** An order that our service counts as taken by a try from here that sent nothing, because an answer got lost, was never answered. */
  const answered = ({ wait }: WaitRow): boolean => Boolean(wait.answer) && ownTryOf(tries(), wait)?.is !== 'unsent';
  /** It left here, and nobody knows yet whether it arrived. */
  const unheard = (id: string): boolean => tries().some((one) => one.id === id && one.is !== 'unsent');
  /** What went out from this page: gone from the list at once, also while our service can't be read. */
  const left = new Set<string>();
  const market = (id: MarketId): Market | null => deps.seen()?.look.market(id) ?? null;

  const isOthers = ({ wait }: WaitRow): boolean => wait.owner !== null && wait.owner !== owner()?.toLowerCase();
  const others = ({ wait }: WaitRow): string => `It was written for another wallet, ${short(wait.owner ?? '')}. Connect that one first.`;

  function whyOf(row: WaitRow, state: Wait['state'], now: number, held: readonly Held[] | null): string | null {
    const { wait, expiresAt } = row;
    if (state === 'over') {
      if (wait.moved) return MOVED_WHY;
      if (row.status === 'stopped') return 'It was stopped, so it asks nothing.';
      if (row.status !== 'expired') return GONE;
      return wait.unread
        ? `Its time is over. From ${clock(wait.unread.from)} to ${clock(wait.unread.to)} nobody could ${row.watch ? 'tell whether it was so' : 'read the price'}.`
        : `Its time was over at ${clock(expiresAt ?? now)}, and it hadn’t happened.`;
    }
    if (isOthers(row)) return others(row);
    if (state === 'ready') return stillThere(wait.plan, held) ? null : 'Your position is still being read.';
    const since = behindSince(row, now);
    return since && `Nobody has looked since ${clock(since)}. The next look also reads back what happened in between.`;
  }

  function stateOf(row: WaitRow, now: number, held: readonly Held[] | null): Wait['state'] | null {
    if (left.has(row.id) || unheard(row.id)) return null;
    if (row.wait.moved) return now - Date.parse(row.wait.moved) < SHOWN_MS ? 'over' : null;
    const state = waitState(answered(row) ? row : { ...row, wait: { ...row.wait, answer: null } }, now);
    if (row.status === 'expired' && !row.wait.fired) return row.expiresAt && now - Date.parse(row.expiresAt) < SHOWN_MS ? 'over' : null;
    if (state === null) return null;
    if (state === 'stopped') return 'over';
    // Another wallet's position isn't this one's.
    // A position that is missing in a list of a while ago may have come since: that ends nothing.
    if (!isOthers(row) && stillThere(row.wait.plan, held) === false && !isOld(positions)) return 'over';
    return state === 'waiting' ? 'waiting' : 'ready';
  }

  function whenOfRow(row: WaitRow): When {
    const { watch } = row;
    if (!watch) return whenOf(row.direction, row.targetPrice, row.wait.frame);
    const said = words.read();
    if (said) return said(watch);
    words.ask();
    return { is: 'watch', watch, says: 'does what you wait for', past: 'did what you waited for', name: 'What you wait for' };
  }

  function shown(row: WaitRow, now: number, held: readonly Held[] | null): Wait | null {
    const state = stateOf(row, now, held);
    if (state === null) return null;
    const { wait } = row;
    const { plan, fired } = wait;
    const when = whenOfRow(row),
      mark = (id: MarketId) => deps.seen()?.look.mark(id) ?? null,
      there = happensAt(when, mark(row.marketId));
    const draft = draftOf(plan, wait.held, held?.find((one) => one.market === plan.symbol) ?? null, {
      price: mark(plan.symbol),
      market: market(plan.symbol),
    });
    const mine = !isOthers(row);
    if (draft && plan.do === 'order' && (plan.stopAway || plan.targetAway)) reckoned.add(nameOf(row.id, draft));
    return {
      id: row.id,
      line: wait.sentence,
      market: row.marketId,
      when,
      draft: draft && state === 'ready' && mine ? { ...draft, wait: row.id } : draft,
      words: waitsFor(row.marketId, when),
      act: draft ? actWords(draft, market, awayOf(plan)) : wait.sentence,
      mode: 'ask',
      at: Date.parse(row.createdAt),
      until: Date.parse(row.expiresAt ?? row.createdAt),
      state,
      happened: fired
        ? { at: Date.parse(fired.at), price: fired.price, words: came(row.marketId, when, fired.price), late: Boolean(fired.late) }
        : null,
      why: whyOf(row, state, now, held),
      closes: state === 'waiting' ? decidesAt(row, now) : null,
      does:
        state === 'over' || !mine || !draft
          ? null
          : state === 'ready'
            ? preview(draft)
            : there === null
              ? null
              : previewAt(draft, row.marketId, text(there)),
    };
  }

  const list = live<readonly Wait[]>(deps.whose, (get) => {
    for (const one of from) get(one);
    get(tried);
    get(words);
    const held = valueOf(get(positions));
    const now = Date.now();
    return map(get(kept), (rows) => {
      const all = rows.filter(isWait).flatMap((row) => shown(row, now, held) ?? []);
      const first = (one: Wait) => ['ready', 'waiting', 'over'].indexOf(one.state);
      return all.sort((a, b) => first(a) - first(b) || b.at - a.at);
    });
  });

  const around = () => ({ owner: owner(), market, positions: valueOf(positions.read()) });

  function look(line: string, here: MarketId | null): WaitLook | null {
    const seen = deps.seen();
    if (!seen) return null;
    return keepable(deps.read({ ...seen, now: Date.now(), at: previewAt }, line, here));
  }
  function then(watch: Watch, act: string, id: MarketId): WaitLook | null {
    const seen = deps.seen(),
      one = seen?.look.market(id);
    return seen && one ? keepable(deps.readThen({ ...seen, now: Date.now(), at: previewAt }, watch, one, act)) : null;
  }
  /** What our service would refuse is refused here, before anybody lets it wait. */
  function keepable(one: WaitLook | null): WaitLook | null {
    if (!one?.ask) return one;
    if (tells(one.ask)) return one;
    const wait = deps.toKeep(one.ask, around());
    return 'refused' in wait ? { ...one, ask: null, problem: wait.words } : one;
  }

  /** Only a message, about something else than one price: an alert like any other. */
  const tells = ({ draft, when }: WaitAsk): boolean => draft === null && when.is === 'watch';
  async function tellOf({ market: id, when, again: often }: WaitAsk): Promise<{ id: string } | Refused> {
    if (when.is !== 'watch') return no('tell', 'Only an order can wait here.');
    const { watch, name: says } = when,
      mark = deps.seen()?.look.mark(id) ?? null;
    const made = await deps.alerts.make({
      market: id,
      price: mark === null ? '1' : text(mark),
      on: { watch, says },
      ...(often ? { again: true } : {}),
    });
    if (!('refused' in made)) told.add(made.id);
    return made;
  }

  const making = new Map<string, Promise<{ id: string } | Refused>>();
  async function keep(user: string, wait: NewWait): Promise<{ id: string } | Refused> {
    const answer = await createWait(api(), wait, user);
    again();
    return answer.ok ? { id: answer.data.alert.id } : failed(answer);
  }
  async function make(asked: WaitAsk, mode: 'ask' | 'send' = 'ask'): Promise<{ id: string } | Refused> {
    const ask = structuredClone(asked);
    if (mode === 'send') return no('mode', 'It always asks you first. Nothing goes out by itself.');
    const user = userId();
    if (!user) return no('sign_in', 'Sign in first. Nothing waits.');
    if (tells(ask)) return tellOf(ask);
    const wait = deps.toKeep(ask, around());
    if ('refused' in wait) return wait;
    const { when } = ask;
    const asks: NewWait = {
      symbol: ask.market,
      ...(when.is === 'watch'
        ? { watch: when.watch }
        : { direction: when.way === 'up' ? ('above' as const) : ('below' as const), targetPrice: when.price }),
      wait,
    };
    const name = ({ symbol, direction, targetPrice, wait: { frame, plan, owner: whose } }: NewWait) =>
      JSON.stringify([symbol, direction, targetPrice, frame, whose, Object.entries(plan).sort(([a], [b]) => a.localeCompare(b))]);
    const same = `${name(asks)}${asks.watch ? JSON.stringify(asks.watch) : ''}`;
    // Two presses are one waiting order.
    const now = making.get(same);
    if (now) return now;
    const rows = kept.read();
    if (
      'value' in rows &&
      rows.value.some(
        (row) =>
          isWait(row) &&
          waitState(row, Date.now()) === 'waiting' &&
          sameWatch(row.watch ?? null, asks.watch ?? null) &&
          name({
            symbol: row.marketId,
            ...(row.watch ? {} : { direction: row.direction, targetPrice: row.targetPrice }),
            wait: row.wait,
          }) === name(asks),
      )
    )
      return no('same', 'It already waits for this.');
    const going = keep(user, asks).finally(() => making.delete(same));
    making.set(same, going);
    return going;
  }

  /** The order as our service has it now, not as a screen remembers it. Null: it keeps none by that name. */
  async function asKept(id: string): Promise<WaitRow | null | 'unread'> {
    const answer = await listAlerts(api());
    if (!answer.ok) return 'unread';
    const row = answer.data.items.find((one) => one.id === id);
    return row && isWait(row) ? row : null;
  }

  /** The one clear no. */
  async function drop(id: string): Promise<{ id: string; words?: string } | Refused> {
    const user = userId();
    if (user === null) return KEPT;
    if (told.has(id)) {
      const gone = await deps.alerts.remove(id);
      return 'refused' in gone ? gone : { id, words: 'It doesn’t tell you any more.' };
    }
    const done = await inWaitTurn(id, async () => {
      const row = await asKept(id);
      if (row === 'unread') return KEPT;
      if (!row || row.wait.answer === 'passed') return no('gone', 'It doesn’t wait any more.');
      if (answered(row) || unheard(id)) return WENT;
      if (row.wait.fired && !row.wait.moved) return null;
      const taken = await deletePriceAlert(api(), id);
      again();
      if (!taken.ok) return KEPT;
      return taken.data.deleted ? { id, words: 'It doesn’t wait any more. Nothing was sent.' } : no('gone', 'It doesn’t wait any more.');
    });
    if (done) return done;
    const passed = await passWait(api(), user, id);
    again();
    if (!passed.ok) return KEPT;
    // Another tab or device was first.
    return passed.data.alert.wait?.answer === 'opened' ? WENT : { id, words: 'Taken off your list. Nothing was sent.' };
  }

  /** Why this waiting order can't be carried out now. Read from the service itself, not from what a screen remembers. */
  async function asking(id: string, draft: Draft): Promise<WaitRow | Refused> {
    const row = await asKept(id);
    if (row === 'unread')
      return no('unread', 'What waits can’t be read right now, so we can’t tell whether this one is still yours to send. Try again.');
    if (!row) return OVER;
    const { fired, plan, moved } = row.wait;
    if (moved) return MOVED;
    if (!fired) return no('early', 'It still waits: its moment hasn’t come.');
    if (unheard(id)) return UNHEARD;
    if (answered(row)) return OVER;
    if (isOthers(row)) return no('other_wallet', others(row));
    if (!('market' in draft) || draft.market !== plan.symbol)
      return no('changed', 'This is about another market than the one that waited.');
    const there = stillThere(plan, holds(plan.symbol) ?? null);
    if (there === undefined) return no('account', 'Your position can’t be read right now. Try again in a moment.');
    return there ? row : no('gone', GONE);
  }

  /**
   * A close that waited takes no more than was agreed, by the amount its review really fixed. The list may have been drawn from an older
   * size, or before any size was known, so its share isn't trusted: when it comes to more, it is worked out again from the size just read.
   */
  async function capped(id: string, { wait: { plan, held } }: WaitRow, first: Reviewed): Promise<Reviewed | Refused> {
    if (plan.do !== 'close' || !isMore(plan, held, first.preview.size)) return first;
    const now = holds(plan.symbol)?.find((one) => one.market === plan.symbol) ?? null;
    if (!now) return no('account', 'Your position can’t be read right now. Try again in a moment.');
    const again = draftOf(plan, held, now);
    if (!again) return no('account', 'The price there can’t be read right now. Try again in a moment.');
    const second = await deps.review({ ...again, wait: id });
    if ('refused' in second || !isMore(plan, held, second.preview.size)) return second;
    return no('more', 'Your position is changing, and this would close more than you agreed. Nothing was sent. Try again in a moment.');
  }

  /** Its stop and target from the price of now. One that somebody set to another price by hand stays as it is. */
  function fresh(id: string, draft: Draft): Draft {
    const rows = kept.read(),
      row = 'value' in rows ? rows.value.find((one) => one.id === id) : undefined;
    if (draft.do !== 'open' || !row || !isWait(row) || !reckoned.has(nameOf(id, draft))) return draft;
    const { plan, held } = row.wait,
      now = draftOf(plan, held, null, { price: deps.seen()?.look.mark(plan.symbol) ?? null, market: market(plan.symbol) });
    if (now?.do !== 'open') return draft;
    reckoned.add(nameOf(id, now));
    return { ...draft, stop: now.stop, target: now.target };
  }

  /** The one review. Looking is no answer: the order still asks, here and everywhere else. */
  async function review(asked: Draft): Promise<Reviewed | Refused> {
    const id = asked.wait;
    const draft = id === undefined ? asked : fresh(id, asked);
    const first = await deps.review(draft);
    if (id === undefined || 'refused' in first) return first;
    const row = await asking(id, draft);
    return 'refused' in row ? row : capped(id, row, first);
  }

  /**
   * Our service gives the order to this one try, whichever tab or device asks, and without its answer nothing goes out. What became of the
   * try is written down before it leaves and after, so that a lost connection or a reload never loses an order of which nothing went out.
   */
  async function send(reviewed: Reviewed, underway?: Underway): Promise<Outcome> {
    const id = reviewed.draft.wait;
    if (id === undefined) return deps.send(reviewed, undefined, undefined, underway);
    const user = userId();
    if (user === null) return { result: 'refused', code: 'next.sign_in', words: 'Sign in first. Nothing was sent.' };
    const all = waitTries(user);
    const answer = await inWaitTurn(id, async () => {
      let mine = null as WaitTry | null;
      const said = await deps.send(
        reviewed,
        async () => {
          if (unheard(id)) return UNHEARD;
          const taken = await takeWaitHere(api(), user, id);
          if (taken === 'answered') return OVER;
          if (taken === 'moved') return MOVED;
          if (taken === 'unread') return UNSURE;
          mine = taken;
          return null;
        },
        (proof) => {
          if (mine) all.put({ ...mine, is: 'out', proof: { owner: owner() ?? '', name: id, proof } satisfies WaitProof });
        },
        underway,
      );
      if (!mine) return said;
      const out = all.of(mine.by);
      if (said.result === 'accepted' || (said.result === 'refused' && said.code === MOVE_UNFINISHED)) {
        left.add(id);
        all.drop(mine.by);
      } else if (said.result === 'unanswered' && out?.is === 'out') all.put({ ...out, is: 'lost' });
      // Nothing of it went out, and it asks again, here and everywhere else.
      else all.put(mine);
      return said;
    });
    void giveBackUnsent(api(), user);
    again();
    return answer;
  }

  /** Finds out what became of the ones that left and had no answer, and tells our service which ones sent nothing, until it knows. */
  function start(): () => void {
    let asking = false;
    const ask = () => {
      const user = userId();
      if (asking || user === null || tries().length === 0) return;
      asking = true;
      const rows = kept.read();
      if ('value' in rows) heardOfWaits(api(), user, rows.value);
      void findOutWaits({ api: api(), venue: deps.venue(), userId: user }, again)
        // What can't be read is asked again.
        .catch(() => undefined)
        .finally(() => (asking = false));
    };
    const timer = setInterval(ask, FIND_OUT_MS);
    window.addEventListener('online', ask);
    ask();
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', ask);
    };
  }

  const waits: Waits = {
    read: list.read,
    watch: list.watch,
    look,
    then,
    make: (ask, mode) => make(ask, mode).catch(() => no('failed', 'That went wrong. Look at what waits before you type it again.')),
    change: async (_id, to) =>
      to.mode === 'send'
        ? no('mode', 'It always asks you first. Nothing goes out by itself.')
        : no('price', 'What it waits for can’t be moved. Take it away and type it again with the new price.'),
    drop: (id) => drop(id).catch(() => KEPT),
  };
  return {
    waits,
    review: (draft: Draft) => review(draft).catch((): Refused => ({ refused: 'next.failed', words: 'That went wrong. Nothing was sent.' })),
    send,
    start,
  };
}
