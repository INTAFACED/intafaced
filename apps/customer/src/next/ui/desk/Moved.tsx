import { useEffect, useRef } from 'react';
import { moment } from '../../base/reviews';
import { cmp, sub } from '../../base/dec';
import { dollars } from '../../base/dollars';
import type { Live, Outcome, Preview } from '../../plug';
import type { Rules } from '../../plug/rest';
import { cash, Icon, Pair, price, units, useFeed, useNow, usePlug, useShell, val } from './core';
import { ENTER } from '../../base/keys';

/** Each order that moves, for whoever wants to see more than the average. */
export function Moves({ list }: { list: NonNullable<Preview['moves']> }) {
  return (
    <>
      {list.map((o) => (
        <Pair key={o.order} name={(o.side === 'buy' ? 'Buy ' : 'Sell ') + units(o.size)}>
          {price(o.from)} → {price(o.to)}
        </Pair>
      ))}
    </>
  );
}
/** What became of each order, by itself: "4 moved" is never said while one of them didn't. */
export function Moved({ out, close }: { out: Extract<Outcome, { result: 'accepted' }>; close: () => void }) {
  const parts = out.parts ?? [],
    moved = parts.filter((p) => p.state === 'done').length,
    all = moved === parts.length,
    go = useRef(close);
  go.current = close;
  useEffect(() => {
    if (!all) return;
    const t = setTimeout(() => go.current(), 2600);
    return () => clearTimeout(t);
  }, [all]);
  return (
    <div className="receipt" role={all ? 'status' : 'alert'}>
      {all && <Icon name="check" size={22} />}
      <h2>{all ? moved + (moved === 1 ? ' order moved' : ' orders moved') : moved + ' of ' + parts.length + ' moved'}</h2>
      <div className="facts">
        {[...parts]
          .sort((a, b) => +(a.state === 'done') - +(b.state === 'done'))
          .map((p, i) => (
            <p key={i} className={p.state === 'done' ? '' : 'warn'}>
              {dollars(p.words)}
            </p>
          ))}
      </div>
      <div className="confirmFoot">
        <span />
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
const NORULES: Live<Rules> = { read: () => LOADING, watch: () => () => {} },
  LOADING = { is: 'loading' } as const;
/** What a day may still lose. Only there for somebody who set a limit or is done. A press goes on to the words that change it. */
export function LeftToday() {
  const p = usePlug(),
    { popup } = useShell(),
    rules = val(useFeed(p.rest?.rules ?? NORULES)),
    now = useNow(30_000);
  if (!rules || p.mode === 'watching') return null;
  const { done, met, today, dayLoss } = rules,
    limit = dayLoss.now;
  if (done !== null && done > now) return <button onClick={() => popup('search', 'done ')}>Done until {moment(done, now)}</button>;
  const first = limit ? null : dayLoss.coming;
  if (first?.to)
    return (
      <button onClick={() => popup('search', 'day limit ')}>{`Day limit ${cash(first.to.most)} from ${moment(first.at, now)}`}</button>
    );
  if (!limit) return null;
  const left = today.lost === null ? null : sub(limit.most, today.lost);
  return (
    <button onClick={() => popup('search', 'day limit ')}>
      {left === null ? (
        <span className="warn">Day limit · today’s loss can’t be read</span>
      ) : met?.rule === 'dayLoss' && met.holds ? (
        'Day limit reached · opens ' + moment(met.until, now)
      ) : cmp(left, '0') <= 0 ? (
        'Day limit reached'
      ) : (
        'Day limit · ' + cash(left) + ' left'
      )}
    </button>
  );
}
