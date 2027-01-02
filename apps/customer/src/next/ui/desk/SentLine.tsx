/**
 * What became of the orders that were just sent, in the line at the foot of the desk. It covers nothing and takes no key: a good one leaves by itself, and
 * what went wrong takes the whole line over until somebody has seen it. A press on either opens it in full.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { dollars } from '../../base/dollars';
import { AT_ONCE_MOST } from '../../base/at-once';
import { staysFor } from '../../base/renews';
import { nameTold, useHeard, useLeft } from '../columns/left.ts';
import { useOffer } from '../sent/by-hand.ts';
import { Judges, seen } from '../sent/judges.tsx';
import { isSent, scopeOf, sentOf, UNCONFIRMED, useSent, type Shown } from '../sent/sent.ts';
import { useBench } from './boxes/Boxes';
import { useFeed, usePlug, useShell, val } from './core';
import { useOneClick } from './one-click-on';
import { deskOf, upTo } from './one-click-send';
import { chime, useTicketOptions } from './parts/Preferences';
import { toldOf } from './told';
import './sent.css';

const resized = (f: () => void) => {
  window.addEventListener('resize', f);
  return () => window.removeEventListener('resize', f);
};
/** How many of them can be read beside each other. Every other one is counted, and comes as soon as one of these is gone. */
const room = (wide: number): number => Math.max(1, Math.min(5, Math.floor(wide / 540)));

export function SentLine(): JSX.Element {
  const p = usePlug(),
    { review, popup } = useShell(),
    { store } = useBench(),
    { bad: wrong, good, all } = useSent(p),
    { hear, unheard } = useLeft(p),
    told = val(useFeed(toldOf(p))),
    desk = deskOf(p),
    going = useSyncExternalStore(desk.watch, desk.said),
    [{ sounds }] = useTicketOptions(),
    { on, offered, scope } = useOneClick(),
    offer = useOffer(p, !!on || !offered),
    wide = useSyncExternalStore(resized, () => innerWidth),
    [still, rests] = useState(false),
    here = useRef<HTMLSpanElement>(null);
  // A page that one click still sends from doesn't renew itself.
  useEffect(() => staysFor(() => !!desk.said()), [desk]);
  // An answer that came late to an order of before this page was opened, where somebody may have to do something.
  const mine = new Set(all.flatMap((x) => (isSent(x) && x.out.result === 'unanswered' ? (x.out.presses ?? []) : []))),
    news = unheard(told ?? [], false).filter((x) => !x.review || !mine.has(x.review)),
    bad = [
      ...wrong,
      ...news.map((x): Shown & { hear(): void } => ({
        of: { id: nameTold(x), scope: '', heard: x.at, words: x.words, bad: true },
        line: { is: 'bad', rank: UNCONFIRMED, head: dollars(x.words), facts: [] },
        hear: () => hear([x]),
      })),
    ].sort((a, b) => a.line.rank - b.line.rank),
    read = (one: Shown & { hear?(): void }) => (one.hear ? one.hear() : seen(p, one));
  // Every late answer that stands here is read here, and nothing else says it again.
  useHeard(
    p,
    [...wrong, ...(good ? [good] : [])].flatMap((x) => x.line.told ?? []),
  );
  const worst = bad.map((x) => x.of.id).join('|'),
    before = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const ids = worst ? worst.split('|') : [];
    if (sounds && ids.some((id) => !before.current.has(id))) chime('refused');
    before.current = new Set(ids);
  }, [worst, sounds]);
  const list = (what: string) => {
    const id = Object.keys(store.read().desk.boxes).find((k) => store.read().desk.boxes[k]!.kind === what);
    if (id) store.show(id);
    else store.add(what);
  };
  const passing = going && going.scope === scope ? going : null,
    most = Math.max(1, room(wide) - (good || passing ? 1 : 0)),
    shown = bad.slice(0, most),
    more = bad.length - shown.length;
  const act = ({ of, line }: Shown) => {
    if (!isSent(of)) {
      if (!of.again) return null;
      const { words, press } = of.again;
      return (
        <button
          type="button"
          className="sentDo"
          onClick={() => {
            seen(p, { of, line });
            press();
          }}
        >
          {words}
        </button>
      );
    }
    if (of.back && line.rank > 1)
      return (
        <button type="button" className="sentDo" onClick={of.back}>
          Take it back
        </button>
      );
    const { next } = line;
    return (
      next && (
        <button
          type="button"
          className="sentDo"
          onClick={() => {
            if ('open' in next) return list(next.open);
            // A stop that is asked for again is missing until it stands: only then its line goes.
            if (next.draft.do !== 'protect') seen(p, { of, line });
            review(next.draft);
          }}
        >
          {next.words}
        </button>
      )
    );
  };
  const said = (one: Shown) => {
    const { of, line } = one,
      words = (
        <>
          <b>{line.head}</b>
          {line.facts.map((fact, i) => (
            <span key={i} className={fact.tone}>
              {fact.words}
            </span>
          ))}
        </>
      ),
      title = [line.head, ...line.facts.map((x) => x.words)].join(' · ');
    return isSent(of) ? (
      <button type="button" className="sentWords" title={title} onClick={() => popup({ sent: of })}>
        {words}
      </button>
    ) : (
      <span className="sentWords" title={title}>
        {line.facts.length ? words : dollars(line.head)}
      </span>
    );
  };
  return (
    <>
      <Judges p={p} still={still} />
      <span
        className="sent"
        ref={here}
        data-bad={bad.length || undefined}
        onPointerEnter={() => rests(true)}
        onPointerLeave={() => rests(false)}
        onFocus={() => rests(true)}
        onBlur={() => rests(false)}
      >
        {shown.map((one) => (
          <span
            key={one.of.id}
            className="sentOne"
            role="alert"
            data-sent={isSent(one.of) ? one.of.out.result : 'note'}
            data-at={one.of.heard}
            data-rank={one.line.rank}
          >
            {said(one)}
            {act(one)}
            <button type="button" className="sentSeen" aria-label={`Dismiss: ${one.line.head}`} onClick={() => read(one)}>
              ×
            </button>
          </span>
        ))}
        {more > 0 && <span className="sentMore">{`+${more} more`}</span>}
        <span className="sentGood" role="status">
          {passing ? (
            <span className="sentOne">
              <span className="sentWords">{dollars(passing.words)}</span>
              {passing.back && (
                <button type="button" className="sentDo" onClick={passing.back}>
                  Take it back
                </button>
              )}
            </span>
          ) : good ? (
            <span
              className="sentOne"
              data-sent={isSent(good.of) ? good.of.out.result : 'note'}
              data-at={good.of.heard}
              data-reads={good.line.is === 'reads' || undefined}
            >
              {said(good)}
              {isSent(good.of) && good.of.back ? act(good) : null}
            </span>
          ) : offer.stands && !bad.length ? (
            <span className="sentOne sentOffer">
              <span className="sentWords">
                <b>One-click trading</b>
                <span>{`One press sends a limit order up to ${upTo({ market: false, most: AT_ONCE_MOST })}, without its review.`}</span>
              </span>
              <button
                type="button"
                className="sentDo"
                onClick={() => {
                  offer.answer();
                  popup('oneClick');
                }}
              >
                Set it up
              </button>
              <button
                type="button"
                className="sentDo"
                onClick={() => {
                  offer.answer();
                  const words = 'One-click trading stays off. It is in Desk settings and in Search.';
                  sentOf(p).add({ id: 'offer', scope: scopeOf(p), heard: Date.now(), words, bad: false });
                }}
              >
                No
              </button>
            </span>
          ) : null}
        </span>
      </span>
    </>
  );
}
