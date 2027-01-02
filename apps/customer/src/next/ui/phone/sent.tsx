/**
 * What became of the orders that were just sent, on the phone: a row right over the foot of whatever lies on top, so it covers nothing and the next order can
 * begin at once. A room without a dock can have a button that pays anywhere on its page, so the row stands under that page there. A good one leaves by itself. What went wrong stays until somebody has seen it. A press on either opens it in full.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { AT_ONCE_MOST } from '../../base/at-once.ts';
import { dollars } from '../../base/dollars.ts';
import type { Plug } from '../../plug.ts';
import { useHeard } from '../columns/left.ts';
import { Engine, usePlug } from '../desk/core.tsx';
import { AGREED_PHONE, useOneClick } from '../desk/one-click-on.ts';
import { deskOf, upTo } from '../desk/one-click-send.ts';
import { useOffer } from '../sent/by-hand.ts';
import { Judges, seen } from '../sent/judges.tsx';
import { isSent, PART, scopeOf, sentOf, useSent, type Shown } from '../sent/sent.ts';
import { useTyping } from './keyboard.ts';
import { afterLift, useOpens } from './opens.ts';
import { tick } from './touch.ts';
import './sent.css';

/** So many of them at once. The others are counted, and come as soon as one of these is gone. */
const MOST = 3;
/** `offers`: one-click trading may be offered here. Never where somebody pays: a thumb that means the payment would switch it on. */
type Where = { at: number; offers?: boolean };
type Props = { part: 'judges'; plug: Plug } | ({ part: 'line'; plug: Plug } & Where);

/** The row just took `more` from the page above it. A hold that stood there comes up by what it lost, once no finger is on the glass. */
function keepsHold(row: HTMLElement, more: number): void {
  const page = row.parentElement?.querySelector<HTMLElement>(':scope > :is(.room, .sh-body)');
  if (!page) return;
  const end = page.getBoundingClientRect().bottom,
    hidden = [...page.querySelectorAll('.hold-it')].map((x) => x.getBoundingClientRect()).find((x) => x.top < end + more && x.bottom > end);
  if (hidden) afterLift(() => void (page.scrollTop += Math.ceil(hidden.bottom - end) + 8));
}

function Line({ at, offers = false }: Where): JSX.Element | null {
  const p = usePlug(),
    open = useOpens(),
    types = useTyping(),
    { bad, good } = useSent(p),
    desk = deskOf(p),
    { on, offered, scope, shelf } = useOneClick(true),
    offer = useOffer(p, !offers || !!on || !offered),
    now = useSyncExternalStore(desk.watch, desk.said),
    going = now && now.scope === scope ? now : null,
    shown = bad.slice(0, types ? 1 : MOST),
    more = bad.length - shown.length,
    note = (words: string) => sentOf(p).add({ id: 'offer', scope: scopeOf(p), heard: Date.now(), words, bad: false });
  const rows = useRef<HTMLDivElement>(null),
    high = useRef(0);
  useLayoutEffect(() => {
    const now = rows.current?.offsetHeight ?? 0,
      more = now - high.current;
    high.current = now;
    if (more > 0) keepsHold(rows.current!, more);
  });
  useHeard(
    p,
    [...bad, ...(good ? [good] : [])].flatMap((x) => x.line.told ?? []),
  );
  const whole = (one: Shown): void => {
    const { of, line } = one;
    if (!isSent(of)) return;
    open({ k: 'done', draft: of.sealed.draft, out: of.out, words: of.sealed.words, since: of.since, heard: of.heard, scope: of.scope }, at);
    // What is still missing or still unknown stays, also once it was read.
    if (line.is !== 'bad' || line.rank >= PART) seen(p, one);
  };
  const act = (one: Shown): [string, () => void] | null => {
    const { of, line } = one;
    if (!isSent(of))
      return of.again
        ? [
            of.again.words,
            () => {
              seen(p, one);
              of.again!.press();
            },
          ]
        : null;
    if (of.back && line.rank >= PART) return ['Take it back', of.back];
    const { next } = line;
    if (!next) return null;
    if ('open' in next) return ['Details', () => whole(one)];
    return [
      next.words,
      () => {
        if (next.draft.do !== 'protect') seen(p, one);
        open({ k: 'sure', draft: next.draft }, at);
      },
    ];
  };
  const row = (one: Shown, wrong: boolean): JSX.Element => {
    const { of, line } = one,
      does = wrong || (isSent(of) && of.back) ? act(one) : null,
      words = (
        <>
          <b>{dollars(line.head)}</b>
          {line.facts.length ? (
            <small>
              {line.facts.map((x, i) => (
                <i key={i} className={x.tone === 'pos' ? 'up' : x.tone === 'neg' ? 'down' : (x.tone ?? '')}>
                  {x.words}
                </i>
              ))}
            </small>
          ) : null}
        </>
      );
    return (
      <div
        key={of.id}
        className="p-sent"
        role={wrong ? 'alert' : 'status'}
        data-sent={isSent(of) ? of.out.result : 'note'}
        data-rank={wrong ? line.rank : undefined}
      >
        {/* Until its answer is there, this row is the one that hears of it: a page over it would go on saying that there is none. */}
        {isSent(of) && !of.waits ? (
          <button type="button" className="p-words" onClick={() => whole(one)}>
            {words}
          </button>
        ) : (
          <span className="p-words">{words}</span>
        )}
        {does ? (
          <button
            type="button"
            className="p-do"
            onClick={() => {
              tick(4);
              does[1]();
            }}
          >
            {does[0]}
          </button>
        ) : null}
        {wrong ? (
          <button type="button" className="p-x" aria-label={`Dismiss: ${line.head}`} onClick={() => seen(p, one)}>
            ×
          </button>
        ) : null}
      </div>
    );
  };
  const passes = types ? null : going ? (
    <div className="p-sent" role="status">
      <span className="p-words">
        <b>{dollars(going.words)}</b>
      </span>
      {going.back ? (
        <button type="button" className="p-do" onClick={going.back}>
          Take it back
        </button>
      ) : null}
    </div>
  ) : good ? (
    row(good, false)
  ) : offer.stands && !bad.length ? (
    <div className="p-sent" role="status">
      <span className="p-words">
        <b>One-click trading</b>
        <small>{`In Pro, a hold sends a limit order up to ${upTo({ market: false, most: AT_ONCE_MOST })} without its review.`}</small>
      </span>
      <button
        type="button"
        className="p-do"
        onClick={() => {
          offer.answer();
          shelf.set(AGREED_PHONE);
          note('One-click trading is on. The switch is in Pro, under the order.');
        }}
      >
        Turn on
      </button>
      <button
        type="button"
        className="p-do"
        onClick={() => {
          offer.answer();
          note('One-click trading stays off. The switch is in Pro, under the order.');
        }}
      >
        No
      </button>
    </div>
  ) : null;
  if (!shown.length && !passes) return null;
  return (
    <div className="p-after" ref={rows}>
      {shown.map((one) => row(one, true))}
      {more > 0 ? <small className="p-more">{`+${more} more`}</small> : null}
      {passes}
    </div>
  );
}
export function PhoneSent(its: Props): JSX.Element {
  return (
    <Engine.Provider value={its.plug}>
      {its.part === 'line' ? <Line at={its.at} offers={its.offers} /> : <Look p={its.plug} />}
    </Engine.Provider>
  );
}
/** A finger that rests on the row still reads. */
function Look({ p }: { p: Plug }): JSX.Element {
  const [still, rests] = useState(false);
  useEffect(() => {
    const on = (e: Event): void => rests(!!(e.target as Element | null)?.closest?.('.p-after')),
      off = (): void => rests(false);
    addEventListener('pointerdown', on, true);
    addEventListener('pointerup', off, true);
    addEventListener('pointercancel', off, true);
    return () => {
      removeEventListener('pointerdown', on, true);
      removeEventListener('pointerup', off, true);
      removeEventListener('pointercancel', off, true);
    };
  }, []);
  return <Judges p={p} still={still} />;
}
