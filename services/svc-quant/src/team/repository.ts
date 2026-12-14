import type { QuantTeamRole } from '@intafaced/contracts';

export interface StoredCollaborator {
  readonly strategyId: string;
  readonly ownerId: string;
  readonly memberId: string;
  readonly role: QuantTeamRole;
  readonly liveControl: boolean;
  readonly addedAt: string;
  readonly updatedAt: string;
}

export interface StoredLock {
  readonly strategyId: string;
  readonly holderId: string;
  readonly takenAt: string;
  readonly expiresAt: string;
}

export interface StoredGrant {
  readonly id: string;
  readonly strategyId: string;
  readonly ownerId: string;
  readonly key: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface StoredRead {
  readonly strategyId: string;
  readonly grantId: string | null;
  readonly reader: string;
  readonly granted: boolean;
  readonly readAt: string;
}

export type LockAttempt = { readonly taken: true; readonly lock: StoredLock } | { readonly taken: false; readonly lock: StoredLock };

export interface TeamRepository {
  collaborators(strategyId: string): Promise<readonly StoredCollaborator[]>;
  membership(input: { readonly strategyId: string; readonly memberId: string }): Promise<StoredCollaborator | null>;
  sharedWith(memberId: string): Promise<readonly StoredCollaborator[]>;
  upsert(input: {
    readonly strategyId: string;
    readonly ownerId: string;
    readonly memberId: string;
    readonly role: QuantTeamRole;
    readonly liveControl: boolean;
    readonly at: Date;
  }): Promise<StoredCollaborator>;
  remove(input: { readonly strategyId: string; readonly memberId: string }): Promise<void>;
  mostCollaborators(ownerId: string): Promise<bigint>;
  lock(strategyId: string): Promise<StoredLock | null>;
  takeLock(input: {
    readonly strategyId: string;
    readonly holderId: string;
    readonly at: Date;
    readonly ttlMs: number;
  }): Promise<LockAttempt>;
  releaseLock(input: { readonly strategyId: string; readonly holderId: string }): Promise<void>;
  grants(strategyId: string): Promise<readonly StoredGrant[]>;
  createGrant(input: {
    readonly strategyId: string;
    readonly ownerId: string;
    readonly key: string;
    readonly at: Date;
    readonly seconds: number;
  }): Promise<StoredGrant>;
  recordRead(input: { readonly strategyId: string; readonly reader: string; readonly at: Date }): Promise<StoredGrant | null>;
  reads(strategyId: string): Promise<readonly StoredRead[]>;
}

export const lockLive = (lock: StoredLock | null, at: Date): lock is StoredLock =>
  lock !== null && Date.parse(lock.expiresAt) > at.getTime();
export const grantActive = (grant: StoredGrant, at: Date): boolean =>
  Date.parse(grant.createdAt) <= at.getTime() && Date.parse(grant.expiresAt) > at.getTime();
