/** Stands above the recorded hour where the names of the desks are: which time this is, whose money it isn't, and the way back. */
import { clockTime, dayHeading } from '../../../base/shared';
import { Icon } from '../core';
import type { RecordedDesk } from './now';

export function RecordedBar({ now }: { now: RecordedDesk }) {
  const { startMs } = now.scenario;
  return (
    <div className="recordedBar">
      <button type="button" onClick={now.back} title="Esc">
        <Icon name="back" size={13} />
        Back to live
      </button>
      <span role="status">
        <b>
          {dayHeading(startMs, 'device')}, {clockTime(startMs, 'device')}
        </b>
        <span>Recorded prices. Not your money.</span>
      </span>
    </div>
  );
}
