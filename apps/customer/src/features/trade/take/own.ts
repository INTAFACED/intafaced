import type { ApiResult } from '../../../shared/api';
import type { VenueApi } from '../venue-api';
import { pack } from './code';
import { claimOf, runsOf } from './record';

/** Which trade of mine: an open position, or a closed trade by the moment it closed. */
export interface OwnTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly openedAt: string | null;
  readonly closedAt: string | null;
}

const DAY_MS = 86_400_000;

/** The code of one of my trades, or null when the exchange's record no longer holds its opening. */
export async function codeOf(
  venue: VenueApi,
  owner: string,
  own: OwnTrade,
  signal: AbortSignal,
): Promise<ApiResult<{ code: string | null }>> {
  const status = await venue.status(signal);
  if (!status.ok) return status;
  if (!status.data.enabled || !status.data.available) return { ok: true, data: { code: null } };
  // A practice account is nobody's to look up, so its link holds a code of our server's instead of the account's address.
  if (status.data.venue.practice)
    return venue.shareTrade({ owner, market: own.symbol, side: own.side, openedAt: own.openedAt, closedAt: own.closedAt }, signal);
  const now = Date.now();
  const starts = own.openedAt === null ? [now - 7 * DAY_MS, now - 90 * DAY_MS, 0] : [Date.parse(own.openedAt) - 1];
  for (const start of starts) {
    const fills = await venue.fills(owner, new Date(start).toISOString(), signal);
    if (!fills.ok) return fills;
    const closedAt = own.closedAt === null ? null : Date.parse(own.closedAt);
    const run = runsOf(fills.data.value, own.symbol).findLast((r) => r.side === own.side && r.closedAt === closedAt && !r.torn);
    if (run) return { ok: true, data: { code: pack(claimOf(run, { venue: status.data.venue.id, owner })) } };
  }
  return { ok: true, data: { code: null } };
}
