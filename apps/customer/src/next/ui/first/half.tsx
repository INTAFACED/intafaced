/** "Close half of sol": offered on the copied account only where the search line itself would read it as exactly that. The reader of the line comes with this file. */
import type { ReactNode } from 'react';
import { cmp, sub } from '../../base/dec.ts';
import type { Plug, Position } from '../../plug.ts';
import { many } from '../columns/kit.tsx';
import { formsOf } from '../glass/stage-ask.ts';
import { showLine } from './entry.ts';

export function Half({
  original,
  focus,
  symbol,
  used,
  otherwise,
}: {
  original: Plug;
  focus: Position;
  symbol: string;
  used(): void;
  /** What stands here when it isn't offered. */ otherwise: ReactNode;
}): ReactNode {
  const query = 'close half of ' + symbol.toLowerCase();
  // The same first match as the search line. Don't suggest it for two markets with the same name.
  const match = formsOf(original, query)[0];
  const draft = !match?.which && match?.page.k === 'sure' ? match.page.draft : null;
  if (draft?.do === 'close' && draft.share === '0.5' && draft.market === focus.market) {
    const preview = original.preview(draft);
    if (
      preview.size &&
      cmp(preview.size, '0') > 0 &&
      cmp(preview.size, focus.size) < 0 &&
      !preview.problems.some((p) => p.weight === 'stops')
    ) {
      return (
        <div className="ft-follow">
          <p>
            Closing half would leave you {focus.side}{' '}
            <b>
              {many(sub(focus.size, preview.size), 32)} {symbol}
            </b>
            .
          </p>
          <button
            className="ft-query"
            type="button"
            onClick={() => {
              showLine(original, query);
              used();
            }}
          >
            <span>{query}</span>
            <b>See it ↗</b>
          </button>
        </div>
      );
    }
  }
  return otherwise;
}
