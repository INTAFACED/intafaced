/** The month ahead as one bar a day: what members have signed for. A promise, so it is never drawn in the green of money that came. */
import { useState, type JSX } from 'react';
import { cmp, isZero, max, toPixel } from '../../../base/dec.ts';
import { dayOf, sum } from '../../../get-paid/words.ts';
import type { Ahead } from '../../../plug/rooms/get-paid.ts';
import { byDay } from './says.ts';

const DAYS = 31,
  DAY = 86_400_000;
/** Every day from today on, also those on which nothing comes. A day the clocks change is still one day. */
export function monthOf(ahead: Pick<Ahead, 'days'>, now: number): { day: string; amount: string; count: number }[] {
  const by = new Map(byDay(ahead).map((d) => [d.day, d])),
    from = new Date(now),
    noon = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 12).getTime();
  return Array.from({ length: DAYS }, (_, i) => {
    const day = dayOf(new Date(noon + i * DAY).toISOString());
    return by.get(day) ?? { day, amount: '0', count: 0 };
  });
}
export function Month({ ahead }: { ahead: Ahead }): JSX.Element | null {
  const [on, look] = useState<number | null>(null),
    days = monthOf(ahead, Date.now()),
    most = days.reduce((top, d) => max(top, d.amount), '0'),
    at = on === null ? null : days[on]!;
  if (cmp(most, '0') <= 0) return null;
  return (
    <div className="gr-month" onPointerLeave={() => look(null)}>
      <div aria-hidden>
        {days.map((d, i) => (
          <i key={d.day} className={`${isZero(d.amount) ? 'none' : ''}${i === on ? ' on' : ''}`} onPointerEnter={() => look(i)}>
            <b style={{ height: `${isZero(d.amount) ? 0 : Math.max(9, (toPixel(d.amount) / toPixel(most)) * 100)}%` }} />
          </i>
        ))}
      </div>
      <p>
        <span>{at ? at.day : 'Today'}</span>
        <span>{at ? (at.count === 0 ? 'Nothing' : sum(at.amount)) : days.at(-1)!.day}</span>
      </p>
    </div>
  );
}
