/**
 * Stands under the position of the recorded hour: how much room is left between the price and the one that ends it. It goes with the price while the ten
 * minutes run, and below it stands what the exchange did, each at its own second.
 */
import type { CSSProperties } from 'react';
import { abs, cmp, sub, toPixel } from '../../../base/dec';
import { clockTime } from '../../../base/shared';
import { stopCap } from '../../../base/stop-words';
import type { ReplayEvent } from '../../../plug/replay';
import { base, cash, costs, price, tone, units, useFeed, useMarket, usePlug, val } from '../core';
import { useRecorded } from './now';

const DID = {
  fill: () => '',
  stop: (e: ReplayEvent) => `${stopCap(e.side === 'buy' ? 'short' : 'long')} · `,
  target: () => 'Target · ',
  liquidation: () => 'Liquidation · ',
} as const;

const madeOf = (e: ReplayEvent) => e.realisedPnl && sub(e.realisedPnl, e.fee ?? '0');

export function Runway() {
  const now = useRecorded(),
    p = usePlug(),
    main = now?.scenario.primaryMarket ?? '',
    r = val(useFeed(p.positions))?.find((x) => x.market === main),
    stop = val(useFeed(p.orders))?.find((o) => o.market === main && o.kind === 'stop')?.trigger ?? null,
    m = useMarket(main),
    list = val(useFeed(p.markets)),
    held = val(useFeed(p.positions))?.length ?? 0;
  if (!now || !m) return null;
  const { run } = now,
    many = now.scenario.positions.length > 1,
    events = run
      ? run.mine.frames.slice(0, run.at + 1).flatMap((f) => f.events.filter((e) => e.what in DID && e.price !== null && e.size !== null))
      : [];
  const end = r?.liquidation ?? null,
    // From the price that ends it to the entry or the price, whichever is farther, and a little beyond it.
    span = r && end ? Math.max(toPixel(abs(sub(r.entry, end))), toPixel(abs(sub(r.mark, end)))) * 1.12 : 0,
    at = (value: string): number => (end ? Math.max(0, Math.min(100, (toPixel(abs(sub(value, end))) / (span || 1)) * 100)) : 0),
    over = r && end ? cmp(r.mark, end) * (r.side === 'long' ? 1 : -1) <= 0 : false,
    left = r && end ? abs(sub(r.mark, end)) : null;
  const rows = events
      .slice(many ? -12 : -3)
      .reverse()
      .map((e, i) => ({
        key: `${e.atMs}:${i}`,
        time: clockTime(e.atMs, 'device', { seconds: true, bare: true }),
        did: `${DID[e.what as keyof typeof DID](e)}${e.side === 'sell' ? 'Sold' : 'Bought'} ${units(e.size)} ${base(e.symbol)} at ${price(
          e.price,
          list?.find((x) => x.id === e.symbol),
        )}${e.fee && cmp(e.fee, '0') !== 0 ? ` · fee ${costs(e.fee)}` : ''}`,
        // What it brought once its fee is paid: the same as the row that offered it says, and as the account counts it.
        made: cash(madeOf(e), true),
        tone: tone(madeOf(e)),
      })),
    // Every column is as wide as the longest of them, so that no sum stands on another one.
    long = Math.max(0, ...rows.map((x) => x.time.length + x.did.length + x.made.length));
  return (
    <div className="runway" data-many={(many && held > 0) || undefined}>
      {/* With several trades their rows need the place, and the room to that price stands beside the chart as well. */}
      {r && end && left && !many && (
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
                {stopCap(r.side)} <b>{price(stop, m)}</b>
              </span>
            </span>
          )}
          <span className="here" style={{ left: `${at(r.mark)}%` }}>
            {/* It stays within the line at both of its ends. */}
            <b style={{ transform: `translateX(-${at(r.mark)}%)` }}>{over ? 'Reached' : `${cash(left)} left`}</b>
          </span>
        </div>
      )}
      {rows.length > 0 && (
        <ul style={{ '--long': long } as CSSProperties}>
          {rows.map((x) => (
            <li key={x.key}>
              <time>{x.time}</time>
              <span>{x.did}</span>
              <span className={x.tone}>{x.made}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
