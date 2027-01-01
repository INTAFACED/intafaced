import type { Known, OverTime } from '../plug';
import { clockTime, dayDate } from './shared';
import { twapsIn, twapWords } from './spread';
import './spread.css';

/** The exchange says nothing of a piece it missed, so past its time an order may still be finishing. */
function ends(one: OverTime, at: number | null): string {
  if (one.ends === null) return 'End unknown';
  if (at === null) return `Ends ${dayDate(one.ends)}, ${clockTime(one.ends)}`;
  const minutes = Math.ceil((one.ends - at) / 60_000);
  if (minutes <= 0) return 'Finishing';
  const clock = clockTime(one.ends);
  return minutes < 60 ? `Ends ${clock} · ~${minutes} min left` : `Ends ${dayDate(one.ends)}, ${clock}`;
}

/** The orders the exchange itself works off over time. They were started in another app, and only there can they be stopped. */
export function OverTimeRows({ now, markets }: { now: Known<readonly OverTime[]>; markets?: readonly string[] | undefined }) {
  const { rows, prefix, unread, at } = twapsIn(now);
  if (unread && !markets)
    return (
      <div className="spreadRows">
        <p className="spreadLine">{unread}. One may be running.</p>
      </div>
    );
  const here = rows.filter((one) => !markets || markets.includes(one.market));
  if (!here.length) return null;
  return (
    <div className="spreadRows">
      {here.map((one) => {
        const { name, progress, reduce, starts } = twapWords(one);
        return (
          <div className="spreadLine" data-own key={one.id}>
            <strong>
              {prefix}
              {one.market.replace(/-PERP$/, '')} · {name}
            </strong>
            <span>{progress}</span>
            {reduce && <span>{reduce}</span>}
            <span>{starts ?? ends(one, at)}</span>
            <span>Started in another app</span>
          </div>
        );
      })}
    </div>
  );
}
