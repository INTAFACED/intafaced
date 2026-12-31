/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, one press on
 * the ticket's key, on a row of the order book or on the key beside a price in the chart sends what `base/at-once.ts` allows. Everything of that order
 * comes from the one ticket of its market, and stands beside the key before the press.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { AT_ONCE_MOST, REVIEWED_INSTEAD, reviewedFirst, type ReviewedFor } from '../../base/at-once';
import { cmp, sub } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { beginReview, takeReview } from '../../base/warm-review';
import type { Dec, Draft, Market, Outcome, Plug, Preview, Refused, Reviewed, Side } from '../../plug';
import { Card } from './card';
import { cash, price as shown, units, useAccountScope, usePlug, useShelf, useShell, useStored } from './core';
import type { Stored } from '../../base/kept';
import { Switch } from './look';
import { chime, useTicketOptions } from './parts/Preferences';
import { asMeant, type Plan } from './parts/plan';
import './one-click.css';

const MOST = cash(AT_ONCE_MOST).replace(/\.00$/, '');
/** What was agreed to, with its amount. Other words need another yes, so they need another name. */
const AGREED = `sends limit orders up to ${MOST} on perpetuals without a review, from the ticket, the book and the chart`;
/** The second click of a double click, and a hand that slips: so long after a press another one is the same press. */
const SAME_PRESS_MS = 500;
/** The key said "Review" until this long ago: a press that was on its way then was meant for the review. */
const READ_MS = 400;
/** A press that hasn't left by then never leaves: nobody wants the order of a while ago. */
const GIVES_UP_MS = 6_000;
/** So long an order that was placed can be taken back from its line. Afterwards it stands in Open orders like any other. */
const STAYS_MS = 12_000;

type Order = Extract<Draft, { do: 'open' | 'close' }>;
interface Ready {
  readonly draft: Order;
  readonly preview: Preview;
  /** The way it trades. Null: the position it closes isn't known. */
  readonly side: 'buy' | 'sell' | null;
  /** The stop that goes along, also the one of the trade it adds to. */
  readonly stop: Dec | null;
  /** Null: one press sends it. */
  readonly why: ReviewedFor | null;
}
/** What a ticket would send at a price. Without one: as it stands. Null: nothing stands in it that could go. */
type At = (price: Dec | null) => Ready | null;
interface Said {
  readonly press: number;
  readonly scope: string | null;
  readonly words: string;
  /** Still on its way: it can be stopped or taken back. `placed`: it rests. `done`: nothing is left to do. `no`: read it. */
  readonly is: 'going' | 'placed' | 'done' | 'no';
  back?(): void;
}

function makeDesk() {
  const tickets = new Set<{ readonly market: string; readonly at: { current: At } }>(),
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
    busy: false,
    tell,
    turn: () => turn,
    watch: (run: () => void) => (watchers.add(run), () => void watchers.delete(run)),
    said: () => said,
    say(next: Said | null) {
      said = next;
      tell();
    },
    stands(market: string, at: { current: At }) {
      const one = { market, at };
      tickets.add(one);
      return () => {
        tickets.delete(one);
        tell();
      };
    },
    /** Of two tickets for one market nobody can say which one was meant. */
    only(market: string): At | null {
      const all = [...tickets].filter((one) => one.market === market);
      return all.length === 1 ? all[0]!.at.current : null;
    },
  };
}
type Desk = ReturnType<typeof makeDesk>;
const desks = new WeakMap<Plug, Desk>();
const deskOf = (p: Plug): Desk => desks.get(p) ?? (desks.set(p, makeDesk()), desks.get(p)!);
function useDeskOf(p: Plug): Desk {
  const desk = deskOf(p);
  useSyncExternalStore(desk.watch, desk.turn);
  return desk;
}

export function useOneClick() {
  const p = usePlug(),
    { popup, tell } = useShell(),
    shelf = useShelf<string | null>('one-click', null) as Stored<string | null> & { look?(): unknown },
    [kept] = useStored<string | null>('one-click', null),
    offered = p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
  /** As it stands now, also when another tab of this browser has changed it. */
  const now = () => {
    shelf.look?.();
    const read = shelf.read();
    return offered && 'value' in read && read.value === AGREED;
  };
  return {
    /** Not on somebody else's account, and not in a replay. */
    offered,
    on: offered && kept === AGREED,
    now,
    /** On asks first, off is off. */
    press() {
      if (!now()) return popup('oneClick');
      shelf.set(null);
      tell('One-click trading is off. Every order opens its review.', true);
    },
  };
}
export function OneClickSwitch() {
  const { offered, on, press } = useOneClick();
  if (!offered) return null;
  return (
    <div className="facts ticketPreferences">
      <Switch label="One-click trading" on={on} change={press} />
      <small>{on ? `One press sends a limit order up to ${MOST}.` : 'Off: every order opens its review.'}</small>
    </div>
  );
}
/** What changes, before it does. */
export function OneClickAsk() {
  const { popup, tell } = useShell(),
    [, keep] = useStored<string | null>('one-click', null);
  return (
    <Card title="One-click trading">
      <p className="statement">
        One press sends a limit order on a perpetual straight to the exchange, up to {MOST}, without its review: on the order key, on a row
        of the order book, and on the key beside a price in the chart.
      </p>
      <p>
        Its size, side and stop are the ones in your ticket, and they stand beside the key before you press. Right after it, one press takes
        it back. Every other order still opens its review.
      </p>
      <div className="confirmFoot">
        <button data-start onClick={() => popup(null)}>
          Keep it off
        </button>
        <button
          className="primary"
          onClick={() => {
            keep(AGREED);
            popup(null);
            tell('One-click trading is on for perpetuals.', true);
          }}
        >
          Turn it on
        </button>
      </div>
    </Card>
  );
}

const buys = (d: Order, pos: Plan['pos']): boolean => (d.do === 'open' ? d.side === 'long' : pos?.side === 'short');
/** "Buy 0.0103 BTC", and with its price where the key doesn't stand beside it. */
const named = ({ draft: d, preview: v }: Ready, m: Market, at = false): string =>
  (d.do === 'close' ? 'Close ' : d.side === 'long' ? 'Buy ' : 'Sell ') +
  units(v.size) +
  ' ' +
  m.base +
  (at ? ' at ' + shown(d.price, m) : '');
const exitsOf = ({ draft: d, stop }: Ready, m: Market): string =>
  d.do === 'close' ? '' : (stop ? 'stop ' + shown(stop, m) : 'no stop') + (d.target !== 'none' ? ' · target ' + shown(d.target, m) : '');
const WHY: Readonly<Record<ReviewedFor, string>> = {
  market: 'Market orders open their review',
  several: 'This order opens its review',
  leverage: 'Sets your leverage first: opens its review',
  price: 'No fresh price: opens its review',
  worth: `Over ${MOST}: opens its review`,
  says: 'Opens its review',
};

/** What a ticket sends at one press, at its own price or at the one that was pressed. */
function orderOf(p: Plug, m: Market, t: Plan, price: Dec | null): Ready | null {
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
  const { setting, pos } = t,
    sets =
      order.do === 'open' && !pos && (!setting || cmp(setting.leverage, t.lev) !== 0 || (t.mode !== null && setting.marginMode !== t.mode));
  const side = order.do === 'close' && !pos ? null : buys(order, pos) ? 'buy' : 'sell';
  const why = reviewedFirst({
    draft: order,
    preview,
    side,
    quote: p.quote(m.id).read(),
    now: Date.now(),
    sets,
  });
  const stop = order.do === 'close' ? null : order.stop !== 'none' ? order.stop : preview.cover?.taken ? preview.cover.stop : null;
  return { draft: order, preview, side, stop, why };
}

type Hands = Pick<ReturnType<typeof useShell>, 'review'> & { scope: string | null; now(): boolean; sounds: boolean };
/** One press, one order. False: this press isn't one that sends, and does what it does without the switch. */
function press(p: Plug, m: Market, one: Ready, hands: Hands, e: { detail: number }): boolean {
  const desk = deskOf(p),
    now = performance.now();
  if (one.why !== null || !hands.now()) return false;
  if (e.detail > 1 || now - desk.pressedAt < SAME_PRESS_MS) return true;
  if (desk.busy) {
    const said = desk.said();
    if (said) desk.say({ ...said, words: said.words.replace(/ This press sent nothing\.$/, '') + ' This press sent nothing.' });
    return true;
  }
  desk.pressedAt = now;
  desk.busy = true;
  void send(p, m, one, hands, desk).finally(() => {
    desk.busy = false;
  });
  return true;
}
const OFFLINE: Refused = { refused: 'offline', words: 'You are offline.' };
async function send(p: Plug, m: Market, one: Ready, hands: Hands, desk: Desk): Promise<void> {
  const id = ++desk.presses,
    { scope } = hands,
    what = named(one, m, true),
    quit = new AbortController();
  let left = false,
    back = false;
  const say = (is: Said['is'], words: string, more: Pick<Said, 'back'> = {}) => desk.say({ press: id, scope, is, words, ...more });
  const no = (words: string) => {
    if (hands.sounds) chime('refused');
    say('no', words);
  };
  const stop = () => {
    back = true;
    if (left) say('going', `${what}: taking it back…`);
    else quit.abort();
  };
  const given = new Promise<null>((done) => quit.signal.addEventListener('abort', () => done(null), { once: true }));
  const late = setTimeout(() => !left && quit.abort(), GIVES_UP_MS);
  const gone = () =>
    back ? say('done', `Stopped. ${what} was not sent.`) : no(`Not sent: it took too long. ${what} never left. Press again to send it.`);
  say('going', `${what}…`, { back: stop });
  try {
    if (!navigator.onLine) return no(`Not sent: ${OFFLINE.words}`);
    const read = await Promise.race([(takeReview(p, one.draft) ?? p.review(one.draft)).catch(() => OFFLINE), given]);
    if (read === null) return gone();
    if ('refused' in read) return no(`Not sent: ${read.words.replace(/ Nothing was sent\.$/, '')}`);
    if (!same(p, one, read)) {
      desk.say(null);
      return hands.review(one.draft);
    }
    const answer = await p.send(read, { stop: quit.signal, left: () => void (left = true), atOnce: true });
    if (answer.result === 'accepted') {
      if (hands.sounds && cmp(answer.filled, '0') > 0) chime('fill');
      const rests = cmp(answer.filled, one.preview.size ?? '0') < 0 ? answer.orders[0] : undefined;
      const words = took(one, m, answer);
      const wrong = (answer.parts ?? []).filter((part) => part.state !== 'done');
      if (wrong.length > 0) return no([words, ...wrong.map((part) => part.words)].join(' '));
      if (rests === undefined) return say('done', words);
      const takes = () => void takeBack(p, m, rests, what, hands, say);
      if (back) return takes();
      return say('placed', words, { back: takes });
    }
    if (answer.result === 'unanswered') return no(answer.words);
    if (answer.code === 'next.stopped') return gone();
    if (REVIEWED_INSTEAD.has(answer.code)) {
      desk.say(null);
      return hands.review(one.draft);
    }
    no(answer.words);
  } catch {
    no(
      left
        ? `${what}: no answer yet. Don’t send it again. Check Positions and Open orders.`
        : `Not sent: something went wrong before ${what} left.`,
    );
  } finally {
    clearTimeout(late);
  }
}
/** Exactly what stood beside the key, and still nothing that only a review would say. */
function same(p: Plug, one: Ready, read: Reviewed): boolean {
  const { draft: d, side } = one;
  if (read.preview.size !== one.preview.size) return false;
  const taken = read.preview.cover?.taken ? read.preview.cover.stop : null;
  if (d.do === 'open' && d.stop === 'none' && taken !== one.stop) return false;
  return reviewedFirst({ draft: d, preview: read.preview, side, quote: p.quote(d.market).read(), now: Date.now(), sets: false }) === null;
}
function took(one: Ready, m: Market, out: Extract<Outcome, { result: 'accepted' }>): string {
  const { draft: d, preview: v } = one,
    size = v.size ?? '0',
    does = d.do === 'close' ? 'close' : d.side === 'long' ? 'buy' : 'sell',
    did = d.do === 'close' ? 'Closed' : d.side === 'long' ? 'Bought' : 'Sold',
    exits = exitsOf(one, m),
    tail = exits ? ' · ' + exits : '';
  const filled = cmp(out.filled, '0') > 0 ? `${did} ${units(out.filled)} ${m.base}${out.price ? ' at ' + shown(out.price, m) : ''}` : null;
  if (cmp(out.filled, size) >= 0) return filled + tail;
  const rests = `${does} ${units(sub(size, out.filled))} ${m.base} at ${shown(d.price, m)}`;
  return (filled ? `${filled}. The rest waits: ${rests}` : `Placed: ${rests}`) + tail;
}
/** The order that was just placed goes again. What of it filled meanwhile stays, with its stop. */
async function takeBack(
  p: Plug,
  m: Market,
  order: string,
  what: string,
  hands: Hands,
  say: (is: Said['is'], words: string, more?: Pick<Said, 'back'>) => void,
): Promise<void> {
  const draft: Draft = { do: 'cancel', orders: [order], market: m.id };
  const again = { back: () => void takeBack(p, m, order, what, hands, say) };
  say('going', `${what}: taking it back…`);
  try {
    const read = await p.review(draft);
    if ('refused' in read) {
      if (read.refused === 'next.no_such_order')
        return say('no', `${what} is no longer waiting: it filled or was cancelled. Check your position.`);
      return say('no', `Not taken back: ${read.words}`, again);
    }
    // It would take a stop off an open trade: that is a decision of its own.
    if (read.preview.removes?.length) return hands.review(draft);
    const answer = await p.send(read);
    const wrong = answer.result === 'accepted' ? (answer.parts ?? []).filter((part) => part.state !== 'done') : [];
    if (answer.result === 'accepted' && wrong.length === 0) return say('done', `Taken back: ${what}.`);
    if (answer.result === 'accepted') return say('no', wrong.map((part) => part.words).join(' '));
    say('no', answer.result === 'refused' ? `Not taken back: ${answer.words}` : answer.words, answer.result === 'refused' ? again : {});
  } catch {
    say('no', `${what} may still be waiting: taking it back had no answer. Check Open orders.`);
  }
}

function useHandsHere(): Hands {
  const { review } = useShell(),
    { now } = useOneClick(),
    scope = useAccountScope(),
    [{ sounds }] = useTicketOptions();
  return { review, now, scope, sounds };
}
/** The ticket's own key, and what the book and the chart send for its market. */
export function useOnePress(m: Market, t: Plan) {
  const p = usePlug(),
    { on, press: turn } = useOneClick(),
    hands = useHandsHere(),
    desk = deskOf(p),
    at = useRef<At>(() => null);
  at.current = on ? (price) => orderOf(p, m, t, price) : () => null;
  useLayoutEffect(() => (on ? desk.stands(m.id, at) : undefined), [on, desk, m.id]);
  const own = on ? at.current(null) : null,
    goes = !!own && own.why === null,
    key = own ? JSON.stringify([own.draft, own.why, t.issue]) : String(t.issue);
  // The book and the chart say what this ticket would send.
  useEffect(() => {
    if (on) desk.tell();
  }, [on, desk, key]);
  /** When the key turned to sending by itself, by a price or an answer and not by a hand in the ticket. */
  const byHand = JSON.stringify([t.sizeText, t.unit, t.kind, t.side, t.protect, t.lasts, t.lev, t.mode, !!t.selected]),
    last = useRef({ goes, byHand }),
    turned = useRef(0);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { goes, byHand };
    if (goes && !was.goes) turned.current = was.byHand === byHand ? Date.now() : 0;
  }, [goes, byHand]);
  return {
    on: on && m.kind === 'perp',
    off: turn,
    goes,
    label: goes ? named(own, m) + ' now' : '',
    line: !own ? '' : own.why === null ? named(own, m, true) + (exitsOf(own, m) && ' · ' + exitsOf(own, m)) : WHY[own.why],
    warm: () => void (goes && beginReview(p, own.draft)),
    /** Only a press on the key itself. Enter in one of the fields clicks this button too, and opens the review as always. */
    click(e: MouseEvent<HTMLButtonElement>) {
      if (!goes || (e.detail === 0 && e.currentTarget.ownerDocument.activeElement !== e.currentTarget)) return;
      if (Date.now() - turned.current < READ_MS) return;
      if (press(p, m, own, hands, e)) e.preventDefault();
    },
  };
}
export type OnePress = ReturnType<typeof useOnePress>;
/** Over the ticket's key: that it is on, what goes, and off again. */
export function OneClickLine({ of: { on, off, line, goes } }: { of: OnePress }) {
  if (!on) return null;
  return (
    <div className={'oneClick' + (goes ? ' goes' : '')} role="status">
      <b>1-click</b>
      <span>{line || 'Set a size, and one press sends it'}</span>
      <button type="button" onClick={off}>
        Turn off
      </button>
    </div>
  );
}
/** For the book: what a press on a row sends. `take` answers the press, and says no where the row only sets the price. */
export function useOneClickAt(m: Market) {
  const p = usePlug(),
    { on } = useOneClick(),
    hands = useHandsHere(),
    desk = useDeskOf(p),
    at = on && m.kind === 'perp' ? desk.only(m.id) : null;
  return {
    on: !!at,
    at: (price: Dec | null) => at?.(price) ?? null,
    take(price: Dec, e: { detail: number }): boolean {
      // A key on a row sets the price, as without the switch: held down it would press again and again.
      const one = e.detail > 0 ? at?.(price) : null;
      if (!one) return false;
      if (press(p, m, one, hands, e)) return true;
      if (one.why === null) return false;
      hands.review(one.draft);
      return true;
    },
    warm(price: Dec) {
      const one = at?.(price);
      if (one?.why === null) beginReview(p, one.draft);
    },
  };
}
export type OneClickAt = ReturnType<typeof useOneClickAt>;
/** Under the head of the book: what goes at the row under the hand, or at the ticket's own price. */
export function OneClickBook({ of: { on, at }, price, m }: { of: OneClickAt; price: Dec | null; m: Market }) {
  if (!on) return null;
  const one = at(price);
  let words: ReactNode = 'Set a size in the ticket';
  if (one?.why) words = WHY[one.why];
  else if (one)
    words = (
      <>
        <b className={one.draft.do === 'open' && one.draft.side === 'long' ? 'pos' : 'neg'}>{named(one, m)}</b> {exitsOf(one, m)}
      </>
    );
  return (
    <div
      className={'oneClick book' + (one && !one.why ? ' goes' : '')}
      title={one && !one.why ? 'One press on a price sends this order' : undefined}
    >
      <b>1-click</b>
      <span>{words}</span>
    </div>
  );
}
/** Beside a price in the chart, once the hand rests there. */
export function OneClickHere({ m, price }: { m: Market; price: Dec }) {
  const { at, take, warm } = useOneClickAt(m),
    one = at(price);
  if (!one || one.why) return null;
  return (
    <div className="pointActions oneClickHere">
      <button type="button" onPointerEnter={() => warm(price)} onClick={(e) => take(price, e)}>
        <span className={one.draft.do === 'open' && one.draft.side === 'long' ? 'pos' : 'neg'}>{named(one, m, true)}</span>
      </button>
      <small>One press sends it · {exitsOf(one, m)}</small>
    </div>
  );
}
/** What the last press did, and one press to take it back. */
export function OneClickSaid() {
  const p = usePlug(),
    desk = useDeskOf(p),
    scope = useAccountScope(),
    said = desk.said();
  useEffect(() => {
    if (!said || said.is === 'going' || said.is === 'no') return;
    const t = setTimeout(() => desk.said() === said && desk.say(null), said.is === 'placed' ? STAYS_MS : 5_000);
    return () => clearTimeout(t);
  }, [desk, said]);
  if (!said || said.scope !== scope) return null;
  return (
    <div
      role={said.is === 'no' ? 'alert' : 'status'}
      className={'notice oneClickSaid' + (said.is === 'no' ? '' : ' good')}
      data-is={said.is}
    >
      <span>{dollars(said.words)}</span>
      {said.back && (
        <button type="button" className="minor" onClick={said.back}>
          {said.is === 'no' ? 'Try again' : 'Take it back'}
        </button>
      )}
      {said.is !== 'going' && (
        <button type="button" aria-label="Dismiss notification" onClick={() => desk.say(null)}>
          ×
        </button>
      )}
    </div>
  );
}
