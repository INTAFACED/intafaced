/** The answer in one line, how old it is, and what stands behind it in three figures. */
import type { ReactNode } from 'react';
import { Icon } from './art';
import type { Answer } from '../../night/answer';
import { DAY, HOUR, type Time } from '../../night/sums';
import type { Night } from '../../night';
import { cash, hh } from './say';
import { useNow, useShown } from './use-night';

const MINUTE = 60_000;
function ageOf(ms: number): string {
  if (ms < 5_000) return 'live';
  if (ms < MINUTE) return `seen ${Math.floor(ms / 1_000)} s ago`;
  if (ms < 2 * HOUR) return `seen ${Math.floor(ms / MINUTE)} min ago`;
  if (ms < 2 * DAY) return `seen ${Math.floor(ms / HOUR)} h ago`;
  return `seen ${Math.floor(ms / DAY)} days ago`;
}
/** The answer stays the same for minutes, and only its age moves on. */
function Seen({ night }: { night: Night }) {
  const seen = useShown(night, 'seen');
  const now = useNow();
  return seen === null ? null : <>{ageOf(Math.max(0, now - seen))}</>;
}

interface Props {
  night: Night;
  answer: Answer | null;
  children: ReactNode;
  watchingSince: Time | null;
  example: boolean;
  complete: boolean;
}
export function Verdict({ night, answer: a, children, watchingSince, example, complete }: Props) {
  return (
    <div className="answer">
      <div className="verdict">
        <div className="identity">
          {children}
          {a && (
            <span className="stamp">
              <Seen night={night} />
              {watchingSince !== null && ` · watching since ${hh(watchingSince)}`}
            </span>
          )}
        </div>
        <div role="status" aria-atomic="true">
          <h2>
            {a?.is === 'go' && <Icon of="check" size={27} />}
            {a?.words ?? (example ? 'Reading a public fund…' : 'Reading your positions…')}
            {a?.is === 'not yet' && <span> {a.line}</span>}
          </h2>
          {a === null ? <p>I’ll check the stops first, then replay the last 30 nights.</p> : a.is !== 'not yet' && <p>{a.line}</p>}
          {a?.is === 'ring' && <p>A ring closes nothing. You have to get up and do it.</p>}
        </div>
        {a?.is === 'go' && a.notes.map((note) => <p key={note}>{note}</p>)}
      </div>
      {a && a.rows.length > 0 && complete && <Worth answer={a} />}
    </div>
  );
}
function Worth({ answer: { worth, covered, rows } }: { answer: Answer }) {
  const bare = covered < rows.length;
  return (
    <div className="totals">
      <div className="score" aria-hidden="true">
        {rows.map((r) => (
          <i key={r.market} className={r.missing ? 'gap' : ''} />
        ))}
      </div>
      <div className="facts">
        <div>
          Open value<b>{cash(worth.all)}</b>
        </div>
        <div>
          With a stop
          <b>
            {covered} of {rows.length}
          </b>
        </div>
        {bare ? (
          <div>
            Without a stop<b className="amber">{cash(worth.bare)}</b>
          </div>
        ) : (
          <div>
            If every stop hits<b>{cash(worth.hit, true)}</b>
          </div>
        )}
      </div>
    </div>
  );
}
