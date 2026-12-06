import { initTRPC, TRPCError, type AnyProcedure, type AnyRouter } from '@trpc/server';
import type { Principal, Scope } from '@intafaced/auth';
import { requireScope, requireTier, tradeTier, AuthError, hasScope, FOUNDER_SESSION_SCOPE_ALLOWLIST } from '@intafaced/auth';
import type { AccessDecision, KycTier, ModuleId, Plane } from '@intafaced/config';
import { checkAccess } from '@intafaced/config';
import { P2P_DELIST_REASONS, type P2pDelistReason } from './p2p-delist.js';
import { P2P_FIELD_KEY, P2P_RULE_CLASS } from './p2p-rule-class.js';
import { isPreviewRefusal, type PreviewRefusal } from './preview-refusal.js';
import { requireServiceCaller } from './service-auth.js';

/**
 * The tRPC foundation every internal router builds on.
 *
 * §2: cross-service calls go through packages/contracts. A service exports its
 * router type from here; callers import the TYPE only and get end-to-end
 * inference without importing the implementation — or, critically, its tables.
 */

/**
 * A refusal that came from the JURISDICTION_MATRIX rather than from the token.
 *
 * It exists to carry `AccessDecision.code` — `denied.kyc_required`,
 * `denied.region_blocked`, `denied.region_unknown`, `denied.screening_unconfigured`,
 * `denied.module_blocked`, `denied.plane_unsupported` — out to the caller. Before it, a matrix refusal
 * was thrown as a bare TRPCError with prose and no `cause`, so `intafacedCode`
 * came back undefined and the only machine-readable fact about the densest
 * gate in the OS was "403". A user short of KYC and a user in a blocked region
 * were the same event to every client, dashboard and metric.
 *
 * `requiredTier` is the actionable half: it is what lets a screen say "verify
 * to tier full" rather than "refused".
 */
export class JurisdictionError extends Error {
  readonly code: AccessDecision['code'];
  readonly requiredTier: KycTier | undefined;

  constructor(readonly decision: AccessDecision) {
    super(decision.reason);
    this.name = 'JurisdictionError';
    this.code = decision.code;
    this.requiredTier = decision.requiredTier;
  }
}

export interface Context {
  /** Null for anonymous calls. */
  principal: Principal | null;
  /**
   * The calling SERVICE, when one authenticated itself (§2).
   *
   * Orthogonal to `principal`: a service call carries no user. `ledger.post` is
   * the case that matters — it moves value on behalf of a module's own
   * decision, which is why there is no `ledger:write` scope for a user to hold.
   * Null when the caller did not present service credentials.
   */
  service: string | null;
  /**
   * How `service` was authenticated, when the verifier can tell.
   *
   * `dedicated` means the HMAC matched that service's own secret, so the name
   * is a verified key id. `shared` means only the fleet-wide internal secret
   * matched, so the header name is a claim. Omit when the context was not
   * produced by a verifier that distinguishes them. svc-ledger post treats
   * anything other than `dedicated` as a claim.
   */
  serviceAuth?: 'dedicated' | 'shared' | 'keypair';
  /** Resolved at the edge from IP / account region. Drives the matrix. */
  region: string;
  /**
   * The exact principal header, signature and region the edge signed for this request. Set only
   * when `principal` was verified. Services pass it on unchanged (`forwardedPrincipalHeaders`);
   * they cannot produce or alter one.
   */
  forwardedPrincipal?: { readonly raw: string; readonly signature: string; readonly region: string };
  /** W3C traceparent so a call keeps its trace across services (§9). */
  traceparent?: string;
  requestId: string;
  /**
   * Optional recheck of an owner's `pay:read` / `pay:write` / `pay:onboard`
   * against the live merchant. Installed only by svc-pay production context.
   * Callers who own no merchant (team members) are not refused here.
   */
  ownerPayGrant?: OwnerPayGrantRecheck;
  /**
   * The live read of whether the signed-in person is an operator now, installed by a service that mounts
   * `operatorProcedure`. Absent, every operator procedure refuses.
   */
  operatorAuthority?: OperatorAuthority;
}

/** `operator`: the person's operator entitlement is enabled now. `unavailable`: the read could not be made. */
export type OperatorAuthority = (ctx: Context & { principal: Principal }) => Promise<'operator' | 'not_operator' | 'unavailable'>;

/**
 * Who may call a procedure, named by the builder it is made with. `procedureCallers` lists it for every procedure of a
 * router, so a test can refuse a procedure that names nobody (`protectedProcedure`, which checks only that some
 * principal is present).
 */
export type CallerRule = 'public' | 'scope' | 'person' | 'operator' | 'service' | 'jurisdiction' | 'scope-or-service';

export type ScopeOrServiceCaller =
  { readonly kind: 'service'; readonly service: string } | { readonly kind: 'principal'; readonly principal: Principal };

export interface ProcedureMeta {
  caller?: CallerRule;
}

/**
 * Owner scopes a later merchant change can withdraw: the two acquiring scopes an API key can carry, and
 * `pay:onboard`, which a session keeps until it expires after its business is suspended or closed.
 */
export type OwnerPayScope = 'pay:read' | 'pay:write' | 'pay:onboard';

export interface OwnerPayGrantRecheck {
  assertStillGranted(principal: Principal, scope: OwnerPayScope): Promise<void>;
}

function causeCode(cause: unknown): string | undefined {
  if (cause instanceof AuthError || cause instanceof JurisdictionError) return cause.code;
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string') {
    return cause.code;
  }
  return undefined;
}

/** The refusals that carry the seconds to wait. No other error changes shape. */
const RETRY_AFTER_CODES = new Set([
  'auth.too_many_attempts',
  'auth.email_confirm_rate_limited',
  'kyc.attempts_exhausted',
  'identity.self_freeze_lift_too_soon',
  'identity.resend_too_soon',
  'auth.email_confirm_resend_too_soon',
  'auth.email_confirm_code_locked',
  'identity.phone_code_too_soon',
]);

/**
 * `retryAfterSeconds` of a refusal in `RETRY_AFTER_CODES` (`auth.too_many_attempts`, `auth.email_confirm_rate_limited`,
 * `kyc.attempts_exhausted`, `identity.self_freeze_lift_too_soon`, `identity.resend_too_soon` from both the sign-up and
 * the code sign-in resend, `auth.email_confirm_resend_too_soon` and `auth.email_confirm_code_locked` from the Account
 * email confirmation, and `identity.phone_code_too_soon` from linking a phone in Security), so a client can show "try again in N minutes" or "in N s".
 */
export function retryAfterSecondsOf(cause: unknown): number | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || typeof cause.code !== 'string' || !RETRY_AFTER_CODES.has(cause.code)) {
    return undefined;
  }
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('retryAfterSeconds' in details)) return undefined;
  const seconds = details.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

/**
 * `accountState` of an `auth.account_frozen` refusal: `frozen` (staff can lift it) or `closed` (final). svc-identity
 * sets it on sign-in only after the password verified. Any other value, or any other code, is dropped.
 */
export function accountStateOf(cause: unknown): 'frozen' | 'closed' | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'auth.account_frozen') return undefined;
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('accountState' in details)) return undefined;
  const state = details.accountState;
  return state === 'frozen' || state === 'closed' ? state : undefined;
}

/**
 * The waiting sign-in of an `auth.device_authorisation_required` refusal (I-signin-sessions-07): its flow id, the secret
 * only the browser that signed in holds, when it expires, and whether a code was mailed. It goes only to the requester
 * who just passed every factor, so it names nothing they did not already prove. When that sign-in's second step spent a
 * recovery code, `recoveryCodesLeft` says how many the account has left (I-signin-sessions-12).
 */
export function deviceAuthorisationOf(
  cause: unknown,
): { flowId: string; secret: string; expiresAt: string; mailed: boolean; recoveryCodesLeft?: number } | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'auth.device_authorisation_required') return undefined;
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('deviceAuthorisation' in details)) return undefined;
  const d = details.deviceAuthorisation as Record<string, unknown> | null;
  if (
    !d ||
    typeof d.flowId !== 'string' ||
    typeof d.secret !== 'string' ||
    typeof d.expiresAt !== 'string' ||
    typeof d.mailed !== 'boolean'
  ) {
    return undefined;
  }
  const left = d.recoveryCodesLeft;
  const recovery = typeof left === 'number' && Number.isSafeInteger(left) && left >= 0 ? { recoveryCodesLeft: left } : {};
  return { flowId: d.flowId, secret: d.secret, expiresAt: d.expiresAt, mailed: d.mailed, ...recovery };
}

export type SecondStepPasskeyOptions = {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials: Array<{ id: string; type: 'public-key'; transports?: string[] }>;
  userVerification?: 'required' | 'preferred' | 'discouraged';
};

const B64URL = /^[A-Za-z0-9_-]{1,1400}$/;

/**
 * The second steps an `auth.mfa_required` sign-in may answer with (I-signin-sessions-10): `totp` when the account has an
 * authenticator, and `passkey`, the options for a single-use challenge bound to the account whose password just
 * verified, when it has a passkey for sign-in. Sent only after the password verified, so the credential ids go to
 * someone who already proved the first factor. Any other shape, or any other code, is dropped.
 */
export function secondStepOf(cause: unknown): { totp: boolean; passkey: SecondStepPasskeyOptions | null } | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'auth.mfa_required') return undefined;
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('secondStep' in details)) return undefined;
  const d = details.secondStep as Record<string, unknown> | null;
  if (!d || typeof d.totp !== 'boolean') return undefined;
  const raw = d.passkey as Record<string, unknown> | null | undefined;
  if (raw === null || raw === undefined) return { totp: d.totp, passkey: null };
  if (typeof raw.challenge !== 'string' || !B64URL.test(raw.challenge) || !Array.isArray(raw.allowCredentials)) return undefined;
  const allowCredentials: SecondStepPasskeyOptions['allowCredentials'] = [];
  for (const item of raw.allowCredentials as Array<Record<string, unknown>>) {
    if (!item || typeof item.id !== 'string' || !B64URL.test(item.id) || item.type !== 'public-key') return undefined;
    const transports = Array.isArray(item.transports) ? item.transports.filter((t): t is string => typeof t === 'string') : undefined;
    allowCredentials.push({ id: item.id, type: 'public-key', ...(transports ? { transports } : {}) });
  }
  if (allowCredentials.length === 0) return undefined;
  const uv = raw.userVerification;
  return {
    totp: d.totp,
    passkey: {
      challenge: raw.challenge,
      allowCredentials,
      ...(typeof raw.timeout === 'number' && Number.isFinite(raw.timeout) ? { timeout: raw.timeout } : {}),
      ...(typeof raw.rpId === 'string' ? { rpId: raw.rpId } : {}),
      ...(uv === 'required' || uv === 'preferred' || uv === 'discouraged' ? { userVerification: uv } : {}),
    },
  };
}

const BLOCKER_CODE = /^[a-z][a-z0-9_.]*$/;

const ALGO_MONEY_CODES = new Set(['trade.algo_insufficient_balance', 'trade.algo_balance_unreadable']);
const ALGO_MONEY_KEYS = ['asset', 'required', 'available', 'fee', 'feeAsset', 'sliceQty'] as const;
const ALGO_ASSET = /^[A-Z][A-Z0-9]{0,15}$/;
const ALGO_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;

/**
 * Amounts on an algo creation refusal. Decimal strings and asset codes only.
 * Any other key, or a value that is not that shape, is dropped so a sentence
 * cannot ride out on this field.
 */
/**
 * Only on `preview.engine_not_built`. The cause may arrive wrapped by tRPC,
 * so the five fields are picked and re-checked against the schema; anything
 * else on the cause is dropped.
 */
export function previewRefusalOf(cause: unknown): PreviewRefusal | undefined {
  if (!cause || typeof cause !== 'object') return undefined;
  const c = cause as Record<string, unknown>;
  const picked = { kind: c.kind, code: c.code, engine: c.engine, action: c.action, label: c.label };
  return isPreviewRefusal(picked) ? picked : undefined;
}

export function algoRefusalDetails(cause: unknown): Record<string, string> | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || !('data' in cause)) return undefined;
  const code = (cause as { code?: unknown }).code;
  if (typeof code !== 'string' || !ALGO_MONEY_CODES.has(code)) return undefined;
  const raw = (cause as { data?: unknown }).data;
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const key of ALGO_MONEY_KEYS) {
    if (!(key in raw)) continue;
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== 'string') return undefined;
    const ok = key === 'asset' || key === 'feeAsset' ? ALGO_ASSET.test(value) : ALGO_DECIMAL.test(value);
    if (!ok) return undefined;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const ALLOWANCE_KEYS = ['perTx', 'rolling24h'] as const;

/**
 * Remaining withdrawal allowance on a `pay.guard_withdrawal_limit_exceeded`
 * refusal (D-148), so a customer can be told what they may still send. Decimal
 * strings only; any other key is dropped and a malformed value drops the lot,
 * so a sentence cannot ride out on this field.
 */
export function withdrawalAllowanceOf(cause: unknown): { perTx: string; rolling24h: string } | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'pay.guard_withdrawal_limit_exceeded') return undefined;
  const raw = 'remaining' in cause ? cause.remaining : undefined;
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const key of ALLOWANCE_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== 'string' || !ALGO_DECIMAL.test(value)) return undefined;
    out[key] = value;
  }
  return out as { perTx: string; rolling24h: string };
}

/**
 * The protocol blocker on `token.delegation_unavailable` only.
 * Any other string is dropped, so a sentence cannot ride out on this field.
 */
export function delegationBlockerOf(cause: unknown): 'no_chain_service' | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'token.delegation_unavailable') return undefined;
  if (!('blocker' in cause) || cause.blocker !== 'no_chain_service') return undefined;
  return 'no_chain_service';
}

/** Codes copied onto a tRPC error. Sentences and extra keys are dropped. */
export function errorBlockersOf(cause: unknown): { code: string }[] | undefined {
  if (!cause || typeof cause !== 'object' || !('blockers' in cause)) return undefined;
  const raw = (cause as { blockers?: unknown }).blockers;
  if (!Array.isArray(raw)) return undefined;
  const blockers: { code: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || !('code' in item)) return undefined;
    const code = (item as { code?: unknown }).code;
    if (typeof code !== 'string' || !BLOCKER_CODE.test(code)) return undefined;
    blockers.push({ code });
  }
  return blockers.length > 0 ? blockers : undefined;
}

/** The current profile row on `identity.profile_version_conflict` only. */
export function conflictProfile(
  cause: unknown,
): { displayName: string | null; locale: string; region: string | null; version: number } | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'identity.profile_version_conflict') return undefined;
  if (!('profile' in cause) || !cause.profile || typeof cause.profile !== 'object') return undefined;
  const row = cause.profile as Record<string, unknown>;
  const { displayName, locale, region, version } = row;
  if (!(displayName === null || typeof displayName === 'string')) return undefined;
  if (typeof locale !== 'string') return undefined;
  if (!(region === null || typeof region === 'string')) return undefined;
  if (typeof version !== 'number' || !Number.isInteger(version)) return undefined;
  return { displayName, locale, region, version };
}

const SPEND_DECIMAL = /^-?\d{1,40}(\.\d{1,18})?$/;
const SPEND_ASSET = /^[A-Z0-9._-]{1,16}$/;

/**
 * Figures on `bank.insufficient_funds` (RC-wallet-09): the caller's own
 * available, held and in-Earn amounts for the refused asset. Decimal strings
 * only; `inEarn` may be null (earn read failed, unknown rather than zero). Any
 * malformed field drops the lot, so a sentence cannot ride out on this field.
 */
export function spendFiguresOf(cause: unknown): { assetId: string; available: string; onHold: string; inEarn: string | null } | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'bank.insufficient_funds') return undefined;
  const raw = (cause as { data?: unknown }).data;
  if (!raw || typeof raw !== 'object') return undefined;
  const { assetId, available, onHold, inEarn } = raw as Record<string, unknown>;
  if (typeof assetId !== 'string' || !SPEND_ASSET.test(assetId)) return undefined;
  if (typeof available !== 'string' || !SPEND_DECIMAL.test(available)) return undefined;
  if (typeof onHold !== 'string' || !SPEND_DECIMAL.test(onHold)) return undefined;
  if (!(inEarn === null || (typeof inEarn === 'string' && SPEND_DECIMAL.test(inEarn)))) return undefined;
  return { assetId, available, onHold, inEarn };
}

/** P2P refusals about one field of a payment destination: the answer names the field's key (never its value). */
const P2P_FIELD_CODES = ['p2p.account_format_invalid', 'p2p.instrument_field_missing', 'p2p.instrument_field_invalid'] as const;
const P2P_LIMIT_CODES = new Set<string>([
  'p2p.active_order_cap',
  'p2p.pair_limit_exceeded',
  'p2p.verification_order_min',
  'p2p.verification_order_max',
  'p2p.verification_daily_limit',
  'p2p.verification_lifetime_limit',
  'p2p.method_delisted',
  'p2p.buying_restricted',
  'p2p.insufficient_balance',
  'p2p.remind_too_early',
  'p2p.remind_rate_limited',
  'p2p.content_rule_violation',
  // P-ads-merchant-06: closing an ad that still has open orders (how many, and which), and the daily edit cap.
  'p2p.offer_has_open_trades',
  'p2p.edit_quota_reached',
  // P-ads-merchant-08: the ad's maker is away; `until` is when their hours open again (null when offline with no schedule).
  'p2p.maker_offline',
  'p2p.posting_threshold_not_met',
  'p2p.config_unset',
  'p2p.methods_over_cap',
  'p2p.requirement_not_met',
  ...P2P_FIELD_CODES,
]);
/** The codes whose refusal names one check with the caller's value and the target (`check`, `current`, `required`). */
const P2P_CHECK_CODES = new Set<string>(['p2p.posting_threshold_not_met', 'p2p.requirement_not_met']);
const P2P_CHECK_ID = /^[a-z][a-z_]{0,39}$/;
const P2P_CHECK_VALUE = /^[A-Za-z0-9.]{1,40}$/;
const DELIST_REASONS: ReadonlySet<string> = new Set(P2P_DELIST_REASONS);
const P2P_LIMIT_DECIMALS = ['cap', 'min', 'max', 'remaining', 'windowHours', 'available', 'shortBy', 'openTrades'] as const;
const P2P_LIMIT_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const P2P_LIMIT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface P2pLimitDetails {
  /** When the refusal stops applying, as an ISO instant; `null` when it has no end time. */
  until: string | null;
  cap?: string;
  min?: string;
  max?: string;
  remaining?: string;
  /** On `p2p.buying_restricted`: the hours the cancelled orders (`cap` of them) are counted over. */
  windowHours?: string;
  /** On `p2p.insufficient_balance`: the seller's free balance of the order's coin, and how much more the order needs. */
  available?: string;
  shortBy?: string;
  currency?: string;
  openTradeIds?: string[];
  /** On `p2p.offer_has_open_trades` only: how many orders on the ad are open (`openTradeIds` lists the first 50). */
  openTrades?: string;
  /** On `p2p.method_delisted` only: why the method was retired. */
  reason?: P2pDelistReason;
  /** On `p2p.content_rule_violation` only: the content rule class an ad's terms broke, never the phrase. */
  ruleClass?: string;
  /** On a payment destination's field refusal (format, missing, invalid) only: the method field's key, never its value. */
  field?: string;
  /**
   * On `p2p.posting_threshold_not_met` and `p2p.requirement_not_met` only: the unmet check's id, the caller's value
   * (absent when it cannot be read) and the target, as the checklist shows them.
   */
  check?: string;
  current?: string;
  required?: string;
}

/**
 * The figures behind a P2P take limit (P-trade-orders-03, -05, P-disputes-security-15): when it ends, the published
 * bounds, what is left, and the caller's own open orders on the order cap. Decimal strings, an ISO instant, a
 * currency code and trade ids only; any malformed field drops the lot, so a sentence cannot ride out on it.
 */
export function p2pLimitOf(cause: unknown): P2pLimitDetails | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || typeof cause.code !== 'string') return undefined;
  if (!P2P_LIMIT_CODES.has(cause.code) || !('limit' in cause)) return undefined;
  const raw = cause.limit;
  if (!raw || typeof raw !== 'object') return undefined;
  const row = raw as Record<string, unknown>;
  const until = row.until;
  if (!(until === null || (typeof until === 'string' && P2P_LIMIT_INSTANT.test(until)))) return undefined;
  const out: P2pLimitDetails = { until };
  for (const key of P2P_LIMIT_DECIMALS) {
    const value = row[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !ALGO_DECIMAL.test(value)) return undefined;
    out[key] = value;
  }
  if (row.currency !== undefined) {
    if (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency)) return undefined;
    out.currency = row.currency;
  }
  if (row.reason !== undefined) {
    if (cause.code !== 'p2p.method_delisted' || typeof row.reason !== 'string' || !DELIST_REASONS.has(row.reason)) return undefined;
    out.reason = row.reason as P2pDelistReason;
  }
  if (row.ruleClass !== undefined) {
    if (cause.code !== 'p2p.content_rule_violation' || typeof row.ruleClass !== 'string' || !P2P_RULE_CLASS.test(row.ruleClass)) {
      return undefined;
    }
    out.ruleClass = row.ruleClass;
  }
  if (row.field !== undefined) {
    if (!(P2P_FIELD_CODES as readonly string[]).includes(cause.code) || typeof row.field !== 'string' || !P2P_FIELD_KEY.test(row.field)) {
      return undefined;
    }
    out.field = row.field;
  }
  for (const key of ['check', 'current', 'required'] as const) {
    const value = row[key];
    if (value === undefined) continue;
    const shape = key === 'check' ? P2P_CHECK_ID : P2P_CHECK_VALUE;
    if (!P2P_CHECK_CODES.has(cause.code) || typeof value !== 'string' || !shape.test(value)) return undefined;
    out[key] = value;
  }
  if (row.openTradeIds !== undefined) {
    const ids = row.openTradeIds;
    if (!Array.isArray(ids) || ids.length > 50) return undefined;
    if (!ids.every((id): id is string => typeof id === 'string' && P2P_LIMIT_UUID.test(id))) return undefined;
    out.openTradeIds = [...ids];
  }
  return out;
}

const t = initTRPC
  .context<Context>()
  .meta<ProcedureMeta>()
  .create({
    errorFormatter({ shape, error, ctx }) {
      const cause = error.cause;
      const code = causeCode(cause);
      const requestId = ctx && typeof ctx.requestId === 'string' && ctx.requestId.length > 0 ? ctx.requestId : undefined;
      const blockers = errorBlockersOf(cause);
      const delegationBlocker = delegationBlockerOf(cause);
      const algo = algoRefusalDetails(cause);
      const allowance = withdrawalAllowanceOf(cause);
      const preview = previewRefusalOf(cause);
      const spend = spendFiguresOf(cause);
      const accountState = accountStateOf(cause);
      const deviceAuthorisation = deviceAuthorisationOf(cause);
      const secondStep = secondStepOf(cause);
      const p2pLimit = p2pLimitOf(cause);
      // tRPC adds the server's stack (with file paths) whenever NODE_ENV is not
      // 'production', which a test stack or the beta may run. An error reply
      // carries only its code and message; the trace stays in the server log.
      const { stack: _serverStack, ...publicData } = shape.data;
      return {
        ...shape,
        data: {
          ...publicData,
          ...(requestId ? { requestId } : {}),
          // Surface our own error codes so clients can branch on
          // 'ledger.insufficient_funds' rather than parsing prose.
          intafacedCode: cause instanceof AuthError || cause instanceof JurisdictionError ? cause.code : undefined,
          // Only ever set on 'denied.kyc_required'. A client that reads this can
          // name the step the user has to take; one that ignores it is no worse
          // off than before.
          requiredTier: cause instanceof JurisdictionError ? cause.requiredTier : undefined,
          // tRPC strips `cause` in production. Copy the named code so a public
          // door can assert `token.buyback_tokens_unmoved` instead of prose.
          // `blocker` is only `no_chain_service` on `token.delegation_unavailable`.
          ...(code ? { cause: delegationBlocker ? { code, blocker: delegationBlocker } : { code } } : {}),
          // Only on a stale profile.compare-and-set, so the client can show the row
          // that won. No other error grows a profile field.
          ...(conflictProfile(cause) ? { profile: conflictProfile(cause) } : {}),
          // Only on `auth.too_many_attempts`, `auth.email_confirm_rate_limited`, `kyc.attempts_exhausted` and
          // `identity.self_freeze_lift_too_soon`.
          ...(retryAfterSecondsOf(cause) !== undefined ? { retryAfterSeconds: retryAfterSecondsOf(cause) } : {}),
          // Only on sign-in's `auth.account_frozen`: `frozen` or `closed`.
          ...(accountState ? { accountState } : {}),
          // Only on `auth.device_authorisation_required`: the waiting new-device sign-in.
          ...(deviceAuthorisation ? { deviceAuthorisation } : {}),
          // Only on sign-in's `auth.mfa_required`: which second steps answer it, with a passkey challenge when one does.
          ...(secondStep ? { secondStep } : {}),
          ...(blockers ? { blockers } : {}),
          ...(algo ? { algo } : {}),
          // Only on `pay.guard_withdrawal_limit_exceeded`.
          ...(allowance ? { allowance } : {}),
          // Only on `preview.engine_not_built`: kind, code, engine, action, label.
          ...(preview ? { preview } : {}),
          // Only on `bank.insufficient_funds`.
          ...(spend ? { spend } : {}),
          // Only on the P2P take limits: active order cap, pair limit, verification-level limits.
          ...(p2pLimit ? { p2pLimit } : {}),
        },
      };
    },
  });

export const router = t.router;
export const middleware = t.middleware;
export const mergeRouters = t.mergeRouters;

/** Open to anyone. Use sparingly — most things need a principal. */
export const publicProcedure = t.procedure.meta({ caller: 'public' });

const authed = middleware(({ ctx, next }) => {
  if (!ctx.principal) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
  }
  return next({ ctx: { ...ctx, principal: ctx.principal } });
});

/**
 * Requires a verified principal, and nothing else: it names nobody, so `procedureCallers` reports it as `undefined`.
 * Pick `personProcedure`, `operatorProcedure` or `scopedProcedure` instead.
 */
export const protectedProcedure = t.procedure.use(authed);

export interface GuardOptions {
  /** Minimum verification tier. */
  tier?: KycTier;
  /** Gate on the JURISDICTION_MATRIX for this module (§9). */
  module?: ModuleId;
  /** Which plane the call runs on. Drives the §22 sovereignty branch. */
  plane?: Plane;
  /**
   * The jurisdiction check reads the trading checks' clear (`trd`) as `basic`, as the venue door's own routes do
   * (`tradeTier`): only for a call on the person's own venue account, where the venue holds their funds and not ours.
   * `tier`, when named, is still read on the approved level alone.
   */
  tradeClear?: boolean;
  /**
   * The signed-in person is the caller. A service may forward that person's
   * principal on the same request; scope checks do not notice. Set this so the
   * service is refused here, instead of a service file comparing the caller name.
   */
  person?: boolean;
  /**
   * The person's own session only: an API key (`kid`) or a sub-account token is refused FORBIDDEN with this machine code,
   * right after a service on the request is refused and before the scope: a key is told the call is the person's own
   * (`agents.execute_person_only`), never to ask for a scope no key can hold (J-agents-12 #3).
   */
  ownSession?: string;
  /**
   * The serving service's own check, run last, on what only it can read live (svc-p2p's merchant standing for an API key):
   * it throws the refusal itself. A record names it (`Access.check`) and the service hands it to the mount
   * (`ServiceParts.checks`), so the hand guard and the mounted one run the same function.
   */
  check?: ServiceCheck;
}

/** A service's own guard check (`GuardOptions.check`): it returns when the caller may go on, and throws its refusal when not. */
export type ServiceCheck = (ctx: Context & { principal: Principal }) => Promise<void> | void;

/**
 * The one authorisation guard. Scope, tier, and jurisdiction are checked in a
 * single middleware so a procedure declares everything it requires in one
 * place — and so nothing can accidentally skip the matrix.
 *
 * Throws FORBIDDEN, or UNAUTHORIZED when the real problem is a missing second
 * factor: the client needs to tell "you may not" apart from "prove it again".
 */
function isOwnerGrantWithdrawn(err: unknown): err is TRPCError {
  return err instanceof TRPCError && err.message === 'pay.owner_grant_withdrawn';
}

async function assertLiveOwnerPayScope(ctx: Context & { principal: Principal }, scope: Scope): Promise<void> {
  if (scope !== 'pay:read' && scope !== 'pay:write' && scope !== 'pay:onboard') return;
  if (!ctx.ownerPayGrant) return;
  await ctx.ownerPayGrant.assertStillGranted(ctx.principal, scope);
}

function refuseGuard(err: unknown): never {
  if (err instanceof AuthError && err.code === 'mfa.required') {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: err.message, cause: err });
  }
  throw new TRPCError({ code: 'FORBIDDEN', message: (err as Error).message, cause: err });
}

function refuseActingService(ctx: Context, guards: GuardOptions): void {
  if (guards.person && ctx.service) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'A signed-in user session is required' });
  }
}

function refuseKeyOrSubAccount(ctx: Context & { principal: Principal }, guards: GuardOptions): void {
  if (guards.ownSession !== undefined && (ctx.principal.kid || ctx.principal.sub_account)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: guards.ownSession });
  }
}

function refuseJurisdiction(ctx: Context & { principal: Principal }, guards: GuardOptions): void {
  if (!guards.module) return;
  const decision = checkAccess({
    module: guards.module,
    plane: guards.plane ?? 'fiat',
    region: ctx.region,
    kycTier: guards.tradeClear ? tradeTier(ctx.principal) : ctx.principal.tier,
  });
  if (!decision.allowed) {
    const cause = new JurisdictionError(decision);
    throw new TRPCError({ code: 'FORBIDDEN', message: decision.reason, cause });
  }
}

/**
 * Any signed-in principal, holding no particular scope; then, when `module` is named, the same jurisdiction check as
 * `scopedProcedure`, and last the service's own `check` when one is given. Like `protectedProcedure` it names nobody (`procedureCallers` reports `undefined`): use it only where
 * a record says `signedIn`.
 */
export function signedInProcedure(guards: Pick<GuardOptions, 'module' | 'plane' | 'check'> = {}) {
  return protectedProcedure.use(async ({ ctx, next }) => {
    refuseJurisdiction(ctx, guards);
    if (guards.check) await guards.check(ctx);
    return next({ ctx });
  });
}

export function scopedProcedure(scope: Scope, guards: GuardOptions = {}) {
  return protectedProcedure.meta({ caller: 'scope' }).use(async ({ ctx, next }) => {
    refuseActingService(ctx, guards);
    refuseKeyOrSubAccount(ctx, guards);
    try {
      requireScope(ctx.principal, scope);
      if (guards.tier) requireTier(ctx.principal, guards.tier);
    } catch (err) {
      refuseGuard(err);
    }

    await assertLiveOwnerPayScope(ctx, scope);
    refuseJurisdiction(ctx, guards);
    if (guards.check) await guards.check(ctx);

    return next({ ctx });
  });
}

/**
 * Accepts the first scope the caller still holds. `pay:read` and `pay:write`
 * are rechecked against the live owner grant when the context installs one;
 * a withdrawn grant tries the next scope instead of failing the call.
 * List `pay:onboard` before `pay:read` so a stale read does not hide a live
 * onboarding session.
 */
export function anyScopeProcedure(scopes: readonly [Scope, ...Scope[]], guards: Omit<GuardOptions, 'ownSession'> = {}) {
  return protectedProcedure.meta({ caller: 'scope' }).use(async ({ ctx, next }) => {
    refuseActingService(ctx, guards);
    let accepted = false;
    let sawMfa = false;
    let withdrawn: TRPCError | null = null;
    for (const scope of scopes) {
      if (!hasScope(ctx.principal.scopes, scope)) continue;
      try {
        requireScope(ctx.principal, scope);
      } catch (err) {
        if (err instanceof AuthError && err.code === 'mfa.required') {
          sawMfa = true;
          continue;
        }
        continue;
      }
      try {
        await assertLiveOwnerPayScope(ctx, scope);
      } catch (err) {
        if (isOwnerGrantWithdrawn(err)) {
          withdrawn = err;
          continue;
        }
        throw err;
      }
      accepted = true;
      if (guards.tier) {
        try {
          requireTier(ctx.principal, guards.tier);
        } catch (err) {
          refuseGuard(err);
        }
      }
      break;
    }
    if (!accepted) {
      if (withdrawn) throw withdrawn;
      if (sawMfa) {
        throw new TRPCError({ code: 'UNAUTHORIZED', message: 'A second factor is required' });
      }
      // The same typed code a single-scope refusal carries, so a client branches on `scope.denied` either way.
      const message = `One of ${scopes.join(', ')} is required`;
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: new AuthError(message, 'scope.denied') });
    }
    refuseJurisdiction(ctx, guards);
    if (guards.check) await guards.check(ctx);
    return next({ ctx });
  });
}

/**
 * A procedure only another INTAFACED service may call (§2).
 *
 * Carries no principal and checks no scope, because a service call is not made
 * on behalf of a user — `ledger.post` moves value because svc-trade decided a
 * fill was legal, not because a token said so. That is exactly why there is no
 * `ledger:write` scope for anyone to hold.
 *
 * What it replaces is `publicProcedure`, which checked nothing at all and left
 * every mounted money endpoint open to whoever could reach the port.
 */
export const serviceProcedure = t.procedure.meta({ caller: 'service' }).use(({ ctx, next }) => {
  requireServiceCaller(ctx.service);
  return next({ ctx });
});

/**
 * A procedure only the listed services may call. No caller is UNAUTHORIZED; a
 * caller that is not listed is FORBIDDEN. When the caller was verified by its own
 * key (`serviceAuth: 'keypair'`) the name is proven; under the shared secret it is
 * a claim, which is why the list is still enforced either way. `forbidden` keeps a door's own wording for an unlisted
 * caller (FORBIDDEN with that message and no code), as `Access.forbidden` names it.
 */
export function serviceProcedureFor(callers: readonly string[], options: { readonly forbidden?: string } = {}) {
  return t.procedure.meta({ caller: 'service' }).use(({ ctx, next }) => {
    requireServiceCaller(ctx.service);
    if (!callers.includes(ctx.service)) {
      if (options.forbidden !== undefined) throw new TRPCError({ code: 'FORBIDDEN', message: options.forbidden });
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'This service is not allowed to call this procedure',
        cause: Object.assign(new Error('s2s.caller_forbidden'), { code: 's2s.caller_forbidden' }),
      });
    }
    return next({ ctx });
  });
}

export function scopedOrServiceProcedure(scope: Scope, guards: Omit<GuardOptions, 'person'> = {}) {
  return t.procedure.meta({ caller: 'scope-or-service' }).use(async ({ ctx, next }) => {
    let caller: ScopeOrServiceCaller;
    if (ctx.service) {
      caller = { kind: 'service', service: ctx.service };
    } else {
      if (!ctx.principal) {
        throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const authedCtx = { ...ctx, principal: ctx.principal };
      refuseKeyOrSubAccount(authedCtx, guards);
      try {
        requireScope(authedCtx.principal, scope);
        if (guards.tier) requireTier(authedCtx.principal, guards.tier);
      } catch (err) {
        refuseGuard(err);
      }
      await assertLiveOwnerPayScope(authedCtx, scope);
      refuseJurisdiction(authedCtx, guards);
      if (guards.check) await guards.check(authedCtx);
      caller = { kind: 'principal', principal: authedCtx.principal };
    }
    return next({ ctx: { ...ctx, caller } });
  });
}

/**
 * Jurisdiction gate for procedures with no principal — public checkout pages,
 * hosted Lane A surfaces, marketing endpoints. Authenticated procedures use
 * `scopedProcedure(scope, { module })` instead.
 */
export function publicJurisdictionProcedure(module: ModuleId, plane: Plane = 'fiat') {
  return t.procedure.meta({ caller: 'jurisdiction' }).use(({ ctx, next }) => {
    const decision = checkAccess({ module, plane, region: ctx.region, kycTier: ctx.principal?.tier ?? 'none' });
    if (!decision.allowed) {
      throw new TRPCError({ code: 'FORBIDDEN', message: decision.reason, cause: new JurisdictionError(decision) });
    }
    return next({ ctx });
  });
}

function refusal(code: TRPCError['code'], refusalCode: string, message: string): TRPCError {
  return new TRPCError({ code, message, cause: Object.assign(new Error(refusalCode), { code: refusalCode }) });
}

/** The signed-in person's own session: not an API key, not a sub-account token, not a service acting on the same request. */
function refuseDelegatedCaller(ctx: Context & { principal: Principal }): void {
  if (ctx.service || ctx.principal.kid || ctx.principal.sub_account) {
    throw refusal('FORBIDDEN', 'auth.person_session_required', 'Sign in yourself; an API key, a sub-account or a service cannot do this');
  }
}

/**
 * The signed-in person only. Refuses an API key, a sub-account token and a service forwarding the person's principal,
 * whatever scopes they carry; then checks `scope`, when one is named, and the guards, as `scopedProcedure` does.
 */
export function personProcedure(scope: Scope | null = null, guards: Omit<GuardOptions, 'person' | 'ownSession' | 'check'> = {}) {
  return protectedProcedure.meta({ caller: 'person' }).use(async ({ ctx, next }) => {
    refuseDelegatedCaller(ctx);
    try {
      if (scope) requireScope(ctx.principal, scope);
      if (guards.tier) requireTier(ctx.principal, guards.tier);
    } catch (err) {
      refuseGuard(err);
    }
    if (scope) await assertLiveOwnerPayScope(ctx, scope);
    refuseJurisdiction(ctx, guards);
    return next({ ctx });
  });
}

/** The scopes only an operator's session carries. An ordinary session's scopes (`ops:read`) do not type here. */
export type OperatorScope = (typeof FOUNDER_SESSION_SCOPE_ALLOWLIST)[number] | 'admin:treasury';

/**
 * Operators only: the signed-in person's own session (as `personProcedure`), holding `scope`, whose operator
 * entitlement `ctx.operatorAuthority` reads as enabled on this call. No authority installed refuses.
 */
export function operatorProcedure(scope: OperatorScope, guards: Omit<GuardOptions, 'person' | 'ownSession' | 'check'> = {}) {
  return protectedProcedure.meta({ caller: 'operator' }).use(async ({ ctx, next }) => {
    refuseDelegatedCaller(ctx);
    try {
      requireScope(ctx.principal, scope);
      if (guards.tier) requireTier(ctx.principal, guards.tier);
    } catch (err) {
      refuseGuard(err);
    }
    if (!ctx.operatorAuthority) {
      throw refusal('FORBIDDEN', 'operator.authority_unconfigured', 'No operator authority is configured');
    }
    const verdict = await ctx.operatorAuthority(ctx);
    if (verdict === 'unavailable') {
      throw refusal('SERVICE_UNAVAILABLE', 'operator.authority_unavailable', 'The operator entitlement could not be read');
    }
    if (verdict !== 'operator') throw refusal('FORBIDDEN', 'operator.forbidden', 'Operators only');
    refuseJurisdiction(ctx, guards);
    return next({ ctx });
  });
}

/**
 * Every procedure of a router with the caller rule its builder named; `undefined` for one that names none. A router's
 * `_def.procedures` is flat, keyed by dotted path, and includes nested routers.
 */
export function procedureCallers(r: AnyRouter): {
  path: string;
  type: string;
  caller: CallerRule | undefined;
}[] {
  const procedures: Record<string, AnyProcedure> = r._def.procedures;
  return Object.entries(procedures)
    .map(([path, proc]) => ({ path, type: proc._def.type, caller: callerOf(proc._def.meta) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

const CALLER_RULES: readonly CallerRule[] = ['public', 'scope', 'person', 'operator', 'service', 'jurisdiction', 'scope-or-service'];

function callerOf(meta: unknown): CallerRule | undefined {
  if (typeof meta !== 'object' || meta === null || !('caller' in meta)) return undefined;
  return CALLER_RULES.find((rule) => rule === meta.caller);
}

export { TRPCError };
