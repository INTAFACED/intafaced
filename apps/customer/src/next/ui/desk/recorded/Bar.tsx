/** Stands above the recorded hour where the names of the desks are: which time this is, whose money it isn't, and the way back. */
import { clockTime, dayHeading } from '../../../base/shared';
import { Icon } from '../core';
import type { RecordedDesk } from './now';

export function RecordedBar({ now }: { now: RecordedDesk }) {
  const { time } = now;
  return (
    <div className="recordedBar">
      <button type="button" onClick={now.back}>
        <Icon name="back" size={13} />
        {now.scenario.source === 'recorded' ? 'Back to live' : 'Back to now'} <kbd>Esc</kbd>
      </button>
      <span role="status">
        <b>
          {dayHeading(time, 'device')}, {clockTime(time, 'device')}
        </b>
        <span>
          {now.scenario.source === 'recorded' ? 'Recorded prices. Not your money.' : 'Recorded prices. This account as it was then.'}
        </span>
      </span>
    </div>
  );
}
