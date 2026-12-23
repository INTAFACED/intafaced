import { memo, useState } from 'react';
import type { Nights } from '../../night/answer';
import { HOUR, parse, shortName } from '../../night/sums';
import { Icon } from './art';
import { Sheet } from './dialog';
import { cash, hh } from './say';
import { Threads } from './threads';

interface Props {
  nights: Nights | null;
  day: number | null;
  pick(day: number | null): void;
  later: boolean;
  waiting: string | null;
}
export const Picture = memo(function Picture({ nights: n, day, pick, later, waiting }: Props) {
  const [how, explain] = useState(false);
  const count = n?.nights.length ?? 0;
  const noun = n?.noun ?? 'night';
  const low = n?.nights.reduce((a, b) => (parse(a.low.value) < parse(b.low.value) ? a : b), n.nights[0]!);
  return (
    <section className="picture" aria-label="Past prices">
      <div className="chart-head">
        <button type="button" className="method" aria-label="How the replay works" aria-haspopup="dialog" onClick={() => explain(true)}>
          <b>
            {count && count !== 30 ? count : 'Last 30'} {noun}
            {count === 1 ? '' : 's'}
          </b>{' '}
          · Replay only <Icon of="info" />
        </button>
        {n && count > 0 && (
          <div id="events">
            <span>
              <i />
              <b>{n.rang}</b> with a ring
            </span>
            <span>
              <b>{n.stopped}</b> with a stop hit
            </span>
            <span className={n.forced ? 'dn' : ''}>
              <b>{n.forced}</b> with a forced close
            </span>
            {n.without.length > 0 && (
              <button type="button" className="amber" onClick={() => explain(true)}>
                {n.without.length} not in it
              </button>
            )}
            {low && (
              <button type="button" onClick={() => pick(low.day)}>
                Deepest <b>{cash(low.low.value, true)}</b>
              </button>
            )}
          </div>
        )}
      </div>
      {n && count > 0 ? (
        <Threads nights={n} later={later} day={day} pick={pick} />
      ) : (
        <div className="waiting" role="status">
          <p>{waiting ?? (n ? 'No complete stretch of past prices is available.' : 'Reading the last 30 nights of prices…')}</p>
        </div>
      )}
      {how && (
        <Sheet title="How the replay works" close={() => explain(false)}>
          <p>
            Each line starts with the positions open now. It follows the same hours on a past {noun}. The dots show the change in dollars at
            the end of each hour.
          </p>
          {n && (
            <p>
              {count} complete {noun}
              {count === 1 ? '' : 's'} from {hh(n.from)} to {hh(n.from + n.hours * HOUR)} on your clock.{' '}
              {later && 'For a long absence, the replay uses the last eight hours.'}
            </p>
          )}
          <p>
            It includes stops, profit targets, funding at today’s rate and forced closes. A ring closes nothing. Amber circles mark the
            hours when prices would have triggered an alert.
          </p>
          <p>The deepest point combines the worst prices of an hour. They may have come at different times.</p>
          {n && n.without.length > 0 && (
            <p>
              The replay checks the 12 largest positions for past prices. These positions stay at today’s prices because they fall outside
              that group or lack history. {n.without.map(shortName).join(', ')}.
            </p>
          )}
          <p className="notice">
            Past prices can’t predict tonight. Real fills can be worse. Use the arrows or tap the date strip to choose a {noun}.
          </p>
        </Sheet>
      )}
    </section>
  );
});
