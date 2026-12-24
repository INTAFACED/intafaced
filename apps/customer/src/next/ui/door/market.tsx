/** The market beside the door: how the day went, and what is traded most, at the prices of now. */
import type { JSX } from 'react';
import type { Asset } from '../../plug/markets.ts';
import { Face, Moved, Price, useKnown, usePlug, useSize } from '../columns/kit.tsx';
import { useWhy } from '../columns/state.tsx';
import { SmallOf } from '../glass/small.tsx';

const ROW = 36,
  FOOT = 10;

export function MarketToday(): JSX.Element {
  const plug = usePlug(),
    read = plug.daily?.moved(),
    moved = useKnown(read),
    why = useWhy('The market', read);
  if (!moved) return <p className="dr-why">{why}</p>;
  return (
    <>
      <div className="dr-day">
        <h2>Markets today</h2>
        <p>
          {moved.rose} rose<i>, {moved.fell} fell</i>
        </p>
        <div className="dr-breadth" aria-hidden>
          <i className="up" style={{ flexGrow: moved.rose || 1 }} />
          <i className="down" style={{ flexGrow: moved.fell || 1 }} />
        </div>
      </div>
      <Rows of={moved.busy} />
    </>
  );
}
/** As many whole lines as there is room for. */
function Rows({ of }: { of: readonly Asset[] }): JSX.Element {
  const paths = useKnown(usePlug().daily?.paths?.('1D')),
    [box, { h }] = useSize<HTMLDivElement>();
  return (
    <div className="dr-rows" ref={box}>
      {of.slice(0, Math.max(0, Math.floor((h - FOOT) / ROW))).map((a) => (
        <div key={a.id} className="dr-row">
          <Face of={a.symbol} share={a.group === 'stock'} />
          <span className="name">{a.name ?? a.symbol}</span>
          <SmallOf id={a.main} path={paths?.[a.id]} />
          <span className="n">
            <Price id={a.main} />
          </span>
          <span className="n">
            <Moved id={a.main} />
          </span>
        </div>
      ))}
    </div>
  );
}
