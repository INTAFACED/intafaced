import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { withMarketSpan } from './tracing.js';
import { decideVendorSlot, usableSlots, type SlotDecision } from './slot-access.js';
import type { SlotEntitlementSource } from './stake-source.js';

export const MARKET_OPS_SCOPE = 'market:ops';

export class MarketError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MarketError';
  }
}

const MARKET_LISTED_VENDORS_LIST_LIMIT_UNSET = 'market.listed_vendors_list_limit_unset' as const;

const MARKET_APPLICATIONS_LIST_LIMIT_UNSET = 'market.applications_list_limit_unset' as const;

const MARKET_HISTORY_LIMIT_UNSET = 'market.history_limit_unset' as const;

export const LISTED_CANDIDATE_FACTOR = 3;

export function assertListedVendorsListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_LISTED_VENDORS_LIST_LIMIT_UNSET, MARKET_LISTED_VENDORS_LIST_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_LISTED_VENDORS_LIST_LIMIT_UNSET, MARKET_LISTED_VENDORS_LIST_LIMIT_UNSET);
  }
  return Math.min(50, n);
}

export function assertApplicationsListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_APPLICATIONS_LIST_LIMIT_UNSET, MARKET_APPLICATIONS_LIST_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_APPLICATIONS_LIST_LIMIT_UNSET, MARKET_APPLICATIONS_LIST_LIMIT_UNSET);
  }
  return Math.min(50, n);
}

export function assertHistoryLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_HISTORY_LIMIT_UNSET, MARKET_HISTORY_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_HISTORY_LIMIT_UNSET, MARKET_HISTORY_LIMIT_UNSET);
  }
  return Math.min(200, n);
}

export type VendorStatus = 'applied' | 'approved' | 'rejected' | 'suspended';

export type VetDecision = Exclude<VendorStatus, 'applied'>;

export interface VendorRecord {
  id: string;
  userId: string;
  displayName: string;
  description: string;
  status: VendorStatus;
  createdAt: string;
  updatedAt: string;
}

export interface VendorStatusEventRecord {
  id: string;
  seq: string;
  vendorId: string;
  fromStatus: VendorStatus;
  toStatus: VendorStatus;
  reason: string;
  actorId: string;
  actorScope: string;
  createdAt: string;
}

const VendorUserRow = z.object({ user_id: z.string().uuid() });

const EntitledSlotRow = z.object({
  status: z.enum(['applied', 'approved', 'rejected', 'suspended']),
  ref: z.string().nullable(),
});

interface VendorRow {
  id: string;
  user_id: string;
  display_name: string;
  description: string;
  status: VendorStatus;
  created_at: Date;
  updated_at: Date;
}

interface StatusEventRow {
  id: string;
  seq: string;
  vendor_id: string;
  from_status: VendorStatus;
  to_status: VendorStatus;
  reason: string;
  actor_id: string;
  actor_scope: string;
  created_at: Date;
}

export interface VendorSlotRecord {
  id: string;
  vendorId: string;
  ref: string;
  claimedAt: string;
  releasedAt: string | null;
}

export interface VendorSlotStatus {
  vendorId: string;
  status: VendorStatus;
  tier: string;
  capacity: number;
  held: number;
  usable: number;
  slots: VendorSlotRecord[];
}

interface SlotRow {
  id: string;
  vendor_id: string;
  ref: string;
  claimed_at: Date;
  released_at: Date | null;
}

export interface PublicVendorProfile {
  id: string;
  displayName: string;
  description: string;
  createdAt: string;
}

export type ListingRefusalCode =
  'market.vendor_not_found' | 'market.vendor_not_approved' | 'market.slot_required' | 'market.stake_required';

export interface VendorListingEligibility {
  vendorId: string | null;
  listed: boolean;
  code?: ListingRefusalCode;
  reason?: string;
}

function toPublicProfile(vendor: VendorRecord): PublicVendorProfile {
  return {
    id: vendor.id,
    displayName: vendor.displayName,
    description: vendor.description,
    createdAt: vendor.createdAt,
  };
}

function toSlot(row: SlotRow): VendorSlotRecord {
  return {
    id: row.id,
    vendorId: row.vendor_id,
    ref: row.ref,
    claimedAt: row.claimed_at.toISOString(),
    releasedAt: row.released_at ? row.released_at.toISOString() : null,
  };
}

function toVendor(row: VendorRow): VendorRecord {
  return {
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    description: row.description,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toEvent(row: StatusEventRow): VendorStatusEventRecord {
  return {
    id: row.id,
    seq: String(row.seq),
    vendorId: row.vendor_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    reason: row.reason,
    actorId: row.actor_id,
    actorScope: row.actor_scope,
    createdAt: row.created_at.toISOString(),
  };
}

export interface ApplyInput {
  userId: string;
  displayName: string;
  description: string;
}

export interface VetInput {
  vendorId: string;
  decision: VetDecision;
  reason: string;
  actorId: string;
  actorScope: string;
}

export class VendorService {
  constructor(
    private readonly sql: Sql,
    private readonly stakes: SlotEntitlementSource,
  ) {}

  async applyAsVendor(input: ApplyInput): Promise<VendorRecord> {
    const displayName = input.displayName.trim();
    const description = input.description.trim();
    if (displayName.length === 0) {
      throw new MarketError('A vendor application needs a display name', 'market.vendor_display_name_required');
    }
    if (description.length === 0) {
      throw new MarketError('A vendor application needs a description an operator can read', 'market.vendor_description_required');
    }

    return withMarketSpan('market.apply', { op: 'apply' }, async () => {
      const [row] = await this.sql<VendorRow[]>`
        INSERT INTO market.vendors (user_id, display_name, description)
        VALUES (${input.userId}, ${displayName}, ${description})
        ON CONFLICT (user_id) DO NOTHING
        RETURNING id, user_id, display_name, description, status, created_at, updated_at
      `;

      if (!row) {
        throw new MarketError(
          'This account already has a vendor application. Read it back rather than applying twice.',
          'market.vendor_already_applied',
        );
      }
      return toVendor(row);
    });
  }

  async myVendor(userId: string): Promise<VendorRecord | null> {
    const [row] = await this.sql<VendorRow[]>`
      SELECT id, user_id, display_name, description, status, created_at, updated_at
        FROM market.vendors
       WHERE user_id = ${userId}
    `;
    return row ? toVendor(row) : null;
  }

  async listApplications(options: { status?: VendorStatus; limit?: number } = {}): Promise<VendorRecord[]> {
    const limit = assertApplicationsListLimit(options.limit);
    const status = options.status ?? null;
    const rows = await this.sql<VendorRow[]>`
      SELECT id, user_id, display_name, description, status, created_at, updated_at
        FROM market.vendors
       WHERE ${status === null ? this.sql`true` : this.sql`status = ${status}::market.vendor_status`}
       ORDER BY created_at ASC
       LIMIT ${limit}
    `;
    return rows.map(toVendor);
  }

  async vet(input: VetInput): Promise<{ changed: boolean; vendor: VendorRecord; event: VendorStatusEventRecord | null }> {
    if (input.actorScope !== MARKET_OPS_SCOPE) {
      throw new MarketError(
        `Vetting a vendor application requires an operator holding "${MARKET_OPS_SCOPE}". ` +
          'Nothing in svc-market decides whether an application is good — there is no criterion to decide it with.',
        'market.vet_operator_required',
        { held: input.actorScope, required: MARKET_OPS_SCOPE },
      );
    }

    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new MarketError(
        'A vetting decision requires a reason. "Why was this vendor rejected" must be answerable from the database, ' +
          'and it is not answerable from an empty string.',
        'market.vet_reason_required',
      );
    }

    return withMarketSpan('market.vet', { op: 'vet', vendorId: input.vendorId }, async () =>
      transaction(
        this.sql,
        async (tx) => {
          const [vendor] = await tx<VendorRow[]>`
            SELECT id, user_id, display_name, description, status, created_at, updated_at
              FROM market.vendors
             WHERE id = ${input.vendorId}
             FOR UPDATE
          `;
          if (!vendor) {
            throw new MarketError(`No vendor application ${input.vendorId}`, 'market.vendor_not_found');
          }

          if (vendor.status === input.decision) {
            return { changed: false, vendor: toVendor(vendor), event: null };
          }

          const [updated] = await tx<VendorRow[]>`
            UPDATE market.vendors
               SET status = ${input.decision}::market.vendor_status, updated_at = now()
             WHERE id = ${input.vendorId}
             RETURNING id, user_id, display_name, description, status, created_at, updated_at
          `;

          if (input.decision !== 'approved') {
            await tx`
              UPDATE market.vendor_slots SET released_at = now()
               WHERE vendor_id = ${input.vendorId} AND released_at IS NULL
            `;
          }

          const [row] = await tx<StatusEventRow[]>`
            INSERT INTO market.vendor_status_events (vendor_id, from_status, to_status, reason, actor_id, actor_scope)
            VALUES (
              ${input.vendorId},
              ${vendor.status}::market.vendor_status,
              ${input.decision}::market.vendor_status,
              ${reason},
              ${input.actorId},
              ${input.actorScope}
            )
            RETURNING id, seq, vendor_id, from_status, to_status, reason, actor_id, actor_scope, created_at
          `;

          if (!updated || !row) {
            throw new MarketError(
              `Vendor ${input.vendorId} was decided but the history row was not returned. The change has been rolled back.`,
              'market.vet_history_not_written',
            );
          }

          return { changed: true, vendor: toVendor(updated), event: toEvent(row) };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
  }

  async history(vendorId: string, limit?: number): Promise<VendorStatusEventRecord[]> {
    const page = assertHistoryLimit(limit);
    const rows = await this.sql<StatusEventRow[]>`
      SELECT id, seq, vendor_id, from_status, to_status, reason, actor_id, actor_scope, created_at
        FROM market.vendor_status_events
       WHERE vendor_id = ${vendorId}
       ORDER BY seq DESC
       LIMIT ${page}
    `;
    return rows.map(toEvent);
  }

  async openSlotCount(vendorId: string, tx: Queryable = this.sql): Promise<number> {
    const rows = await tx<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM market.vendor_slots WHERE vendor_id = ${vendorId} AND released_at IS NULL
    `;
    return Number(rows[0]?.count ?? '0');
  }

  async claimSlot(input: { userId: string; ref: string }): Promise<{ claimed: boolean; slot: VendorSlotRecord }> {
    const ref = input.ref.trim();
    if (ref.length === 0) {
      throw new MarketError('A slot claim needs a reference naming what the slot is for', 'market.slot_ref_required');
    }

    const vendor = await this.myVendor(input.userId);
    if (!vendor) {
      throw new MarketError('You have not applied to be a vendor', 'market.vendor_not_found');
    }

    return withMarketSpan('market.slot.claim', { op: 'slot.claim', vendorId: vendor.id }, async (span) => {
      const preview = await transaction(
        this.sql,
        async (tx) => {
          const locked = await this.lockedSlotClaim(tx, vendor.id, ref);
          if (locked.existing) return { kind: 'held' as const, slot: toSlot(locked.existing) };
          if (locked.status !== 'approved') {
            return { kind: 'refused' as const, decision: this.refuseUnapproved(locked.status) };
          }
          return { kind: 'approved' as const };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      );

      if (preview.kind === 'held') {
        span.setAttribute('intafaced.decision', 'allowed');
        return { claimed: false, slot: preview.slot };
      }
      if (preview.kind === 'refused') {
        span.setAttribute('intafaced.decision', preview.decision.code);
        throw new MarketError(preview.decision.reason, preview.decision.code);
      }

      const entitlement = await this.stakes.entitlementOf(input.userId);
      span.setAttribute('intafaced.market.slot_capacity', entitlement.vendorSlots);

      const outcome = await transaction(
        this.sql,
        async (tx) => {
          const locked = await this.lockedSlotClaim(tx, vendor.id, ref);
          if (locked.existing) return { decision: { allowed: true } as const, claimed: false, slot: toSlot(locked.existing), open: -1 };

          if (locked.status !== 'approved') {
            return { decision: this.refuseUnapproved(locked.status), claimed: false, slot: null, open: -1 };
          }

          const open = await this.openSlotCount(vendor.id, tx);
          const decision = decideVendorSlot({ status: locked.status, capacity: entitlement.vendorSlots }, { open });
          if (!decision.allowed) return { decision, claimed: false, slot: null, open };

          const [row] = await tx<SlotRow[]>`
            INSERT INTO market.vendor_slots (vendor_id, ref)
            VALUES (${vendor.id}, ${ref})
            RETURNING id, vendor_id, ref, claimed_at, released_at
          `;
          if (!row) {
            throw new MarketError('The slot was claimed but not returned. The claim has been rolled back.', 'market.slot_not_written');
          }
          return { decision, claimed: true, slot: toSlot(row), open };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      );

      if (outcome.open >= 0) span.setAttribute('intafaced.market.slots_open', outcome.open);
      span.setAttribute('intafaced.decision', outcome.decision.allowed ? 'allowed' : outcome.decision.code);

      if (!outcome.decision.allowed) throw new MarketError(outcome.decision.reason, outcome.decision.code);
      return { claimed: outcome.claimed, slot: outcome.slot! };
    });
  }

  private async lockedSlotClaim(
    tx: Queryable,
    vendorId: string,
    ref: string,
  ): Promise<{ status: VendorStatus; existing: SlotRow | undefined }> {
    const [locked] = await tx<Array<{ id: string; status: VendorStatus }>>`
      SELECT id, status FROM market.vendors WHERE id = ${vendorId} FOR UPDATE
    `;
    if (!locked) throw new MarketError(`No vendor application ${vendorId}`, 'market.vendor_not_found');

    const [existing] = await tx<SlotRow[]>`
      SELECT id, vendor_id, ref, claimed_at, released_at
        FROM market.vendor_slots
       WHERE vendor_id = ${vendorId} AND ref = ${ref} AND released_at IS NULL
    `;
    return { status: locked.status, existing };
  }

  private refuseUnapproved(status: VendorStatus): Extract<SlotDecision, { allowed: false }> {
    const decision = decideVendorSlot({ status, capacity: Number.NaN }, { open: 0 });
    if (!decision.allowed) return decision;
    return {
      allowed: false,
      code: 'market.vendor_not_approved',
      reason: 'Only an approved vendor may hold a listing slot.',
    };
  }

  async releaseSlot(input: { userId: string; ref: string }): Promise<{ released: boolean }> {
    const vendor = await this.myVendor(input.userId);
    if (!vendor) throw new MarketError('You have not applied to be a vendor', 'market.vendor_not_found');

    return withMarketSpan('market.slot.release', { op: 'slot.release', vendorId: vendor.id }, async () => {
      const rows = await this.sql<SlotRow[]>`
        UPDATE market.vendor_slots SET released_at = now()
         WHERE vendor_id = ${vendor.id} AND ref = ${input.ref.trim()} AND released_at IS NULL
         RETURNING id, vendor_id, ref, claimed_at, released_at
      `;
      return { released: rows.length > 0 };
    });
  }

  async slotStatus(userId: string): Promise<VendorSlotStatus> {
    const vendor = await this.myVendor(userId);
    if (!vendor) throw new MarketError('You have not applied to be a vendor', 'market.vendor_not_found');

    const entitlement = await this.stakes.entitlementOf(userId);

    const rows = await this.sql<SlotRow[]>`
      SELECT id, vendor_id, ref, claimed_at, released_at
        FROM market.vendor_slots
       WHERE vendor_id = ${vendor.id} AND released_at IS NULL
       ORDER BY claimed_at ASC
    `;

    const facts = { status: vendor.status, capacity: entitlement.vendorSlots };
    return {
      vendorId: vendor.id,
      status: vendor.status,
      tier: entitlement.tierName,
      capacity: entitlement.vendorSlots,
      held: rows.length,
      usable: usableSlots(facts, { open: rows.length }),
      slots: rows.map(toSlot),
    };
  }

  async listingEligibility(target: { vendorId: string } | { userId: string }): Promise<VendorListingEligibility> {
    const [row] =
      'vendorId' in target
        ? await this.sql<VendorRow[]>`
            SELECT id, user_id, display_name, description, status, created_at, updated_at
              FROM market.vendors WHERE id = ${target.vendorId}
          `
        : await this.sql<VendorRow[]>`
            SELECT id, user_id, display_name, description, status, created_at, updated_at
              FROM market.vendors WHERE user_id = ${target.userId}
          `;

    if (!row) {
      return {
        vendorId: null,
        listed: false,
        code: 'market.vendor_not_found',
        reason: 'No vendor application for that id.',
      };
    }
    return this.eligibilityFor(toVendor(row));
  }

  private async eligibilityFor(vendor: VendorRecord, signal?: AbortSignal): Promise<VendorListingEligibility> {
    if (vendor.status !== 'approved') {
      return {
        vendorId: vendor.id,
        listed: false,
        code: 'market.vendor_not_approved',
        reason: 'Only an approved vendor can be listed.',
      };
    }

    const open = await this.openSlotCount(vendor.id);
    if (open === 0) {
      return {
        vendorId: vendor.id,
        listed: false,
        code: 'market.slot_required',
        reason: 'An approved vendor is listed once they hold a listing slot. Claim one.',
      };
    }

    const entitlement = await this.stakes.entitlementOf(vendor.userId, signal);
    signal?.throwIfAborted();
    const [fresh] = await this.sql<Array<{ status: VendorStatus }>>`
      SELECT status FROM market.vendors WHERE id = ${vendor.id}
    `;
    if (!fresh) {
      return {
        vendorId: null,
        listed: false,
        code: 'market.vendor_not_found',
        reason: 'No vendor application for that id.',
      };
    }
    const openNow = await this.openSlotCount(vendor.id);
    if (fresh.status !== 'approved') {
      return {
        vendorId: vendor.id,
        listed: false,
        code: 'market.vendor_not_approved',
        reason: 'Only an approved vendor can be listed.',
      };
    }
    if (openNow === 0) {
      return {
        vendorId: vendor.id,
        listed: false,
        code: 'market.slot_required',
        reason: 'An approved vendor is listed once they hold a listing slot. Claim one.',
      };
    }
    if (usableSlots({ status: fresh.status, capacity: entitlement.vendorSlots }, { open: openNow }) === 0) {
      return {
        vendorId: vendor.id,
        listed: false,
        code: 'market.stake_required',
        reason: 'Your stake no longer covers a listing slot. Stake IFC to be listed again.',
      };
    }

    return { vendorId: vendor.id, listed: true };
  }

  async entitledListingRefs(vendorId: string): Promise<Set<string>> {
    const [row] = await this.sql<VendorRow[]>`
      SELECT id, user_id, display_name, description, status, created_at, updated_at
        FROM market.vendors WHERE id = ${vendorId}
    `;
    if (!row || row.status !== 'approved') return new Set();

    const entitlement = await this.stakes.entitlementOf(row.user_id);

    const rows = EntitledSlotRow.array().parse(
      await this.sql`
        SELECT v.status, s.ref
          FROM market.vendors v
          LEFT JOIN market.vendor_slots s
            ON s.vendor_id = v.id AND s.released_at IS NULL
         WHERE v.id = ${vendorId}
         ORDER BY s.claimed_at ASC, s.id ASC
      `,
    );
    const currentStatus = rows[0]?.status;
    if (!currentStatus || currentStatus !== 'approved') return new Set();

    const openRefs: string[] = [];
    for (const r of rows) {
      if (r.ref !== null) openRefs.push(r.ref);
    }
    const usable = usableSlots({ status: currentStatus, capacity: entitlement.vendorSlots }, { open: openRefs.length });
    const out = new Set<string>();
    for (const ref of openRefs) {
      if (out.size >= usable) break;
      out.add(ref);
    }
    return out;
  }

  async userIdOf(vendorId: string): Promise<string | null> {
    const [row] = VendorUserRow.array().parse(await this.sql`SELECT user_id FROM market.vendors WHERE id = ${vendorId}`);
    return row?.user_id ?? null;
  }

  async publicProfile(vendorId: string): Promise<PublicVendorProfile | null> {
    const [row] = await this.sql<VendorRow[]>`
      SELECT id, user_id, display_name, description, status, created_at, updated_at
        FROM market.vendors WHERE id = ${vendorId}
    `;
    if (!row) return null;

    const vendor = toVendor(row);
    const eligibility = await this.eligibilityFor(vendor);
    return eligibility.listed ? toPublicProfile(vendor) : null;
  }

  async listedVendors(options: { limit?: number; signal?: AbortSignal } = {}): Promise<PublicVendorProfile[]> {
    return (await this.listedVendorsPage(options)).vendors;
  }

  async listedVendorsPage(
    options: { limit?: number; cursor?: string; signal?: AbortSignal } = {},
  ): Promise<{ vendors: PublicVendorProfile[]; nextCursor: string | null }> {
    const limit = assertListedVendorsListLimit(options.limit);
    const { signal } = options;
    const budget = limit * LISTED_CANDIDATE_FACTOR;

    let after: { created_at: Date; id: string } | null = null;
    if (options.cursor !== undefined) {
      const [anchor] = await this.sql<Array<{ created_at: Date; id: string }>>`
        SELECT created_at, id FROM market.vendors WHERE id = ${options.cursor}
      `;
      if (!anchor) throw new MarketError('No vendor directory position for that cursor.', 'market.vendor_not_found');
      after = anchor;
    }

    return withMarketSpan('market.listed', { op: 'listed' }, async (span) => {
      const found: PublicVendorProfile[] = [];
      let scanned = 0;
      let unreadable = 0;
      let exhausted = false;

      while (found.length < limit && scanned < budget) {
        signal?.throwIfAborted();
        const want = Math.min(limit - found.length, budget - scanned);
        const rows: VendorRow[] = await this.sql<VendorRow[]>`
          SELECT v.id, v.user_id, v.display_name, v.description, v.status, v.created_at, v.updated_at
            FROM market.vendors v
           WHERE v.status = 'approved'::market.vendor_status
             AND EXISTS (SELECT 1 FROM market.vendor_slots s WHERE s.vendor_id = v.id AND s.released_at IS NULL)
             ${
               after
                 ? this.sql`AND (v.created_at, v.id) > (SELECT a.created_at, a.id FROM market.vendors a WHERE a.id = ${after.id})`
                 : this.sql``
             }
           ORDER BY v.created_at ASC, v.id ASC
           LIMIT ${want}
        `;
        const checked = await Promise.all(
          rows.map(async (row) => {
            const vendor = toVendor(row);
            try {
              const eligibility = await this.eligibilityFor(vendor, signal);
              return eligibility.listed ? toPublicProfile(vendor) : null;
            } catch (err) {
              if (signal?.aborted) throw signal.reason ?? err;
              unreadable += 1;
              return null;
            }
          }),
        );
        signal?.throwIfAborted();
        scanned += rows.length;
        for (const profile of checked) if (profile) found.push(profile);
        if (rows.length < want) {
          exhausted = true;
          break;
        }
        after = rows[rows.length - 1]!;
      }

      span.setAttribute('intafaced.market.listed_candidates', scanned);
      span.setAttribute('intafaced.market.listed_stake_unreadable', unreadable);
      span.setAttribute('intafaced.market.listed_complete', exhausted);
      return { vendors: found, nextCursor: exhausted || !after ? null : after.id };
    });
  }
}
