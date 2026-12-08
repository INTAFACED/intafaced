/**
 * TRADING RESTRICTION READ (J-support-public-20 #7): whether identity refuses a new order for one person now, by the
 * record `IDENTITY_TRADING_RESTRICTION`. It answers the same facts identity's operation decision refuses
 * `trade.account_restricted` on (`operation-identity-decisions.ts`): the account's trading restriction
 * (`trading_restrictions.restricted`, which a support agent's account freeze and the founder controls set) or a staff
 * close with a grace date, which ends trading first. Separately, `selfFrozen` reports an open self-freeze
 * (`account_self_freezes.state = 'frozen'`), so callers refuse `trade.account_frozen_self` instead of telling the
 * customer to contact support. With it, whether the current email is proved, exactly as `/internal/email-proof` answers
 * it (`isEmailConfirmed`), so one read makes the door's per-order checks. svc-trade's user-venue door reads it per
 * order, since it relays the person's own signed venue order and asks no operation decision; it keeps no copy.
 *
 * Only svc-trade may call it: unsigned is 401, any other service 403, a malformed or unknown person 404 (which the caller
 * refuses on, never reads as unrestricted), a failed read 503.
 */
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Sql } from 'postgres';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';
import { isEmailConfirmed } from './email-confirmation.js';

type TradingRestriction = z.output<typeof IDENTITY_TRADING_RESTRICTION.output>;

const UUID_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export interface RankDiscountLookup {
  feeDiscountBpsForXp(xp: string | bigint | null | undefined): number;
}

export async function readTradingRestriction(sql: Sql, userId: string, rank?: RankDiscountLookup): Promise<TradingRestriction | null> {
  if (!UUID_RE.test(userId)) return null;
  const id = userId.toLowerCase();
  if (rank) {
    const rows = await sql<
      Array<{ id: string; restricted: boolean; self_frozen: boolean; email_verified_at: Date | null; rank_xp: string | null }>
    >`
      SELECT u.id,
             (COALESCE(u.close_grace_until <= now(), false) OR COALESCE(t.restricted, false)) AS restricted,
             EXISTS (SELECT 1 FROM account_self_freezes f WHERE f.user_id = u.id AND f.state = 'frozen') AS self_frozen,
             u.email_verified_at,
             r.xp::text AS rank_xp
        FROM users u
        LEFT JOIN trading_restrictions t ON t.user_id = u.id
        LEFT JOIN rank_state r ON r.user_id = u.id
       WHERE u.id = ${id} LIMIT 1`;
    const row = rows[0];
    if (!row) return null;
    return {
      userId: row.id,
      restricted: row.restricted,
      selfFrozen: row.self_frozen,
      emailProof: isEmailConfirmed(row) ? 'accepted' : 'missing',
      rankFeeDiscountBps: rank.feeDiscountBpsForXp(row.rank_xp),
    };
  }
  const rows = await sql<Array<{ id: string; restricted: boolean; self_frozen: boolean; email_verified_at: Date | null }>>`
    SELECT u.id,
           (COALESCE(u.close_grace_until <= now(), false) OR COALESCE(t.restricted, false)) AS restricted,
           EXISTS (SELECT 1 FROM account_self_freezes f WHERE f.user_id = u.id AND f.state = 'frozen') AS self_frozen,
           u.email_verified_at
      FROM users u LEFT JOIN trading_restrictions t ON t.user_id = u.id
     WHERE u.id = ${id} LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    userId: row.id,
    restricted: row.restricted,
    selfFrozen: row.self_frozen,
    emailProof: isEmailConfirmed(row) ? 'accepted' : 'missing',
  };
}

export function registerTradingRestrictionRoute(
  app: FastifyInstance,
  deps: {
    readonly sql: Sql;
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly s2s?: IdentityS2s;
    readonly rank?: RankDiscountLookup;
  },
): void {
  const callers: readonly string[] = IDENTITY_TRADING_RESTRICTION.access.callers;
  app.get<{ Params: { userId: string } }>(IDENTITY_TRADING_RESTRICTION.path, async (req, reply) => {
    const { service } = serviceOfRequest(req, deps.internalSecret, deps.bodyBind, deps.s2s);
    if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    if (!callers.includes(service))
      return reply.code(403).send({ error: 'the trading restriction is read by svc-trade only', code: 'identity.forbidden' });
    let state: TradingRestriction | null;
    try {
      state = await readTradingRestriction(deps.sql, req.params.userId, deps.rank);
    } catch {
      return reply.code(503).send({ error: 'trading restriction unavailable', code: 'identity.trading_restriction_unavailable' });
    }
    if (!state) return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    return state;
  });
}
