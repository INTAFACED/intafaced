import { useSinceClose } from '../../../../shared/since-close';
import './since-close.css';

/** Under or beside a stock's change: the close it counts from. A change over 24 hours has the column's own label and needs none. */
export function SinceClose({ at }: { at: string | null | undefined }) {
  const since = useSinceClose()(at);
  return since ? (
    <small className="pd-since" title={since.full}>
      {since.short}
    </small>
  ) : null;
}
