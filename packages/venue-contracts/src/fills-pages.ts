import { VenueRefusalError, type AsOf, type UserVenueFill } from './user-venue.js';

export interface UserVenueFillsPage extends AsOf<readonly UserVenueFill[]> {
  readonly more?: boolean;
}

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
      // A venue may also give the exact result that moved the balance. Keep its raw fill untouched.
      seen.set(f.fillId, f.settledPnl === undefined ? f : { ...f, realisedPnl: f.settledPnl });
      added += 1;
    }
    if (answer.more !== true) break;
    if (added === 0 || last === from.getTime())
      throw new VenueRefusalError({
        venueId,
        code: 'venue_rejected',
        detail: `a full page of fills at ${from.toISOString()}: cannot page past them`,
      });
    from = new Date(last);
  }
  // One page that is in order already stays the list it came as.
  let latest = Number.NEGATIVE_INFINITY;
  const inOrder =
    first.more !== true &&
    seen.size === first.value.length &&
    first.value.every((f) => {
      const inTurn = f.filledAt.getTime() >= latest;
      latest = f.filledAt.getTime();
      return inTurn;
    });
  const value = inOrder ? first.value : [...seen.values()].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime());
  return { venueId: first.venueId, asOf: first.asOf, value, ...(first.reportedAt !== undefined ? { reportedAt: first.reportedAt } : {}) };
}
