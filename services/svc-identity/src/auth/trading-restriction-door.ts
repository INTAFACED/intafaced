import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Sql } from 'postgres';
import type { KycCapabilitiesOutput } from '@intafaced/contracts/identity-kyc-capabilities';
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

export type KycCapabilitiesReader = (userId: string) => Promise<KycCapabilitiesOutput>;

export interface TradingRestrictionReadOptions {
  readonly rank?: RankDiscountLookup | undefined;
  readonly listKycCapabilities?: KycCapabilitiesReader | undefined;
}

function isAccountNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'auth.not_found';
}

async function readTradingRestrictionBase(sql: Sql, id: string, rank?: RankDiscountLookup): Promise<TradingRestriction | null> {
  if (rank) {
    const rows = await sql<
      Array<{ id: string; restricted: boolean; self_frozen: boolean; email_verified_at: Date | null; rank_xp: string | null }>
    >`
      SELECT u.id,
             (u.close_grace_until IS NOT NULL OR COALESCE(t.restricted, false)) AS restricted,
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
           (u.close_grace_until IS NOT NULL OR COALESCE(t.restricted, false)) AS restricted,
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

async function readKycCapabilitiesIfWired(
  listKycCapabilities: KycCapabilitiesReader | undefined,
  id: string,
): Promise<KycCapabilitiesOutput | null | undefined> {
  if (!listKycCapabilities) return undefined;
  try {
    return await listKycCapabilities(id);
  } catch (err) {
    if (isAccountNotFound(err)) return null;
    throw err;
  }
}

export async function readTradingRestriction(
  sql: Sql,
  userId: string,
  options?: TradingRestrictionReadOptions,
): Promise<TradingRestriction | null> {
  if (!UUID_RE.test(userId)) return null;
  const id = userId.toLowerCase();
  const [state, caps] = await Promise.all([
    readTradingRestrictionBase(sql, id, options?.rank),
    readKycCapabilitiesIfWired(options?.listKycCapabilities, id),
  ]);
  if (!state || caps === null) return null;
  if (caps === undefined) return state;
  const tradeCrypto = caps.capabilities.find((entry) => entry.capability === 'trade_crypto')?.state;
  return tradeCrypto === undefined ? state : { ...state, tradeCrypto };
}

export function registerTradingRestrictionRoute(
  app: FastifyInstance,
  deps: {
    readonly sql: Sql;
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly s2s?: IdentityS2s;
    readonly rank?: RankDiscountLookup;
    readonly listKycCapabilities?: KycCapabilitiesReader;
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
      state = await readTradingRestriction(deps.sql, req.params.userId, {
        rank: deps.rank,
        listKycCapabilities: deps.listKycCapabilities,
      });
    } catch {
      return reply.code(503).send({ error: 'trading restriction unavailable', code: 'identity.trading_restriction_unavailable' });
    }
    if (!state) return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    return state;
  });
}
