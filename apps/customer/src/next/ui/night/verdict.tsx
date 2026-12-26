/** The answer in one line, how old it is, and what stands behind it in three figures. */
import { stopCap, stopNoun, STOPS } from '../../base/stop-words';
import type { ReactNode } from 'react';
import { Icon } from './art';
import type { Answer } from '../../night/answer';
import { DAY, HOUR } from '../../night/sums';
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
function Seen({ night, old }: { night: Night; old: boolean }) {
  const seen = useShown(night, 'seen');
  const now = useNow();
  if (seen === null) return null;
  const age = ageOf(Math.max(0, now - seen));
  return old ? <>Last reading · {age === 'live' ? hh(seen) : age}</> : <>{age}</>;
}

interface Props {
  night: Night;
  answer: Answer | null;
  children: ReactNode;
  example: boolean;
  complete: boolean;
  old?: boolean;
}
export function Verdict({ night, answer: a, children, example, complete, old = false }: Props) {
  return (
    <section className="answer">
      <div className="verdict" role="status" aria-atomic="true">
        <h2>
          <Icon of={!a ? 'clock' : a.is === 'go' || a.is === 'empty' ? 'check' : 'info'} size={18} />
          {a?.words ?? (example ? 'Reading a public fund…' : 'Reading your positions…')}
        </h2>
        <p>{a?.line ?? `I’ll check ${STOPS} first, then replay the last 30 nights.`}</p>
        {!example && a?.is === 'not yet' && a.why[0]?.todo && <b className="next-step">{a.why[0].todo}</b>}
      </div>
      <div className="identity">
        {children}
        {a && (
          <span className="stamp">
            <Seen night={night} old={old} />
          </span>
        )}
      </div>
      {a && a.rows.length > 0 && complete && !old && <Worth answer={a} />}
    </section>
  );
}
function Worth({ answer: { worth, covered, rows } }: { answer: Answer }) {
  const hasShort = rows.some((r) => r.side === 'short');
  return (
    <div className="facts">
      <span>
        Open value <b>{cash(worth.all)}</b>
      </span>
      <span>
        {hasShort ? `${stopCap('short')}s in time` : `${stopCap('long')}s in time`}{' '}
        <b>
          {covered} of {rows.length}
        </b>
      </span>
      {covered < rows.length ? (
        <span>
          Uncovered <b className="amber">{cash(worth.bare)}</b>
        </span>
      ) : (
        <span>
          If every {hasShort ? stopNoun('short') : stopNoun('long')} hits <b>{cash(worth.hit, true)}</b>
        </span>
      )}
    </div>
  );
}
