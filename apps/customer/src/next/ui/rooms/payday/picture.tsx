/** The answer, drawn: what the paydays set aside, week by week, and what is left of it after each bill. Below the line the money is missing. */
import { useState, type CSSProperties, type JSX, type PointerEvent } from 'react';
import { dayDate } from '../../../../shared/time.ts';
import { abs, add, cmp, isZero, max, min, round, toPixel } from '../../../base/dec.ts';
import type { Budget, replayPay } from '../../../base/payday.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec, Time } from '../../../plug.ts';
import { cash } from '../../columns/figure.ts';
import './picture.css';

type Replay = ReturnType<typeof replayPay>;
type Start = Pick<Budget, 'startingCash' | 'rent'>;
const DAY = 86_400_000;
const date = (at: Time): string => dayDate(at, 'UTC');
/** Whole dollars without their zeros. */
const dollars = (n: Dec, plus = false): string => cash(n, plus, cmp(round(n, 0, 'half-up'), n) === 0 ? 0 : 2);

export interface Move {
  readonly key: string;
  readonly kind: 'payday' | 'bill';
  readonly at: Time;
  /** The bill money before and after it. Below zero that much is missing. */
  readonly from: Dec;
  readonly to: Dec;
}
/** Every payday and every bill in the order they fell. On the same day the payday comes first, as in the reckoning itself. */
export function movesOf(r: Replay, start: Start): readonly Move[] {
  const moves: Move[] = [];
  let now = start.startingCash;
  const bills = r.ifDueNow ? [{ at: r.today, withPay: r.ifDueNow.withPay }] : r.charges;
  let next = 0;
  const pay = (until: Time): void => {
    for (; next < bills.length && bills[next]!.at < until; next++) {
      const { at, withPay } = bills[next]!;
      moves.push({ key: `bill-${next}`, kind: 'bill', at, from: now, to: withPay });
      now = withPay;
    }
  };
  for (const week of r.periods) {
    pay(week.at);
    if (cmp(week.pay, '0') <= 0) continue;
    const to = add(now, week.pay);
    moves.push({ key: `payday-${week.at}`, kind: 'payday', at: week.at, from: now, to });
    now = to;
  }
  pay(Infinity);
  return moves;
}

const share = (part: number): string => `${(part * 100).toFixed(3)}%`;

export function Weeks({ name, result: r, start }: { name: string; result: Replay; start: Start }): JSX.Element | null {
  const [near, point] = useState<number | null>(null);
  const moves = movesOf(r, start);
  const long = r.today - r.start;
  if (long < DAY) return null;
  const levels = [start.startingCash, ...moves.map((m) => m.to)];
  const top = toPixel(levels.reduce(max, '0')),
    low = toPixel(levels.reduce(min, '0')),
    tall = top - low || 1;
  const x = (at: Time): number => (at - r.start) / long,
    y = (n: Dec): number => (toPixel(n) - low) / tall;
  const box = (from: Dec, to: Dec): CSSProperties => {
    const [a, b] = [y(from), y(to)];
    return { bottom: share(Math.min(a, b)), height: share(Math.abs(a - b)) };
  };
  const flats = [{ key: 'start', at: r.start, level: start.startingCash }, ...moves.map((m) => ({ key: m.key, at: m.at, level: m.to }))];
  const most = Math.max(...r.periods.map((w) => Math.abs(toPixel(w.change))), 1);
  const bills = moves.filter((m) => m.kind === 'bill');
  const week = near === null ? undefined : r.periods[near];
  const over = (e: PointerEvent<HTMLElement>): void => {
    const all = e.currentTarget.getBoundingClientRect(),
      at = r.start + Math.min(0.9999, Math.max(0, (e.clientX - all.x) / (all.width || 1))) * long;
    point(r.periods.findIndex((w) => at >= w.week && at < w.at));
  };
  return (
    <figure className="pd-pic">
      <div className="pd-pic-in" onPointerMove={over} onPointerDown={over} onPointerLeave={() => point(null)}>
        {week ? <span className="pd-pic-near" style={{ left: share(x(week.week)), width: share(x(week.at) - x(week.week)) }} /> : null}
        <div className="pd-pic-level" aria-hidden="true">
          <i className="zero" style={{ bottom: share(y('0')) }} />
          {flats.map((f, i) => {
            const end = flats[i + 1]?.at ?? r.today;
            return (
              <i
                key={f.key}
                className={cmp(f.level, '0') < 0 ? 'flat missing' : 'flat'}
                style={{ left: share(x(f.at)), width: share(x(end) - x(f.at)), ...box('0', f.level) }}
              />
            );
          })}
          {moves.map((m) =>
            m.kind === 'payday' ? (
              <i key={m.key} className="payday" style={{ left: share(x(m.at)), ...box(m.from, m.to) }} />
            ) : (
              <span key={m.key} className={r.ifDueNow ? 'bill now' : 'bill'} style={{ left: share(x(m.at)) }}>
                {cmp(m.from, '0') > 0 ? <i className="paid" style={box(max(m.to, '0'), m.from)} /> : null}
                {cmp(m.to, '0') < 0 ? <i className="missing" style={box(m.to, min(m.from, '0'))} /> : null}
              </span>
            ),
          )}
        </div>
        <ol className="pd-pic-bills">
          {bills.map((b) => (
            <Bill key={b.key} name={name} move={b} at={x(b.at)} now={!!r.ifDueNow} />
          ))}
        </ol>
        <div className="pd-pic-weeks" aria-hidden="true">
          {r.periods.map((w) => (
            <i
              key={w.at}
              className={`${cmp(w.change, '0') < 0 ? 'lost' : 'won'}${w.friday ? '' : ' open'}`}
              style={
                { left: share(x(w.week)), width: share(x(w.at) - x(w.week)), '--tall': Math.abs(toPixel(w.change)) / most } as CSSProperties
              }
            />
          ))}
        </div>
      </div>
      <figcaption aria-live="off">
        {week ? <Week week={week} /> : <Reads name={name} paydays={r.paydays} adds={bills.filter((b) => cmp(b.to, '0') < 0).length > 1} />}
      </figcaption>
    </figure>
  );
}

function Bill({ name, move, at, now }: { name: string; move: Move; at: number; now: boolean }): JSX.Element {
  const short = cmp(move.to, '0') < 0;
  return (
    <li style={{ '--at': share(at) } as CSSProperties} className={short ? 'short' : undefined}>
      <span className="pd-aside">{name}, </span>
      <b>{now ? 'If due today' : date(move.at)}</b>
      <span>{useCovered(short ? `${dollars(abs(move.to))} short` : `${dollars(move.to)} left`)}</span>
    </li>
  );
}
function Reads({ name, paydays, adds }: { name: string; paydays: number; adds: boolean }): JSX.Element {
  return (
    <>
      {paydays ? 'Each step up is a payday' : 'No payday in these weeks'}, each drop is {name}. The small bars are your weeks.
      {adds ? ' What stays unpaid adds up.' : ''}
    </>
  );
}
function Week({ week: w }: { week: Replay['periods'][number] }): JSX.Element {
  const words = [
    isZero(w.change) ? (w.closed.length ? 'broke even' : 'no trades closed') : dollars(w.change, true),
    w.held.length
      ? `payday skipped, a trade was open`
      : cmp(w.pay, '0') > 0
        ? `${dollars(w.pay)} set aside`
        : w.friday
          ? 'no payday'
          : 'not over yet',
  ].join(' · ');
  return (
    <>
      <b>
        {date(w.week)} to {date(w.at)}
      </b>{' '}
      {useCovered(words)}
    </>
  );
}
