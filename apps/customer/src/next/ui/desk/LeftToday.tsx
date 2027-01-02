import { moment } from '../../base/moment';
import { cmp, sub } from '../../base/dec';
import type { Live } from '../../plug';
import type { Rules } from '../../plug/rest';
import { cash, useFeed, useNow, usePlug, useShell, val } from './core';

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
        // The day of a limit ends at midnight UTC, which is another hour on the person's own clock.
        'Day limit · ' + cash(left) + ' left until ' + moment(today.until, now)
      )}
    </button>
  );
}
