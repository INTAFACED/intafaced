import { VenueRefusalError, type AsOf, type UserVenueFill } from './user-venue.js';

/**
 * One answer of the `/fills` wire read. A venue that answers its fills in pages (oldest first from `since`, inclusive,
 * as Hyperliquid's userFillsByTime does) sets `more` on a full page; one that answers whole leaves it out.
 */
export interface UserVenueFillsPage extends AsOf<readonly UserVenueFill[]> {
  readonly more?: boolean;
}

/**
 * Every fill since `since`, read page after page: each next page starts at the last page's final fill time, so the
 * venue sends that millisecond's fills again and each is kept once, by its fill id. A full page all in one
 * millisecond cannot be paged past and refuses, never a short list.
 */
export async function readFillPages(
  venueId: string,
  page: (since: Date) => Promise<UserVenueFillsPage>,
  since: Date,
): Promise<AsOf<readonly UserVenueFill[]>> {
  const seen = new Map<string, UserVenueFill>();
  let from = since;
  let first: UserVenueFillsPage | null = null;
  for (;;) {
    const answer = await page(from);
    first ??= answer;
    let last = from.getTime();
    let added = 0;
    for (const f of answer.value) {
      last = Math.max(last, f.filledAt.getTime());
      if (seen.has(f.fillId)) continue;
      seen.set(f.fillId, f);
      added += 1;
    }
    if (answer.more !== true || added === 0) break;
    if (last === from.getTime())
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `a full page of fills at ${from.toISOString()}: cannot page past them`,
      });
    from = new Date(last);
  }
  const value = [...seen.values()].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime());
  return { venueId: first.venueId, asOf: first.asOf, value, ...(first.reportedAt !== undefined ? { reportedAt: first.reportedAt } : {}) };
}
