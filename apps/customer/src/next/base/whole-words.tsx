import type { JSX } from 'react';

const WHOLE = /(auto-(?:sell|close)\b\.?)/;
/** A sentence in which "auto-sell" stays on one line: a browser breaks a word at its hyphen, and a title ended with "no auto-". */
export const WholeWords = ({ children }: { children: string }): JSX.Element => (
  <>
    {children.split(WHOLE).map((x, i) =>
      i % 2 ? (
        <span key={i} style={{ whiteSpace: 'nowrap' }}>
          {x}
        </span>
      ) : (
        x
      ),
    )}
  </>
);
