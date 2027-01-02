import { useState } from 'react';
import type { Dec, Reviewed } from '../plug.ts';
import { resized, sizeByRisk } from './resized.ts';

/**
 * Holds the size that was read first on this page against the one of the review that stands now. Another draft, or another `turn`, starts over, and so does
 * a page that opens anew. Null: there is nothing to say.
 */
export function useResized(now: Reviewed | null, coin: string, turn = 0): string | null {
  const [first, keep] = useState<{ readonly key: string; readonly size: Dec } | null>(null);
  if (!now) return null;
  const size = sizeByRisk(now),
    key = `${turn} ${JSON.stringify(now.draft)}`;
  if (first && first.key !== key) {
    keep(size === null ? null : { key, size });
    return null;
  }
  if (size === null) return null;
  if (!first) {
    keep({ key, size });
    return null;
  }
  return resized(first.size, size, coin, now.changed);
}
