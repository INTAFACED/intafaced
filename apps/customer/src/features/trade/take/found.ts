import { isPractice } from '../../../shared/practice';
import type { ApiResult } from '../../../shared/api';
import type { VenueApi } from '../venue-api';
import { unpack } from './code';
import { readIdea, tradeOf } from './idea';
import { lookUp, type SharedTrade } from './record';

/** What stands behind a link right now. */
export type Found =
  | {
      readonly is: 'trade';
      readonly trade: SharedTrade;
      /** Our server knows that the reader shared it. */
      readonly own: boolean;
      /** Whose it is, where the exchange's own record is public; null on a practice exchange, which tells nobody. */
      readonly owner: string | null;
      /** It was open when it was shared and isn't any more. */
      readonly gotOut: boolean;
    }
  /** `old_network`: shared before the beta moved to practice money. */
  | { readonly is: 'not_on_record' | 'too_far_back' | 'unread' | 'elsewhere' | 'old_network' };

/** A practice trade's link: our server made up the code, so nothing can be read from it or changed in it. */
const KEPT = /^p[\w-]{22}$/;

/** Whether a link can point at a trade at all. */
export const isLink = (code: string): boolean => KEPT.test(code) || readIdea(code) !== null || unpack(code) !== null;

export const isMine = (found: Extract<Found, { is: 'trade' }>, address: string | null): boolean =>
  found.own || (found.owner !== null && found.owner === address?.toLowerCase());

/** The only way from a link to a trade. `here`: the exchange this desk trades on. */
export async function foundOf(
  venue: VenueApi,
  code: string,
  { here, fresh, signal }: { here: string; fresh: boolean; signal?: AbortSignal },
): Promise<ApiResult<Found>> {
  const found = (data: Found): ApiResult<Found> => ({ ok: true, data });
  if (KEPT.test(code)) {
    const now = await venue.sharedTrade(code, signal);
    if (!now.ok) return now;
    return found(now.data.is === 'trade' ? { ...now.data, owner: null } : now.data);
  }
  // One that names nobody says all of it itself, so nobody's record is asked for.
  const idea = readIdea(code);
  if (idea) return found({ is: 'trade', trade: tradeOf(idea), own: false, owner: null, gotOut: false });
  const claim = unpack(code);
  if (claim === null) return found({ is: 'not_on_record' });
  if (claim.venue !== here) return found({ is: isPractice() ? 'old_network' : 'elsewhere' });
  // From just before its opening on: the exchange says what was held before each fill, and that proves it.
  const record = await venue.recordOf(claim.owner, new Date(claim.openedAt - 1).toISOString(), fresh, signal);
  if (!record.ok) return record;
  const looked = lookUp(claim, record.data);
  if (looked.is !== 'trade') return found(looked);
  return found({ ...looked, own: false, owner: claim.owner, gotOut: looked.trade.closedAt !== null && claim.exit === null });
}
