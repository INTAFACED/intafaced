import { ZERO } from '@intafaced/ledger-client/money';
import { isTestVenue, type UserVenue } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from '../venue/prepared-action-store.js';
import { followRelationshipState } from './copy-lifecycle.js';
import type { CopyFollowStore } from './follow-store.js';
import type { LeaderDirectory } from './leader-directory.js';
import type { LeadFollowing, LeadVenueRead } from './lead-applications.js';

const LEAD_BALANCE_ASSET = 'USDC';

export async function leadFollowing(
  deps: { follows: Pick<CopyFollowStore, 'listFollowsByFollower'>; directory: Pick<LeaderDirectory, 'listingName'> },
  userId: string,
): Promise<LeadFollowing | null> {
  const follows = (await deps.follows.listFollowsByFollower(userId))
    .filter((f) => followRelationshipState(f) !== 'DETACHED')
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.followId.localeCompare(b.followId));
  const first = follows[0];
  if (!first) return null;
  const listing = await deps.directory.listingName(first.leaderId);
  return listing ?? { leaderRef: null, displayName: 'a leader no longer listed' };
}

export async function leadVenueUsdc(
  deps: { venue: (() => Promise<Pick<UserVenue, 'venue' | 'balances'>>) | null; store: Pick<PreparedActionStore, 'ownerSignedAccounts'> },
  userId: string,
): Promise<LeadVenueRead> {
  if (!deps.venue) return { state: 'off' };
  const venue = await deps.venue();
  const venueId = venue.venue.id;
  const owned = await deps.store.ownerSignedAccounts(userId, venueId);
  if (owned.length === 0) return { state: 'none' };
  let best: { owner: string; usdc: bigint; asOf: Date } | null = null;
  for (const { owner, subAccount } of owned) {
    const read = await venue.balances({ venueId, owner, subAccount });
    const usdc = read.value.find((b) => b.asset === LEAD_BALANCE_ASSET)?.total ?? ZERO;
    if (!best || usdc > best.usdc) best = { owner, usdc, asOf: read.asOf };
  }
  return { state: 'read', owner: best!.owner, test: isTestVenue(venue.venue), usdc: best!.usdc, asOf: best!.asOf };
}
