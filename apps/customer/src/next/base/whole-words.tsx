import type { JSX } from 'react';

const WHOLE = /(stop loss\b\.?)/i;
/** A sentence in which "stop loss" stays on one line: keep the two words together. */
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
