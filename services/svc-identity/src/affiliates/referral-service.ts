import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import {
  DEFAULT_MAX_REFERRAL_DEPTH,
  ReferralError,
  chainDepth,
  chainHasCycle,
  wouldCreateCycle,
  type ReferralEdge,
} from './referral-tree.js';

export const REFERRAL_GRAPH_LOCK_CLASS = 87201401;
export const REFERRAL_GRAPH_LOCK_OBJ = 1;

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

  private async userExists(sql: Queryable, userId: string): Promise<boolean> {
    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM users WHERE id = ${userId} LIMIT 1
    `;
    return rows.length > 0;
  }

  async attribute(input: { userId: string; referrerId: string }): Promise<ReferralEdge> {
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
}
