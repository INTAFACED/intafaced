/**
 * Stands under the position of the recorded hour: how much room is left between the price and the one that ends it. It goes with the price while the ten
 * minutes run, and below it stands what the exchange did, each at its own second.
 */
import { abs, cmp, sub, toPixel } from '../../../base/dec';
import { clockTime } from '../../../base/shared';
import { cash, price, tone, units, useFeed, useMarket, usePlug, val } from '../core';
import { useRecorded } from './now';

const DID = { fill: '', stop: 'Stop · ', target: 'Target · ', liquidation: 'Liquidation · ' } as const;

export function Runway() {
  const now = useRecorded(),
    p = usePlug(),
    main = now?.scenario.primaryMarket ?? '',
    r = val(useFeed(p.positions))?.find((x) => x.market === main),
    stop = val(useFeed(p.orders))?.find((o) => o.market === main && o.kind === 'stop')?.trigger ?? null,
    m = useMarket(main);
  if (!now || !m) return null;
  const { run } = now,
    events = run
      ? run.mine.frames.slice(0, run.at + 1).flatMap((f) => f.events.filter((e) => e.what in DID && e.price !== null && e.size !== null))
      : [];
  const end = r?.liquidation ?? null,
    // From the price that ends it to the entry or the price, whichever is farther, and a little beyond it.
    span = r && end ? Math.max(toPixel(abs(sub(r.entry, end))), toPixel(abs(sub(r.mark, end)))) * 1.12 : 0,
    at = (value: string): number => (end ? Math.max(0, Math.min(100, (toPixel(abs(sub(value, end))) / (span || 1)) * 100)) : 0),
    over = r && end ? cmp(r.mark, end) * (r.side === 'long' ? 1 : -1) <= 0 : false,
    left = r && end ? abs(sub(r.mark, end)) : null;
  return (
    <div className="runway">
      {r && end && left && (
        <div className="way" role="img" aria-label={`${cash(left)} between the price and the liquidation`}>
          <i className="gone" style={{ width: `${at(r.mark)}%` }} />
          <span className="ends">
            Liquidation <b>{price(end, m)}</b>
          </span>
          <span className="tick" style={{ left: `${at(r.entry)}%` }}>
            <span>
              Entry <b>{price(r.entry, m)}</b>
            </span>
          </span>
          {stop && (
            <span className="tick stop" style={{ left: `${at(stop)}%` }}>
              <span>
                Stop <b>{price(stop, m)}</b>
              </span>
            </span>
          )}
          <span className="here" style={{ left: `${at(r.mark)}%` }}>
            {/* It stays within the line at both of its ends. */}
            <b style={{ transform: `translateX(-${at(r.mark)}%)` }}>{over ? 'Reached' : `${cash(left)} left`}</b>
          </span>
        </div>
      )}
      {events.length > 0 && (
        <ul>
          {events
            .slice(-3)
            .reverse()
            .map((e, i) => (
              <li key={`${e.atMs}:${i}`}>
                <time>{clockTime(e.atMs, 'device', { seconds: true, bare: true })}</time>
                <span>
                  {DID[e.what as keyof typeof DID]}
                  {e.side === 'sell' ? 'Sold' : 'Bought'} {units(e.size)} {m.base} at {price(e.price, m)}
                </span>
                <span className={tone(e.realisedPnl)}>{cash(e.realisedPnl, true)}</span>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
