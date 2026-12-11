import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import {
  buildAffiliateMemberListBoard,
  buildAffiliateNodeStatus,
  buildAffiliateTreeBoard,
  listAffiliateTreeMembers,
  type AffiliateMemberListBoard,
  type AffiliateNodeStatus,
  type AffiliateTreeBoard,
  type AffiliateTreeMember,
} from './admin-tree-read.js';
import {
  DEFAULT_MAX_REFERRAL_DEPTH,
  ReferralError,
  ancestors,
  chainDepth,
  chainHasCycle,
  wouldCreateCycle,
  type ReferralEdge,
} from './referral-tree.js';
import { assertAttachWindowOpen } from './attach-window.js';
import { attachWindowStart } from './referral-lapse.js';

export const REFERRAL_GRAPH_LOCK_CLASS = 87201401;
export const REFERRAL_GRAPH_LOCK_OBJ = 1;

export const IDENTITY_AFFILIATE_MEMBERS_LIMIT_UNSET = 'identity.affiliate_members_limit_unset' as const;
const AFFILIATE_MEMBERS_LIMIT_MAX = 500;

export class AffiliateMembersLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_AFFILIATE_MEMBERS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'AffiliateMembersLimitUnsetError';
  }
}

function publishedAffiliateMembersLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > AFFILIATE_MEMBERS_LIMIT_MAX) {
    throw new AffiliateMembersLimitUnsetError(
      'Affiliate members limit is unset — refuse to invent 100',
      IDENTITY_AFFILIATE_MEMBERS_LIMIT_UNSET,
    );
  }
  return value;
}

export type ReferralAttached = (edge: ReferralEdge) => Promise<void>;

export class ReferralService {
  constructor(
    private readonly sql: Sql,
    private readonly maxDepth: number = DEFAULT_MAX_REFERRAL_DEPTH,
    private readonly attached?: ReferralAttached,
  ) {}

  async loadParentMap(): Promise<Map<string, string>> {
    return this.loadParentMapFrom(this.sql);
  }

  private async loadParentMapFrom(sql: Queryable): Promise<Map<string, string>> {
    const rows = await sql<Array<{ user_id: string; referrer_id: string }>>`
      SELECT user_id, referrer_id FROM referral_edges
    `;
    return new Map(rows.map((r) => [r.user_id, r.referrer_id]));
  }

  async loadAttributedAtMap(): Promise<Map<string, Date>> {
    const rows = await this.sql<Array<{ user_id: string; attributed_at: Date }>>`
      SELECT user_id, attributed_at FROM referral_edges
    `;
    return new Map(rows.map((r) => [r.user_id, r.attributed_at]));
  }

  async treeBoard(frozenIds?: ReadonlySet<string>): Promise<AffiliateTreeBoard> {
    const parent = await this.loadParentMap();
    return buildAffiliateTreeBoard({
      parent,
      frozenIds,
      maxDepthCap: this.maxDepth,
    });
  }

  async nodeStatus(userId: string, frozenIds?: ReadonlySet<string>): Promise<AffiliateNodeStatus> {
    const parent = await this.loadParentMap();
    const attributedAt = await this.loadAttributedAtMap();
    return buildAffiliateNodeStatus({
      userId,
      parent,
      attributedAt,
      frozenIds,
      maxDepth: this.maxDepth,
    });
  }

  async listMembers(
    frozenIds: ReadonlySet<string> | undefined,
    rootId: string | null | undefined,
    limit: number,
  ): Promise<{ readonly members: readonly AffiliateTreeMember[]; readonly board: AffiliateMemberListBoard }> {
    const published = publishedAffiliateMembersLimit(limit);
    const parent = await this.loadParentMap();
    const attributedAt = await this.loadAttributedAtMap();
    const all = listAffiliateTreeMembers({
      parent,
      attributedAt,
      frozenIds,
      rootId,
      maxDepth: this.maxDepth,
    });
    return {
      members: all.slice(0, published),
      board: buildAffiliateMemberListBoard(all, rootId ?? null),
    };
  }

  private async userExists(sql: Queryable, userId: string): Promise<boolean> {
    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM users WHERE id = ${userId} LIMIT 1
    `;
    return rows.length > 0;
  }

  async attribute(
    input: { userId: string; referrerId: string },
    late?: { readonly windowSeconds: number | undefined },
  ): Promise<ReferralEdge> {
    const userId = input.userId.trim();
    const referrerId = input.referrerId.trim();
    if (!userId || !referrerId) {
      throw new ReferralError('userId and referrerId are required', 'referral.invalid');
    }
    if (userId === referrerId) {
      throw new ReferralError('Self-referral is refused', 'referral.self');
    }

    let edge: ReferralEdge;
    try {
      edge = await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(${REFERRAL_GRAPH_LOCK_CLASS}, ${REFERRAL_GRAPH_LOCK_OBJ})`;

          if (!(await this.userExists(tx, userId)) || !(await this.userExists(tx, referrerId))) {
            throw new ReferralError('Referrer is not a known user', 'referral.unknown_referrer');
          }

          const parent = await this.loadParentMapFrom(tx);
          if (parent.has(userId)) {
            throw new ReferralError('Referral already set for this user', 'referral.already_set');
          }
          if (late) {
            const opens = await attachWindowStart(tx, userId);
            if (!opens) throw new ReferralError('Referrer is not a known user', 'referral.unknown_referrer');
            assertAttachWindowOpen(opens.start, late.windowSeconds, opens.now);
          }
          if (wouldCreateCycle(parent, userId, referrerId)) {
            throw new ReferralError('Referral would create a cycle', 'referral.cycle');
          }
          const referrerDepth = chainDepth(parent, referrerId);
          if (referrerDepth + 1 > this.maxDepth) {
            throw new ReferralError(
              `Referral depth exceeds max ${this.maxDepth} (referrer chain is already ${referrerDepth})`,
              'referral.depth',
            );
          }

          const rows = await tx<Array<{ user_id: string; referrer_id: string; attributed_at: Date }>>`
            INSERT INTO referral_edges (user_id, referrer_id, attributed_at)
            VALUES (${userId}, ${referrerId}, now())
            RETURNING user_id, referrer_id, attributed_at
          `;

          const after = await this.loadParentMapFrom(tx);
          if (chainHasCycle(after, userId)) {
            throw new ReferralError('Referral would create a cycle', 'referral.cycle');
          }

          return {
            userId: rows[0]!.user_id,
            referrerId: rows[0]!.referrer_id,
            attributedAt: rows[0]!.attributed_at,
          };
        },
        {
          isolation: 'read committed',
          maxAttempts: 10,
        },
      );
    } catch (err) {
      if (err instanceof ReferralError) throw err;
      const code = (err as { code?: string } | null)?.code;
      if (code === '23505') {
        throw new ReferralError('Referral already set for this user', 'referral.already_set');
      }
      throw err;
    }
    await this.attached?.(edge);
    return edge;
  }

  async parentOf(userId: string): Promise<string | null> {
    const rows = await this.sql<Array<{ referrer_id: string }>>`
      SELECT referrer_id FROM referral_edges WHERE user_id = ${userId}
    `;
    return rows[0]?.referrer_id ?? null;
  }

  async edgeOf(userId: string): Promise<ReferralEdge | null> {
    const rows = await this.sql<Array<{ user_id: string; referrer_id: string; attributed_at: Date }>>`
      SELECT user_id, referrer_id, attributed_at FROM referral_edges WHERE user_id = ${userId}
    `;
    if (!rows[0]) return null;
    return {
      userId: rows[0].user_id,
      referrerId: rows[0].referrer_id,
      attributedAt: rows[0].attributed_at,
    };
  }

  async accountAge(userId: string): Promise<{ createdAt: Date; reopenedAt: Date | null; now: Date } | null> {
    const opens = await attachWindowStart(this.sql, userId);
    return opens ? { createdAt: opens.createdAt, reopenedAt: opens.reopenedAt, now: opens.now } : null;
  }

  async ancestorsOf(userId: string): Promise<string[]> {
    const parent = await this.loadParentMap();
    return ancestors(parent, userId, this.maxDepth);
  }
}
