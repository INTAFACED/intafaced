import { dayDate } from '../../../base/shared.ts';
import { dayOf } from '../../../base/day';
import { nyTime } from '../../../base/sessions';
import type { Market } from '../../../plug';
import { snapped, Spark, useBars } from '../chart';
import { compact, Pair, pct, price, stamp, State, tone, useMarket, useQuote, useShell, val } from '../core';

/** Keep recorded market history distinct from a position read that never arrived. */
export function SavedHours({ orders }: { orders: boolean }) {
  const m = useMarket(useShell().market);
  return m ? <Hours m={m} orders={orders} /> : null;
}
function Hours({ m, orders }: { m: Market; orders: boolean }) {
  const [feed] = useBars(m.id, '1h'),
    bars = val(feed)?.slice(-24).reverse();
  const show = (v: number) => price(snapped(m, v), m);
  return (
    <div className="study">
      <div className="studyHead">
        <b>{orders ? 'Orders' : 'Positions'} unavailable</b>
        <i className="grow" />
        <small>{m.base} · Saved hours</small>
        <State of={feed} />
      </div>
      {!!bars?.length && (
        <table>
          <thead>
            <tr>
              <th>Hour</th>
              <th>Open</th>
              <th>High</th>
              <th>Low</th>
              <th>Last</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.t}>
                <td>{stamp(b.t)}</td>
                <td>{show(b.o)}</td>
                <td>{show(b.h)}</td>
                <td>{show(b.l)}</td>
                <td>{show(b.c)}</td>
                <td className={tone(b.o ? (b.c - b.o) / b.o : null, 'percent')}>{b.o ? pct((b.c - b.o) / b.o) : 'Unknown'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
/** The last week of a market and how far it went in each part of it: from its own hours, so it needs nobody's account. */
function Ranges({ m }: { m: Market }) {
  const [feed] = useBars(m.id, '1h'),
    bars = val(feed)?.slice(-168);
  if (!bars?.length) return null;
  return (
    <>
      <div className="snapshotCurve">
        <Spark points={bars} fill />
      </div>
      <Pair name={<b>Hourly range</b>}>
        <State of={feed} />
      </Pair>
      <table>
        <thead>
          <tr>
            <th>Hours</th>
            <th>Low</th>
            <th>High</th>
          </tr>
        </thead>
        <tbody>
          {[1, 4, 8, 12, 24, 48, 72, 168]
            .filter((n) => n <= bars.length)
            .map((n) => {
              const slice = bars.slice(-n);
              return (
                <tr key={n}>
                  <td>{n}</td>
                  <td>{price(snapped(m, Math.min(...slice.map((b) => b.l))), m)}</td>
                  <td>{price(snapped(m, Math.max(...slice.map((b) => b.h))), m)}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </>
  );
}
const HOUR = 3600000,
  DAY = 24 * HOUR;
/** Each day's lowest and highest, the newest first. A day that misses an hour is left out: its range would be a guess. */
function Days({ m }: { m: Market }) {
  const bars = val(useBars(m.id, '1h')[0]);
  if (!bars?.length) return null;
  // The same day as "Today" beside the open orders: it starts at midnight in UTC+8.
  const today = Math.floor((Date.now() + 8 * HOUR) / DAY) * DAY - 8 * HOUR,
    end = bars.at(-1)!.t + HOUR;
  const days = [0, 1, 2, 3, 4, 5, 6].flatMap((n) => {
    const from = today - n * DAY,
      to = Math.min(from + DAY, end),
      hours = bars.filter((b) => b.t >= from && b.t < to);
    return hours.length && hours.length === (to - from) / HOUR ? [{ from, hours }] : [];
  });
  if (!days.length) return null;
  return (
    <div className="dailyRange">
      <Pair name={<b>Daily range</b>}>{null}</Pair>
      <table>
        <thead>
          <tr>
            <th>Day</th>
            <th>Low</th>
            <th>High</th>
          </tr>
        </thead>
        <tbody>
          {days.map(({ from, hours }) => (
            <tr key={from}>
              <td>{from === today ? 'Today' : dayDate(from, 'UTC+8')}</td>
              <td>{price(snapped(m, Math.min(...hours.map((b) => b.l))), m)}</td>
              <td>{price(snapped(m, Math.max(...hours.map((b) => b.h))), m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
/** Under the ticket for as long as nobody's own figures stand there: before they sign in, and until they type an amount or have a trade. */
export function LastWeek({ m }: { m: Market }) {
  const hours = Math.min(168, val(useBars(m.id, '1h')[0])?.length ?? 0);
  if (!hours) return null;
  return (
    <div className="marketSnapshot lastWeek">
      <Pair name={<b>{m.base}</b>}>{hours === 168 ? 'Last 7 days' : `Last ${hours} hours`}</Pair>
      <Ranges m={m} />
      <Days m={m} />
    </div>
  );
}
export function Snapshot({ m }: { m: Market }) {
  const s = useQuote(m.id),
    q = val(s);
  const { move, closed } = dayOf(q);
  return (
    <div className="marketSnapshot">
      <Pair name={<b>{m.base} · Last read</b>}>
        <State of={s} />
      </Pair>
      {q && (
        <>
          <Pair name="Bid / ask">
            {price(q.bid, m)} / {price(q.ask, m)}
          </Pair>
          <Pair name="Index">{price(q.index, m)}</Pair>
          <Pair name="24h change">
            <span className={tone(q.change24h, 'percent')}>{pct(q.change24h)}</span>
          </Pair>
          {closed !== null && (
            <Pair name={`vs ${nyTime(closed)} NY`}>
              <span className={tone(move, 'percent')}>{pct(move)}</span>
            </Pair>
          )}
          <Pair name="24h volume">
            <span data-open>{compact(q.volume24h)}</span>
          </Pair>
          <Pair name="Open interest">
            <span data-open>{compact(q.openInterest)}</span>
          </Pair>
        </>
      )}
      <Ranges m={m} />
    </div>
  );
}
