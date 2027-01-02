/** "Walk away" on the desk: the one press, the lines of its review that can each be taken out, and what the exchange shows once it is done. */
import { useEffect, useEffectEvent, useState } from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { useAway, type AwayNow } from '../../base/away.ts';
import { dollars } from '../../base/dollars';
import { ENTER } from '../../base/keys';
import { afterSays, alsoCancel, alsoWaits, goesLines, useWalked, type SeenLines } from '../../base/walked.ts';
import { TellInside } from '../alerts/later.ts';
import { staysWords } from '../columns/alone.ts';
import { toldOf } from './told';
import type { Draft, Outcome, Reviewed, Time } from '../../plug';
import type { Leaving } from '../../plug/waits';
import { base, cash, Icon, Pair, price, tone, units, useFeed, usePlug, useShell, val } from './core';
import { GuestDoor, useVisits } from './parts/TakeOver';
import { WalkFix } from './waits/cards';
import { Card } from './card';
import { NOT_YET } from '../../base/known.ts';
import { useHeard } from '../columns/left.ts';

type Leave = Extract<Draft, { do: 'leave' }>;
type Accepted = Extract<Outcome, { result: 'accepted' }>;

export const WalkAway = () =>
  useVisits() ? (
    <Card title="Walk away">
      <GuestDoor says="Nothing yet: you have no account open. Once you do, this gets your open trades ready to be left alone." />
    </Card>
  ) : (
    <Leaves />
  );
/** Opens the review as soon as the check knows what one press can do. Where nothing is left to do it says so here. */
function Leaves() {
  const p = usePlug(),
    { review } = useShell(),
    w = useWalked(p, cash),
    leaving = val(useFeed<Leaving>(p.walkAway ?? NOT_YET)),
    ready = p.mode === 'watching' ? null : w.ready,
    away = useAway(p, w.is === 'go');
  const open = useEffectEvent(() => ready && review({ do: 'leave', orders: ready.orders, stops: ready.stops }));
  useEffect(() => {
    if (ready) open();
  }, [ready]);
  return (
    <Card title="Walk away">
      <div className="leaving" role="status">
        <p>
          <b className={w.is === 'go' ? 'pos' : w.is === 'reading' ? 'muted' : 'warn'}>
            {w.title}
            {w.is === 'reading' ? '' : '.'}
          </b>{' '}
          {dollars(w.line)}
        </p>
        {w.is !== 'reading' && !!leaving?.words && <p className="muted">{staysWords(leaving, leaving.walk)}</p>}
        {!!leaving?.walk?.ahead && <p className="muted">{leaving.walk.ahead}</p>}
        <Tells away={away} />
        {p.mode !== 'watching' && w.is !== 'go' && <WalkFix w={leaving?.walk} fix={w.fix} then={review} />}
      </div>
    </Card>
  );
}

/** Whether they hear of it when that changes. This computer is offered only where nothing else of theirs takes our messages: they are leaving it. */
function Tells({ away }: { away: AwayNow | null }) {
  const p = usePlug();
  return (
    away && (
      <>
        <p className={away.warn ? 'warn' : 'muted'}>{away.words}</p>
        {away.warn && away.ask && <TellInside plug={p} moment="leave" />}
      </>
    )
  );
}

/** Each line of what the press is about to do, and what the check would say after it. */
export function GoesLines({
  asked,
  sealed,
  seen,
  to,
  still,
}: {
  asked: Leave;
  sealed: Reviewed;
  /** Kept by the review, because each tick asks for it anew: a line that was taken out has to stay, or nobody could put it back. */ seen: SeenLines;
  to: (next: Draft) => void;
  still: boolean;
}) {
  const p = usePlug(),
    now = sealed.draft.do === 'leave' ? sealed.draft : asked,
    after = afterSays(asked, now, useWalked(p, cash).ready);
  return (
    <>
      {goesLines(asked, now, sealed.preview, seen).map((one) => {
        const { stop, order } = one;
        return (
          <label className="spread goes" key={one.key} data-off={one.on ? undefined : ''}>
            <input type="checkbox" checked={one.on} disabled={still || !one.to} onChange={() => one.to && to(one.to)} />
            {stop ? (
              <>
                <span>
                  {base(stop.market)} {stop.side} · Stop loss {stop.was ? `${price(stop.was)} → ` : ''}
                  {price(stop.stop)}
                </span>
                {stop.makes === null ? <span>Unknown</span> : <b className={tone(stop.makes)}>{cash(stop.makes, true)}</b>}
              </>
            ) : (
              <>
                <span>
                  Cancel {order.side} {units(order.size)} {base(order.market)}
                </span>
                <b>{order.price === null ? 'Market' : price(order.price)}</b>
              </>
            )}
          </label>
        );
      })}
      {after && <p className={after.go ? 'pos' : 'warn'}>{dollars(after.words)}</p>}
    </>
  );
}
/** "Close all" leaves what waits where nothing is open. One tick takes that along, and then nothing is left that could open a trade. */
export function AlsoCancel({ draft, to, still }: { draft: Draft; to: (next: Draft) => void; still: boolean }) {
  const p = usePlug(),
    n = alsoWaits(draft, val(useFeed(p.positions)) ?? null, val(useFeed(p.orders)) ?? null);
  if (!n || draft.do !== 'close all') return null;
  const { orders, ...rest } = draft;
  return (
    <label className="spread goes">
      <input type="checkbox" checked={!!orders} disabled={still} onChange={() => to(orders ? rest : { ...rest, orders: 'cancel' })} />
      <span>{alsoCancel(n)}</span>
    </label>
  );
}

/** What is true now, read from the exchange after the answers came. Until then nobody reads a yes. */
export function WalkedAway({ out, close }: { out: Accepted; close: () => void }) {
  const p = usePlug(),
    { review } = useShell(),
    [heard] = useState(Date.now),
    told = val(useFeed(toldOf(p))),
    parts = (out.parts ?? []).map((one) => ({ ...one, end: one.state === 'unanswered' ? answerTo(one.press, told) : undefined })),
    ends = parts.flatMap((one) => one.end ?? []),
    lost = parts.filter((one) => one.state === 'unanswered' && !one.end),
    since: Time = Math.max(heard, ...ends.map((one) => one.at)),
    w = useWalked(p, cash, since),
    walk = val(useFeed<Leaving>(p.walkAway ?? NOT_YET))?.walk,
    go = w.is === 'go' && !lost.length,
    away = useAway(p, go);
  useHeard(p, ends);
  const then = (draft: Draft) => {
    close();
    setTimeout(() => review(draft));
  };
  return (
    <div className="receipt" role={go || w.is === 'reading' ? 'status' : 'alert'}>
      {go && <Icon name="check" size={22} />}
      <h2>{lost.length ? 'Not every answer is here yet' : w.title}</h2>
      {lost.length ? (
        <p className="warn">
          The exchange is still being asked about {lost.map((one) => base(one.market)).join(', ')}. Nothing is sent twice.
        </p>
      ) : (
        <p className={go || w.is === 'reading' ? undefined : 'warn'}>{dollars(w.line)}</p>
      )}
      {!!walk?.ahead && <p>{walk.ahead}</p>}
      <Tells away={away} />
      <div className="facts">
        {parts.map((one, i) =>
          one.state === 'done' ? (
            <Pair key={i} name={dollars(one.words)}>
              Done
            </Pair>
          ) : (
            <p key={i} className={one.end?.reached ? undefined : 'warn'}>
              {dollars(one.end?.words ?? one.words)}
            </p>
          ),
        )}
      </div>
      <div className="confirmFoot">
        {!go && !lost.length && w.is !== 'reading' ? <WalkFix w={walk} fix={w.fix} then={then} /> : <span />}
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
