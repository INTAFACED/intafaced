import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { MAX_FEE_BPS } from './fee-bps-bound.js';
import { logIsolationDenial } from './isolation-log.js';
import { pendingPayfacPermissionIntentCount } from './payfac-authority.js';
import { PERMISSION_AREAS } from '@intafaced/contracts/pay-call-schemas';

export function refuseSubMerchantWithoutConsent(): never {
  throw new SubMerchantError(
    'Sub-merchant onboarding and permission changes stay closed until the named account consents.',
    'pay.submerchant_consent_required',
  );
}

export class SubMerchantError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SubMerchantError';
  }
}

export function assertSubMerchantListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SubMerchantError(
      'submerchant.list page size is unset. Blank refuses — never 100. Pass a positive integer (100 is allowed if explicit).',
      'pay.submerchant_list_limit_unset',
    );
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SubMerchantError(
      'submerchant.list page size is unset. Blank refuses — never 100. Pass a positive integer (100 is allowed if explicit).',
      'pay.submerchant_list_limit_unset',
    );
  }
  return Math.min(500, n);
}

export function assertPermissionListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SubMerchantError(
      'submerchantPermission.list page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.submerchant_permission_list_limit_unset',
    );
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SubMerchantError(
      'submerchantPermission.list page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.submerchant_permission_list_limit_unset',
    );
  }
  return Math.min(200, n);
}

export function assertPermissionHistoryLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SubMerchantError(
      'submerchantPermission.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.submerchant_permission_history_limit_unset',
    );
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SubMerchantError(
      'submerchantPermission.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.submerchant_permission_history_limit_unset',
    );
  }
  return Math.min(200, n);
}

export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export const DEFAULT_GRANTED_AREAS: readonly PermissionArea[] = ['merchant.profile', 'submerchant'];

const SETTLING_PARTY_SELF = 'self';

export const MAX_SUBMERCHANT_DEPTH = 4;

const MAX_ANCESTOR_WALK = MAX_SUBMERCHANT_DEPTH + 2;

export interface SubMerchantRecord {
  id: string;
  userId: string | null;
  parentMerchantId: string | null;
  mode: 'gateway' | 'psp' | 'payfac';
  status: 'pending' | 'active' | 'suspended' | 'closed' | null;
  kybStatus: 'none' | 'pending' | 'approved' | 'rejected' | null;
  settlingParty: string | null;
  feeBps: number | null;
  depth: number;
  createdAt: Date;
}

export interface PermissionGrantRecord {
  granteeMerchantId: string;
  subjectMerchantId: string;
  area: PermissionArea;
  reason: string;
  actorId: string;
  actorMerchantId: string;
  grantedAt: Date;
}

export interface PermissionEventRecord {
  id: string;
  seq: string;
  granteeMerchantId: string;
  subjectMerchantId: string;
  area: string;
  action: 'grant' | 'revoke';
  reason: string;
  actorId: string;
  actorMerchantId: string;
  actorScope: string;
  createdAt: Date;
}

interface MerchantNodeRow {
  id: string;
  user_id: string;
  parent_merchant_id: string | null;
  mode: SubMerchantRecord['mode'];
  status: Exclude<SubMerchantRecord['status'], null>;
  kyb_status: Exclude<SubMerchantRecord['kybStatus'], null>;
  settling_party: string;
  pricing: Record<string, unknown>;
  created_at: Date;
}

interface ChildDisclosureScope {
  readonly profile: boolean;
  readonly kyb: boolean;
}

interface PermissionEventRow {
  id: string;
  seq: string;
  grantee_merchant_id: string;
  subject_merchant_id: string;
  area: string;
  action: 'grant' | 'revoke';
  reason: string;
  actor_id: string;
  actor_merchant_id: string;
  actor_scope: string;
  created_at: Date;
}

const PermissionEventRowSchema = z.object({
  id: z.string(),
  seq: z.union([z.string(), z.number(), z.bigint()]).transform(String),
  grantee_merchant_id: z.string(),
  subject_merchant_id: z.string(),
  area: z.string(),
  action: z.enum(['grant', 'revoke']),
  reason: z.string(),
  actor_id: z.string(),
  actor_merchant_id: z.string(),
  actor_scope: z.string(),
  created_at: z.date(),
});

const ChildAreaGrantRowSchema = z.object({
  subject_merchant_id: z.string(),
  area: z.string(),
  action: z.enum(['grant', 'revoke']),
});

function feeBpsOf(pricing: Record<string, unknown>): number | null {
  const raw = pricing['feeBps'];
  return typeof raw === 'number' ? raw : null;
}

function toRecord(row: MerchantNodeRow, depth: number, scope: ChildDisclosureScope): SubMerchantRecord {
  return {
    id: row.id,
    userId: scope.profile ? row.user_id : null,
    parentMerchantId: row.parent_merchant_id,
    mode: row.mode,
    status: scope.profile ? row.status : null,
    kybStatus: scope.kyb ? row.kyb_status : null,
    settlingParty: scope.profile ? row.settling_party : null,
    feeBps: scope.profile ? feeBpsOf(row.pricing) : null,
    depth,
    createdAt: row.created_at,
  };
}

function toEvent(row: PermissionEventRow): PermissionEventRecord {
  return {
    id: row.id,
    seq: String(row.seq),
    granteeMerchantId: row.grantee_merchant_id,
    subjectMerchantId: row.subject_merchant_id,
    area: row.area,
    action: row.action,
    reason: row.reason,
    actorId: row.actor_id,
    actorMerchantId: row.actor_merchant_id,
    actorScope: row.actor_scope,
    createdAt: row.created_at,
  };
}

function isPermissionArea(value: string): value is PermissionArea {
  return (PERMISSION_AREAS as readonly string[]).includes(value);
}

export interface CreateSubMerchantInput {
  actorMerchantId: string;
  parentMerchantId: string;
  userId: string;
  pricing: { feeBps: number };
  settlingParty?: string;
  settlementPrefs?: Record<string, unknown>;
  actorId: string;
  actorScope: string;
}

export interface PermissionChangeInput {
  actorMerchantId: string;
  granteeMerchantId: string;
  subjectMerchantId: string;
  area: string;
  reason: string;
  actorId: string;
  actorScope: string;
}
export type PermissionAuthorityEvidence = {
  actorMerchantId: string;
  subjectMerchantId: string;
  area: PermissionArea;
  proof:
    | { kind: 'root_relation'; rootMerchantId: string; ancestry: string[] }
    | { kind: 'permission_event'; grantEventId: string; grantSequence: string };
};
export type PermissionIntentDrain = (tx: Queryable, current: PermissionEventRecord) => Promise<void>;

export class SubMerchantService {
  constructor(
    private readonly sql: Sql,
    private readonly drainPermissionIntents?: PermissionIntentDrain,
  ) {}

  async permissionAuthorityEvidence(
    actorUserId: string,
    subjectMerchantId: string,
    area: PermissionArea,
    tx: Queryable,
  ): Promise<PermissionAuthorityEvidence> {
    const [actor] = await tx`SELECT id FROM pay.merchants WHERE user_id=${actorUserId}`;
    if (!actor) throw new SubMerchantError('Actor has no merchant node', 'pay.submerchant_not_onboarded');
    const actorMerchantId = String(actor.id);
    const ancestry = await this.assertWithinSubtree(actorMerchantId, subjectMerchantId, tx);
    if (actorMerchantId === subjectMerchantId)
      throw new SubMerchantError('Own-node authority needs no PayFac proof', 'pay.submerchant_grant_self');
    const rootMerchantId = ancestry[ancestry.length - 1]!;
    if (rootMerchantId === actorMerchantId)
      return { actorMerchantId, subjectMerchantId, area, proof: { kind: 'root_relation', rootMerchantId, ancestry } };
    await tx`SELECT id FROM pay.merchants WHERE id=${subjectMerchantId} FOR SHARE`;
    const event = await this.latestCommittedEvent({ granteeMerchantId: actorMerchantId, subjectMerchantId, area }, tx);
    if (!event || event.action !== 'grant') throw new SubMerchantError('Actor holds no current grant', 'pay.submerchant_permission_denied');
    return {
      actorMerchantId,
      subjectMerchantId,
      area,
      proof: { kind: 'permission_event', grantEventId: event.id, grantSequence: event.seq },
    };
  }

  private async ancestry(merchantId: string, tx: Queryable = this.sql): Promise<string[]> {
    const rows = await tx<Array<{ id: string; depth: number }>>`
      WITH RECURSIVE chain AS (
        SELECT id, parent_merchant_id, 0 AS depth
          FROM pay.merchants
         WHERE id = ${merchantId}
        UNION ALL
        SELECT m.id, m.parent_merchant_id, c.depth + 1
          FROM pay.merchants m
          JOIN chain c ON m.id = c.parent_merchant_id
         WHERE c.depth < ${MAX_ANCESTOR_WALK}
      )
      SELECT id, depth FROM chain ORDER BY depth ASC
    `;

    if (rows.length === 0) {
      throw new SubMerchantError(`No merchant ${merchantId}`, 'pay.merchant_not_found');
    }
    if (rows.length > MAX_ANCESTOR_WALK) {
      throw new SubMerchantError(
        `The merchant tree above ${merchantId} does not terminate within ${MAX_ANCESTOR_WALK} levels. ` +
          'That is a cycle or a corrupted parent chain, and no authorization decision can be made over it.',
        'pay.submerchant_cycle',
        { merchantId, walked: rows.length },
      );
    }
    return rows.map((r) => r.id);
  }

  async assertWithinSubtree(actorMerchantId: string, subjectMerchantId: string, tx: Queryable = this.sql): Promise<string[]> {
    const chain = await this.ancestry(subjectMerchantId, tx);
    if (!chain.includes(actorMerchantId)) {
      logIsolationDenial({ reason: 'out_of_scope', merchantId: subjectMerchantId, actorMerchantId });
      throw new SubMerchantError(`No merchant ${subjectMerchantId}`, 'pay.merchant_not_found');
    }
    return chain;
  }

  private async latestEvent(
    granteeMerchantId: string,
    subjectMerchantId: string,
    area: string,
    tx: Queryable = this.sql,
  ): Promise<PermissionEventRecord | null> {
    const rows = await tx<PermissionEventRow[]>`
      SELECT id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
             actor_id, actor_merchant_id, actor_scope, created_at
        FROM pay.merchant_permission_events
       WHERE grantee_merchant_id = ${granteeMerchantId}
         AND subject_merchant_id = ${subjectMerchantId}
         AND area = ${area}
       ORDER BY seq DESC
       LIMIT 1
    `;
    const row = rows[0];
    return row ? toEvent(row) : null;
  }

  private async latestCommittedEvent(
    key: { granteeMerchantId: string; subjectMerchantId: string; area: string },
    tx: Queryable = this.sql,
  ): Promise<PermissionEventRecord | null> {
    const rows = PermissionEventRowSchema.array().parse(
      await tx`
        SELECT id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
               actor_id, actor_merchant_id, actor_scope, created_at
          FROM pay.merchant_permission_events
         WHERE grantee_merchant_id = ${key.granteeMerchantId}
           AND subject_merchant_id = ${key.subjectMerchantId}
           AND area = ${key.area}
           AND (
             pg_current_xact_id_if_assigned() IS NULL
             OR NOT EXISTS (
               SELECT 1
                 FROM pg_locks l
                WHERE l.pid = pg_backend_pid()
                  AND l.locktype = 'transactionid'
                  AND l.mode = 'ExclusiveLock'
                  AND l.transactionid = pay.merchant_permission_events.xmin
             )
           )
         ORDER BY seq DESC
         LIMIT 1
      `,
    );
    const row = rows[0];
    return row ? toEvent(row) : null;
  }

  private async childDisclosureScopes(
    actorMerchantId: string,
    childIds: string[],
    tx: Queryable = this.sql,
  ): Promise<Map<string, ChildDisclosureScope>> {
    const scopes = new Map<string, ChildDisclosureScope>();
    if (childIds.length === 0) return scopes;
    const rows = ChildAreaGrantRowSchema.array().parse(
      await tx`
        SELECT subject_merchant_id, area, action
          FROM (
            SELECT DISTINCT ON (subject_merchant_id, area)
                   subject_merchant_id, area, action
              FROM pay.merchant_permission_events
             WHERE grantee_merchant_id = ${actorMerchantId}
               AND subject_merchant_id = ANY(${childIds}::uuid[])
               AND area IN ('merchant.profile', 'kyb')
             ORDER BY subject_merchant_id, area, seq DESC
          ) latest
         WHERE action = 'grant'
      `,
    );
    const held = new Map<string, Set<string>>();
    for (const row of rows) {
      let set = held.get(row.subject_merchant_id);
      if (!set) {
        set = new Set<string>();
        held.set(row.subject_merchant_id, set);
      }
      set.add(row.area);
    }
    for (const childId of childIds) {
      const areas = held.get(childId);
      scopes.set(childId, {
        profile: areas?.has('merchant.profile') ?? false,
        kyb: areas?.has('kyb') ?? false,
      });
    }
    return scopes;
  }

  async holds(
    actorMerchantId: string,
    subjectMerchantId: string,
    area: string,
    tx: Queryable = this.sql,
    chain?: string[],
  ): Promise<boolean> {
    const ancestry = chain ?? (await this.assertWithinSubtree(actorMerchantId, subjectMerchantId, tx));
    if (actorMerchantId === subjectMerchantId) return true;
    if (ancestry[ancestry.length - 1] === actorMerchantId) return true;

    const latest = await this.latestEvent(actorMerchantId, subjectMerchantId, area, tx);
    return latest !== null && latest.action === 'grant';
  }

  async assertHolds(
    actorMerchantId: string,
    subjectMerchantId: string,
    area: PermissionArea,
    tx: Queryable = this.sql,
    chain?: string[],
  ): Promise<void> {
    const ancestry = chain ?? (await this.assertWithinSubtree(actorMerchantId, subjectMerchantId, tx));
    if (await this.holds(actorMerchantId, subjectMerchantId, area, tx, ancestry)) return;
    throw new SubMerchantError(
      `Merchant ${actorMerchantId} holds no "${area}" permission over merchant ${subjectMerchantId}`,
      'pay.submerchant_permission_denied',
      { area },
    );
  }

  async createSubMerchant(input: CreateSubMerchantInput): Promise<SubMerchantRecord> {
    const settlingParty = (input.settlingParty ?? SETTLING_PARTY_SELF).trim();
    if (settlingParty !== SETTLING_PARTY_SELF) {
      throw new SubMerchantError(
        `settlingParty "${settlingParty}" is not supported. A sub-merchant settles into its own ledger account ` +
          `("${SETTLING_PARTY_SELF}") because settling one out of ours is acquiring, and acquiring is a sponsor bank ` +
          'and an acquiring BIN — a commercial relationship no code closes. The column exists so adopting a partner ' +
          'later is configuration rather than a rewrite; it is not a switch this service can throw.',
        'pay.submerchant_settling_party_unsupported',
        { settlingParty, supported: [SETTLING_PARTY_SELF] },
      );
    }

    if (!Number.isInteger(input.pricing.feeBps) || input.pricing.feeBps < 0 || input.pricing.feeBps > MAX_FEE_BPS) {
      throw new SubMerchantError(`feeBps must be an integer between 0 and ${MAX_FEE_BPS}`, 'pay.submerchant_pricing_invalid');
    }

    return transaction(
      this.sql,
      async (tx) => {
        const parentChain = await this.assertWithinSubtree(input.actorMerchantId, input.parentMerchantId, tx);
        await this.assertHolds(input.actorMerchantId, input.parentMerchantId, 'submerchant', tx, parentChain);

        const childDepth = parentChain.length;
        if (childDepth > MAX_SUBMERCHANT_DEPTH) {
          throw new SubMerchantError(
            `A sub-merchant under ${input.parentMerchantId} would sit ${childDepth} levels below the root, and the ` +
              `structural bound is ${MAX_SUBMERCHANT_DEPTH}. This is a safety bound, not a product rule — ` +
              'MAX_SUBMERCHANT_DEPTH in submerchants.ts is the one number to change.',
            'pay.submerchant_too_deep',
            { depth: childDepth, max: MAX_SUBMERCHANT_DEPTH },
          );
        }

        await tx`
          INSERT INTO pay.merchants (user_id, parent_merchant_id, mode, status, pricing, settlement_prefs, settling_party)
          VALUES (
            ${input.userId}, ${input.parentMerchantId}, 'payfac', 'pending',
            ${tx.json(input.pricing as never)},
            ${tx.json((input.settlementPrefs ?? {}) as never)},
            ${settlingParty}
          )
          ON CONFLICT (user_id) DO NOTHING
        `;

        const rows = await tx<MerchantNodeRow[]>`
          SELECT id, user_id, parent_merchant_id, mode, status, kyb_status, settling_party, pricing, created_at
            FROM pay.merchants WHERE user_id = ${input.userId} FOR UPDATE
        `;
        const row = rows[0];
        if (!row) {
          throw new SubMerchantError(`Sub-merchant for user ${input.userId} not found after insert`, 'pay.merchant_not_found');
        }

        if (row.parent_merchant_id !== input.parentMerchantId) {
          throw new SubMerchantError(
            `Account ${input.userId} is already a merchant${
              row.parent_merchant_id === null ? ' in its own right' : ' under another parent'
            }. One merchant per sovereign account is a database rule, and onboarding does not adopt an existing one.`,
            'pay.submerchant_user_already_merchant',
            { merchantId: row.id },
          );
        }

        const strictAncestors = parentChain.slice(0, Math.max(parentChain.length - 1, 0));
        for (const ancestor of strictAncestors) {
          for (const area of DEFAULT_GRANTED_AREAS) {
            const existing = await this.latestEvent(ancestor, row.id, area, tx);
            if (existing !== null) continue;
            await tx`
              INSERT INTO pay.merchant_permission_events
                (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
              VALUES (
                ${ancestor}, ${row.id}, ${area}, 'grant',
                'default grant at onboarding — visibility only, no value-moving area',
                ${input.actorId}, ${input.actorMerchantId}, ${input.actorScope}
              )
            `;
          }
        }

        const childChain = [row.id, ...parentChain];
        const isRoot = parentChain[parentChain.length - 1] === input.actorMerchantId;
        const scope: ChildDisclosureScope = isRoot
          ? { profile: true, kyb: true }
          : {
              profile: await this.holds(input.actorMerchantId, row.id, 'merchant.profile', tx, childChain),
              kyb: await this.holds(input.actorMerchantId, row.id, 'kyb', tx, childChain),
            };
        return toRecord(row, childDepth, scope);
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async listSubMerchants(actorMerchantId: string, merchantId: string, limit?: number): Promise<SubMerchantRecord[]> {
    const page = assertSubMerchantListLimit(limit);
    const chain = await this.assertWithinSubtree(actorMerchantId, merchantId);
    await this.assertHolds(actorMerchantId, merchantId, 'submerchant', this.sql, chain);

    const rows = await this.sql<MerchantNodeRow[]>`
      SELECT id, user_id, parent_merchant_id, mode, status, kyb_status, settling_party, pricing, created_at
        FROM pay.merchants
       WHERE parent_merchant_id = ${merchantId}
       ORDER BY created_at ASC
       LIMIT ${page}
    `;
    const childDepth = chain.length;
    if (rows.length === 0) return [];
    if (chain[chain.length - 1] === actorMerchantId) {
      return rows.map((r) => toRecord(r, childDepth, { profile: true, kyb: true }));
    }
    const scopes = await this.childDisclosureScopes(
      actorMerchantId,
      rows.map((r) => r.id),
      this.sql,
    );
    return rows.map((r) => toRecord(r, childDepth, scopes.get(r.id) ?? { profile: false, kyb: false }));
  }

  async getSubMerchant(actorMerchantId: string, merchantId: string): Promise<SubMerchantRecord> {
    const chain = await this.assertWithinSubtree(actorMerchantId, merchantId);
    await this.assertHolds(actorMerchantId, merchantId, 'merchant.profile', this.sql, chain);
    const kyb = await this.holds(actorMerchantId, merchantId, 'kyb', this.sql, chain);

    const rows = await this.sql<MerchantNodeRow[]>`
      SELECT id, user_id, parent_merchant_id, mode, status, kyb_status, settling_party, pricing, created_at
        FROM pay.merchants WHERE id = ${merchantId}
    `;
    const row = rows[0];
    if (!row) throw new SubMerchantError(`No merchant ${merchantId}`, 'pay.merchant_not_found');
    return toRecord(row, chain.length - 1, { profile: true, kyb });
  }

  private async assertMayDelegate(input: PermissionChangeInput, tx: Queryable): Promise<void> {
    if (!isPermissionArea(input.area)) {
      throw new SubMerchantError(`Unknown permission area "${input.area}"`, 'pay.submerchant_area_unknown', {
        known: PERMISSION_AREAS,
      });
    }
    if (input.granteeMerchantId === input.subjectMerchantId) {
      throw new SubMerchantError(
        'A merchant already holds every area over its own node; a grant to itself would be a row that can be revoked without taking anything away.',
        'pay.submerchant_grant_self',
      );
    }
    if (input.granteeMerchantId === input.actorMerchantId) {
      throw new SubMerchantError(
        'A node cannot grant to itself. Authority flows down: it comes from being the root of the tree, or from a ' +
          'grant made by somebody above you. A self-grant would make the whole mechanism decorative.',
        'pay.submerchant_grant_self',
      );
    }

    const subjectChain = await this.assertWithinSubtree(input.actorMerchantId, input.subjectMerchantId, tx);
    await this.assertWithinSubtree(input.actorMerchantId, input.granteeMerchantId, tx);

    if (!subjectChain.includes(input.granteeMerchantId)) {
      throw new SubMerchantError(
        `Merchant ${input.granteeMerchantId} is not an ancestor of ${input.subjectMerchantId}, so it cannot hold a ` +
          'permission over it. Permissions follow the tree; they are never lateral.',
        'pay.submerchant_grant_lateral',
      );
    }

    await this.assertHolds(input.actorMerchantId, input.subjectMerchantId, input.area, tx, subjectChain);
  }

  async grantPermission(input: PermissionChangeInput): Promise<PermissionEventRecord> {
    return this.appendPermissionEvent(input, 'grant');
  }

  async revokePermission(input: PermissionChangeInput): Promise<PermissionEventRecord> {
    return this.appendPermissionEvent(input, 'revoke');
  }

  private async appendPermissionEvent(input: PermissionChangeInput, action: 'grant' | 'revoke'): Promise<PermissionEventRecord> {
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new SubMerchantError(
        'A permission change requires a reason. "Why does this node hold refund authority over that one" must be ' +
          'answerable from the database, and it is not answerable from an empty string.',
        'pay.submerchant_reason_required',
      );
    }

    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT id FROM pay.merchants WHERE id=${input.subjectMerchantId} FOR UPDATE`;
        await this.assertMayDelegate(input, tx);

        const current = await this.latestEvent(input.granteeMerchantId, input.subjectMerchantId, input.area, tx);
        const held = current !== null && current.action === 'grant';
        if ((action === 'grant' && held) || (action === 'revoke' && !held)) {
          throw new SubMerchantError(
            action === 'grant'
              ? `Merchant ${input.granteeMerchantId} already holds "${input.area}" over ${input.subjectMerchantId}`
              : `Merchant ${input.granteeMerchantId} does not hold "${input.area}" over ${input.subjectMerchantId}`,
            action === 'grant' ? 'pay.submerchant_grant_redundant' : 'pay.submerchant_revoke_redundant',
          );
        }
        if (action === 'revoke' && current && (await pendingPayfacPermissionIntentCount(tx, current))) {
          if (!this.drainPermissionIntents)
            throw new SubMerchantError('Identity admission drain is unavailable', 'pay.identity_admission_unavailable');
          try {
            await this.drainPermissionIntents(tx, current);
            if (await pendingPayfacPermissionIntentCount(tx, current)) throw new Error('Incomplete identity admission drain');
          } catch {
            throw new SubMerchantError('Pending identity decisions prevent permission cutoff', 'pay.identity_admission_unavailable');
          }
        }

        const rows = await tx<PermissionEventRow[]>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (
            ${input.granteeMerchantId}, ${input.subjectMerchantId}, ${input.area}, ${action}, ${reason},
            ${input.actorId}, ${input.actorMerchantId}, ${input.actorScope}
          )
          RETURNING id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
                    actor_id, actor_merchant_id, actor_scope, created_at
        `;
        const row = rows[0];
        if (!row) {
          throw new SubMerchantError(
            `The ${action} of "${input.area}" was applied but the journal row was not returned. The change has been rolled back.`,
            'pay.submerchant_permission_not_written',
          );
        }
        return toEvent(row);
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async listPermissions(actorMerchantId: string, subjectMerchantId: string, limit?: number): Promise<PermissionGrantRecord[]> {
    const page = assertPermissionListLimit(limit);
    const chain = await this.assertWithinSubtree(actorMerchantId, subjectMerchantId);
    await this.assertHolds(actorMerchantId, subjectMerchantId, 'permission', this.sql, chain);

    const rows = await this.sql<PermissionEventRow[]>`
      SELECT id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
             actor_id, actor_merchant_id, actor_scope, created_at
        FROM (
          SELECT DISTINCT ON (grantee_merchant_id, area)
                 id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
                 actor_id, actor_merchant_id, actor_scope, created_at
            FROM pay.merchant_permission_events
           WHERE subject_merchant_id = ${subjectMerchantId}
           ORDER BY grantee_merchant_id, area, seq DESC
        ) latest
       WHERE action = 'grant'
       ORDER BY created_at DESC, seq DESC
       LIMIT ${page}
    `;

    return rows.map((r) => ({
      granteeMerchantId: r.grantee_merchant_id,
      subjectMerchantId: r.subject_merchant_id,
      area: r.area as PermissionArea,
      reason: r.reason,
      actorId: r.actor_id,
      actorMerchantId: r.actor_merchant_id,
      grantedAt: r.created_at,
    }));
  }

  async permissionHistory(actorMerchantId: string, subjectMerchantId: string, limit?: number): Promise<PermissionEventRecord[]> {
    const page = assertPermissionHistoryLimit(limit);
    const chain = await this.assertWithinSubtree(actorMerchantId, subjectMerchantId);
    await this.assertHolds(actorMerchantId, subjectMerchantId, 'permission', this.sql, chain);

    const rows = await this.sql<PermissionEventRow[]>`
      SELECT id, seq, grantee_merchant_id, subject_merchant_id, area, action, reason,
             actor_id, actor_merchant_id, actor_scope, created_at
        FROM pay.merchant_permission_events
       WHERE subject_merchant_id = ${subjectMerchantId}
       ORDER BY seq DESC
       LIMIT ${page}
    `;
    return rows.map(toEvent);
  }
}
export { PERMISSION_AREAS };
