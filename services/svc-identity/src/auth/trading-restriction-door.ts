import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Sql } from 'postgres';
import type { KycTier } from '@intafaced/config';
import type { KycCapabilitiesOutput, KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { evaluateKycCapabilityState, type KycCapabilityMap } from '../kyc/capabilities.js';
import { effectiveKycTier } from '../kyc/open-level.js';
import { TRADING_CAPABILITIES, TRADING_CHECKS_REVIEWER } from '../kyc/trading-checks.js';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';
import { isEmailConfirmed } from './email-confirmation.js';

type TradingRestriction = z.output<typeof IDENTITY_TRADING_RESTRICTION.output>;

const UUID_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export interface RankDiscountLookup {
  feeDiscountBpsForXp(xp: string | bigint | null | undefined): number;
}

export type KycCapabilitiesReader = (userId: string) => Promise<KycCapabilitiesOutput>;

export interface TradingRestrictionKycPolicy {
  readonly capabilities: KycCapabilityMap;
  readonly openLevel?: 'full' | null | (() => 'full' | null) | undefined;
}

export interface TradingRestrictionReadOptions {
  readonly rank?: RankDiscountLookup | undefined;
  readonly kyc?: TradingRestrictionKycPolicy | undefined;
  readonly listKycCapabilities?: KycCapabilitiesReader | undefined;
}

type RestrictionWithKycRow = {
  id: string;
  restricted: boolean;
  self_frozen: boolean;
  email_verified_at: Date | null;
  rank_xp: string | null;
  recorded_tier: KycTier;
  trading_cleared: boolean;
  screening_held: boolean;
  trade_crypto_state: KycCapabilityState | null;
};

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

async function readTradingRestrictionWithKyc(
  sql: Sql,
  id: string,
  options: { readonly kyc: TradingRestrictionKycPolicy; readonly rank?: RankDiscountLookup | undefined },
): Promise<TradingRestriction | null> {
  const { kyc, rank } = options;
  const openLevel = typeof kyc.openLevel === 'function' ? kyc.openLevel() : (kyc.openLevel ?? null);
  const rows =
    openLevel !== null
      ? await sql<RestrictionWithKycRow[]>`
          SELECT u.id,
                 (u.close_grace_until IS NOT NULL OR COALESCE(t.restricted, false)) AS restricted,
                 EXISTS (SELECT 1 FROM account_self_freezes f WHERE f.user_id = u.id AND f.state = 'frozen') AS self_frozen,
                 u.email_verified_at,
                 r.xp::text AS rank_xp,
                 kr.recorded_tier,
                 kr.trading_cleared,
                 EXISTS (SELECT 1 FROM trading_checks tc WHERE tc.user_id = u.id AND tc.outcome = 'held') AS screening_held,
                 kc.state AS trade_crypto_state
            FROM users u
            LEFT JOIN trading_restrictions t ON t.user_id = u.id
            LEFT JOIN rank_state r ON r.user_id = u.id
            LEFT JOIN LATERAL (
              SELECT CASE MAX(
                       CASE
                         WHEN k.reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER} THEN
                           CASE k.tier
                             WHEN 'institutional' THEN 3
                             WHEN 'full' THEN 2
                             WHEN 'basic' THEN 1
                             ELSE 0
                           END
                         ELSE 0
                       END
                     )
                       WHEN 3 THEN 'institutional'
                       WHEN 2 THEN 'full'
                       WHEN 1 THEN 'basic'
                       ELSE 'none'
                     END AS recorded_tier,
                     COALESCE(BOOL_OR(k.reviewed_by = ${TRADING_CHECKS_REVIEWER}), false) AS trading_cleared
                FROM kyc_records k
               WHERE k.user_id = u.id
                 AND k.status = 'approved'
                 AND (k.expires_at IS NULL OR k.expires_at > now())
            ) kr ON true
            LEFT JOIN kyc_capabilities kc ON kc.user_id = u.id AND kc.capability = 'trade_crypto'
           WHERE u.id = ${id}
           LIMIT 1`
      : await sql<RestrictionWithKycRow[]>`
          SELECT u.id,
                 (u.close_grace_until IS NOT NULL OR COALESCE(t.restricted, false)) AS restricted,
                 EXISTS (SELECT 1 FROM account_self_freezes f WHERE f.user_id = u.id AND f.state = 'frozen') AS self_frozen,
                 u.email_verified_at,
                 r.xp::text AS rank_xp,
                 kr.recorded_tier,
                 kr.trading_cleared,
                 false AS screening_held,
                 kc.state AS trade_crypto_state
            FROM users u
            LEFT JOIN trading_restrictions t ON t.user_id = u.id
            LEFT JOIN rank_state r ON r.user_id = u.id
            LEFT JOIN LATERAL (
              SELECT CASE MAX(
                       CASE
                         WHEN k.reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER} THEN
                           CASE k.tier
                             WHEN 'institutional' THEN 3
                             WHEN 'full' THEN 2
                             WHEN 'basic' THEN 1
                             ELSE 0
                           END
                         ELSE 0
                       END
                     )
                       WHEN 3 THEN 'institutional'
                       WHEN 2 THEN 'full'
                       WHEN 1 THEN 'basic'
                       ELSE 'none'
                     END AS recorded_tier,
                     COALESCE(BOOL_OR(k.reviewed_by = ${TRADING_CHECKS_REVIEWER}), false) AS trading_cleared
                FROM kyc_records k
               WHERE k.user_id = u.id
                 AND k.status = 'approved'
                 AND (k.expires_at IS NULL OR k.expires_at > now())
            ) kr ON true
            LEFT JOIN kyc_capabilities kc ON kc.user_id = u.id AND kc.capability = 'trade_crypto'
           WHERE u.id = ${id}
           LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  const heldTier = effectiveKycTier({
    recorded: row.recorded_tier ?? 'none',
    openLevel,
    screeningHeld: Boolean(row.screening_held),
  });
  const tradeCrypto = evaluateKycCapabilityState(kyc.capabilities, 'trade_crypto', {
    heldTier,
    alsoHeld: row.trading_cleared ? TRADING_CAPABILITIES : [],
    rowState: row.trade_crypto_state,
  });
  return {
    userId: row.id,
    restricted: row.restricted,
    selfFrozen: row.self_frozen,
    emailProof: isEmailConfirmed(row) ? 'accepted' : 'missing',
    ...(rank ? { rankFeeDiscountBps: rank.feeDiscountBpsForXp(row.rank_xp) } : {}),
    tradeCrypto,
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
  if (options?.listKycCapabilities) {
    const [state, caps] = await Promise.all([
      readTradingRestrictionBase(sql, id, options.rank),
      readKycCapabilitiesIfWired(options.listKycCapabilities, id),
    ]);
    if (!state || caps === null) return null;
    if (caps === undefined) return state;
    const tradeCrypto = caps.capabilities.find((entry) => entry.capability === 'trade_crypto')?.state;
    return tradeCrypto === undefined ? state : { ...state, tradeCrypto };
  }
  if (options?.kyc) {
    return readTradingRestrictionWithKyc(sql, id, { kyc: options.kyc, rank: options.rank });
  }
  return readTradingRestrictionBase(sql, id, options?.rank);
}

export function registerTradingRestrictionRoute(
  app: FastifyInstance,
  deps: {
    readonly sql: Sql;
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly s2s?: IdentityS2s;
    readonly rank?: RankDiscountLookup;
    readonly kyc?: TradingRestrictionKycPolicy;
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
        kyc: deps.kyc,
        listKycCapabilities: deps.listKycCapabilities,
      });
    } catch {
      return reply.code(503).send({ error: 'trading restriction unavailable', code: 'identity.trading_restriction_unavailable' });
    }
    if (!state) return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    return state;
  });
}
