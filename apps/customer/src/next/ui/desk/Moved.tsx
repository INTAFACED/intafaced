import { useEffect, useRef } from 'react';
import { dollars } from '../../base/dollars';
import type { Outcome, Preview } from '../../plug';
import { Icon, Pair, price, units } from './core';
import { ENTER } from '../../base/keys';
export { LeftToday } from './LeftToday';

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
