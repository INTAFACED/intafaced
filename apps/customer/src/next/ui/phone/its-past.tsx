/**
 * What an account that somebody looks at did before, on the phone, as the desk's History says it. A trader who came for the first time pressed Activity
 * for it, met the sign-in and left. It is asked for once it comes near, because it costs our service many questions at the exchange.
 */
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { add, isZero } from '../../base/dec.ts';
import { still } from '../../base/known.ts';
import { figure } from '../../base/recorded-words.ts';
import { dayDate } from '../../base/shared.ts';
import { becameOf } from '../../base/since-then.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live } from '../../plug.ts';
import type { Before } from '../../plug/copy.ts';
import { booked } from '../columns/cents.ts';
import { Face, day, pct, tone, useKnown, usePlug } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import { useAhead, useReading } from '../first/book.tsx';
import { dateTime } from '../replay/format.ts';
import { Line, Title } from './home.tsx';
import { Pane } from './pool.tsx';

const NOT_READ: Live<Before> = still({ is: 'loading' }),
  /** So many stand there before somebody asks for all. */ FEW = 5;

/** Whoever presses Activity while they look at somebody's account means that one's. False: there is none on this page. */
export function toItsPast(): boolean {
  const at = document.querySelector<HTMLElement>('.ph .its-past');
  if (!at) return false;
  at.scrollIntoView({ block: 'start', behavior: 'smooth' });
  at.tabIndex = -1;
  at.focus({ preventScroll: true });
  return true;
}

export function ItsPast(): JSX.Element | null {
  const { original, theirs } = useReading()!,
    plug = usePlug(),
    source = useMemo(() => (theirs ? original.copy?.desk?.(original, theirs).borrowed?.before : undefined), [theirs, original]),
    box = useRef<HTMLDivElement>(null),
    [near, come] = useState(false),
    [all, show] = useState(false),
    told = useLive(near && source ? source : NOT_READ),
    { held } = useAhead(),
    now = useKnown(plug.positions);
  useEffect(() => {
    if (!source || near || !box.current) return;
    const eye = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && come(true), { rootMargin: '0px 0px 500px 0px' });
    eye.observe(box.current);
    return () => eye.disconnect();
  }, [source, near]);
  if (!source) return null;
  const lent = theirs?.address == null,
    it = 'value' in told ? told.value : null,
    closed = it?.closed ?? [],
    on = (at: number): string => (lent ? dayDate(at, 'UTC') : day(at)),
    // Of a busy account only the newest are told, and its list is whole from the next full day on.
    cut = closed.some((one) => one.at < (it?.from ?? 0)),
    since = it?.from == null ? '' : ` since ${on(it.from)}`,
    sum = closed.length ? add(...closed.map((x) => x.result)) : null,
    became = it && !closed.length && held && now ? becameOf(held, now) : null;
  return (
    <Pane className="its-past" label="What this account did before">
      <Title more={sum === null ? null : <span className={tone(sum)}>{booked(sum, true)}</span>}>Closed trades</Title>
      <div ref={box}>
        <p className="words">
          {!it
            ? told.is === 'unknown'
              ? told.why
              : 'Reading what this account did before…'
            : closed.length
              ? `${cut ? `The latest ${closed.length}` : `${closed.length}${since}`}, after fees and before funding.`
              : `No trade closed${since}.${became && held ? ` What became of the trades it had on ${dateTime(held.startMs)}:` : ''}`}
        </p>
        {closed.slice(0, all ? closed.length : FEW).map((x) => (
          <Line
            key={x.id}
            face={<Face of={baseOf(plug, x.market)} />}
            name={baseOf(plug, x.market)}
            sub={`${x.side} · ${on(x.at)}`}
            b={<span className={tone(x.result)}>{booked(x.result, true)}</span>}
          />
        ))}
        {(became ?? []).map(({ of, left, same, change }) => (
          <Line
            key={of.symbol}
            face={<Face of={baseOf(plug, of.symbol)} />}
            name={baseOf(plug, of.symbol)}
            sub={`${figure(of.size)} ${of.side} then`}
            b={!left ? 'None now' : `${figure(left.size)}${same ? '' : ` ${left.side}`} now`}
            d={!left ? null : change === null ? 'Turned around' : isZero(change) ? 'Unchanged' : pct(change)}
          />
        ))}
        {closed.length > FEW && !all ? (
          <button type="button" className="its-all" onClick={() => show(true)}>
            All {closed.length}
          </button>
        ) : null}
      </div>
    </Pane>
  );
}
