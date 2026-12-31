import type { UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';

/** Payday and profit lock ask for the same complete ledger, through the same exclusive cutoff. */
export async function settledNet(
  venue: Pick<UserVenue, 'practiceEarnings'>,
  account: UserVenueAccount,
  from: Date,
  until: Date,
  asset: string,
) {
  const read = await venue.practiceEarnings?.(account, from, until, asset);
  if (
    !read?.account ||
    read.venueId !== account.venueId ||
    !read.reportedAt ||
    read.reportedAt < until ||
    read.asOf < until ||
    typeof read.value !== 'bigint'
  )
    throw new Error('The week is still being read');
  return { profit: read.value, asOf: read.reportedAt < read.asOf ? read.reportedAt : read.asOf };
}
