import type { JSX } from 'react';
import { useLive } from '../../base/use-live.ts';
import { halfNow } from './half.ts';
import { useKnown, usePlug } from './kit.tsx';
import type { Page } from './trail.ts';

/** Has its place from the first picture of the trade, so that "Close" beside it never moves. Until its size is known it says so and opens nothing. */
export function CloseHalf({ market, symbol, go }: { market: string; symbol: string; go: (page: Page) => void }): JSX.Element {
  const plug = usePlug();
  useLive(plug.positions);
  const half = halfNow(plug, market, symbol),
    ready = 'draft' in half;
  // Only until the size is read: after that it changes with the position alone.
  useKnown(ready ? undefined : plug.previewChanges);
  return (
    <button
      type="button"
      aria-label="Close half"
      aria-description={
        ready ? half.amount : half.not === 'small' ? 'This trade is too small to close half of it' : 'Reading how much that is'
      }
      aria-disabled={!ready || undefined}
      className="half-size"
      onClick={() => {
        if (ready) go({ k: 'sure', draft: half.draft });
      }}
    >
      Close half
      <small>{ready ? half.amount : half.not === 'small' ? 'too small' : 'reading…'}</small>
    </button>
  );
}
