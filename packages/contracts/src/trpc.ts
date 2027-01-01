import { initTRPC, TRPCError, type AnyProcedure, type AnyRouter } from '@trpc/server';
import type { Principal, Scope } from '@intafaced/auth';
import { requireScope, requireTier, AuthError, hasScope, isApiKeyPrincipal, FOUNDER_SESSION_SCOPE_ALLOWLIST } from '@intafaced/auth';
import type { AccessDecision, KycTier, ModuleId, Plane } from '@intafaced/config';
import { checkAccess } from '@intafaced/config';
import { P2P_DELIST_REASONS, type P2pDelistReason } from './p2p-delist.js';
import { P2P_FIELD_KEY, P2P_RULE_CLASS } from './p2p-rule-class.js';
import type { KeysMay } from './procedure.js';
import { isPreviewRefusal, type PreviewRefusal } from './preview-refusal.js';
import { requireServiceCaller } from './service-auth.js';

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
  principal: Principal | null;
  service: string | null;
  serviceAuth?: 'dedicated' | 'shared' | 'keypair';
  region: string;
  forwardedPrincipal?: { readonly raw: string; readonly signature: string; readonly region: string };
  traceparent?: string;
  requestId: string;
  /** Where the call came from, as our gateway says it. Only a service that limits visitors sets it. */
  callerIp?: string;
  ownerPayGrant?: OwnerPayGrantRecheck;
  operatorAuthority?: OperatorAuthority;
}

export type OperatorAuthority = (ctx: Context & { principal: Principal }) => Promise<'operator' | 'not_operator' | 'unavailable'>;

export type CallerRule = 'public' | 'scope' | 'person' | 'operator' | 'service' | 'jurisdiction' | 'scope-or-service';

export type ScopeOrServiceCaller =
  { readonly kind: 'service'; readonly service: string } | { readonly kind: 'principal'; readonly principal: Principal };

export interface ProcedureMeta {
  caller?: CallerRule;
}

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

export function retryAfterSecondsOf(cause: unknown): number | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || typeof cause.code !== 'string' || !RETRY_AFTER_CODES.has(cause.code)) {
    return undefined;
  }
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('retryAfterSeconds' in details)) return undefined;
  const seconds = details.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

export function accountStateOf(cause: unknown): 'frozen' | 'closed' | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'auth.account_frozen') return undefined;
  const details = 'details' in cause ? cause.details : undefined;
  if (!details || typeof details !== 'object' || !('accountState' in details)) return undefined;
  const state = details.accountState;
  return state === 'frozen' || state === 'closed' ? state : undefined;
}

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

export function delegationBlockerOf(cause: unknown): 'no_chain_service' | undefined {
  if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'token.delegation_unavailable') return undefined;
  if (!('blocker' in cause) || cause.blocker !== 'no_chain_service') return undefined;
  return 'no_chain_service';
}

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
  'p2p.offer_has_open_trades',
  'p2p.edit_quota_reached',
  'p2p.maker_offline',
  'p2p.posting_threshold_not_met',
  'p2p.config_unset',
  'p2p.methods_over_cap',
  'p2p.requirement_not_met',
  ...P2P_FIELD_CODES,
]);
const P2P_CHECK_CODES = new Set<string>(['p2p.posting_threshold_not_met', 'p2p.requirement_not_met']);
const P2P_CHECK_ID = /^[a-z][a-z_]{0,39}$/;
const P2P_CHECK_VALUE = /^[A-Za-z0-9.]{1,40}$/;
const DELIST_REASONS: ReadonlySet<string> = new Set(P2P_DELIST_REASONS);
const P2P_LIMIT_DECIMALS = ['cap', 'min', 'max', 'remaining', 'windowHours', 'available', 'shortBy', 'openTrades'] as const;
const P2P_LIMIT_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const P2P_LIMIT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface P2pLimitDetails {
  until: string | null;
  cap?: string;
  min?: string;
  max?: string;
  remaining?: string;
  windowHours?: string;
  available?: string;
  shortBy?: string;
  currency?: string;
  openTradeIds?: string[];
  openTrades?: string;
  reason?: P2pDelistReason;
  ruleClass?: string;
  field?: string;
  check?: string;
  current?: string;
  required?: string;
}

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
      // External: tRPC adds the server's stack to error data whenever NODE_ENV is not 'production'.
      const { stack: _serverStack, ...publicData } = shape.data;
      return {
        ...shape,
        data: {
          ...publicData,
          ...(requestId ? { requestId } : {}),
          intafacedCode: cause instanceof AuthError || cause instanceof JurisdictionError ? cause.code : undefined,
          requiredTier: cause instanceof JurisdictionError ? cause.requiredTier : undefined,
          // External: tRPC strips `cause` in production.
          ...(code ? { cause: delegationBlocker ? { code, blocker: delegationBlocker } : { code } } : {}),
          ...(conflictProfile(cause) ? { profile: conflictProfile(cause) } : {}),
          ...(retryAfterSecondsOf(cause) !== undefined ? { retryAfterSeconds: retryAfterSecondsOf(cause) } : {}),
          ...(accountState ? { accountState } : {}),
          ...(deviceAuthorisation ? { deviceAuthorisation } : {}),
          ...(secondStep ? { secondStep } : {}),
          ...(blockers ? { blockers } : {}),
          ...(algo ? { algo } : {}),
          ...(allowance ? { allowance } : {}),
          ...(preview ? { preview } : {}),
          ...(spend ? { spend } : {}),
          ...(p2pLimit ? { p2pLimit } : {}),
        },
      };
    },
  });

export const router = t.router;
export const middleware = t.middleware;
export const mergeRouters = t.mergeRouters;

export const publicProcedure = t.procedure.meta({ caller: 'public' });

const authed = middleware(({ ctx, next }) => {
  if (!ctx.principal) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
  }
  return next({ ctx: { ...ctx, principal: ctx.principal } });
});

export const protectedProcedure = t.procedure.use(authed);

export interface GuardOptions {
  tier?: KycTier;
  module?: ModuleId;
  plane?: Plane;
  person?: boolean;
  ownSession?: string;
  keys?: KeysMay;
  check?: ServiceCheck;
}

export type ServiceCheck = (ctx: Context & { principal: Principal }) => Promise<void> | void;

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

function keyRefused(says: string): TRPCError {
  const message = `${says} Change this in the app.`;
  return new TRPCError({ code: 'FORBIDDEN', message, cause: new AuthError(message, 'scope.interactive_only') });
}

/** For a call that can do both: a program's key may make a person's own limit stricter, and only the person may loosen it. */
export function onlyThePersonLoosens(principal: Principal, loosens: boolean): void {
  if (loosens && isApiKeyPrincipal(principal)) throw keyRefused('An API key can make this stricter, not looser.');
}

function refuseJurisdiction(ctx: Context & { principal: Principal }, guards: GuardOptions): void {
  if (!guards.module) return;
  const decision = checkAccess({
    module: guards.module,
    plane: guards.plane ?? 'fiat',
    region: ctx.region,
    kycTier: ctx.principal.tier,
  });
  if (!decision.allowed) {
    const cause = new JurisdictionError(decision);
    throw new TRPCError({ code: 'FORBIDDEN', message: decision.reason, cause });
  }
}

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
    if (guards.keys === 'never' && isApiKeyPrincipal(ctx.principal)) throw keyRefused('An API key cannot do this.');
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

export function anyScopeProcedure(scopes: readonly [Scope, ...Scope[]], guards: Omit<GuardOptions, 'ownSession' | 'keys'> = {}) {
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
      const message = `One of ${scopes.join(', ')} is required`;
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: new AuthError(message, 'scope.denied') });
    }
    refuseJurisdiction(ctx, guards);
    if (guards.check) await guards.check(ctx);
    return next({ ctx });
  });
}

export const serviceProcedure = t.procedure.meta({ caller: 'service' }).use(({ ctx, next }) => {
  requireServiceCaller(ctx.service);
  return next({ ctx });
});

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

export function scopedOrServiceProcedure(scope: Scope, guards: Omit<GuardOptions, 'person' | 'keys'> = {}) {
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

function refuseDelegatedCaller(ctx: Context & { principal: Principal }): void {
  if (ctx.service || ctx.principal.kid || ctx.principal.sub_account) {
    throw refusal('FORBIDDEN', 'auth.person_session_required', 'Sign in yourself; an API key, a sub-account or a service cannot do this');
  }
}

export function personProcedure(scope: Scope | null = null, guards: Omit<GuardOptions, 'person' | 'ownSession' | 'keys'> = {}) {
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
    if (guards.check) await guards.check(ctx);
    return next({ ctx });
  });
}

export type OperatorScope = (typeof FOUNDER_SESSION_SCOPE_ALLOWLIST)[number] | 'admin:treasury';

export function operatorProcedure(scope: OperatorScope, guards: Omit<GuardOptions, 'person' | 'ownSession' | 'keys' | 'check'> = {}) {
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
