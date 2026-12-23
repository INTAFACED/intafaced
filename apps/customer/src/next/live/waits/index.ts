/**
 * Orders that wait for the market. Our service keeps them and follows the price, also while no page is open, and when the moment comes
 * it asks. Nothing here sends: the order goes through the one review like any other. The first review a person can read uses the waiting
 * order up, so that no second tab and no other device can carry it out again.
 */
import {
  answerWait,
  createWait,
  deletePriceAlert,
  listAlerts,
  type NewWait,
  type PriceAlert,
} from '../../../features/notifications/screen/notify-api';
import { settleFailure } from '../../../features/notifications/screen/alerts-model';
import { behindSince, decidesAt, isWait, waitState, type WaitRow } from '../../../features/trade/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Draft, Known, Live, Market, MarketId, Outcome, Preview, Refused, Reviewed } from '../../plug';
import type { Wait, WaitAsk, WaitLook, Waits } from '../../plug/waits';
import { clock } from '../orders/words';
import { text, type Look, type Mine } from '../say/seen';
import { live, map, type Answer, type Get, type Store } from '../store';
import { draftOf, isMore, no, stillThere, toKeep, whenOf, type Held } from './plan';
import { happensAt, readWait } from './read';
import { actWords, came, waitsFor } from './words';

/** One whose time ran out stays to be read for a day. */
const SHOWN_MS = 86_400_000;

export interface WaitsDeps {
  readonly api: () => ApiClient;
  readonly userId: () => string | null;
  readonly owner: () => string | null;
  readonly whose: (get: Get) => string;
  /** Every alert the service keeps for this person. A waiting order is one of them. */
  readonly kept: Store<Answer<readonly PriceAlert[]>>;
  /** Asks for that list again, now. */
  readonly again: () => void;
  readonly seen: () => { readonly mine: Mine; readonly look: Look; readonly all: readonly Market[] } | null;
  readonly positions: Live<readonly Held[]>;
  /** What the last read of the exchange found in this market: a review has just asked for it. Undefined: nobody knows. */
  readonly holds: (market: MarketId) => readonly Held[] | undefined;
  readonly preview: (draft: Draft) => Preview;
  readonly previewAt: (draft: Draft, market: MarketId, price: string) => Preview;
  readonly review: (draft: Draft) => Promise<Reviewed | Refused>;
  readonly send: (reviewed: Reviewed) => Promise<Outcome>;
  /** What `does` is worked out from, so that it is worked out again when that changes. */
  readonly from: readonly Store<unknown>[];
  readonly locks?: Pick<LockManager, 'request'>;
}

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
const short = (owner: string): string => `${owner.slice(0, 6)}…${owner.slice(-4)}`;
const GONE = 'Its position is closed, so there is nothing left to do.';
const OVER = no('over', 'This one is over already. Nothing was sent. Type it again if you still want it.');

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
  const { api, userId, owner, kept, again, positions, holds, preview, previewAt, from, locks = navigator.locks } = deps;
  /** Opened in this page and not sent yet. Its review may be read again here, and nowhere else. */
  const opened = new Set<string>();
  const market = (id: MarketId): Market | null => deps.seen()?.look.market(id) ?? null;

  const isOthers = ({ wait }: WaitRow): boolean => wait.owner !== null && wait.owner !== owner()?.toLowerCase();
  const others = ({ wait }: WaitRow): string => `It was written for another wallet, ${short(wait.owner ?? '')}. Connect that one first.`;

  function whyOf(row: WaitRow, state: Wait['state'], now: number, held: readonly Held[] | null): string | null {
    const { wait, expiresAt } = row;
    if (state === 'over') {
      if (row.status === 'stopped') return 'It was stopped, so it asks nothing.';
      if (row.status !== 'expired') return GONE;
      return wait.unread
        ? `Its time is over. From ${clock(wait.unread.from)} to ${clock(wait.unread.to)} nobody could read the price.`
        : `Its time was over at ${clock(expiresAt ?? now)}, and it hadn’t happened.`;
    }
    if (isOthers(row)) return others(row);
    if (state === 'ready') return stillThere(wait.plan, held) === undefined ? 'Your position is still being read.' : null;
    const since = behindSince(row, now);
    return since && `Nobody has looked since ${clock(since)}. The next look also reads back what happened in between.`;
  }

  function stateOf(row: WaitRow, now: number, held: readonly Held[] | null): Wait['state'] | null {
    const state = waitState(row, now);
    if (row.status === 'expired' && !row.wait.fired) return row.expiresAt && now - Date.parse(row.expiresAt) < SHOWN_MS ? 'over' : null;
    if (state === null && !opened.has(row.id)) return null;
    if (state === 'stopped') return 'over';
    // Another wallet's position isn't this one's.
    if (!isOthers(row) && stillThere(row.wait.plan, held) === false) return 'over';
    return state === 'waiting' ? 'waiting' : 'ready';
  }

  function shown(row: WaitRow, now: number, held: readonly Held[] | null): Wait | null {
    const state = stateOf(row, now, held);
    if (state === null) return null;
    const { wait } = row;
    const { plan, fired } = wait;
    const when = whenOf(row.direction, row.targetPrice, wait.frame);
    const draft = draftOf(plan, wait.held, held?.find((one) => one.market === plan.symbol) ?? null);
    const mine = !isOthers(row);
    return {
      id: row.id,
      line: wait.sentence,
      market: row.marketId,
      when,
      draft: state === 'ready' && mine ? { ...draft, wait: row.id } : draft,
      words: waitsFor(row.marketId, when),
      act: actWords(draft, market),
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
        state === 'over' || !mine
          ? null
          : state === 'ready'
            ? preview(draft)
            : previewAt(draft, row.marketId, text(happensAt(when, deps.seen()?.look.mark(row.marketId) ?? null))),
    };
  }

  const list = live<readonly Wait[]>(deps.whose, (get) => {
    for (const one of from) get(one);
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
    const one = readWait({ ...seen, now: Date.now(), at: previewAt }, line, here);
    if (!one?.ask) return one;
    const wait = toKeep(one.ask, around());
    return 'refused' in wait ? { ...one, ask: null, problem: wait.words } : one;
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
    const wait = toKeep(ask, around());
    if ('refused' in wait) return wait;
    const { when } = ask;
    const asks: NewWait = { symbol: ask.market, direction: when.way === 'up' ? 'above' : 'below', targetPrice: when.price, wait };
    const name = ({ symbol, direction, targetPrice, wait: { frame, plan, owner: whose } }: NewWait) =>
      JSON.stringify([symbol, direction, targetPrice, frame, whose, Object.entries(plan).sort(([a], [b]) => a.localeCompare(b))]);
    const same = name(asks);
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
          name({ symbol: row.marketId, direction: row.direction, targetPrice: row.targetPrice, wait: row.wait }) === same,
      )
    )
      return no('same', 'It already waits for this.');
    const going = keep(user, asks).finally(() => making.delete(same));
    making.set(same, going);
    return going;
  }

  async function drop(id: string): Promise<{ id: string } | Refused> {
    const rows = kept.read();
    const row = 'value' in rows ? rows.value.find((one) => one.id === id) : undefined;
    // One that asks is answered with a no. One that still waits, or that this page hasn't read yet, is taken away.
    const asks = row?.wait?.fired && !row.wait.answer;
    if (opened.delete(id) && row?.wait?.answer) return { id };
    const answer = asks ? await answerWait(api(), id, 'passed') : await deletePriceAlert(api(), id);
    again();
    if (answer.ok) return 'deleted' in answer.data && !answer.data.deleted ? no('gone', 'It doesn’t wait any more.') : { id };
    const settled = settleFailure(answer);
    if (settled.kind === 'refused' && settled.refusal === 'notFound') return no('gone', 'It doesn’t wait any more.');
    return no('kept', 'That wasn’t saved, so it may still wait. Try again.');
  }

  /** Why this waiting order can't be carried out now. Read from the service itself, not from what a screen remembers. */
  async function asking(id: string, draft: Draft): Promise<WaitRow | Refused> {
    const answer = await listAlerts(api());
    if (!answer.ok)
      return no('unread', 'What waits can’t be read right now, so we can’t tell whether this one is still yours to send. Try again.');
    const row = answer.data.items.find((one) => one.id === id);
    if (!row || !isWait(row)) return OVER;
    const { fired, answer: said, plan } = row.wait;
    if (!fired) return no('early', 'It still waits: its moment hasn’t come.');
    if (said && !opened.has(id)) return OVER;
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
    const second = await deps.review({ ...draftOf(plan, held, now), wait: id });
    if ('refused' in second || !isMore(plan, held, second.preview.size)) return second;
    return no('more', 'Your position is changing, and this would close more than you agreed. Nothing was sent. Try again in a moment.');
  }

  /** The one review. For a waiting order it is also the moment that one is used up: here, once, in whichever tab was first. */
  async function review(draft: Draft): Promise<Reviewed | Refused> {
    const id = draft.wait;
    const first = await deps.review(draft);
    if (id === undefined || 'refused' in first) return first;
    return locks.request(`if.next.wait.${id}`, async (): Promise<Reviewed | Refused> => {
      const row = await asking(id, draft);
      if ('refused' in row) return row;
      const reviewed = await capped(id, row, first);
      if ('refused' in reviewed) return reviewed;
      if (opened.has(id)) return reviewed;
      const answer = await answerWait(api(), id, 'opened');
      if (!answer.ok)
        return no('unread', 'We couldn’t write down that you opened this one, so it isn’t opened. Nothing was sent. Try again.');
      opened.add(id);
      again();
      return reviewed;
    }) as Promise<Reviewed | Refused>;
  }

  async function send(reviewed: Reviewed): Promise<Outcome> {
    const answer = await deps.send(reviewed);
    // Refused: nothing went out, and the person may review it again here.
    if (reviewed.draft.wait !== undefined && answer.result !== 'refused') {
      opened.delete(reviewed.draft.wait);
      again();
    }
    return answer;
  }

  const waits: Waits = {
    read: list.read,
    watch: list.watch,
    look,
    make: (ask, mode) => make(ask, mode).catch(() => no('failed', 'That went wrong. Look at what waits before you type it again.')),
    change: async (_id, to) =>
      to.mode === 'send'
        ? no('mode', 'It always asks you first. Nothing goes out by itself.')
        : no('price', 'What it waits for can’t be moved. Take it away and type it again with the new price.'),
    drop: (id) => drop(id).catch(() => no('kept', 'That wasn’t saved, so it may still wait. Try again.')),
  };
  return {
    waits,
    review: (draft: Draft) => review(draft).catch((): Refused => ({ refused: 'next.failed', words: 'That went wrong. Nothing was sent.' })),
    send,
  };
}
