/** The words beside a day's change: which time it counts. */
import type { CSSProperties, JSX } from 'react';
import type { Time } from '../plug.ts';
import { NY_CLOSE, sinceWords } from './day.ts';

const QUIET: CSSProperties = { display: 'inline', fontSize: '0.72em', fontWeight: 400, marginInlineStart: '0.35em', opacity: 0.75 };
/** In a list that is headed "24h": this line counts from New York's close. */
export const NyMark = ({ closed }: { closed: Time | null }): JSX.Element | null =>
  closed === null ? null : (
    <span role="img" aria-label={sinceWords(closed)} title={sinceWords(closed)} style={QUIET}>
      NY
    </span>
  );
/** Where a label stands: `else` for 24 hours, in the words of that place. */
export const DaySpan = ({ closed, else: day }: { closed: Time | null; else: string }): JSX.Element =>
  closed === null ? (
    <>{day}</>
  ) : (
    <span role="img" aria-label={sinceWords(closed)} title={sinceWords(closed)}>
      {NY_CLOSE}
    </span>
  );
