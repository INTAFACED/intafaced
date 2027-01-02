/**
 * One order that leaves without its review, from the press to its answer: what may go, its words, and taking it back. The desk sends it at a press
 * (`one-click-go.tsx`), the phone at a hold (`ui/phone/pro-hold.tsx`). Nothing is drawn here.
 */
import { crosses, REVIEWED_INSTEAD, reviewedFirst, type ReviewedFor } from '../../base/at-once-asks';
import { checksFirst } from '../../base/checklist';
import { cmp } from '../../base/dec';
import { isNotLoaded } from '../../base/go-on';
import { beginReview, takeReview } from '../../base/warm-review';
import type { AtOnce, Dec, Draft, Market, Outcome, Plug, Preview, Refused, Reviewed } from '../../plug';
import { goesFor, scopeOf, sentOf, sideOf } from '../sent/sent.ts';
import { cash, price as shown, units, type useShell } from './core';
import { chime } from './parts/Preferences';
import { asMeant, type Plan } from './parts/plan';

/** The second click of a double click, and a hand that slips: so long after a press another one is the same press. */
const SAME_PRESS_MS = 500;
/** At the market a second one is a second trade, and the first is often done before the hand is. So it waits longer, and is told that it sent nothing. */
const SAME_MARKET_MS = 1_000;
/** A press that hasn't left by then never leaves: nobody wants the order of a while ago. */
const GIVES_UP_MS = 6_000;

export type Order = Extract<Draft, { do: 'open' | 'close' }>;
export interface Ready {
  readonly draft: Order;
  readonly preview: Preview;
  /** The way it trades. Null: the position it closes isn't known. */
  readonly side: 'buy' | 'sell' | null;
  /** The stop that goes along, also the one of the trade it adds to. */
  readonly stop: Dec | null;
  /** It trades at once instead of waiting. */
  readonly crosses: boolean;
  /** Null: one press sends it. */
  readonly why: ReviewedFor | null;
  /** What the person said yes to. */
  readonly yes: AtOnce;
}
/** What a ticket would send at a price. Without one: as it stands. Null: nothing stands in it that could go. */
export type At = (price: Dec | null) => Ready | null;
/** A ticket as the book and the chart see it. */
export interface Ticket {
  readonly at: At;
  /** Why `at` has nothing. */
  readonly waits: string;
  /** When its key turned to sending by itself, by a price or an answer and not by a hand in the ticket. */
  readonly turned: number;
  readonly hands: Hands;
}
export interface Hands extends Pick<ReturnType<typeof useShell>, 'review'> {
  readonly scope: string | null;
  readonly sounds: boolean;
  /** A file of the app didn't come, so the order stayed here: the way to load it. */
  missed?(draft: Draft): void;
  /** How it is asked for once more. A press, where nothing else is said. */
  readonly again?: string;
  /** It is over, whatever came of it. */
  ended?(): void;
  /** Whether it is on at this moment, also when another tab of this browser has changed it. */
  now(): boolean;
}
export interface Stands {
  readonly current: Ticket | null;
}
export interface Said {
  readonly press: number;
  readonly scope: string | null;
  /** Still on its way. What became of it stands with every other order that was sent (`ui/sent/sent.ts`). */
  readonly words: string;
  /** It can still be stopped. */ back?(): void;
}

function makeDesk() {
  const tickets = new Set<{ readonly market: string; readonly as: Stands }>(),
    watchers = new Set<() => void>();
  let said: Said | null = null,
    turn = 0;
  const tell = () => {
    turn++;
    watchers.forEach((run) => run());
  };
  return {
    /** Counts the presses: each is an order of its own. */
    presses: 0,
    pressedAt: -Infinity,
    /** The last one went at the market. */
    atMarket: false,
    busy: false,
    tell,
    turn: () => turn,
    watch: (run: () => void) => (watchers.add(run), () => void watchers.delete(run)),
    said: () => said,
    say(next: Said | null) {
      said = next;
      tell();
    },
    stands(market: string, as: Stands) {
      const one = { market, as };
      tickets.add(one);
      return () => {
        tickets.delete(one);
        tell();
      };
    },
    /** Of two tickets for one market nobody can say which one was meant. */
    only(market: string): Ticket | null {
      const all = [...tickets].filter((one) => one.market === market);
      return all.length === 1 ? all[0]!.as.current : null;
    },
  };
}
export type Desk = ReturnType<typeof makeDesk>;
const desks = new WeakMap<Plug, Desk>();
export const deskOf = (p: Plug): Desk => desks.get(p) ?? (desks.set(p, makeDesk()), desks.get(p)!);

/** "$2,500" */
export const upTo = ({ most }: AtOnce): string => cash(most).replace(/\.00$/, '');
const atMarket = ({ kind }: Order): boolean => kind === 'market';
export const tone = ({ side }: Ready): string => (side === 'buy' ? 'pos' : 'neg');
const buys = (d: Order, pos: Plan['pos']): boolean => (d.do === 'open' ? d.side === 'long' : pos?.side === 'short');
/** "Buy 0.0103 BTC", and with its price where the key doesn't stand beside it. */
export const named = ({ draft: d, preview: v }: Ready, m: Market, at = false): string =>
  (d.do === 'close' ? 'Close ' : d.side === 'long' ? 'Buy ' : 'Sell ') +
  units(v.size) +
  ' ' +
  m.base +
  (at ? (atMarket(d) ? ' at market' : ' at ' + shown(d.price, m)) : '');
export const exitsOf = ({ draft: d, stop }: Ready, m: Market): string =>
  d.do === 'close' ? '' : (stop ? 'SL ' + shown(stop, m) : 'no stop loss') + (d.target !== 'none' ? ' · TP ' + shown(d.target, m) : '');
/** What goes with it, before the press: at the market also how far it may go. */
export const withIt = (one: Ready, m: Market): string =>
  [atMarket(one.draft) ? 'worst ' + shown(one.preview.worst, m) : '', exitsOf(one, m)].filter(Boolean).join(' · ');
/** The same before the press. "Buy now": it trades at once instead of waiting. */
export const ahead = (one: Ready, m: Market, at = false): string =>
  named(one, m, at).replace(' ', one.crosses && !atMarket(one.draft) ? ' now ' : ' ');
const WHY: Readonly<Record<Exclude<ReviewedFor, 'worth'>, string>> = {
  market: 'Market orders open their review',
  several: 'This order opens its review',
  leverage: 'Sets your leverage first: opens its review',
  price: 'No fresh price: opens its review',
  says: 'Opens its review',
  checklist: 'Your checklist comes first: opens its review',
};
export const whyNot = (why: ReviewedFor, yes: AtOnce): string => (why === 'worth' ? `Over ${upTo(yes)}: opens its review` : WHY[why]);

/** What a ticket sends at one press, at its own price or at the one that was pressed. */
export function orderOf(p: Plug, m: Market, t: Plan, price: Dec | null, yes: AtOnce): Ready | null {
  const d = t.draft;
  if (m.kind !== 'perp' || !d || !t.preview || t.issue || t.next) return null;
  // A pressed price belongs to a new order. For a close and for several orders it goes into the ticket, as without the switch.
  if (d.do !== 'open' && (price !== null || d.do !== 'close')) return null;
  if (price !== null && d.do === 'open' && d.when !== undefined) return null;
  let order: Order;
  if (d.do === 'close') order = d;
  else if (d.do !== 'open') return null;
  else if (price === null) order = asMeant(d) as Order;
  else {
    const { slip: _slip, ...rest } = d;
    order = asMeant({
      ...rest,
      kind: 'limit',
      price,
      lasts: d.lasts === undefined || d.kind === 'market' ? 'rests' : d.lasts,
      stop: d.stop === 'none' ? 'none' : t.stopAt(price),
    }) as Order;
  }
  let preview = p.preview(order);
  // The size that stood there is the size that goes: dollars, a share or a loss would each become another one a moment later.
  if (order.do === 'open' && order.size.in !== 'base' && preview.size) {
    order = { ...order, size: { in: 'base', amount: preview.size } };
    preview = p.preview(order);
  }
  // The worst price that stands beside the key is the worst it may get, whatever the market does until it leaves.
  if (order.do === 'open' && atMarket(order) && yes.market && preview.worst) {
    order = { ...order, price: preview.worst };
    preview = p.preview(order);
  }
  const { setting, pos } = t,
    sets =
      order.do === 'open' && !pos && (!setting || cmp(setting.leverage, t.lev) !== 0 || (t.mode !== null && setting.marginMode !== t.mode));
  const side = order.do === 'close' && !pos ? null : buys(order, pos) ? 'buy' : 'sell';
  const quote = p.quote(m.id).read();
  const why =
    reviewedFirst({
      draft: order,
      preview,
      side,
      quote,
      now: Date.now(),
      sets,
      yes,
    }) ?? (checksFirst(p, order, preview) ? 'checklist' : null);
  const stop = order.do === 'close' ? null : order.stop !== 'none' ? order.stop : preview.cover?.taken ? preview.cover.stop : null;
  return {
    draft: order,
    preview,
    side,
    stop,
    crosses: quote.is === 'known' && !(order.do === 'open' && order.lasts === 'maker only') && crosses(side, order.price, quote.value),
    why,
    yes,
  };
}

/** What the last press did, and that this one did nothing. */
const NOTHING_MORE = 'This press sent nothing.';
const nothingMore = (words: string): string => {
  const before = words.replace(/\.? This press sent nothing\.$/, '');
  return `${before}${/[.…]$/.test(before) ? '' : '.'} ${NOTHING_MORE}`;
};
/** One press, one order. False: this press isn't one that sends, and does what it does without the switch. */
export function press(p: Plug, m: Market, one: Ready, hands: Hands, e: { detail: number }): boolean {
  const desk = deskOf(p),
    now = performance.now();
  if (one.why !== null || !hands.now()) return false;
  if (e.detail > 1 || now - desk.pressedAt < SAME_PRESS_MS) return true;
  if (desk.busy || (desk.atMarket && atMarket(one.draft) && now - desk.pressedAt < SAME_MARKET_MS)) {
    const said = desk.said();
    if (said) desk.say({ ...said, words: nothingMore(said.words) });
    else sentOf(p).adds(scopeOf(p), NOTHING_MORE);
    return true;
  }
  desk.pressedAt = now;
  desk.atMarket = atMarket(one.draft);
  desk.busy = true;
  void send(p, m, one, hands, desk).finally(() => {
    desk.busy = false;
  });
  return true;
}
/** Its review asks the market itself: the worst price that stood beside the key belongs to the press. */
export function toRead(d: Order): Order {
  if (!atMarket(d)) return d;
  const { price: _price, ...rest } = d;
  return rest as Order;
}
const OFFLINE: Refused = { refused: 'offline', words: 'You are offline.' };
async function send(p: Plug, m: Market, one: Ready, hands: Hands, desk: Desk): Promise<void> {
  const id = ++desk.presses,
    { scope } = hands,
    list = sentOf(p),
    whose = scopeOf(p),
    what = named(one, m, true),
    quit = new AbortController();
  let left = false,
    back = false;
  /** Taking one back can end after the next press, whose line this one then leaves alone. */
  const going = (words: string, stop?: () => void) => {
    if ((desk.said()?.press ?? 0) <= id) desk.say({ press: id, scope, words, ...(stop ? { back: stop } : {}) });
  };
  const over = () => desk.said()?.press === id && desk.say(null);
  const note = (words: string, bad: boolean, again?: () => void) => {
    over();
    list.add({
      id: `press:${id}`,
      scope: whose,
      heard: Date.now(),
      words,
      bad,
      ...(again ? { again: { words: 'Try again', press: again } } : {}),
    });
  };
  const stop = () => {
    back = true;
    if (left) going(`${what}: taking it back…`);
    else quit.abort();
  };
  const given = new Promise<null>((done) => quit.signal.addEventListener('abort', () => done(null), { once: true }));
  const late = setTimeout(() => !left && quit.abort(), GIVES_UP_MS);
  const gone = () =>
    back
      ? note(`Stopped. ${what} was not sent.`, false)
      : note(`Not sent: it took too long. ${what} never left. ${hands.again ?? 'Press again'} to send it.`, true);
  going(`${what}…`, stop);
  try {
    if (!navigator.onLine) return note(`Not sent: ${OFFLINE.words}`, true);
    const read = await Promise.race([(takeReview(p, one.draft) ?? p.review(one.draft)).catch(() => OFFLINE), given]);
    if (read === null) return gone();
    if ('refused' in read) return note(`Not sent: ${read.words.replace(/ Nothing was sent\.$/, '')}`, true);
    if (!same(p, one, read)) {
      desk.say(null);
      return hands.review(toRead(one.draft));
    }
    const since = Date.now(),
      beforeSide = sideOf(p, one.draft);
    const put = (out: Outcome, takes?: () => void) => {
      over();
      list.add({ id: read.id, scope: whose, sealed: read, out, since, heard: Date.now(), beforeSide, ...(takes ? { back: takes } : {}) });
    };
    let answer: Outcome;
    try {
      answer = await p.send(read, { stop: quit.signal, left: () => void (left = true), atOnce: one.yes });
    } catch {
      if (left) return put({ result: 'unanswered', words: `${what}: no answer yet.` });
      return note(`Not sent: something went wrong before ${what} left.`, true);
    }
    if (answer.result === 'refused') {
      if (answer.code === 'next.stopped') return gone();
      if (REVIEWED_INSTEAD.has(answer.code)) {
        desk.say(null);
        return hands.review(toRead(one.draft));
      }
      // Its own window says so, with the one press that loads the app and comes back to this order.
      if (isNotLoaded(answer.code) && hands.missed) {
        desk.say(null);
        return hands.missed(toRead(one.draft));
      }
      return put(answer);
    }
    if (answer.result === 'unanswered') return put(answer);
    if (hands.sounds && cmp(answer.filled, '0') > 0) chime('fill');
    const rests = !atMarket(one.draft) && cmp(answer.filled, one.preview.size ?? '0') < 0 ? answer.orders[0] : undefined;
    if (rests === undefined) return put(answer);
    const { filled } = answer,
      takes = () => void takeBack(p, m, { id: rests, press: read.id, what, filled }, hands, { going, note });
    put(answer, takes);
    if (back) takes();
  } catch {
    note(`Not sent: something went wrong before ${what} left.`, true);
  } finally {
    clearTimeout(late);
    hands.ended?.();
  }
}
/** Exactly what stood beside the key, and still nothing that only a review would say. */
function same(p: Plug, one: Ready, read: Reviewed): boolean {
  const { draft: d, side } = one;
  if (read.preview.size !== one.preview.size) return false;
  const taken = read.preview.cover?.taken ? read.preview.cover.stop : null;
  if (d.do === 'open' && d.stop === 'none' && taken !== one.stop) return false;
  return (
    reviewedFirst({
      draft: d,
      preview: read.preview,
      side,
      quote: p.quote(d.market).read(),
      now: Date.now(),
      sets: false,
      yes: one.yes,
    }) === null
  );
}
/** The order that was just placed goes again. What of it filled meanwhile stays, with its stop. */
async function takeBack(
  p: Plug,
  m: Market,
  order: { readonly id: string; readonly press: string; readonly what: string; readonly filled: Dec },
  hands: Hands,
  say: { going(words: string): void; note(words: string, bad: boolean, again?: () => void): void },
): Promise<void> {
  const { id, press, what, filled } = order,
    scope = scopeOf(p);
  const draft: Draft = { do: 'cancel', orders: [id], market: m.id };
  const no = (words: string) => say.note(words, true),
    /** It still waits, so it can still be taken back. */
    stays = (words: string) => say.note(words, true, () => void takeBack(p, m, order, hands, say));
  say.going(`${what}: taking it back…`);
  try {
    const read = await p.review(draft);
    if ('refused' in read) {
      if (read.refused === 'next.no_such_order')
        return no(`${what} is no longer waiting: it filled or was cancelled. Check your position.`);
      return stays(`Not taken back: ${read.words}`);
    }
    // It would take a stop off an open trade: that is a decision of its own.
    if (read.preview.removes?.length) {
      deskOf(p).say(null);
      return hands.review(draft);
    }
    const answer = await p.send(read);
    const wrong = answer.result === 'accepted' ? (answer.parts ?? []).filter((part) => part.state !== 'done') : [];
    if (answer.result === 'accepted' && wrong.length === 0) {
      goesFor(p, { id: press, scope });
      // More can have filled on the way, so it never says that all of it is undone.
      const open = cmp(filled, '0') > 0 ? ` ${units(filled)} ${m.base} filled before and stays open.` : '';
      return say.note(`Taken back: what still waited of ${what}.${open}`, false);
    }
    if (answer.result === 'accepted') return no(wrong.map((part) => part.words).join(' '));
    if (answer.result === 'refused') return stays(`Not taken back: ${answer.words}`);
    no(answer.words);
  } catch {
    no(`${what} may still be waiting: no response to the cancel. Check Open orders.`);
  }
}

/** Why the ticket has nothing to send yet. */
export const waitsFor = (t: Plan): string =>
  t.next
    ? `Needs one step first: ${t.next.words}`
    : t.sizeText.trim() === ''
      ? 'Set a size, and one press sends it'
      : (t.issue ?? 'Opens its review');
export const warm = (p: Plug, one: Ready | null): void => void (one?.why === null && beginReview(p, one.draft));
