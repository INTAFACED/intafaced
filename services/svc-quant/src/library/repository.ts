import type { QuantLibraryTag, QuantListingVisibility, QuantModerationAction, QuantModerationState } from '@intafaced/contracts';

export interface StoredListing {
  readonly id: string;
  readonly seq: number;
  readonly key: string;
  readonly ownerId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly runId: string;
  readonly title: string;
  readonly description: string;
  readonly tags: readonly QuantLibraryTag[];
  readonly visibility: QuantListingVisibility;
  readonly licence: string;
  readonly checklistVersion: string;
  readonly listedAt: string;
}

export type AccessAction = 'request' | 'grant' | 'revoke';

export interface StoredAccess {
  readonly listingId: string;
  readonly userId: string;
  readonly action: AccessAction;
  readonly seq: number;
  readonly actor: string;
  readonly at: string;
}

export interface StoredClone {
  readonly strategyId: string;
  readonly accountId: string;
  readonly listingId: string;
  readonly sourceVersion: number;
  readonly clonedAt: string;
}

export interface StoredReview {
  readonly listingId: string;
  readonly reviewerId: string;
  readonly text: string;
  readonly createdAt: string;
}

export interface StoredModeration {
  readonly listingId: string;
  readonly seq: number;
  readonly action: QuantModerationAction;
  readonly actor: string;
  readonly reason: string;
  readonly at: string;
}

export interface StoredDispute {
  readonly id: string;
  readonly listingId: string;
  readonly seq: number;
  readonly openedBy: string;
  readonly reason: string;
  readonly ticketRef: string;
  readonly openedAt: string;
  readonly resolution: { readonly actor: string; readonly reason: string; readonly at: string } | null;
}

export function moderationState(rows: readonly StoredModeration[]): QuantModerationState {
  const newest = rows.at(-1);
  if (!newest) return 'listed';
  return newest.action === 'hide' ? 'hidden' : newest.action === 'remove' ? 'removed' : 'listed';
}

export interface LibraryRepository {
  publish(input: Omit<StoredListing, 'id' | 'seq' | 'listedAt'> & { readonly at: Date }): Promise<StoredListing>;
  listing(id: string): Promise<StoredListing | null>;
  listingsOf(ownerId: string): Promise<readonly StoredListing[]>;
  browse(input: {
    readonly tag: QuantLibraryTag | null;
    readonly afterSeq: number;
    readonly limit: number;
  }): Promise<readonly StoredListing[]>;
  access(listingId: string): Promise<readonly StoredAccess[]>;
  addAccess(input: Omit<StoredAccess, 'at'> & { readonly at: Date }): Promise<StoredAccess>;
  recordClone(input: Omit<StoredClone, 'clonedAt'> & { readonly at: Date }): Promise<StoredClone>;
  lineage(strategyId: string): Promise<StoredClone | null>;
  cloneOf(input: { readonly listingId: string; readonly accountId: string }): Promise<StoredClone | null>;
  addReview(input: Omit<StoredReview, 'createdAt'> & { readonly at: Date }): Promise<StoredReview>;
  reviews(listingId: string): Promise<readonly StoredReview[]>;
  queue(input: { readonly afterSeq: number; readonly limit: number }): Promise<readonly StoredListing[]>;
  moderation(listingId: string): Promise<readonly StoredModeration[]>;
  moderationOf(listingIds: readonly string[]): Promise<readonly StoredModeration[]>;
  moderate(input: Omit<StoredModeration, 'at'> & { readonly at: Date }): Promise<StoredModeration>;
  openDispute(input: Omit<StoredDispute, 'id' | 'openedAt' | 'resolution'> & { readonly at: Date }): Promise<StoredDispute>;
  dispute(id: string): Promise<StoredDispute | null>;
  disputes(listingIds: readonly string[]): Promise<readonly StoredDispute[]>;
  resolveDispute(input: {
    readonly id: string;
    readonly actor: string;
    readonly reason: string;
    readonly at: Date;
  }): Promise<StoredDispute>;
}

export function accessState(rows: readonly StoredAccess[]): { row: StoredAccess; count: number }[] {
  const per = new Map<string, { row: StoredAccess; count: number }>();
  for (const row of rows) {
    const prior = per.get(row.userId);
    per.set(row.userId, { row, count: (prior?.count ?? 0) + 1 });
  }
  return [...per.values()];
}
