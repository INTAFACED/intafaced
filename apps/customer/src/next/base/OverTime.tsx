import type { Dec, Known, OverTime } from '../plug';
import { clockTime, dayDate } from './shared';
import { size } from './format';
import { UNREAD_OVER_TIME } from './spread';
import './spread.css';

const exact = (amount: Dec): string => size(amount, amount);
/** The exchange says nothing of a piece it missed, so past its time an order may still be finishing. */
function ends(one: OverTime, at: number): string {
  if (one.startsAt) return `Starts ${one.startsAt.above ? 'above' : 'below'} ${exact(one.startsAt.price)}`;
  if (one.ends === null) return 'End unknown';
  const minutes = Math.ceil((one.ends - at) / 60_000);
  if (minutes <= 0) return 'Finishing';
  const clock = clockTime(one.ends);
  return minutes < 60 ? `Ends ${clock} · ~${minutes} min left` : `Ends ${dayDate(one.ends)}, ${clock}`;
}

/** The orders the exchange itself works off over time. They were started in another app, and only there can they be stopped. */
export function OverTimeRows({ now, markets }: { now: Known<readonly OverTime[]>; markets?: readonly string[] | undefined }) {
  if (!('value' in now))
    return now.is === 'unknown' ? (
      <div className="spreadRows">
        <p className="spreadLine">{UNREAD_OVER_TIME}. One may be running.</p>
      </div>
    ) : null;
  const rows = now.value.filter((one) => !markets || markets.includes(one.market));
  if (!rows.length) return null;
  return (
    <div className="spreadRows">
      {rows.map((one) => (
        <div className="spreadLine" data-own key={one.id}>
          <strong>
            {one.market.replace(/-PERP$/, '')} · {one.side === 'buy' ? 'Buy' : 'Sell'} TWAP
          </strong>
          <span>{one.filled === null ? `${exact(one.size)} · filled unknown` : `${exact(one.filled)} / ${exact(one.size)} filled`}</span>
          {one.closesOnly && <span>Reduce only</span>}
          <span>
            {now.is === 'old' ? 'Last read · ' : ''}
            {ends(one, now.at)}
          </span>
          <span>Started in another app</span>
        </div>
      ))}
    </div>
  );
}
