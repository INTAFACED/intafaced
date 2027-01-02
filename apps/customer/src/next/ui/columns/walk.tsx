/**
 * "Walk away" on the phone and on Home: what one press can do, each line with its own tick, and then what the exchange shows. The phone and the glass draw the
 * same; each brings its own review and the class of its own tick.
 */
import { useState, type JSX } from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { useAway } from '../../base/away.ts';
import { canOfferFix } from '../../base/cover.ts';
import { leaveTitle } from '../../base/leave-words.ts';
import { filteredAnswers, NOT_YET } from '../../base/known.ts';
import { afterSays, alsoCancel, alsoWaits, goesLines, seenLines, useWalked, type Walked } from '../../base/walked.ts';
import { TellInside } from '../alerts/later.ts';
import { aheadOf, staysWords } from './alone.ts';
import { Sign, plain, useKnown, usePlug } from './kit.tsx';
import { cash, many, priced, tone } from './figure.ts';
import { Head, Row, Words } from './pieces.tsx';
import { useHeard } from './left.ts';
import { timeWords } from './locale.ts';
import { baseOf } from './trail.ts';
import type { Draft, Outcome, Preview } from '../../plug.ts';
import type { Leaving } from '../../plug/waits.ts';

type Leave = Extract<Draft, { do: 'leave' }>;
type Accepted = Extract<Outcome, { result: 'accepted' }>;
interface Ticks {
  /** The class of a line with a tick, in the house that draws it. */
  readonly as: string;
  readonly still: boolean;
  to(next: Draft): void;
}
function Lines({ asked, draft, v, as, still, to }: Ticks & { asked: Leave; draft: Leave; v: Preview | undefined }): JSX.Element {
  const plug = usePlug(),
    [seen] = useState(seenLines),
    all = useKnown(plug.markets),
    after = afterSays(asked, draft, useWalked(plug, cash).ready),
    at = (market: string, price: string): string => priced(all?.find((one) => one.id === market) ?? null, price);
  return (
    <>
      {goesLines(asked, draft, v, seen).map((one) => {
        const { stop, order } = one;
        return (
          <label key={one.key} className={`${as} goes`} data-off={one.on ? undefined : ''}>
            <input type="checkbox" checked={one.on} disabled={still || !one.to} onChange={() => one.to && to(one.to)} />
            {stop ? (
              <span>
                {baseOf(plug, stop.market)} {stop.side}, stop loss {stop.was ? `${at(stop.market, stop.was)} → ` : ''}
                {at(stop.market, stop.stop)}
                <b className={tone(stop.makes)}> {stop.makes === null ? 'Unknown' : cash(stop.makes, true)}</b>
              </span>
            ) : (
              <span>
                Cancel {order.side} {many(order.size, 8)} {baseOf(plug, order.market)}
                {order.price === null ? '' : ` at ${at(order.market, order.price)}`}
              </span>
            )}
          </label>
        );
      })}
      {after ? <p className={`goes-after ${after.go ? 'up' : 'warn'}`}>{after.words}</p> : null}
    </>
  );
}
function Also({ draft, as, still, to }: Ticks & { draft: Draft }): JSX.Element | null {
  const plug = usePlug(),
    n = alsoWaits(draft, useKnown(plug.positions), useKnown(plug.orders));
  if (!n || draft.do !== 'close all') return null;
  const { orders, ...rest } = draft;
  return (
    <label className={`${as} goes`}>
      <input type="checkbox" checked={!!orders} disabled={still} onChange={() => to(orders ? rest : { ...rest, orders: 'cancel' })} />
      <span>{alsoCancel(n)}</span>
    </label>
  );
}
/** What can be taken out of a review or put into it. Nothing for any other order. */
export const Goes = (p: Ticks & { asked: Draft; draft: Draft; v: Preview | undefined }): JSX.Element | null =>
  p.asked.do === 'leave' && p.draft.do === 'leave' ? (
    <Lines {...p} asked={p.asked} draft={p.draft} />
  ) : p.draft.do === 'close all' ? (
    <Also {...p} />
  ) : null;

export interface WalkNow extends Walked {
  /** The review of everything one press can do. It is what was offered first, and doesn't turn under the thumb with the price. */ draft: Leave | null;
  /** What stays at the exchange without them, and what is published meanwhile. */ stays: string;
  /** What is left to repair, and what its button says. */ next: { readonly draft: Draft; readonly name: string } | null;
}
/** `since`: the press whose answer is awaited. */
export function useWalkNow(since = 0): WalkNow {
  const plug = usePlug(),
    w = useWalked(plug, cash, since),
    leaving = useKnown<Leaving>(plug.walkAway ?? NOT_YET),
    positions = plug.positions.read(),
    ready = plug.mode === 'watching' ? null : w.ready,
    [first, keep] = useState<Leave | null>(null),
    now: Leave | null = ready && { do: 'leave', orders: ready.orders, stops: ready.stops };
  if (now && !first) keep(now);
  const fix = plug.mode !== 'watching' && w.fix && canOfferFix(positions, w.fix) ? w.fix : null,
    coin = fix && 'market' in fix && fix.market ? baseOf(plug, fix.market) : '';
  return {
    ...w,
    draft: first ?? now,
    stays: leaving && w.is !== 'reading' ? (staysWords(leaving, leaving.walk) + aheadOf(leaving.walk ?? null)).trim() : '',
    next: now
      ? { draft: now, name: leaveTitle(now) }
      : fix && {
          draft: fix,
          name:
            fix.do === 'protect'
              ? `Review the stop loss of ${coin}`
              : fix.do === 'close'
                ? `Review a smaller ${coin}`
                : 'Review cancelling',
        },
  };
}
/** What the press did, and what stands now: a yes only once everything that was sent has an answer, and only from what was read after it. */
export function useWalkedAway(
  out: Accepted,
): WalkNow & { readonly good: boolean; readonly parts: readonly { words: string; done: boolean }[] } {
  const plug = usePlug(),
    [heard] = useState(Date.now),
    told = useKnown(filteredAnswers(plug)),
    parts = (out.parts ?? []).map((one) => ({ ...one, end: one.state === 'unanswered' ? answerTo(one.press, told) : undefined })),
    ends = parts.flatMap((one) => one.end ?? []),
    lost = parts.some((one) => one.state === 'unanswered' && !one.end),
    now = useWalkNow(Math.max(heard, ...ends.map((one) => one.at)));
  useHeard(plug, ends);
  const all = {
    ...now,
    line: plain(now.line),
    good: !lost && now.is === 'go',
    parts: parts.map((one) => ({ words: plain(one.end?.words ?? one.words), done: one.state === 'done' || !!one.end?.reached })),
  };
  return lost
    ? {
        ...all,
        is: 'cant tell',
        title: 'Not every answer is here yet',
        line: 'The exchange is still being asked. Nothing is sent twice.',
        next: null,
      }
    : all;
}
/** Whether they hear of it when that changes, on Home and on the phone: with the offer to be told on this very device. */
export function Tells({ go, as }: { go: boolean; as: string }): JSX.Element | null {
  const plug = usePlug(),
    away = useAway(plug, go);
  return away ? (
    <>
      <p className={away.warn ? `${as} warn` : as}>{away.words}</p>
      {away.ask ? <TellInside plug={plug} moment="leave" /> : null}
    </>
  ) : null;
}
/** The phone's page of it. */
export function WalkDone({ out }: { out: Accepted }): JSX.Element {
  const now = useWalkedAway(out);
  return (
    <>
      <Head
        face={<Sign of={now.good ? 'check' : now.is === 'reading' ? 'clock' : 'warn'} />}
        name={now.title}
        sub={timeWords(Date.now(), { hour: '2-digit', minute: '2-digit' })}
      />
      <div className="body">
        <p className={`lead${now.good || now.is === 'reading' ? '' : ' warn'}`} role="status">
          {now.line}
        </p>
        {now.next ? <Row id="next" to={{ k: 'sure', draft: now.next.draft }} face={<Sign of="check" />} name={now.next.name} /> : null}
        {now.parts.map(({ words, done }) => (
          <Words key={words} warn={!done}>
            {words}
          </Words>
        ))}
        {now.stays ? <Words>{now.stays}</Words> : null}
        <Tells go={now.good} as="words" />
      </div>
    </>
  );
}
