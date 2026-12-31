/** What sends at one press, and what is drawn around it. The switch, and what the desk asks here, stand in `one-click.tsx`. */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent, type RefObject } from 'react';
import type { Stored } from '../../base/kept';
import { answersTo } from '../../base/answer-to';
import { AT_ONCE_MOST } from '../../base/at-once';
import { crosses, REVIEWED_INSTEAD, reviewedFirst, type ReviewedFor } from '../../base/at-once-asks';
import { cmp, sub } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { beginReview, takeReview } from '../../base/warm-review';
import type { Dec, Draft, Market, Outcome, Plug, Preview, Refused, Reviewed } from '../../plug';
import { Card } from './card';
import { cash, price as shown, units, useAccountScope, useFeed, usePlug, useShell, val } from './core';
import { AGREED, trades, useOneClick } from './one-click-on';
import { chime, useTicketOptions } from './parts/Preferences';
import { asMeant, type Plan } from './parts/plan';
import { toldOf } from './told';
import './one-click.css';

/** The second click of a double click, and a hand that slips: so long after a press another one is the same press. */
const SAME_PRESS_MS = 500;
/** A press that hasn't left by then never leaves: nobody wants the order of a while ago. */
const GIVES_UP_MS = 6_000;
/** The key said "Review" until this long ago: a press that was on its way then was meant for the review. */
const READ_MS = 400;
/** So long an order that was placed can be taken back from its line. Afterwards it stands in Open orders like any other. */
const STAYS_MS = 12_000;

type Order = Extract<Draft, { do: 'open' | 'close' }>;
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
}
/** What a ticket would send at a price. Without one: as it stands. Null: nothing stands in it that could go. */
type At = (price: Dec | null) => Ready | null;
/** A ticket as the book and the chart see it. */
export interface Ticket {
  readonly at: At;
  /** Why `at` has nothing. */
  readonly waits: string;
  /** When its key turned to sending by itself, by a price or an answer and not by a hand in the ticket. */
  readonly turned: number;
  readonly hands: Hands;
}
interface Hands extends Pick<ReturnType<typeof useShell>, 'review'> {
  readonly scope: string | null;
  readonly sounds: boolean;
  /** Whether it is on at this moment, also when another tab of this browser has changed it. */
  now(): boolean;
}
interface Stands {
  readonly current: Ticket | null;
}
interface Said {
  readonly press: number;
  readonly scope: string | null;
  readonly words: string;
  /** Still on its way: it can be stopped or taken back. `placed`: it rests. `done`: nothing is left to do. `no`: read it. */
  readonly is: 'going' | 'placed' | 'done' | 'no';
  /** Nobody knows yet what became of it: the names under which the answer comes. */
  readonly waits?: readonly string[];
  back?(): void;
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
type Desk = ReturnType<typeof makeDesk>;
const desks = new WeakMap<Plug, Desk>();
const deskOf = (p: Plug): Desk => desks.get(p) ?? (desks.set(p, makeDesk()), desks.get(p)!);

const MOST = cash(AT_ONCE_MOST).replace(/\.00$/, '');
const turnOff = (shelf: Stored<string | null>, tell: ReturnType<typeof useShell>['tell']): void => {
  shelf.set(null);
  tell('One-click trading is off. Every order opens its review.', true);
};
/** In the desk's settings: how it stands. The press leads to what it changes. */
export function OneClickSetting() {
  const { popup } = useShell(),
    { offered, on } = useOneClick();
  if (!offered) return null;
  return (
    <div className="facts ticketPreferences">
      <div className="spread">
        <button type="button" className="minor" onClick={() => popup('oneClick')}>
          One-click trading: {on ? 'on' : 'off'}
        </button>
      </div>
      <small>{on ? `One press sends a limit order up to ${MOST}.` : 'Every order opens its review.'}</small>
    </div>
  );
}
/** What it changes, before it does, and off again. */
export function OneClickAsk() {
  const { popup, tell } = useShell(),
    { offered, on, shelf } = useOneClick();
  const turn = () => {
    popup(null);
    if (on) return turnOff(shelf, tell);
    shelf.set(AGREED);
    tell('One-click trading is on for perpetuals.', true);
  };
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
          Keep it {on ? 'on' : 'off'}
        </button>
        <button className="primary" disabled={!offered} onClick={turn}>
          Turn it {on ? 'off' : 'on'}
        </button>
      </div>
    </Card>
  );
}

const tone = ({ side }: Ready): string => (side === 'buy' ? 'pos' : 'neg');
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
/** The same before the press. "Buy now": it trades at once instead of waiting. */
const ahead = (one: Ready, m: Market, at = false): string => named(one, m, at).replace(' ', one.crosses ? ' now ' : ' ');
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
  const quote = p.quote(m.id).read();
  const why = reviewedFirst({
    draft: order,
    preview,
    side,
    quote,
    now: Date.now(),
    sets,
  });
  const stop = order.do === 'close' ? null : order.stop !== 'none' ? order.stop : preview.cover?.taken ? preview.cover.stop : null;
  return {
    draft: order,
    preview,
    side,
    stop,
    crosses: quote.is === 'known' && !(order.do === 'open' && order.lasts === 'maker only') && crosses(side, order.price, quote.value),
    why,
  };
}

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
  /** Taking one back can end after the next press: then only what went wrong still takes that one's line. */
  const say = (is: Said['is'], words: string, more: Pick<Said, 'back' | 'waits'> = {}) => {
    if (is === 'no' || (desk.said()?.press ?? 0) <= id) desk.say({ press: id, scope, is, words, ...more });
  };
  const no = (words: string, waits?: readonly string[]) => {
    if (hands.sounds) chime('refused');
    say('no', words, { waits });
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
      const takes = () => void takeBack(p, m, { id: rests, what, filled: answer.filled }, hands, say);
      if (back) return takes();
      return say('placed', words, { back: takes });
    }
    if (answer.result === 'unanswered') return no(answer.words, answer.presses);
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
  order: { readonly id: string; readonly what: string; readonly filled: Dec },
  hands: Hands,
  say: (is: Said['is'], words: string, more?: Pick<Said, 'back'>) => void,
): Promise<void> {
  const { id, what, filled } = order;
  const draft: Draft = { do: 'cancel', orders: [id], market: m.id };
  const again = { back: () => void takeBack(p, m, order, hands, say) };
  say('going', `${what}: taking it back…`);
  try {
    const read = await p.review(draft);
    if ('refused' in read) {
      if (read.refused === 'next.no_such_order')
        return say('no', `${what} is no longer waiting: it filled or was cancelled. Check your position.`);
      return say('no', `Not taken back: ${read.words}`, again);
    }
    // It would take a stop off an open trade: that is a decision of its own.
    if (read.preview.removes?.length) {
      deskOf(p).say(null);
      return hands.review(draft);
    }
    const answer = await p.send(read);
    const wrong = answer.result === 'accepted' ? (answer.parts ?? []).filter((part) => part.state !== 'done') : [];
    if (answer.result === 'accepted' && wrong.length === 0) {
      // More can have filled on the way, so it never says that all of it is undone.
      const stays = cmp(filled, '0') > 0 ? ` ${units(filled)} ${m.base} filled before and stays open.` : '';
      return say('done', `Taken back: what still waited of ${what}.${stays}`);
    }
    if (answer.result === 'accepted') return say('no', wrong.map((part) => part.words).join(' '));
    say('no', answer.result === 'refused' ? `Not taken back: ${answer.words}` : answer.words, answer.result === 'refused' ? again : {});
  } catch {
    say('no', `${what} may still be waiting: taking it back had no answer. Check Open orders.`);
  }
}

/** Why the ticket has nothing to send yet. */
const waitsFor = (t: Plan): string =>
  t.next
    ? `Needs one step first: ${t.next.words}`
    : t.sizeText.trim() === ''
      ? 'Set a size, and one press sends it'
      : (t.issue ?? 'Opens its review');
const warm = (p: Plug, one: Ready | null): void => void (one?.why === null && beginReview(p, one.draft));
/** A press on a price. False: it only sets the price of the ticket. */
function take(p: Plug, m: Market, ticket: Ticket, price: Dec, e: { detail: number }): boolean {
  // A key on a row sets the price, as without the switch: held down it would press again and again.
  const one = e.detail > 0 ? ticket.at(price) : null,
    { hands } = ticket;
  if (!one) return false;
  if (press(p, m, one, hands, e)) return true;
  if (one.why === null) return false;
  hands.review(one.draft);
  return true;
}
/** Only a press on the key itself. Enter in one of the fields clicks this button too, and opens the review as always. */
function pressKey(p: Plug, m: Market, own: Ready, ticket: Ticket | null, e: MouseEvent<HTMLButtonElement>): void {
  if (!ticket || (e.detail === 0 && e.currentTarget.ownerDocument.activeElement !== e.currentTarget)) return;
  if (Date.now() - ticket.turned < READ_MS) return;
  if (press(p, m, own, ticket.hands, e)) e.preventDefault();
}
/** The ticket's own key, while it is on (`useOnePress`). `goes`: one press sends it. */
function pressOf(p: Plug, m: Market, t: Plan, agreed: string, ticket: RefObject<Ticket | null>) {
  if (agreed !== AGREED || m.kind !== 'perp' || !trades(p)) return null;
  const own = orderOf(p, m, t, null);
  return {
    goes: own?.why === null,
    label: own && named(own, m) + ' now',
    line: <TicketLine own={own} m={m} t={t} ticket={ticket} />,
    warm: () => warm(p, own),
    click: (e: MouseEvent<HTMLButtonElement>) => own?.why === null && pressKey(p, m, own, ticket.current, e),
  };
}
/** Over the ticket's key: that it is on, what goes, and off again. It also keeps what the book and the chart send for this market. */
function TicketLine({ own, m, t, ticket }: { own: Ready | null; m: Market; t: Plan; ticket: RefObject<Ticket | null> }) {
  const p = usePlug(),
    desk = deskOf(p),
    { review, tell } = useShell(),
    { offered, scope, shelf } = useOneClick(),
    [{ sounds }] = useTicketOptions(),
    goes = own?.why === null,
    waits = waitsFor(t);
  const now = (): boolean => {
    (shelf as { look?(): unknown }).look?.();
    const is = shelf.read();
    return offered && 'value' in is && is.value === AGREED;
  };
  const byHand = JSON.stringify([t.sizeText, t.unit, t.kind, t.side, t.protect, t.lasts, t.lev, t.mode, !!t.selected]),
    last = useRef({ goes, byHand });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { goes, byHand };
    let turned = ticket.current?.turned ?? 0;
    if (goes && !was.goes) turned = was.byHand === byHand ? Date.now() : 0;
    ticket.current = { at: (price) => orderOf(p, m, t, price), waits, turned, hands: { review, scope, sounds, now } };
  });
  useLayoutEffect(() => desk.stands(m.id, ticket), [desk, m.id, ticket]);
  const key = JSON.stringify([own?.draft, own?.why, waits]);
  // The book and the chart say what this ticket would send.
  useEffect(() => desk.tell(), [desk, key]);
  return (
    <div className={'oneClick' + (goes ? ' goes' : '')} role="status">
      <b>1-click</b>
      <span>{!own ? waits : own.why ? WHY[own.why] : [ahead(own, m, true), exitsOf(own, m)].filter(Boolean).join(' · ')}</span>
      <button type="button" onClick={() => turnOff(shelf, tell)}>
        Turn off
      </button>
    </div>
  );
}
/** The one ticket of this market, while it is on. */
function useTicketFor(m: Market): Ticket | null {
  const { on } = useOneClick(),
    desk = deskOf(usePlug());
  useSyncExternalStore(desk.watch, desk.turn);
  return on ? desk.only(m.id) : null;
}
/** Under the head of the book: what goes at the row under the hand, or at the ticket's own price. It takes the presses on the rows before they set the price. The past trades in the same box only ever set it. */
function BookLine({ price, m }: { price: Dec | null; m: Market }) {
  const p = usePlug(),
    ticket = useTicketFor(m),
    here = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const book = here.current?.parentElement;
    if (!ticket || !book) return;
    const row = (e: Event): Dec | undefined => (e.target as Element).closest<HTMLButtonElement>('.depth [data-price]')?.dataset.price,
      press = (e: globalThis.MouseEvent): void => {
        const at = row(e);
        if (at && take(p, m, ticket, at, e)) e.stopPropagation();
      },
      over = (e: Event): void => {
        const at = row(e);
        if (at) warm(p, ticket.at(at));
      };
    book.addEventListener('click', press, true);
    book.addEventListener('pointerover', over);
    return () => {
      book.removeEventListener('click', press, true);
      book.removeEventListener('pointerover', over);
    };
  });
  if (!ticket) return null;
  const one = ticket.at(price),
    goes = one?.why === null;
  return (
    <div
      ref={here}
      className={'oneClick book' + (goes ? ' goes' : '')}
      title={one && goes ? `One press on a price sends this order: ${ahead(one, m)} · ${exitsOf(one, m)}` : undefined}
    >
      <b>1-click</b>
      <span>
        {!one ? (
          ticket.waits
        ) : one.why ? (
          WHY[one.why]
        ) : (
          <>
            <b className={tone(one)}>{ahead(one, m)}</b> {exitsOf(one, m)}
          </>
        )}
      </span>
    </div>
  );
}
/** Beside a price in the chart, once the hand rests there. */
function ChartKey({ m, price }: { m: Market; price: Dec }) {
  const p = usePlug(),
    ticket = useTicketFor(m),
    { review } = useShell(),
    one = ticket?.at(price);
  if (!ticket || !one || one.why) return null;
  return (
    <div className="pointActions oneClickHere">
      <button type="button" onPointerEnter={() => warm(p, one)} onClick={(e) => take(p, m, ticket, price, e) || review(one.draft)}>
        <span className={tone(one)}>{ahead(one, m, true)}</span>
      </button>
      <small>One press sends it · {exitsOf(one, m)}</small>
    </div>
  );
}
/** What the last press did, and one press to take it back. */
function Said() {
  const p = usePlug(),
    desk = deskOf(p),
    scope = useAccountScope(),
    said = useSyncExternalStore(desk.watch, desk.said),
    told = val(useFeed(toldOf(p)));
  // The answer came after all. The desk says what became of it in a line of its own, so this one no longer asks for it.
  const answered = said?.scope === scope && !!answersTo(said.waits, told);
  useEffect(() => {
    if (answered && desk.said() === said) desk.say(null);
  }, [desk, said, answered]);
  useEffect(() => {
    if (!said || said.is === 'going' || said.is === 'no') return;
    const t = setTimeout(() => desk.said() === said && desk.say(null), said.is === 'placed' ? STAYS_MS : 5_000);
    return () => clearTimeout(t);
  }, [desk, said]);
  if (!said || said.scope !== scope || answered) return null;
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
type Shows = { part: 'said' } | { part: 'book'; price: Dec | null; m: Market } | { part: 'chart'; price: Dec; m: Market };
/** All that the desk asks for by `one-click.tsx`, as one thing that comes at once. */
export const All = Object.assign(
  (its: Shows) => (its.part === 'said' ? <Said /> : its.part === 'book' ? <BookLine {...its} /> : <ChartKey {...its} />),
  { pressOf },
);
