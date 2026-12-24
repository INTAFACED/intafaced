import { isLastingWire, lastingWire } from './user-venue-wire.js';
import { VenueRefusalError, type AsOf, type UserVenueFill } from './user-venue.js';

export interface UserVenueFillsPage extends AsOf<readonly UserVenueFill[]> {
  readonly more?: boolean;
}

/** What a single page came to, for a page that can't change any more: open pages ask for the same one again and again. */
const alone = new WeakMap<UserVenueFillsPage['value'], UserVenueFillsPage['value']>();

const BEGINS_MOST = 3;

export async function readFillPages(
  venueId: string,
  page: (since: Date) => Promise<UserVenueFillsPage>,
  since: Date,
): Promise<AsOf<readonly UserVenueFill[]>> {
  const told = ({ venueId: id, account, asOf, reportedAt }: UserVenueFillsPage, value: UserVenueFillsPage['value']) => ({
    venueId: id,
    ...(account !== undefined ? { account } : {}),
    asOf,
    value,
    ...(reportedAt !== undefined ? { reportedAt } : {}),
  });
  const seen = new Map<string, UserVenueFill>();
  let from = since;
  let first: UserVenueFillsPage | null = null;
  let begun = 1;
  for (;;) {
    const answer = await page(from);
    if (first !== null && answer.account !== first.account) {
      // Another account came to stand there in between, and its fills never follow the ones of the account before.
      if (++begun > BEGINS_MOST)
        throw new VenueRefusalError({ venueId, code: 'venue_down', detail: 'the account behind this address keeps changing' });
      seen.clear();
      [from, first] = [since, null];
      continue;
    }
    const before = first === null && answer.more !== true ? alone.get(answer.value) : undefined;
    if (before) return told(answer, before);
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
  const value = [...seen.values()].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime());
  if (first.more !== true && isLastingWire(first.value)) alone.set(first.value, lastingWire(value));
  return told(first, value);
}
