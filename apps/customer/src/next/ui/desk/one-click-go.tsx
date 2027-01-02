/** What sends at one press, and what is drawn around it. The switch, and what the desk asks here, stand in `one-click.tsx`. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type RefObject } from 'react';
import type { Stored } from '../../base/kept';
import { answersTo } from '../../base/answer-to';
import { agreedAs, agreedIn, AT_ONCE_MOST } from '../../base/at-once';
import { cmp } from '../../base/dec';
import { dollars } from '../../base/dollars';
import { staysFor } from '../../base/renews';
import type { AtOnce, Dec, Draft, Market, Plug } from '../../plug';
import { Card } from './card';
import { useAccountScope, useFeed, usePlug, useShell, val } from './core';
import { Switch } from './look';
import { Field } from './look/Field';
import { trades, useOneClick } from './one-click-on';
import {
  ahead,
  deskOf,
  exitsOf,
  named,
  orderOf,
  press,
  STAYS_MS,
  tone,
  toRead,
  upTo,
  waitsFor,
  warm,
  whyNot,
  withIt,
  type Ready,
  type Ticket,
} from './one-click-send';
import { useTicketOptions } from './parts/Preferences';
import type { Plan } from './parts/plan';
import { toldOf } from './told';
import './one-click.css';

/** The key said "Review" until this long ago: a press that was on its way then was meant for the review. */
const READ_MS = 400;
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
      <small>
        {on
          ? `One press sends ${on.market ? 'market and limit orders' : 'a limit order'} up to ${upTo(on)}.`
          : 'Every order opens its review.'}
      </small>
    </div>
  );
}
/** What somebody typed as their largest order. Null: that is none. */
function mostIn(typed: string): Dec | null {
  const text = typed.trim();
  return /^\d{1,5}(\.\d{1,2})?$/.test(text) && cmp(text, '0') > 0 && cmp(text, AT_ONCE_MOST) <= 0 ? text : null;
}
/** What it changes, before it does, and off again. */
export function OneClickAsk() {
  const { popup, tell } = useShell(),
    { offered, on, shelf } = useOneClick(),
    [market, goesAtMarket] = useState(on?.market ?? false),
    [typed, type] = useState<string>(on?.most ?? AT_ONCE_MOST),
    most = mostIn(typed),
    yes = most === null ? null : { market, most };
  const save = () => {
    if (!yes || !offered) return;
    popup(null);
    shelf.set(agreedAs(yes));
    tell(`One-click trading is on for perpetuals: ${market ? 'market and limit orders' : 'limit orders'} up to ${upTo(yes)}.`, true);
  };
  return (
    <Card title="One-click trading">
      <p className="statement">
        One press sends an order of up to {upTo(yes ?? { market, most: AT_ONCE_MOST })} on a perpetual straight to the exchange, without its
        review: on the order key, on a row of the order book, and on the key beside a price in the chart.
      </p>
      <Field
        label="Largest order"
        value={typed}
        unit="USD"
        step="100"
        range={['1', AT_ONCE_MOST]}
        change={type}
        hint={`Up to ${upTo({ market, most: AT_ONCE_MOST })}`}
      />
      <small className={most === null ? 'warn' : 'muted'} role={most === null ? 'alert' : undefined}>
        {most === null ? 'Above zero and up to ' : 'Up to '}
        {upTo({ market, most: AT_ONCE_MOST })}. A larger order opens its review.
      </small>
      <Switch label="Market orders too, from the order key" on={market} change={goesAtMarket} />
      <p>
        Size, side and stop stand beside the key before you press{market ? ', and the worst price of a market order' : ''}. A limit order
        can be taken back right after it.{market ? ' A market order can’t.' : ''}
      </p>
      <div className="confirmFoot">
        {on ? (
          <button
            onClick={() => {
              popup(null);
              turnOff(shelf, tell);
            }}
          >
            Turn it off
          </button>
        ) : (
          <button data-start onClick={() => popup(null)}>
            Keep it off
          </button>
        )}
        <button className="primary" disabled={!offered || !yes} onClick={save}>
          {on ? 'Save' : 'Turn it on'}
        </button>
      </div>
    </Card>
  );
}

/** A press on a price. False: it only sets the price of the ticket. */
function take(p: Plug, m: Market, ticket: Ticket, price: Dec, e: { detail: number }): boolean {
  // A key on a row sets the price, as without the switch: held down it would press again and again.
  const one = e.detail > 0 ? ticket.at(price) : null,
    { hands } = ticket;
  if (!one) return false;
  if (press(p, m, one, hands, e)) return true;
  if (one.why === null) return false;
  hands.review(toRead(one.draft));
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
  const yes = agreedIn(agreed);
  if (!yes || m.kind !== 'perp' || !trades(p)) return null;
  const own = orderOf(p, m, t, null, yes);
  return {
    goes: own?.why === null,
    label: own && named(own, m) + ' now',
    line: <TicketLine own={own} m={m} t={t} ticket={ticket} yes={yes} />,
    warm: () => warm(p, own),
    click: (e: MouseEvent<HTMLButtonElement>) => own?.why === null && pressKey(p, m, own, ticket.current, e),
  };
}
/** Over the ticket's key: that it is on, what goes, and off again. It also keeps what the book and the chart send for this market. */
function TicketLine({ own, m, t, ticket, yes }: { own: Ready | null; m: Market; t: Plan; ticket: RefObject<Ticket | null>; yes: AtOnce }) {
  const p = usePlug(),
    desk = deskOf(p),
    { review, tell, popup } = useShell(),
    { offered, scope, shelf, kept } = useOneClick(),
    [{ sounds }] = useTicketOptions(),
    goes = own?.why === null,
    waits = waitsFor(t);
  const missed = (goOn: Draft): void => popup({ goOn, back: false });
  const now = (): boolean => {
    (shelf as { look?(): unknown }).look?.();
    const is = shelf.read();
    return offered && 'value' in is && is.value === kept;
  };
  const byHand = JSON.stringify([t.sizeText, t.unit, t.kind, t.side, t.protect, t.lasts, t.lev, t.mode, !!t.selected]),
    last = useRef({ goes, byHand });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { goes, byHand };
    let turned = ticket.current?.turned ?? 0;
    if (goes && !was.goes) turned = was.byHand === byHand ? Date.now() : 0;
    ticket.current = { at: (price) => orderOf(p, m, t, price, yes), waits, turned, hands: { review, missed, scope, sounds, now } };
  });
  useLayoutEffect(() => desk.stands(m.id, ticket), [desk, m.id, ticket]);
  const key = JSON.stringify([own?.draft, own?.why, waits]);
  // The book and the chart say what this ticket would send.
  useEffect(() => desk.tell(), [desk, key]);
  return (
    <div className={'oneClick' + (goes ? ' goes' : '')} role="status">
      <button type="button" title="Largest order, and market orders" onClick={() => popup('oneClick')}>
        <b>1-click</b>
      </button>
      <span>{!own ? waits : own.why ? whyNot(own.why, yes) : [ahead(own, m, true), withIt(own, m)].filter(Boolean).join(' · ')}</span>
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
          whyNot(one.why, one.yes)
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
  // Words that nobody has read yet keep the page from renewing itself.
  useEffect(() => staysFor(() => !!desk.said()), [desk]);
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
