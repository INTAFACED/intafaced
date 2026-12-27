/**
 * That a copy stands here, kept with what a person saw last (`remembered.ts`), so that their page opens as the one they left and not first as
 * another. The keeper checks the person, the wallet and the venue, and clears it on sign-out. It holds no address and no trade, as in `line.ts`.
 */
import type { CopyNow } from '../../plug/copy';

/** What of an answer is worth keeping. Null: the previous one stays. */
export function standingOf(now: CopyNow): CopyNow | null {
  if (now.at === 'none') return now;
  if (now.at !== 'copied') return null;
  return {
    at: 'copied',
    made: {
      ...now.made,
      chart: null,
      address: null,
      byKey: null,
      restless: null,
      ordersCut: null,
      others: [],
      elsewhere: null,
      left: [],
      leftInAll: 0,
      turned: [],
    },
    found: null,
    asks: null,
    refused: null,
  };
}
