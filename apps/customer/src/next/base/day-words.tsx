/** The words beside a day's change: which time it counts. */
import type { CSSProperties, JSX } from 'react';
import type { Time } from '../plug.ts';
import { NY_CLOSE, sinceWords } from './day.ts';

const QUIET: CSSProperties = { display: 'inline', fontSize: '0.72em', fontWeight: 400, marginInlineStart: '0.35em', opacity: 0.75 };
/** In a column of figures it stands in the gap after them and takes no room, so that the digits stay one below the other. */
const HANGS: CSSProperties = {
  ...QUIET,
  display: 'inline-block',
  width: 0,
  marginInlineStart: 0,
  textIndent: '0.3em',
  whiteSpace: 'nowrap',
};
/** In a list that is headed "24h": this line counts from New York's close. */
export const NyMark = ({ closed, hangs = false }: { closed: Time | null; hangs?: boolean | undefined }): JSX.Element | null =>
  closed === null ? null : (
    <span role="img" aria-label={sinceWords(closed)} title={sinceWords(closed)} style={hangs ? HANGS : QUIET}>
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
