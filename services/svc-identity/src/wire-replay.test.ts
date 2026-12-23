import Fastify, { type FastifyRequest } from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { z } from 'zod';
import { edgeTrustFromEnv, isExplicitDevOrTest } from '@intafaced/config';
import { encodePrincipal, mergeRouters, procedureCallers, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import type { Env } from './env.js';
import { parseKycRequirementsByLevel, parseKycReviewHoursByLevel } from './kyc/levels.js';
import { parseKycRejectReasons } from './kyc/cases.js';
import { parseKycCapabilitiesByLevel } from './kyc/capabilities.js';
import { registerApiKeyOwnershipRoute } from './auth/api-key-ownership-route.js';
import { registerServiceMailRoute } from './auth/service-mail.js';
import { registerRotationRequestRoutes } from './auth/key-rotation-requests.js';
import { registerWalletSignatureVerifyRoute, signingAccount, verifyWalletSignature } from './auth/wallet-signature-verify.js';
import { linkedWallets, registerLinkedWalletsRoute } from './auth/linked-wallets.js';
import { deskLayoutsFor, registerSupportDeskLayoutsRoute } from './preferences/desk-layouts-support-read.js';
import { readAgentKey, readAgentKeyCalls, registerAgentKeyCallsRoute, registerAgentKeyReadRoute } from './auth/agent-key-read.js';
import { registerTrustedDeviceReadRoute } from './auth/trusted-device-read.js';
import { founderEnrolmentConfig } from './auth/founder-enrolment.js';
import { parseTotpSecretKey } from './auth/totp-crypto.js';
import { ReferralRebindService } from './affiliates/referral-rebind.js';
import { parseProgrammeDepth } from './affiliates/programme-depth.js';
import { parseAttachWindowSeconds } from './affiliates/attach-window.js';
import { parseAccrualTierLawJson } from './affiliates/commission-rate-law.js';
import { parseDmaHierarchyLawJson } from './orgs/dma-hierarchy.js';
import { createIdentityRouter } from './router.js';
import { PgHandleLookupLimiter } from './handle-lookup.js';
import { createTradeIdentityAuthRouter } from './auth/trade-identity-auth-router.js';
import { assertStaffSessionLive, type TradeIdentityStore } from './auth/trade-identity-auth.js';
import { partial } from '@intafaced/service-kit/testing';
import { createApiKeyIpRouter } from './api-key-ip-router.js';
import { createApiKeyOriginRouter } from './api-key-origin-router.js';
import { createApiKeyAccountRouter } from './api-key-account-router.js';
import { createApiKeyRotateRouter } from './api-key-rotate-router.js';
import { createApiKeyExpireRouter } from './api-key-expire-router.js';
import { createApiKeyRevokeAllRouter } from './api-key-revoke-all-router.js';
import { createSessionFamiliesRouter } from './session-families-router.js';
import { createSessionSettingsRouter, parseSessionLimits } from './auth/session-limits.js';
import { createGrantsRouter } from './grants-router.js';
import { createSessionRevokeAllRouter } from './session-revoke-all-router.js';
import { createSessionRevokeRouter } from './session-revoke-router.js';
import { createListSessionsRouter } from './list-sessions-router.js';
import { createPanicRevokeRouter } from './panic-revoke-router.js';
import { createApiKeyProductRouter } from './api-key-product-router.js';
import { createApiKeyAttributionRouter } from './api-key-attribution-router.js';
import { createDisableUserRouter } from './disable-user-router.js';
import { parseFounderPair } from './controls/founder-controls.js';
import { createFounderControlsRouter } from './controls/founder-controls-router.js';
import { createOperatorOpsRouter } from './ops/ops-router.js';
import { createPreferencesRouter } from './preferences/preferences-router.js';
import { createMembershipRouter } from './membership/membership-router.js';
import { OAuthService } from './oauth/oauth.js';
import { createOAuthRouter } from './oauth/oauth-router.js';
import { createIdentityRequestContext } from './controls/founder-context.js';
import { AuthKeyRing, parseAuthKeys } from './auth/auth-key-ring.js';
import { createAuthKeysRouter } from './auth-keys-router.js';
import { OperationIdentityDecisions } from './controls/operation-identity-decisions.js';
import { createOperationIdentityRouter } from './controls/operation-identity-router.js';
import { createLimitFeeTierRouter } from './limit-fee-tier-router.js';
import { SavedRecipientService } from './saved-recipients.js';
import { createSavedRecipientsRouter } from './saved-recipients.router.js';
import { createHandleRouter } from './profile/handle-router.js';
import { createReceiveContactsRouter } from './account/receive-contacts-router.js';
import { ReceiveContactService, receiveContactSettings } from './account/receive-contacts.js';
import { createPayQrRouter } from './profile/pay-qr-router.js';
import { PayQrService, payQrKeyFromEnv } from './profile/pay-qr.js';
import { HandleSettingsService } from './profile/handle-settings.js';
import { createOrgRouter } from './org-router.js';
import { createEnrollPasskeyRouter } from './enroll-passkey-router.js';
import { createVerifyPasskeyRouter } from './verify-passkey-router.js';
import { createPasskeyManageRouter } from './passkey-manage-router.js';
import { createFactorStatusRouter } from './factor-status-router.js';
import { createSecurityLogRouter } from './security-log-router.js';
import { createSigninMethodsRouter } from './signin-methods-router.js';
import { createWorkItemsRouter } from './work-items.js';
import { createServerTimeRouter } from './server-time-router.js';
import { createTotpLifecycleRouter } from './totp-lifecycle-router.js';
import { createSelfFreezeLiftRouter } from './self-freeze-lift-router.js';
import { createSecurityLockRouter } from './security-lock-router.js';
import { createAccountStatusRouter } from './account/account-status-router.js';
import { AccountStatusDesk } from './account/account-status.js';
import { createMfaResetRouter } from './mfa-reset-router.js';
import { createSupportRecoveryRouter } from './support-recovery-router.js';
import { createFreezeLinkRouter } from './freeze-link-router.js';
import { createAppealsRouter } from './account/appeals-router.js';
import { createRecoveryKeysRouter } from './recovery-keys-router.js';
import { createDeathNoticesRouter } from './death-notices-router.js';
import { listRecoveryEstates, verifyRecoveryClaim } from './auth/death-notices.js';
import { registerRecoveryClaimVerifyRoute } from './auth/recovery-claim-verify.js';
import { RecoveryKeys } from './auth/recovery-keys.js';
import { createTrustedDevicesRouter } from './trusted-devices-router.js';
import { createDeviceKeyRouter } from './device-key-router.js';
import { DeviceKeys } from './auth/device-keys.js';
import {
  freezeWithdrawalsForSupport,
  registerSupportWithdrawalFreezeRoute,
  supportWithdrawalFreezeRecords,
} from './auth/support-withdrawal-freeze.js';
import { TotpLifecycle } from './auth/totp-lifecycle.js';
import { SqlPendingTotpEnrolmentStore } from './auth/pending-totp-store.js';
import { createUnenrollPasskeyRouter } from './unenroll-passkey-router.js';
import { requestMetaAls } from './auth/request-meta.js';
import { requestIpAls } from './auth/auth-service-ip.js';
import { requestProductAls } from './auth/auth-service-product.js';
import { installRefreshCookieHooks } from './auth/refresh-cookie.js';
import { parseRequestSignWindow } from './auth/api-key-request-sign.js';
import { createRequestSigningPolicyRouter } from './request-signing-policy-router.js';
import { createApiKeyRequestSignRouter } from './api-key-request-sign-router.js';
import { createDeveloperKeysRouter } from './developer-keys-router.js';
import { httpLeadCheck } from './auth/lead-key-check.js';
import { parseApiKeyCapByTier, parsePortfolioKeyCap, parseApiKeyIdleExpirySeconds, passkeyMintRule } from './auth/developer-keys.js';
import { parseDeveloperRoles } from './auth/developer-team.js';
import { parseRatePolicy } from './auth/api-rate-limits.js';
import { createApiRateLimitsRouter } from './api-rate-limits-router.js';
import { parseRotateOverlapMaxSeconds } from './auth/developer-key-rotate.js';
import { StaffDirectory } from './staff/staff-directory.js';
import { createStaffRouter } from './staff/staff-router.js';
import { createActionApprovalRouter } from './action-approval-router.js';
import { createStepUpRouter } from './step-up-router.js';
import { registerClosureFinalize, registerGraceClosureFinalize } from './closure/closure-job.js';
import { createClosureOpsRouter } from './closure/closure-ops-router.js';
import { registerAffiliateProducerAccrue } from './affiliates/producer-accrue.js';
import { registerBusinessDirectoryRoutes, sqlBusinessDirectory } from './business-directory.js';
import { registerHolderNameCheck } from './holder-name-check.js';
import { createNavigatorSessionStore } from './agents/navigator-session-store.js';
import { registerNavigatorSessionRoutes } from './agents/navigator-session-routes.js';

const INDEX = new URL('./wire-replay.golden.json', import.meta.url);
const INPUTS_SHARD = new URL('./wire-replay.golden/inputs.json', import.meta.url);
const SECRET = 'an-identity-wire-replay-edge-secret-long-enough';
const INTERNAL = 'an-identity-wire-replay-internal-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const ENV_SOURCE: NodeJS.ProcessEnv = {
  APP_ENV: 'test',
  SERVICE_NAME: 'svc-identity',
  DATABASE_URL: 'postgres://replay:replay@localhost:5432/replay',
  DATABASE_POOL_MAX: '1',
  EDGE_PRINCIPAL_SECRET: SECRET,
  INTERNAL_SERVICE_SECRET: INTERNAL,
  JWT_ACCESS_SECRET: 'an-identity-wire-replay-access-secret-long-enough',
  JWT_REFRESH_SECRET: 'an-identity-wire-replay-refresh-secret-long-enough',
};

async function loadBlankEnv(): Promise<Env> {
  const saved = process.env;
  process.env = { ...ENV_SOURCE };
  try {
    return (await import('./env.js')).env;
  } finally {
    process.env = saved;
  }
}
const env = await loadBlankEnv();
const APP_ENV = ENV_SOURCE.APP_ENV;

function stub(name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return stub(`${name}.${prop}`);
    },
    apply() {
      throw new Error(`replay stub: ${name}`);
    },
    construct() {
      throw new Error(`replay stub: new ${name}`);
    },
  }) as never;
}

function stubWith(name: string, own: Record<string, unknown>): never {
  const inner = stub(name) as object;
  return new Proxy(inner, { get: (t, prop) => (typeof prop === 'string' && prop in own ? own[prop] : Reflect.get(t, prop)) }) as never;
}

const silentLog = { warn() {} };

export function createReplayIdentityRouter() {
  const sql = stub('sql');
  const auth = stubWith('auth', {
    walletConfig: () => ({
      origins: [
        env.WEBAUTHN_ORIGIN.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ].flat(),
    }),
  });
  const rank = stub('rank');
  const actionApprovals = stub('actionApprovals');
  const authKeyRing = new AuthKeyRing(sql, env.JWT_ACCESS_SECRET, parseAuthKeys(env.IDENTITY_AUTH_KEYS), {
    consume: (service, input) => (actionApprovals as { consume: (s: unknown, i: unknown) => never }).consume(service, input),
  });
  const founderControls = stub('founderControls');
  const signingEncKey = parseTotpSecretKey(env.API_KEY_SIGNING_ENC_KEY);
  const requestSignWindowSeconds = parseRequestSignWindow(env.IDENTITY_REQUEST_SIGN_WINDOW_SECONDS);
  const sessionLimits = parseSessionLimits(env, { accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS });
  const founderPair = parseFounderPair(env.IDENTITY_FOUNDER_NITRO_USER_ID, env.IDENTITY_FOUNDER_PHANTOM_USER_ID);
  const tradingRestrictionReasons = parseKycRejectReasons(env.IDENTITY_TRADING_RESTRICTION_REASONS, 'IDENTITY_TRADING_RESTRICTION_REASONS');
  const referralAttachWindowSeconds = parseAttachWindowSeconds(env.IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS);
  const programmeDepth = parseProgrammeDepth(env.IDENTITY_PARTNER_PROGRAMME_DEPTH);
  const accrualTierLaw = parseAccrualTierLawJson(env.IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON);
  const dmaHierarchyLaw = parseDmaHierarchyLawJson(env.IDENTITY_DMA_HIERARCHY_LAW_JSON);
  const ratePolicy = parseRatePolicy(env.IDENTITY_API_RATE_LIMITS);
  const kycCapabilityMap = parseKycCapabilitiesByLevel(env.IDENTITY_KYC_CAPABILITIES_BY_LEVEL);
  const kycCapabilityReasons = parseKycRejectReasons(env.IDENTITY_KYC_CAPABILITY_REASONS, 'IDENTITY_KYC_CAPABILITY_REASONS');
  const securityStepUp = stub('securityStepUp');
  const mail = stub('mail');
  const closureSecret = env.INTERNAL_SERVICE_SECRET;
  const replayStaffSessionLive = (sessionId: string, userId: string) =>
    assertStaffSessionLive(
      partial<TradeIdentityStore>({
        getSession: async (id) => (id === '33333333-3333-4333-8333-333333333333' ? { id, userId: USER, revoked: false } : null),
      }),
      sessionId,
      userId,
    );
  return mergeRouters(
    createIdentityRouter(auth, rank, {
      securityStepUp,
      registrationOpen: env.REGISTRATION_OPEN,
      extraControlsMin: env.IDENTITY_EXTRA_CONTROLS_MIN,
      handleLookupLimiter: new PgHandleLookupLimiter(sql),
      directRegister: isExplicitDevOrTest(APP_ENV),
      signInChallenge: stub('signInChallenge'),
      founderEnrolment: { invites: founderEnrolmentConfig(env.IDENTITY_FOUNDER_INVITE_HASHES, env.IDENTITY_FOUNDER_INVITE_EXPIRES_AT) },
      webauthnEnabled: env.WEBAUTHN_ENABLED,
      kycLadder: {
        requirements: parseKycRequirementsByLevel(env.IDENTITY_KYC_REQUIREMENTS_BY_LEVEL),
        reviewHours: parseKycReviewHoursByLevel(env.IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL),
      },
      kycRejectReasons: parseKycRejectReasons(env.IDENTITY_KYC_REJECT_REASONS),
      kycCapabilityReasons,
      kycProfile: stub('kycProfile'),
      tradingChecks: stub('tradingChecks'),
      kycPoa: stub('kycPoa'),
      kycSelfie: stub('kycSelfie'),
      social: stub('social'),
      referral: stub('referral'),
      share: stub('share'),
      referralCodes: stub('referralCodes'),
      referralAttachWindowSeconds,
      referralRebind: new ReferralRebindService(sql, actionApprovals, { attachWindowSeconds: referralAttachWindowSeconds }),
      partnerApplications: stub('partnerApplications'),
      programmeDepth,
      referralLapse: stub('referralLapse'),
      freeze: stub('freeze'),
      accruals: stub('accruals'),
      accrualTierLaw,
      waitlist: stub('waitlist'),
      actionApprovals,
      founderControls,
      privilegedUserIds: founderPair ?? [],
      assertStaffSessionLive: replayStaffSessionLive,
      profile: stub('profile'),
      account: stub('account'),
      closure: stub('closure'),
      subAccountDelete: stub('subAccountDelete'),
      subAccountFeatures: stub('subAccountFeatures'),
      subAccountEdit: stub('subAccountEdit'),
      antiPhishing: stub('antiPhishing'),
    }),
    createClosureOpsRouter(sql),
    createApiKeyIpRouter(sql, auth, auth),
    createApiKeyRequestSignRouter(sql, auth, signingEncKey, env.API_KEY_SIGNING_OPTIONAL.trim() === 'true'),
    createRequestSigningPolicyRouter(requestSignWindowSeconds),
    createApiKeyOriginRouter(sql, auth, auth),
    createApiKeyAccountRouter(sql, auth, auth, parsePortfolioKeyCap(env.IDENTITY_PORTFOLIO_KEYS_MAX)),
    createApiKeyRotateRouter(sql, auth, auth, signingEncKey),
    createApiKeyExpireRouter(sql, auth),
    createApiKeyRevokeAllRouter(sql),
    createDeveloperKeysRouter({
      sql,
      gate: auth,
      kycTier: (userId, executor) => (auth as { kycTier: (u: unknown, e: unknown) => never }).kycTier(userId, executor),
      capByTier: parseApiKeyCapByTier(env.IDENTITY_API_KEYS_MAX_BY_TIER),
      ratePolicy,
      portfolioKeyCap: parsePortfolioKeyCap(env.IDENTITY_PORTFOLIO_KEYS_MAX),
      developerRoles: parseDeveloperRoles(env.IDENTITY_DEVELOPER_ROLES),
      idleExpirySeconds: parseApiKeyIdleExpirySeconds(env.IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS),
      rotateOverlapMaxSeconds: parseRotateOverlapMaxSeconds(env.IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS),
      mayMint: passkeyMintRule(sql),
      signingEncKey,
      signingWindowSeconds: requestSignWindowSeconds,
      leadCheck: httpLeadCheck({ s2s: undefined, url: env.IDENTITY_CLOSURE_TRADE_URL, secret: closureSecret }),
    }),
    createApiRateLimitsRouter(sql, ratePolicy),
    createGrantsRouter(sql),
    createSessionRevokeAllRouter(sql),
    createSessionRevokeRouter(sql),
    createSessionFamiliesRouter(sql),
    createSessionSettingsRouter(sql, sessionLimits, {
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshTtlSeconds: env.JWT_REFRESH_TTL_SECONDS,
    }),
    createListSessionsRouter(sql),
    createPanicRevokeRouter(sql),
    createApiKeyProductRouter(sql, auth, auth),
    createApiKeyAttributionRouter(auth),
    createDisableUserRouter(founderControls),
    createFounderControlsRouter(founderControls, stub('customerDetails'), stub('accountLimits')),
    createOperatorOpsRouter(sql),
    createPreferencesRouter(sql, {
      displayCurrencies: env.IDENTITY_DISPLAY_CURRENCIES,
      watchlists: {
        listCap: env.IDENTITY_WATCHLIST_LIST_CAP ?? null,
        symbolCap: env.IDENTITY_WATCHLIST_SYMBOL_CAP ?? null,
        savedScreenCap: env.IDENTITY_SAVED_SCREEN_CAP ?? null,
      },
      deskLayouts: {
        layoutCap: env.IDENTITY_DESK_LAYOUT_CAP ?? null,
        restoreCap: env.IDENTITY_DESK_LAYOUT_RESTORE_CAP ?? null,
        restoreDays: env.IDENTITY_DESK_LAYOUT_RESTORE_DAYS ?? null,
      },
    }),
    createMembershipRouter(env.IDENTITY_MEMBERSHIP_TIERS),
    createOAuthRouter(
      new OAuthService(sql, { codeTtlSeconds: env.OAUTH_CODE_TTL_SECONDS, accessTokenTtlSeconds: env.OAUTH_ACCESS_TOKEN_TTL_SECONDS }),
    ),
    createOperationIdentityRouter(new OperationIdentityDecisions(sql)),
    createAuthKeysRouter(authKeyRing, {
      isFounder: (userId) => (founderControls as { isLiveFounder: (u: string) => never }).isLiveFounder(userId),
    }),
    createStaffRouter({
      rows: stub('consolePolicyRows'),
      approvals: actionApprovals,
      founders: { isFounder: (userId) => (founderControls as { isLiveFounder: (u: string) => never }).isLiveFounder(userId) },
      directory: new StaffDirectory({
        sql,
        approvals: actionApprovals,
        mail,
        inviteTtlSeconds: env.IDENTITY_STAFF_INVITE_TTL_SECONDS,
        registerAccount: (input, claim) =>
          (auth as { registerInvitedStaff: (i: unknown, c: unknown) => never }).registerInvitedStaff(input, claim),
      }),
    }),
    createLimitFeeTierRouter(sql, rank, actionApprovals),
    createSavedRecipientsRouter(new SavedRecipientService(sql)),
    createHandleRouter(new HandleSettingsService(sql, env.IDENTITY_HANDLE_CHANGE_MAX ?? null)),
    createReceiveContactsRouter(
      new ReceiveContactService({
        sql,
        mail,
        text: undefined,
        settings: receiveContactSettings({
          max: env.IDENTITY_RECEIVE_CONTACT_MAX,
          codeTtlSeconds: env.IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS,
          codeMaxAttempts: env.IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS,
        }),
        log: silentLog,
      }),
    ),
    createPayQrRouter(new PayQrService(sql, payQrKeyFromEnv(env.IDENTITY_PAY_QR_KEY, APP_ENV))),
    createOrgRouter(sql, dmaHierarchyLaw),
    createEnrollPasskeyRouter(
      sql,
      { rpId: env.WEBAUTHN_RP_ID, rpName: env.WEBAUTHN_RP_NAME, origin: env.WEBAUTHN_ORIGIN },
      founderPair ?? [],
      { maxPerAccount: env.PASSKEY_MAX_PER_ACCOUNT },
      securityStepUp,
    ),
    createVerifyPasskeyRouter(sql, { rpId: env.WEBAUTHN_RP_ID, rpName: env.WEBAUTHN_RP_NAME, origin: env.WEBAUTHN_ORIGIN }),
    createUnenrollPasskeyRouter(sql, securityStepUp),
    createTotpLifecycleRouter(
      new TotpLifecycle({ sql, key: parseTotpSecretKey(env.IDENTITY_TOTP_SECRET_KEY), pending: new SqlPendingTotpEnrolmentStore(sql) }),
      securityStepUp,
    ),
    createPasskeyManageRouter(sql, securityStepUp, { maxPerAccount: env.PASSKEY_MAX_PER_ACCOUNT }),
    createFactorStatusRouter(sql),
    createSecurityLogRouter(sql),
    createSigninMethodsRouter(sql, securityStepUp, {
      wallet: (auth as { walletConfig: () => never }).walletConfig(),
      social: stub('social'),
      phone: { sms: stub('sms') },
    }),
    createWorkItemsRouter(sql),
    createServerTimeRouter(),
    createSelfFreezeLiftRouter(stub('selfFreezeLift'), securityStepUp),
    createSecurityLockRouter(stub('securityLock'), securityStepUp),
    createAccountStatusRouter(
      new AccountStatusDesk(
        sql,
        env.IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS,
        kycCapabilityReasons,
        kycCapabilityMap,
        tradingRestrictionReasons,
      ),
    ),
    createMfaResetRouter(auth),
    createSupportRecoveryRouter(() => (auth as { supportRecoveryDeps: () => never }).supportRecoveryDeps()),
    createFreezeLinkRouter(auth),
    createAppealsRouter(stub('appeals'), auth),
    createTrustedDevicesRouter(auth, securityStepUp),
    createDeviceKeyRouter(new DeviceKeys(sql, securityStepUp)),
    createRecoveryKeysRouter(new RecoveryKeys(sql, securityStepUp, founderPair ?? [])),
    createDeathNoticesRouter(() => ({ sql, now: () => new Date('2026-06-01T00:00:00.000Z') })),
    createActionApprovalRouter(actionApprovals, {
      privilegedUserIds: founderPair ?? [],
      verifyFactor: async (input) => {
        await (auth as { stepUp: (i: unknown) => Promise<never> }).stepUp(input);
      },
      assertStaffSessionLive: replayStaffSessionLive,
    }),
    createStepUpRouter(stub('customerStepUp')),
    createTradeIdentityAuthRouter(sql, {
      tokens: authKeyRing.tokenConfig({
        secret: env.JWT_ACCESS_SECRET,
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
        accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      }),
    }),
  );
}

const identityRequestContext = createIdentityRequestContext({
  privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
  edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
  operationAdmissionSecrets: {
    'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET,
    'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET,
  },
  secret: env.EDGE_PRINCIPAL_SECRET,
  ...edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBindMode: 'require',
});

function registerRest(app: ReturnType<typeof Fastify>) {
  const sql = stub('sql');
  const auth = stub('auth');
  const securityLock = stub('securityLock');
  const doorS2s = undefined;
  registerAffiliateProducerAccrue(app, {
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
    referral: stub('referral'),
    freeze: stub('freeze'),
    accruals: stub('accruals'),
    accrualTierLaw: parseAccrualTierLawJson(env.IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON),
    programmeDepth: parseProgrammeDepth(env.IDENTITY_PARTNER_PROGRAMME_DEPTH),
    activity: stub('referralLapse'),
  });
  registerBusinessDirectoryRoutes(app, {
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
    store: sqlBusinessDirectory(sql),
    installRawBody: false,
  });
  registerHolderNameCheck(app, { internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, details: stub('customerDetails') });
  registerClosureFinalize(app, { secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, closure: stub('closure') });
  registerGraceClosureFinalize(app, { secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, controls: stub('founderControls') });
  registerNavigatorSessionRoutes(app, {
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
    store: createNavigatorSessionStore(sql),
    bodyBind: 'require',
    installRawBody: false,
  });
  const door = { internalSecret: env.INTERNAL_SERVICE_SECRET, bodyBind: env.INTERNAL_SERVICE_BODY_BIND } as const;
  registerRotationRequestRoutes(app, { sql, ...door });
  registerServiceMailRoute(app, {
    queue: (input) => (auth as { queueServiceMail: (i: unknown) => never }).queueServiceMail(input),
    ...door,
  });
  registerWalletSignatureVerifyRoute(app, {
    verify: (input) => verifyWalletSignature((userId) => signingAccount(sql, userId), input),
    ...door,
  });
  registerLinkedWalletsRoute(app, { read: (userId) => linkedWallets(sql, userId), ...door });
  registerSupportDeskLayoutsRoute(app, { read: (userId) => deskLayoutsFor(sql, userId), ...door });
  registerAgentKeyReadRoute(app, { read: (userId, keyId) => readAgentKey(sql, userId, keyId), ...door });
  registerAgentKeyCallsRoute(app, { read: (userId, keyId, limit) => readAgentKeyCalls(sql, userId, keyId, limit), ...door });
  registerTrustedDeviceReadRoute(app, {
    read: (userId, deviceId) => (auth as { trustedDeviceState: (u: string, d: string) => never }).trustedDeviceState(userId, deviceId),
    ...door,
  });
  registerRecoveryClaimVerifyRoute(app, {
    verify: (input) => verifyRecoveryClaim(sql, input),
    estates: (heirUserId) => listRecoveryEstates(sql, heirUserId),
    ...door,
  });
  registerApiKeyOwnershipRoute(app, {
    privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
    edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
    operationAdmissionSecrets: { 'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET, 'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET },
    door: stub('placeDoor'),
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
    bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
    installRawBody: false,
  });
  registerSupportWithdrawalFreezeRoute(app, {
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
    installRawBody: false,
    freeze: (input) => freezeWithdrawalsForSupport(securityLock, input),
    records: (input) => supportWithdrawalFreezeRecords(sql, input),
  });
}

async function serve(routes: Array<{ method: string; url: string; body: unknown }>) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method === 'HEAD' || route.url.startsWith('/trpc')) continue;
      routes.push({ method, url: route.url, body: (route.schema as { body?: unknown } | undefined)?.body });
    }
  });
  const refreshCookieOf = installRefreshCookieHooks(app);
  app.addHook('onRequest', (req, _reply, done) => {
    const rawIp = req.headers['x-intafaced-client-ip'] ?? req.headers['x-forwarded-for'] ?? req.headers['x-real-ip'];
    const forwarded = Array.isArray(rawIp) ? rawIp[0] : rawIp;
    const clientIp = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
    const rawProduct = req.headers['x-product'];
    const productHeader = Array.isArray(rawProduct) ? rawProduct[0] : rawProduct;
    const clientProduct = typeof productHeader === 'string' ? productHeader.trim() : undefined;
    const rawAgent = req.headers['user-agent'];
    const userAgent = typeof rawAgent === 'string' ? rawAgent : undefined;
    const rawRegion = req.headers['x-intafaced-region'];
    const region = typeof rawRegion === 'string' ? rawRegion : undefined;
    requestIpAls.run(clientIp || undefined, () => {
      requestProductAls.run(clientProduct || undefined, () =>
        requestMetaAls.run({ ip: clientIp || undefined, userAgent, region }, () => done()),
      );
    });
  });
  registerRest(app);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: createReplayIdentityRouter(),
      createContext: ({ req }: { req: FastifyRequest }) => {
        const base = identityRequestContext(req);
        const raw = req.headers.origin ?? req.headers['x-forwarded-origin'];
        const clientOrigin = Array.isArray(raw) ? raw[0] : raw;
        const refreshCookie = refreshCookieOf(req) ?? null;
        return clientOrigin ? { ...base, clientOrigin, refreshCookie } : { ...base, refreshCookie };
      },
    },
  });
  await app.ready();
  return app;
}

function headers(caller: Caller): Record<string, string> {
  if (caller.scopes === null) return {};
  const principal = {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region),
    'x-intafaced-region': caller.region,
  };
}

interface Caller {
  readonly scopes: readonly Scope[] | null;
  readonly tier: 'none' | 'basic' | 'full';
  readonly mfa: boolean;
  readonly region: string;
}

const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: null, tier: 'none', mfa: false, region: 'DE' }],
  ['no-scope', { scopes: [], tier: 'basic', mfa: false, region: 'DE' }],
  ['all', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'DE' }],
  ['all-US', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'US' }],
];

const SERVICES = [
  'svc-trade',
  'svc-pay',
  'svc-bank',
  'svc-ops',
  'svc-support',
  'svc-agents',
  'svc-token',
  'svc-p2p',
  'svc-campaigns',
  'svc-edge',
] as const;

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '1.50',
  '1',
  '1.5',
  'BTC',
  'USDC',
  'DE',
  'placeholder',
  ID,
  '2026-01-01',
  '2026-01-01T00:00:00Z',
  'a-b',
  'A',
  '0x' + 'a'.repeat(40),
];

function sample(schema: unknown, depth = 0): unknown {
  if (acceptsAnyJson(schema)) return null;
  if (typeof schema !== 'object' || schema === null || depth > 8) return null;
  const s = schema as Json;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum)) return s.enum[0];
  for (const k of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (Array.isArray(s[k])) {
      const options = (s[k] as Json[]).filter((o) => o.type !== 'null');
      if (k === 'allOf') return Object.assign({}, ...options.map((o) => sample(o, depth + 1)));
      return sample(options[0] ?? s[k][0], depth + 1);
    }
  }
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== 'null') : s.type;
  switch (type) {
    case 'object': {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const out: Json = {};
      for (const key of (s.required ?? []) as string[]) out[key] = sample(props[key], depth + 1);
      return out;
    }
    case 'array':
      return typeof s.minItems === 'number' && s.minItems > 0 ? Array.from({ length: s.minItems }, () => sample(s.items, depth + 1)) : [];
    case 'integer':
    case 'number':
      return typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
    case 'boolean':
      return true;
    case 'string': {
      if (s.format === 'uuid') return ID;
      if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'email') return 'a@example.com';
      if (s.format === 'uri' || s.format === 'url') return 'https://example.com/';
      if (typeof s.pattern === 'string') {
        const re = new RegExp(s.pattern as string, 'u');
        return PATTERN_TRIES.find((t) => re.test(t)) ?? 'x';
      }
      const min = typeof s.minLength === 'number' ? s.minLength : 1;
      const max = typeof s.maxLength === 'number' ? s.maxLength : Infinity;
      return 'placeholder'.length <= max ? 'placeholder'.padEnd(min, 'x') : 'x'.repeat(Math.max(1, min));
    }
    default:
      return null;
  }
}

type Proc = { _def: { type: 'query' | 'mutation' | 'subscription'; inputs: unknown[] } };

function sampleInput(proc: Proc): unknown {
  const input = proc._def.inputs[0];
  if (input === undefined) return undefined;
  try {
    return sample(z.toJSONSchema(input as z.ZodType, { io: 'input', unrepresentable: 'any' }));
  } catch {
    return {};
  }
}

type Samples = { readonly sample: string; readonly 'sample-nulls': string };

function nulls(valid: unknown): unknown {
  return valid !== null && typeof valid === 'object' && !Array.isArray(valid)
    ? Object.fromEntries(Object.keys(valid).map((k) => [k, null]))
    : null;
}

function samplesOf(valid: unknown): Samples {
  return { sample: JSON.stringify(valid ?? null), 'sample-nulls': JSON.stringify(nulls(valid)) };
}

function inputs(samples: Samples): Array<[string, unknown]> {
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['sample', JSON.parse(samples.sample)],
    ['sample-nulls', JSON.parse(samples['sample-nulls'])],
  ];
}

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly inputs: Record<string, Samples>;
  readonly answers: Record<string, Record<string, Answer>>;
}

async function send(
  app: Awaited<ReturnType<typeof serve>>,
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
) {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body.replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"') };
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const r = createReplayIdentityRouter();
  const anyRouter: AnyRouter = r;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  const routes: Array<{ method: string; url: string; body: unknown }> = [];
  const app = await serve(routes);
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      samples[path] = recorded?.[path] ?? samplesOf(sampleInput(proc));
      const query = proc._def.type === 'query';
      const request = (input: unknown) => ({
        method: query ? 'GET' : 'POST',
        url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
        payload: query ? undefined : input === undefined ? '' : JSON.stringify(input),
      });
      for (const [inputName, input] of inputs(samples[path]))
        for (const [callerName, caller] of CALLERS) {
          const { method, url, payload } = request(input);
          (answers[path] ??= {})[`${inputName} ${callerName}`] = await send(app, method, url, payload, headers(caller));
        }
      const personAnswers = Object.entries(answers[path]!).filter(([k]) => / all(-US)?$/.test(k));
      if (personAnswers.every(([, a]) => a.status === 401))
        for (const [inputName, input] of inputs(samples[path]))
          for (const service of SERVICES) {
            const { method, url, payload } = request(input);
            answers[path]![`${inputName} ${service}`] = await send(
              app,
              method,
              url,
              payload,
              serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
            );
          }
    }
    for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
      const name = `${route.method} ${route.url}`;
      const url = route.url.replace(/:[A-Za-z]+/g, ID);
      const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
      if (takesBody) {
        const valid = route.body === undefined ? {} : sample(route.body);
        samples[name] = recorded?.[name] ?? samplesOf(valid);
      }
      const bodies: Array<[string, unknown]> = takesBody ? inputs(samples[name]!) : [['absent', undefined]];
      for (const [inputName, input] of bodies) {
        const payload = takesBody ? (input === undefined ? '' : JSON.stringify(input)) : undefined;
        for (const [callerName, caller] of CALLERS)
          (answers[name] ??= {})[`${inputName} ${callerName}`] = await send(app, route.method, url, payload, headers(caller));
        for (const service of SERVICES)
          (answers[name] ??= {})[`${inputName} ${service}`] = await send(
            app,
            route.method,
            url,
            payload,
            serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
          );
      }
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r as never), inputs: samples, answers };
}

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

function digestOf(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v)).digest('hex');
}

const EXPECTED_CALLERS_SHA256 = '1b523af337555ef6161eeeb06355f71a9538681eca94067596f24f1bdefaebba';
const EXPECTED_INPUTS_SHA256 = '865badf89dc16458c81697ff07c15abd889e884d2617dc6270d701c283448af1';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'GET /internal/agents/navigator-session/:sessionId': 'c5e11984aa93cfce15a9344dd0dec0eae85d0ebe88193d6f28d3afad9d014972',
  'GET /internal/api-keys/:keyId': 'a9f3712254bd8aaf17650e54dd7af1aa808fca08fe7a7d39b98f1fe192e29e0b',
  'GET /internal/desk-layouts/:userId': '85463d34f24a136754b47eb4be25f0a144656d5fb108be3d875bc1d3dc225cdf',
  'GET /internal/recovery-claims/estates/:heirUserId': '59761bc9f33f3f7640546039eb0b35dc3538d443b6f84665b3eb2b978e043113',
  'GET /internal/trusted-devices/:userId/:deviceId': 'e82a98dad022af730cfcdaf73dbefd69246dcc11c1a5c375d9dc83dbc63b9c3b',
  'POST /internal/affiliates/accrue': '502ab78e15d9b4059cea79ec9a924ebae4d229d0e740d6cedaf510229af82628',
  'POST /internal/agent-keys/calls': 'f2274d13ba033780baaee8309624e64cb50d82653476fe082d20ebeafb5145e3',
  'POST /internal/agent-keys/read': '269a2cd504ea2267be7d5f17fa57a88d45549db7b290862d9df773a137300d96',
  'POST /internal/agents/navigator-session/publish': 'a9a85024c31c0a41b21a91bd88e82f5864417135ab7b6fe4eae6d6da1221d76d',
  'POST /internal/agents/navigator-session/refresh': '28022ff18893d9bfab326ae1cba8343fd7d6010dfb31f3e78945c4f6ab3e27e8',
  'POST /internal/api-key-rotation/approve-by-key': 'd809f49acb0dca0b9937bc0f7e6dad311d548fcc12a3f930e5c7083248f0dfb7',
  'POST /internal/api-key-rotation/request': 'd809f49acb0dca0b9937bc0f7e6dad311d548fcc12a3f930e5c7083248f0dfb7',
  'POST /internal/business-directory/handles': 'be270710f456b647958561a4d66da12bfed7961cab1376fcca33c52a9480e953',
  'POST /internal/business-directory/recipient': 'e8362616ea54ac40c97255cf8aa64d60445f8c34aecdb4c8991aaeca64adbbdf',
  'POST /internal/holder-name-check': '433a5773614012724e5baa2e20ce2e2fb057fa7c43fa54245d82ffb6d777ce35',
  'POST /internal/jobs/finalize-account-closures': '5adbf0784ebf9428578557d0f8eb4ba1677766c15df3610eaf49e1da95b53769',
  'POST /internal/jobs/finalize-grace-closures': '5adbf0784ebf9428578557d0f8eb4ba1677766c15df3610eaf49e1da95b53769',
  'POST /internal/linked-wallets': 'c3bfe9e17780456f53866da49549ad930a1a5ef01b578c2f4208dffb40b1c5fa',
  'POST /internal/mail': '9440198989b641bbfa98c585897a58b8138fff8c88cdff97f486e4cbed836fb6',
  'POST /internal/recovery-claims/verify': '6723b14815938b917d4122bf71b1effc6f5b450de5c7f9fb964cb5eae6d31392',
  'POST /internal/support/withdrawal-freeze': '4fc6b6860cfd7fdc4fa9504c56540db87172cacfed07765ef6fd71c941ed57f1',
  'POST /internal/support/withdrawal-freeze/records': '4fc6b6860cfd7fdc4fa9504c56540db87172cacfed07765ef6fd71c941ed57f1',
  'POST /internal/wallet-signatures/verify': '2aef7e494767f1b3e01865d7aea2cb472a759fcc6fc41c02b242bb07c110ea4e',
  acceptOrgInvite: '1fe3fa2065f4898638417a68ee31ddd77a55a4d69b9b1153fef9e1b802377baa',
  'account.compromised.markReviewed': '26c43b668ee857cbcb98c6ec6c37e378b65c058254e88051a1c3253e032b7855',
  'account.compromised.mine': 'e4426fdd82bd3641c00e48fad08dd4fdf85f71ac1408508011b412a6352fdc43',
  'account.compromised.reportStolenFunds': '0ca5306720951781c7a55b6de40ac33ceff50d295c2a90f9984ad0e5c7955c0f',
  'account.compromised.start': '06715f6950d7b425f3d1d3fbca797f586673443db54df783fc1fb4722ceaf2d7',
  'account.email.begin': 'ed44302b8d950e1420cfb09bf646d2ce855fe681b7868645f1146861c247c732',
  'account.email.confirm': 'ce2312069ad4e186855d577abaf9005bd9b136a08fc1b614558e274f4eea9aa1',
  'account.phone.begin': '1f94cd00a31f2e0dabdfc7b82e5a9f89b1b5c97430acc7c7a63a9d0fdb4702ab',
  'account.phone.confirm': 'e90408e9530b6af2284c63a9010a8555e78e7af5463d6b56a0a75c3ddcc32eff',
  'account.phone.remove': 'c305098be5a3f1f11ab0e8dddacdf630b9cd3e2709155e474d64b0ed318778ef',
  'account.safety.clearExtraControls': 'a0d411e2ac51cd42ffd38cf88bf191f9bc90c4e090e39027881afda4d4ed307f',
  'account.safety.read': 'e77d83491fe5297df4d1180f5fd11c1e19f069cbc80570b68aa34e88e18a3e38',
  'account.safety.setExtraControls': 'f34ccf48673d49e5279795f1ae91b396e1ecc8bcfbd6ac90b4dc2f0334d60341',
  'account.safety.setLocationConsent': '7ac40f4498f661a5b2c664419f6484b084d738b082124a10fa8ca666ac693ee1',
  'accountAppeal.decide': '69b87ce130dfb3a8599a9a8bd4a2a8918738bd347feb9e1e6a776c3b2ff906b1',
  'accountAppeal.mine': '2ffd1d0d602ff6de90b808bba4d27ebc4c4c7a08dd59228a9e94e23213ddeb41',
  'accountAppeal.queue': 'a9aafe75374180ab3e3dcb8a5c71df7b94a63b50cee1a5b38fb2fba783683a06',
  'accountAppeal.submit': 'cbf65e0c29be318237e8fec01b3117cc7887a3e7ecd027e2b30e88db67a2b5d2',
  'accountAppeal.submitSignedOut': '1ca722e589037f985058d7e810b86b86b4952e21bea9a42b3a19c146f687eaa7',
  'accountClose.request': 'f33e291b989286c24eb0b2e3de1cc9ac4338bfb57231b38a37092662f758b566',
  'accountClosure.cancel': 'db54b6b0386966837cd5fc3c97adc9d133b82a5de141d543a34400fb49285636',
  'accountClosure.check': '826f1af8f248dcc7a4571d3c72926d76a43188f6c339353e27b473db616fb666',
  'accountClosure.request': '1196c1731a902d94ba818b7814d944745dbd7ddcb672a7761856d1d573c9d5c8',
  'accountClosure.status': 'c3584cff2aa6fa48d50c990330add7d6d76e5c8dc7a68b8e9307683009f8780e',
  'accountClosures.list': 'dabd2084321879a853f34fd0f578fc97fb1762e881c03badf8a06637ab8fdf3d',
  'accountControls.archive': 'f80b2d7a6533c8b7aac0af4a7c502107c787209c53beaddacb59e1b3a522a504',
  'accountControls.archiveHistory': '6a0b6261afa11da4015f77617c91537ab5833ef3ff9da8fb7cf9d0728708111d',
  'accountControls.archiveProposals': '784be419a5fab63dc9355c31156c71c8caa66645d19f04e5c351083b970b70d2',
  'accountControls.archiveState': 'fc3fae7f9a7e4e38816153a1d1a576a1303a32aa88124274915fbee5826ffd02',
  'accountControls.change': '4d98120f6498c5b41d194d7def9bf84f574122e7cd36c635ed5cf756cc933581',
  'accountControls.changeOperatorEntitlement': '0c807c429f3e62887d36317d08365839359a089c2b98de1373da3302a6930608',
  'accountControls.closure': 'a390be36c59a619b3141b90271440c9839165606563bfb2cfd379630c30a3e2b',
  'accountControls.closureHistory': 'e19e04d9cd2d5412ad01b2b618708e0c08975ba6ee8629beec281d6826e231ca',
  'accountControls.closureState': '87acf59892c56eacb761342781cfdfbaea8fcadb46317aeced023368f79ef5d5',
  'accountControls.currentAuthority': '00b10d822fe05e2aa7368adb8d4312c32969ec406aedd19b65436a8249af6a11',
  'accountControls.details': '88e686b834ef520928aaad526d8fe5ce175fb4aa30d5c0ee7a4942563b436036',
  'accountControls.detailsDecide': 'ae38b4d2f17119dc432366cf5904d3446b3dfb7923cf1dca9d295b66ba4037ce',
  'accountControls.detailsEdit': '6a857eeacd08f5f8d1e34d0ccfc83f671c4e1ca7ffa20a54b44ee9f49f83b44c',
  'accountControls.detailsHistory': '7478d150996ac61178fa4b34f6205d150c0ef312a4c229502386c31d580b56a9',
  'accountControls.detailsReviews': 'bc9bb52d9f0143ea983138af2e48607682f9bed7c5db1519fc5f42ec70f1eca6',
  'accountControls.getState': 'cecad8d851eec9970ad95167aac69dadcf769929614874601b5298fb135a5075',
  'accountControls.history': 'dd6eb78f9e8f4abc6ede73aef2879aa08b156af6b0208c7bf97d3d00baf1ee09',
  'accountControls.limits': 'b81b9b1306c27e94236e9624111145b399ba9c2ecd559dfab641cc28fbf0f148',
  'accountControls.limitsClear': 'f9c8bcf63531bb8dededff96a329886957fa9d9a661148970ffe738692bb7f17',
  'accountControls.limitsHistory': '6ba3a6afee59e3209936ca8eee5bfa3d7017c134c377b931d86bef34c0707a97',
  'accountControls.limitsSet': '71aca2bf11e3ca869e14821cda1afe4d02681f5ff9f02c88b890900055b7d413',
  'accountControls.listRestricted': '7cb583027ab1e8dc049fad18e128137fc78d92d644600efd7459a374bd625267',
  'accountControls.operatorEntitlement': '289b8fea37094b2cbd10d2012435737691329b6b8fbafd4b04a9757a2316cf48',
  'accountControls.operatorStatus': 'e21e962f074ac9e5bc117c3718ad5e96e334cd18d1beda5b0db8bad2bfa68e5f',
  'accountControls.serviceOperatorEntitlement': 'd382fac2adeecb7d3399ccb1d49fc3880cc441ea82873f27a73ee2663128daf6',
  'accountControls.tierHistory': 'db9ff18f24e6e451e1435c62fd537b6bbce13c888765f692ede67aed863ccda2',
  'accountControls.tierMove': '1c8d040cadf220e58f249ccda9eb4d6fe4a026b8a46b40cd51cc97458a0723d2',
  'accountControls.tierState': '34b51934fecdc5de5a827fcf47fe71640c313a458680005a4a63b07a89985de4',
  'accountControls.tiers': 'dfecc9c3b0dd3322d906c163e57b112e57820fc5d691bff0baca7bce904abe75',
  'accountDirectory.counts': '51f6f2b2d14ce934908ca17b041aba33d6fc430d4ed6579f9b54c7308e0f7986',
  'accountDirectory.handles': '506b6c559b86dea0841c21096b9e244109c323b9d4b20482d02eb8447682bfea',
  'accountDirectory.search': '5a49b310661a399ff1587c383964ddbb7939d3e0441dfd6411f85bfb4eaa8666',
  'accountStatus.mine': 'da11cb491d6f97571ed0b59a139aa6874df6f3101308500430d578405b61ac49',
  'accountStatus.of': 'dce3ee1a2832ea1f23ff9f97f8facf2a3efe2597246bfba9659a86f2937bd778',
  'actionApproval.approve': '67dc7d3428e043fec96d8852cdb5f53e3b60f8e660586196072071f223d22d78',
  'actionApproval.consume': '58c61bbef3a6ba8d07ebcffd2787048ed8a90f5c58eb013ed4521a089e3fb2fc',
  'actionApproval.consumeForEdge': '23ac668aa347c4367fc4050849b4f3e38494fe190ddc617249bafc87bc3e9dff',
  'actionApproval.createSamePerson': 'b6efc71f6ad115d0abe04be02e6e5b9a3bc8fbe428268a85faa8134b8edca5b9',
  'actionApproval.get': '9bfee85831602a37f0f96d6fbd6164d0ef3622d5dd80f7fb4468f77b0359e80e',
  'actionApproval.list': '5a50da4e4cef39a3f2c2b069325041bf6e9fdc8d44c76c18b1718f6b0ab8dfc9',
  'actionApproval.policies': 'b27ad62e9cd498b50ed810df91c345cb063a7b1c01d2dcc8ac35aeb394df1642',
  'actionApproval.propose': 'b1b57d609da6ab814218209773d248a7f5620f6e8dded91e72e51e22130f7210',
  'actionApproval.reject': 'def6c686c357f4e84088379ef40a4d72b0a9bca4cbf960e4b75e40fb5cbf00fc',
  'actionApproval.revoke': '6d26a487e6ccf8797aadd1bd988105dab0c067c6ccd6175336548e67f828b9d3',
  addOrgMember: '2cfc1529a0138b4b82c45a2015ff963a0a58c3d2d03c518cf8bfdc05fefcc584',
  'affiliates.accrue': '838d1aeb273ad8ce7a7945807de0e5b05ae720df37b323071e1f455cb1fd8315',
  'affiliates.accrueDryRun': '2ae39c76f01983795f09026644d950c9fd9c07172f4c32d28c1c68d037089848',
  'affiliates.applyPartner': '6344d1667edb6f4b99fe64d063335bfd58cfe3200271a2a5280d76ca92c08a42',
  'affiliates.attachWindow': '062b2ad2920c71f2b0b110340e3352c48f5b09d8e2ca83b04877e49ecd33e1c4',
  'affiliates.attribute': '020ecc034a915221f62a6cd55ef8ac233a30a9746c18a80441511d749d68a782',
  'affiliates.createCode': '2cc0bc15fab85ef8891c6f5d12685d2f79aa58866db952e50f23561995469089',
  'affiliates.createShare': 'c4702e7be5e1d30eb7441f87688acf4eb23bdfaf684635c8b5c806421896b1d7',
  'affiliates.decidePartner': '25e23bbbb2cb7136b6f59cfbdfe3d2c57b5afc75d304c8e9e2bac14a80226c2c',
  'affiliates.decideRebind': '70e7515dfa99c39821dd8e350ecb34de1ff2aaf384dc8516199878512c28a107',
  'affiliates.freeze': 'e71681f94e22a724754754a81f31fb7642c6d6ed44dfcee8da370e40509b57b5',
  'affiliates.freezes': '2f93e26d374532977357f711419b23f4d67a3c496b180dfd9b6ec829ca887da0',
  'affiliates.lapseLog': '6d82aa1956c3edd4f62d255ace67915d0c141a478578db611210b44380e74fbf',
  'affiliates.members': '7be114063e49e244b7e6131303ddffa33d812a61c17eb426095c3816c20e78c2',
  'affiliates.myAccruals': '17a497935801d4a9478337ab66f3ccd3f3c4019273d8e7af3ead90d8a1b9c1b2',
  'affiliates.myAncestors': 'dbee777bd2d5f6efa51b22af1a5e3e3a19fe7fff26f3420ca6835092b8fdbc31',
  'affiliates.myCode': '89ecf8d8d72758d515c6d4be55d9c772403f1dff21425924c837c7ab369a5d5b',
  'affiliates.myLapse': 'fd809942c1876ca6ab69675a79c0f348028365c0882632259f720888e21fa98d',
  'affiliates.myPartnerApplication': 'f0edc55d2e427d86c9573e9ad7c1883fce14c3e430d6290c3bbac8285340acd6',
  'affiliates.myRebind': '333f7ae6db12f6ad66049d1913e764e1369ce1e3bd273ac973168048175716e2',
  'affiliates.myReferrer': 'cc6a5a63e1945c832872e9e7d39eb8773cee5d982d111aaaeed693c9a576f7ce',
  'affiliates.mySubTree': '68b93aa6ce7fcb576f20b2ba5c8c9b9c3dd9343dc5133695abd869b5dbe725bd',
  'affiliates.node': '234b039944c5ba88a436445f9e49f028e8d8c7081c34925a35cfec9c392d7df5',
  'affiliates.partnerEligibility': 'cdc5612708bc25fdd8deacf45aa3f2193f77dc1f696a6d34bbe829aa4f57473a',
  'affiliates.partnerQueue': 'eb186bbdab31349c2e9f2c81580fbcd926e3f6827de609f746bcc25cadbb5ced',
  'affiliates.rebindQueue': '762f44804cb26b3d093ecc31ea6707611d02155f2d8c15a27f620ba251a909a4',
  'affiliates.requestRebind': 'a11cdc55f2b311c94043f19d03cba57441882705c2d1fdc3ce3b19be7bc6bcc0',
  'affiliates.revokeShare': 'e88022c2ad3d1bc2dd0d19e8b934665cdd308062d84970064c6a6288df3d7cc3',
  'affiliates.shareHits': '3c7ba2284a345b9c76650e44786a06880277dcb14b5269512eddd8b0d21fcf6e',
  'affiliates.shareStats': '0617c72b913fb6612e099f637f50a364449cf1e10921530f14a8dd060ad494e1',
  'affiliates.shareTag': 'd7885ec1f1b96dabee38bd075f5a0dfd2f1b19f05de37fc3baf9fbd32e360e0d',
  'affiliates.shareTagHit': 'ad394744be37af77178f1e3c5564dbbe625f1b70d00ce01b9cbb5500b66fb6db',
  'affiliates.treeStatus': '503d9d07dc78afbd5472541a2cafdc3b82d20f5aa4540505c0f5044fbad16203',
  'affiliates.unfreeze': '23c408bf5ecb10d4013f06b316719c6aca71e14f7e3dad03a6d348adb7e1cd5b',
  'affiliates.unpaidCommissions': '8e1b7d097233d5d0cbd5740272ca5e9d80e5108f7a5b46e59d0d7c508b319b03',
  'affiliates.withdrawRebind': 'd50441fed689b2774b2ec1b621204764812cdb0338afee8c69d8b53b984a22bc',
  'apiKeyOps.revoke': 'd6e875686836e156633059d1366497ab8a9e13c25002d5e519d88b472eac68be',
  'apiKeys.create': '3b693a3cb6c2d50eb353bb6095496ed71166c9e2e05f60f1d1aa0f0d1a239e23',
  'apiKeys.exchange': 'd59b5f2e259b3ff370d5f2e7edc5ba7bd612826ba5e75196bcfca77d474b28e9',
  'apiKeys.list': '21913110918959d93bebafa5999c9fbbafa795f1e85588e29a97abcfd1564e65',
  'apiKeys.revoke': 'a21c673fdfd13285c78ab4321a2ff6149f6584c05d200a91d0ede51fe2d84cfa',
  'apiLimitDesk.queue': 'f4e4ae3adde3e611b32608605713a9ac233a1d9442a60f347742b823e9d60d15',
  'apiLimitDesk.review': 'c6e85efb21d9ffb84460c648a993f1af124006f2e0d006ccf25c325429080737',
  'apiLimitRequests.create': '545d39559c4b53dcaf20535326a721732b2b27f3da1edb07c3cd4c26ad4349aa',
  'apiLimitRequests.listMine': 'fbff8e5df8445c957685d2b16b5abf6fd43409c30891ee3ca63459b0fa162611',
  apiRateTiers: '09aa9cb80efe9418f573dca4136057692407f2530b27658d5913761d75202699',
  'approvalPolicy.rows': '3cf7ea75f00cfc792aaac436cce0771a60d01c989d64e513f1969950b13a5ab0',
  'approvalPolicy.set': 'c744ec3c1bcf9fcca98f831aa6c434c4a4f2e425d5f699760899ac9075c370b8',
  assertApiKeyAccount: '74ac0d756faa8a9842c8d8007d3e923d5f23ae7e95e567dcd01d2e677794ccb7',
  assertOrgActor: 'fe7ccbb7de9b2a95620a3f301249c8de7d9ff4ff75d271dd74943fb891f8077b',
  assertOrgPlace: 'd9d4173deeb513a85f242bbcc171b51c6e0ff15db4a31be815de192c228545c3',
  assertOrgRisk: 'db8fd0766018d9ec3cc4dd9772e32dacaa651b9f578e6ec15cea7dcc207fc61b',
  'attribution.assert': '3657cd2884a03d62acf1bb5830cd0929c4692c910bf14840a4bbbfc5eb4c52ae',
  'attribution.exchange': '44ee9455ee31e3becfa6059365446b0c8421440ff0674bef4df07a5d8444bed6',
  'attribution.mint': 'cc39c7934afbe9aa26ba082105c2667c0d5d489ba9ba10d1933e98c4ea9bab0b',
  'attribution.stamp': 'e7753f03cbe2ebb789cd6307852f17f7b25a0586c7a23840d5660c0067f26822',
  'auth.challenge': '6d7f7f306712fe8bdaa03779dcb72ac0529ff27fda7829cf1e132e83e3896390',
  'auth.changePassword': '7c41b9f2508416be78b2c0b6157e2ba89674766cd597cc010f65562c26a65d27',
  'auth.completePasswordReset': 'cb7946db685d9367071d4a3d8ea2c38f62de0b6a60b6cbb257d4ea1d3f08fc59',
  'auth.confirmEmail': '86c52686bb523100b5653983ca084f86831d5e527f3c32762a4f3205a75d969b',
  'auth.confirmEmailCode': 'db6c09f39135bfec555dbea18b1ca2c2b5f2d8750a43e92d87411f4c814f1e5f',
  'auth.deadLink': '2ae4b9d2f9fe733225676dd0febffbbc7e88c2994be0a585d48660586d9af7b7',
  'auth.deviceApprove': '5639e94e187a02150b9c4008cefca154c3f4651ffbf23ce14ab0bc86727dd7ca',
  'auth.deviceComplete': '82637bab32476839d42395fb7e96fa8c71e536e75ec83f613ead57cd691f0715',
  'auth.founderEnrolmentStatus': 'cbfe01f03c4c6baad9ef83d049778bd7ef2ebfc0b4863c0a1e7434f6f35bc1dc',
  'auth.login': 'edcd1851f3a4f0d9bded02964fb9c5739dac24990c546a447c0190a0c5f7cc7b',
  'auth.loginCodeRequest': '89d7cca6c5fa8540ba8f4e4830b60c1cc83dd0fc8e0f8f153d11246f9be8a2a4',
  'auth.loginCodeResend': 'a954f9e65b68c16bde64c8f6e6ef88416058e9cbdc3c2c9235962a105f006e38',
  'auth.loginSecondStepPasskey': '48af5165440dd80fabd0440877e604932d8bc0458a155a8e0a5f5f8ed3e7dc4d',
  'auth.loginWithCode': '32388a8fae48f9a59d3694f6c619e2021252c499182ead531184ca01a778a7ed',
  'auth.logout': 'a23c254f4c55f26624475bca8606cb45b81551a6513a00e581e6fbb255ab5dfd',
  'auth.logoutAll': 'e25ddff5d9be5e9732e6b6f60a5178f679af3c5aaa2a6e3881b1b37afa5c2e57',
  'auth.oauthComplete': 'a35fc991fbbc97ba8fe8be38d5e7eb8a4090f99baa2d7aab4dc5f6164b6c0c7f',
  'auth.oauthStart': 'c09c12fb42ec2c154f582f357b951cba567fee85e7b4ba9dc94471a7d0b74b41',
  'auth.ownerProofOptions': 'f2fefa2c8d738756d61b4e1cf3e2abbed58de06602b0ecac6ccd5f05151c0586',
  'auth.passwordResetChannel': 'de7d67c70472eeada9bbb5b97dcd1c227679f61af7277f61e2848c54e4a351a1',
  'auth.passwordResetLimits': '78541e01363b3c73c4bd97876bdcd9626a8dded0fb9787060c31fc2263869ed6',
  'auth.refresh': '69fe3082ea42d4cd9f40753fa397583948400c211936f1cc20bee103093b5bc5',
  'auth.register': 'ef7e54afe5a0eee4354bf2598968975cea9e8d4328057cbc1f1faaea1ba29be4',
  'auth.registerFounder': 'd1689a575272e7afbb4b1681bba86e64dc6040a17f5688556de89cf9063cb685',
  'auth.requestEmailConfirmation': 'f8fe5c5826d476e93d1c21f2e72935076feb0052faab3c6a9b6b614a1645a444',
  'auth.requestHandleRecovery': 'e610f0e57bd63c7baa6d1910106241e03e1ca3c7ac0a81650592559d0b35d930',
  'auth.requestPasswordReset': '79314e7779a0e01674cad4028e59fe92eba3fd9365e176258af1198e42319cb2',
  'auth.selfFreeze': '28e3b6ff67c421e27e812c7a90b53d39130ca09520e8e59610b991465002aea3',
  'auth.selfFreezeStatus': '6a23cdaccf2c034d6efc494aa6f967ae3d49e319a4bccb7509c6410455dde5d2',
  'auth.signUpFinish': '9108d29c12b7e507adeaaac131a5a5cd7cf759e1b024127f7bdd36c99e1978ad',
  'auth.signUpPasswordScreening': 'c604541461fa64bba505bf0110433c823aa8893a0961ce39dfd10262c738a15a',
  'auth.stepUp': '5a1972fc273536c494678845c5b54103b7083c7e448e7fcd7a70604c79827fe8',
  'auth.stepUpOptions': '05baf61b7f01ff8a82eeece5c70f424ea6e193ad546f54909f71b2ae72c11281',
  'auth.stepUpPay': '9304058089f5d52b280f84cc90822e26caac0894dd09b08e901c27b21bb960b3',
  'auth.subAccountSession': '232c01e0f9ef1f7d19ec71c196a4ee37d538b7777948d62f5c997d392db82894',
  'auth.visitorFront': 'a7c5785c7feda322a2065823a7e093782f1763333c47160eadcacbd9efa5e538',
  'auth.walletChallenge': 'facf17eca08c004e47962194d4ab634ca99f05a58c887b152ef4fd1d2a02dc16',
  'auth.walletSignIn': '0e783d7674e6e5db9e03e64b421ba8308717e5b465f504dfc43f22987e17f6cd',
  'authKeys.removeOld': 'd2a636efa829660acd6f4edd4d004fc88bd2c1965f9e9849d2c401399228d22d',
  'authKeys.rotate': '0091d7aded7f78052840c8d399c8a1526b34266095bda29c35de09999e426535',
  'authKeys.state': '31bda13e8fe68debbc066396b28728390fcd2ce3b6307774bdf64f478a1d354b',
  beginEnrollPasskey: '8cd663175b5b5e279cf26def584717fb4eaaac5b572fd95cb314fe726417324e',
  beginVerifyPasskey: '822087f6c0473bbeb70f8402a0adcb9681cf992927cb4e729c9ad96bd539738a',
  bindApiKeyAccount: '13adba08cb012a83800125e1af983cdb40ce1a93dd867add007bb8e218b8cddd',
  bindApiKeyIpAllowlist: '85502763cfeac82c83b0d910b2ccff52fb5558a89b7e854e32ef928bc4521746',
  bindApiKeyOriginAllowlist: '63cb3d3485783a742b4029708d5a4320794fcfd45cbe3d9bf4c694ebac5c2e40',
  bindApiKeyProductScope: 'e52697285cc221d1c410e9b009f5909dda11006510e2551c8536dc3d9e5b7ace',
  changeFeeTier: 'a34c93a83a87a7704f692e3dee00a93af70ed8724fa60c8298164fdb5b52fec2',
  changeLimit: '314f02a4e93172090d4dcbc959b3061bc515f7eff0d8615737c376f0a6792112',
  'compliance.freezeIdentity': '64be2097258b4ef9cfe5f95041057cb544a280f309e6ce09c438460846978263',
  'compliance.unfreezeIdentity': 'e29367f20a72a0b8c4a6f14323d14d430acf7186f5aa93418a4037e24ebb7d8f',
  createDmaHierarchyProduct: '1625cd2cd307ec52e91b71a4942f730c4dbda8fe42f675d02825ac5c38609190',
  createOrg: '5e16a0049b3319e6287e11cbc5a3ce196f3674c6ea5f142e2b53910675606a9f',
  'deathNotice.confirm': '3bfa57595fe8c6794b21e5fb9cd9f21658728a9bb9d2afbe51475136e9cca1c4',
  'deathNotice.forAccount': 'de1232186b000804ca1f070f08b35336db16ca880ab20bb99fd71a5c179c2864',
  'deathNotice.record': 'fa638d5c0172c13504deb80cd44c31dfa0302f1f99e1a7ac12c5328504fa0245',
  'deathNotice.reject': 'ab105aa2348f42fba03c180e08df25dd5c81c96e5d288b252ed81fe3326b76bf',
  declineOrgInvite: '8eea6b399b8d407a1d3fe22c2357b95b24d94388d9246e01a5612bd18e6752bf',
  'developerKeys.approvals': '10748b081d5322a6c251f9b695c48ca28cea32b97c5929f763af6252aa10a67d',
  'developerKeys.approveRotation': 'bf726edf01d59b987b1c88df05b0fd2024eeb716a6cb744f15806b2a248a2fe0',
  'developerKeys.calls': '24c5d526e2962df4f3f61caff6445fc37292d085f9da6735d4d7eb90ca8b7b76',
  'developerKeys.create': '187015b42408371ffefdacdc132822853bb41bd87aed4b57caea29fc5b2cb4d3',
  'developerKeys.get': '5aaac8436acd1fdc92458e31281753bd4640358c5f38595e38ed9abda0a266c2',
  'developerKeys.holdAgentAction': '09fa1098283cfaf2f280791208452080ae64d3f42bf2b3309d8973c3f275391e',
  'developerKeys.list': 'c2b39c3b787861cd56bee33595a450cbfa91f7498b6d671c948ed5479c6dd31b',
  'developerKeys.operatorAudit': '13e5b9c649495c9fa4328fb99cf0be838e963f3d787ada157c2712903d6f1f71',
  'developerKeys.recordCall': 'f77a05122aff1ddf022345af7f971710269181fd98d876bd70f667027a062bc9',
  'developerKeys.reportLeaked': 'c66cd6c3a871a81ecc9674cb1ad9f65284623d59990c7915174132c49204c743',
  'developerKeys.revoke': '16246bebef91791d140a60c3fd821296c3574ae6b57c8e2aa2c241a760fbac3e',
  'developerKeys.rotate': '60b2779eaa9f2b3a8930ea7706277058b310881995ddba7fc80e5550b9959ee4',
  'developerKeys.rotationRequest': 'f7c785bacfb17ae30b010723f68d421f425f9b7bccde61bc5ebe07131cbae9bd',
  'developerKeys.scopes': 'c80877a79cffc287dc0a097fd5b6bb6a241d27a89bb005e88f65b5c784e008ff',
  'developerKeys.setExpiry': '435938171d3d15f243642fad536f47a944c2cb3d1fe9514583df7a2b666011b9',
  'developerKeys.setTeamRole': '07f7f9fa9a6afcb20f77c371fa6f543e1d39ed404898feb81b9815a2b78eb809',
  'developerKeys.team': '4e28972060b35162053dcb0800ea05ac9078496a21a64fbb49092f0e9260b89b',
  'deviceKey.add': 'e279a06a54597d7a8d0e37c218f8f757eb015fea3c3d3135b49e5e0979ac296c',
  'deviceKey.challenge': 'd2aff74d7a09eb2439e31407207549b1be76d32c631dd3e57bf3a82c368c120f',
  'deviceKey.view': 'bfabc4593df8ecf408478247574ab65e3cf29586fb9513729c770583e89e8e40',
  disableUser: '1c4c4951bab83e087badfef19f834540634c0de6f8689d5e10f4ac42abd3a7c8',
  enrollPasskey: '93022470cfe388b4993548ce50a433a6546c53c675c8e69b6f5177c6ed1d5c46',
  exchangeApiKeyForAccount: 'b87d2c28a2f03362aaf52ff8981b66b91997340ad80b7851463a3fef4c62a5cd',
  exchangeApiKeyForProduct: 'ece4ac650ba8d32c17536a8f92fa807bd6b2bb27187e6e9340bd770061dca1d7',
  expireApiKey: '3dec982c70112922b9517fcb2850f7f7567a17d8cf9769d39e3edf219248b3ae',
  factorStatus: 'e07c0b8c9e8a518ab995a317edf20c65acff14a3f580e9a750d225ca103a136e',
  'freezeLink.redeem': '54ec125478b16d17a3263dad8f777d2e327f7e685b59f73e227f81d4e8318edb',
  'frozenRead.fillsForOrder': '5b70e5d36adff1075db3ee3e0d54ed52eb9967cb603e6822ccc50c3d7c905310',
  'frozenRead.open': '2f06f3a6b11c8493e18c5d09f0b2602c33bacf114b500e041551c8ac0e1d7fe9',
  'frozenRead.place': 'c0bba086748760ebc89d5e48b03242214dd1710ab28700e33bf1519727102901',
  getOrg: '3fee8b09e7139cfd333879278a60433a5a20ad38e005b010009a6148ba0cadcb',
  grantOrgRole: 'a586d5ea2535e6f23916045f1c2ce9f487e982d198614d53ab5ec53a6d639ec0',
  'grants.list': '43338894d89653d5d3d98a3be55a0b7efb5a2fec014b857545d528f69f1ebad6',
  'grants.revoke': 'e1c5683ab5b068a7c8f9a9d05869a436ee6fd053fe61b884065b18c2b6ac27f3',
  'handle.change': 'db4fd897446c55e5b2316f57f1be8409f027d376123565d5d20d78e17aa7509a',
  'handle.get': '8c942ac5a0a0d12590a7a72fa1eea9a518a1a5084b48e61266e7aea3f49997c2',
  'handle.setDiscoverable': '2d2e8a8c69a76ed160e9ea49a35a720ea279d722798237d1d5db09c312783518',
  health: 'b330fe90ac80f016b1fbbc65efd4b1dd9058f911811d22333703a48d5fb89224',
  'kyc.approve': '44fa291f9f05c1f1f996e9df9fd12721ed2b8b1bcd325c5c58807456f4f8e94b',
  'kyc.attempts.read': 'c4817cc2c09e79a300258e2c6c5e0fdfbf28d5495e056fb00e28061c7c22afb8',
  'kyc.bindDocument': '379ec5cc71e0e617076e493d435c9854a4f4b7be3651212cefb6c456f8cca6e7',
  'kyc.capabilities.get': 'b9eddba68ac09cb876ec83691e5207dbca8d88b79573d276de47cd20fc3d9dac',
  'kyc.capabilities.getFor': 'd6ad0fe12e53f4268a4521816d8e8ed7f09ee872f22d628e0a45c8bfffaa8f46',
  'kyc.capabilities.set': '3e93f25c001926b6bf535c1eda1a6224b9b652a9f060d93a690c3eeb071d8b91',
  'kyc.documentTypes.read': '91ccbbdc694df8a5305781a6608da3d0c1ad035a71a2a65d76d105ff0d3ada9a',
  'kyc.gates.read': 'e0b279f09078e46f3855f0c2f2654c3168ded5e22197d76676082e642b388e50',
  'kyc.getDocument': 'fae47d39640350ac8d2b1ca12b828aaf3c4e8c1670b5a2b5596400130df364a4',
  'kyc.history': 'fd9f6dc7352c9fb640f143a5210e2133a65ef45d7b1bcaba8de68e3fe7c6046c',
  'kyc.historyFor': '8fc612a2942a763ef465c1b295b8ac18fc3496b3b3e2bc410bc77ea95835cecd',
  'kyc.levels.describe': '05c7541e7327ac70e2c01961c26bd9c356f80a7077a84f6361eb71fe23eb01d9',
  'kyc.listDocuments': 'bef6f3ef823da84514cf7b9c6e48fa3d1947f5508ee7b4527601830651b8b999',
  'kyc.pending': 'b90f847313e63839d50d0bb8c1180c071e51d4e54792b6869d791c6af7d0cec7',
  'kyc.profile.get': 'c1802e37eddd58a921a317fa3c68c6febb949dcf196240518c41b595d46870a1',
  'kyc.profile.read': 'b5b4abffc98dad1f68c585d5790bc19cd298137ae6158d4d9c8421c4bdd9bf63',
  'kyc.profile.saveStep': '8470def5121a2e2a84ea190c84aaec2ab9b8b54d08729f4f4fb3c43b29f959ed',
  'kyc.profile.start': '004b338655deccb5fb39356c3e86ca7449f8d2b79754b1f1f1f409f65f7edec4',
  'kyc.profile.submit': '48db77efa5505866445b26915c3799df6131942a296a2e406cc7d9bef257c6ad',
  'kyc.profile.upload': '2d380558df5a2cbaa24377bfa37173a557676cfa3749532574dd42af42a6f717',
  'kyc.proofOfAddress.listFor': 'e229e4bd61b2c772986d9ba0783ab042721f2154c37520abf3c1cd1f19b3ed40',
  'kyc.proofOfAddress.read': '264496f6da54f1db72d2808536dd29ff02b4ab52ba7160a45229f9b03d3f2a77',
  'kyc.proofOfAddress.submit': 'bce2ce54ca6582eb8014be682feb8d02a8cf38b67abf90adbb2a3a36441fc25b',
  'kyc.reject': '41e1dfe1a276fbc9dc1e7c792fb4a684850f023e06da181601f6d7a5e3807a62',
  'kyc.selfie.decide': '0fbe36f8fa1966dc36ee10f7ecd45c9e91a96603202e19e731688c6d1806aca0',
  'kyc.selfie.handoff.check': 'b298956a7777b67b7fc1e63a5c291583f7eafd3fef5f6b4df5c0116d5c9bc70b',
  'kyc.selfie.handoff.start': '21c93d0b6c7c392105899e32afc56f4b3f3a3316e318516c68b7a4b1980e5753',
  'kyc.selfie.listFor': '5dd19d029abb640d175d88fa81837ec873e00165b0d2dca28a671ce28f667afc',
  'kyc.selfie.read': '8de3850bc4cced6cdd10679a0ef89db08637a82e9afbf223d2b97a2ebb0cde95',
  'kyc.selfie.submit': '24ac8e1a95abb48fb8ad84070399291a4be5f082652d404dc2819068a137a9fb',
  'kyc.status': '6e30b7a213871ba45c6392c08dbed99c491cca12eec5dc404f4fe2fc47440176',
  'kyc.storeDocument': '02d7493b784caadfe3547e98e0a47b8be4aaf238388baae25b06f6e103b8fc5c',
  'kyc.submit': '5ad8b48056c3d64560fb74e5dcf3e5c64b6fc97d5b7c7099223ac640794ea2a3',
  'kyc.tradingChecks.read': '1d05db557afd7647cf28b62c8c2acf53559db798180af9db11b1c527a5792434',
  'kyc.tradingChecks.run': 'fdc774dc868109bb966e335cfaa81276a54d310726c44a7f1e9b39e73d3336f1',
  linkProviderComplete: 'bc9158fa092a5f9318c1a3b6df878bc798761ea35a3324e5cb4024e235f293ae',
  linkProviderStart: 'a7cf9a08e48a3bf14eb2a9b9703556b8498ad9eb42263e31d70710ebafcee6ef',
  linkSigninMethod: '8a1858c714d9d931b4ee4c32784ac6ae221ff8cd83339c6972f783106f989ad1',
  listOrgInvites: 'f4674754a4a6bf288998a17083dfdbf4182ba6eb11c49d22dad39a1cfba0802a',
  listOrgs: 'c13ae8cbbe67a5f76fa0a147536f339bc680a1d85d356b111ed5adaacb72c01c',
  listPasskeys: '6d7c1e1f8293d89a59ba86b30a472dc7219619f59cc0cd004bc3a4224081f32e',
  listSessions: '8079d9777e3b0506f2b0b37464f1e153ce5aa65263bed59add69a12c15fe54f3',
  me: 'a8926971b394a432ee593da47ec7e6ba25322a59eef8ca2d68b078f4810b1f83',
  'membership.offer': '5302aa7921585be4689d8a45949ad63507bb46dcb3b8186ceb0f946c28201e8a',
  'mfaReset.cancel': '28793f97acacc80c041bd9c5b861da8b1d8245ccb837efd75b54a8d0a6596847',
  'mfaReset.confirm': '300a6f029f8df12fc04f4461377c52e0f1e70a9b5034ba6044f3d2fabebed891',
  'mfaReset.start': 'b134c617653a93edd83df28a2d238ee55bb32067e02b9007308c74138c4c3df8',
  'mfaReset.status': 'f328db959b259752631a3d5f0c8016e57c823c8e62223eb3c2a2ee5093b134c5',
  mintApiKeyBoundToAccount: '28e7bab7a003abe0f2000f99e7ade0e1798d1a2750fe98421f96493f5a28de40',
  mintApiKeyWithIpAllowlist: 'fa650150e520ffda5f54f7f367bbd9c7f640560a8eb2d076cd67906f7ef5e499',
  mintApiKeyWithOriginAllowlist: '588e5b222a05a152543ce1c66a52fb100d70c94f060628bfb747653d86cb2b88',
  mintApiKeyWithProductScope: '242e776f2f4c41730df3d5cd614b45bbd61eb7d5799f23b9bb6f85e48ac773d2',
  'oauth.apps.list': '262832c38d37990055fe4f281e1e45505ca0d876aba5058b429d942b0200284f',
  'oauth.apps.queue': '2fdbc53ef126aed4cb8958f533317bce7d689911d45aafd6649416625bef4943',
  'oauth.apps.register': '70fe0c0db28b9b0cfd155533df1ac543b6e48f366aa65b2b24debb160153e5d2',
  'oauth.apps.review': '9d7475d17ba3b2c58206b76726ea6bc9bd17e50d554920104e7ced4b61048456',
  'oauth.apps.rollSecret': '1fa82af835ab9b00322f6dda98b61e1b8cb93e1fb987eaa1ae7150acf88a04f9',
  'oauth.authorize.decide': 'b648cc278629452bc5b0322d4ee19b29cf35b3e88f17183438632e9d9909a1b6',
  'oauth.authorize.preview': '02f9b089d1b12b05e5ed6f8546f8650c18dfcc561dc4abeb65bea9cd4f0233a7',
  'oauth.lifetimes': '2ac4228874a3cc12db1d3b37c1d32517a9a885e28f90b03c4aab6d0a9fd29f6a',
  'oauth.token': 'dedc2c9d22d52790c03bc986610d4841c2d8fff1b2574b1818fe15a75af997b7',
  'operationAdmission.decide': 'dc6cb609fc28dec176816b55b62626710684bcbc2854fc9e68b44d219cf2b41c',
  panicRevoke: '39ae2ebc0038cf345299c727fef1bf8703f26002ba5d24d000e3a61a299ff09e',
  'preferences.get': 'd031a7f2810172936b79b822cbfa66d362e1d874be474a8794a19f34cadbea2a',
  'preferences.options': 'db45435d2e6a6c214cd71bd98f178d7e59d839b19a3f1e41960bc1cec640cbf0',
  'preferences.set': '6f816b6b2430f2a80cf1241fccd77921405ad11bb3ea7397c9b8937e1ba3daaa',
  'preferences.watchlistsFor': 'ac89b39d4249945e00554d08f18c42149022dbd1ebd4fbfd35cb1413cf741467',
  'profile.antiPhishing.get': '5e3798388b2eca2f98e1509c5135ab5381fa2b4397b7c9eeaf1196ef1436bff3',
  'profile.antiPhishing.set': '87b462a629ac2117ca982a3694def8e78da54611d2b30867f441f214c375e12c',
  'profile.get': 'fb96fbd866182f96043f161cf71b0639b85addbfe7034b942ed8d87e34a8596d',
  'profile.update': '3913400f625e05a5fedf3f25f9e95c27bdba1c8bf43dae6e64a284b4b5781fb1',
  'qr.mine': '79e9cab1af10302eec40ebdfcf306542ee999fe704d8c51dcd268521008acc86',
  'qr.resolve': '242cf0c40d40e293a76d19883aef0b0dfed0de664ab191d72699570ad438f726',
  'rank.awardXp': '189abf9c19345f1c230166f325ae0feda29e5170fbf6829494d7deca585fc784',
  'rank.get': '190e854f5a5bf8bec53c35763e4d6cd7b1f3aafea7ac89d39cbc03f8ed6df2cb',
  'rank.perks': '123286724d1a80c0bdf0f129cc823f7c76faecebc6f5b7cf2f0b3c036ac4460a',
  'receiveContacts.add': 'b75b43738cc16ab118dda25f427250acc6247794c9b9531f843b86ae2593d40d',
  'receiveContacts.list': 'bf9828a812f300d93fa4f47d7614a20e72895d5d0ef096d943e4cea457998233',
  'receiveContacts.remove': '4336cf16b82137dee6512ddaaca0b5d980ebeda9dec0ff54bfed22c17602c8a5',
  'receiveContacts.verify': 'f6a6f58152f10f6c1d6e75f0a06256f90521e19bf39ead2d2ae95c1f588cf8f0',
  'recipients.add': 'c00d7a5be0b797c14fdead2cc60f3f80ab1e68cd475f8886bb667a3bd45e83dd',
  'recipients.list': '6b1e999f53269f05fb0fbed40648d51f480c18801a887980f14cf466243c71f1',
  'recipients.remove': '42d1e38bc43a26eaad1f1ce7663a20720f1a32a40c12977af8c483b5196fbec5',
  'recovery.keys.add': '0c67ed2a47144fa5d018a1713ef2bcdeb53695a946146cc96f33c5e1403a1313',
  'recovery.keys.list': '32baa929051f83574dd3aa13617ced6bc71371e0d841a1eabe33e75be66b5e63',
  'recovery.keys.revoke': 'fa49a0c4431c5783790f83b6fade96f0a676cf276e838dbdc6e76f3889e79fa1',
  'recovery.plan.set': '454fbd4f501821cb0b52806ed4ecdd6a71dfd402f081006ba51f2ef3c8667405',
  removeOrgMember: '52cdf3ab30b167b156f3b900f4a9945c2aaba17c7b12086c0c60d89138526ac6',
  renameOrg: 'b956fa710e90fc08821b8128dcb0afadb6d29fb3a46aabaf3822e895887c004c',
  renamePasskey: '7678f15c9498091f7d549c2b4aff8590f5d61ce664ea43cf74781128c33c6985',
  requestSigningPolicy: '9a4cfdb29e72df71fb3f80f87c0bad11b1d7c8f8901d805a7ccfb04a0e546267',
  revokeAllApiKeys: '0b29adb2ced6344aa43f7b414a1909899837e739052765939120e768b978336a',
  revokeAllSessions: '5557be80b735db0b2975b4298e7e0476936092c2a147758f7aa97ec9a9144299',
  revokeOtherSessions: 'd2828002188205e5896be4b01c3221a33eab3b20a09077e86dc7b799ae3ded33',
  revokeSession: '0e068a3ccf6ea811faf9e06060bd43fbc72a0918a14b6c0fb57414bd422dd3e1',
  revokeSessionFamily: 'f639b9f2cf5861992c406ba04aa4d5d9d3bb959fa02f2a3f914fbd8451e273f0',
  rotateApiKey: '57652931e829a30bfa22fd90aefbc3477cfbab87be67d4c134dc49c8f70e1f52',
  rotateSigningSecret: '3586837866ef34de5c8105678cce487cf27fbc94ac3b3529fbafa6c912c13402',
  'securityLock.read': '11c19a415a37d41bb3879277d1179f7366bfec96e668016cc2edede26f861f4a',
  'securityLock.requestUnlock': '18e46b6d9cb0cefdc8b8c7f3e0b04ecd5c03bc71fabbd802509b7d42bcdf843a',
  'securityLock.set': 'f728ab32bf3191c7b00da5d98311c2f88124de5925512fe873a4922fa20d5f22',
  securityLog: 'fcc2d2b5238914d93e118df26f48a0ab2708145169d473c5c53d4593d6784ba6',
  'selfFreezeManage.ask': '2d92a29e8b49395840e6fded80ea9247092fc2003bf3da5942185e971808bfb6',
  'selfFreezeManage.lift': 'c14178059286f83c7d801e272697b20cf7f9b4c1b07bf0272f401860f6d46266',
  'selfFreezeManage.wait': '3f371979f6a9ee385f349b099f7e67b064400459225f8f30d367ee2a84e675d4',
  serverTime: '64fdd1e55009cebb2f044f986ded058cee1c8de1f17cb3cee96f4d13d1ab80b3',
  sessionSettings: '2a5433b3b3a3ee3c997d536b19475adb6f0c934f67dc9bc3bb743a0f5c1a17eb',
  'sessions.listForUser': '37ae1b3d30fb7efe33720e1c60085e5d03d44d2bf1e6c98cb08cc6d32d2e8e3c',
  'sessions.revokeForUser': 'd64c559f3d598a108e0d9f2f0497682c460df2a974d456e2ad93e2fd76819e12',
  setApiKeyRequestSigning: '5f3f530a760d435bcd98e77d11b7ba3a051df985fa69310efa8eb29942e59a83',
  setIdleSignout: 'a205a51376c04ad4cd26b7cfc7ce9942512035c65aa8d9e6163d56dfb5d51992',
  setPasskeyPurposes: '5cda3c6d335ff948103440b25a33b4b30f2172f9ea5ca451c2d08484bb60940a',
  setPasskeySecondStep: '87e14d89b721932935ed1dab57bf398c76f9079a0f0117afe3f6faafaf78a3fb',
  signinMethods: 'e5bd120b49dc160698282f4a4b094030e8659c59ead9d3e851e97ffd7b42d04c',
  'staff.acceptInvite': 'dab4d2200945d495e37199d9fed6923e55525416a004f66c6a7e8ef16c5ed785',
  'staff.invitation': '75792f19e658412bc81541570cc3629a6c2ba53d79270b53703d6357a9b4146c',
  'staff.invite': 'b0ce7f65bd60b60818cb040be7fea25f7f325d200bd731b1428084bc1c47a693',
  'staff.list': '712c85597e5b4e974734434af0ed93bb01a16751c3820a29eb56ec4588496dc0',
  staffTestStatus: 'ce82aa60be16054595cd5f0502c996b44ab92dc5ef909e811d67450e9264adbf',
  'stepUp.begin': 'b58fb7be8dd864583f46d36d9bd5fb153cc7f37f135cff6d4c410d38ecf50cec',
  'stepUp.complete': 'fa75ec148c920315883c6e2ef039d8278a7a7d95f6d191318af60c042b134f23',
  'subAccountFrozen.set': '94f330ab74945f276b12ba8853bb8bf4adab4ddd9cb703ec486e8a9a79780370',
  'subAccounts.assertOwned': 'f56cf2239ced87141b592a7d6f1a0875d03581c5b1d2611d200e5de06bae8a06',
  'subAccounts.assertTransferDoor': '1a52c1bed32ba95da4164f13719bb822b14a92955c1b4e0bc5b5945eb7cf421e',
  'subAccounts.assets': '8dcb6b5af6ba291f2f43a6f05055d1fe0b7fd137b3fbc017ea19fc48f33ae37f',
  'subAccounts.create': '09f38f89b36fd0974e7d901823621c17089de1bd0804833a5de78cd7e93a3274',
  'subAccounts.delete': 'da72a5300a40cced870f5190f31ba0130a457b3f96225fd9a34dc32b24a9e274',
  'subAccounts.deleteCheck': '9ed3ffaf9d747940f6a07238151413035222cc7c42f3180c9c6e10fbda994fea',
  'subAccounts.getFeatures': '4698769ce725a523ace1575d0ff1ff5079a1024dad08579eff1b0d8974d9ca28',
  'subAccounts.list': 'a761a2792a12e6203e60832ec7d0a180af34c5b066576d874b53db19f376706a',
  'subAccounts.setFeatures': '43ce5973959fc34274d1feff480fc130e8e77bcb4d3ea1d832389b5fc6215e4a',
  'subAccounts.update': '585664ef5b70cb323d80f29d3ce1abdb40747353564d218bde8bcfd79035fb23',
  'supportRecovery.cancel': '307c2cfe36e316abfe30138e17f1ca4f9b8181687808b9de9a81ceebdc3529cc',
  'supportRecovery.case': '8e9c170b6b8675ea1705aabe6c3a8ac57428b6c476ac3b82ef30425f0a575dcf',
  'supportRecovery.open': '9ffe015478aadd663d0943d447574a52ed97bc52922cf1ad66faec2a0cfc6d1e',
  'supportRecovery.redeem': 'fbb31472cbd367ef7955a667b4151c4f3aef77b0dbcd9cc9d840b6b459d1842f',
  'supportRecovery.sendLink': 'e7f49333516964caa9e6e0ff9b4c3595cc2681c20a26c531cf57103fccbacfaa',
  'totp.confirm': '013122f8162c754c57d9d37a5ba4ebf2a94489ac8753eaf777a1b7ea4284986c',
  'totp.enrol': '3d2b7eb648b0910e3fcaf4fde096c6972bdf1e70178cb41577bea93ba279eb55',
  'totpManage.disable': '7f6908037abc5868cbe273a4df41854542dd5978daa5b4735c0a1652e65d8156',
  'totpManage.rename': '5212db4d246265f83a8167cda1933ac098f5ee940670c173d34033b784935503',
  'totpManage.replaceConfirm': 'e81ee105633cc04872eda7a7777b2279528b5e4b4729073ca42347cb3c33516f',
  'totpManage.replaceStart': '2e31f0a186d26554b2b1d8d97ed38341af70390cb7af91c981ed88b933c39645',
  'totpManage.status': '0bed9813f339eb04f303046d2a3574a2db35e5e480a71ef77560ad85b2c487a4',
  'trustedDevices.approve': 'c6f34f72486350d6b4f841f4bb29dc66c0f5c957bf4c52cdf37e1f3237d2e9d9',
  'trustedDevices.confirmSignIn': 'abf61c50ac3ce520cd5ba4753f1c4d042cb274571ad5bd4aa00316201433ee79',
  'trustedDevices.list': '2bbfba933575c86a3d17800253d4ee394776d7d5fce38305300d60b90c75c0fe',
  'trustedDevices.remove': '9890371de110a5f620ee4a2a9fd83d35126e89b718808f726f83b2b7f8bc56a8',
  unbindApiKeyIpAllowlist: '1329929d1070a7e3889ac436e156da2666f808f2f1e643cad838729369dced14',
  unbindApiKeyOriginAllowlist: '39ce3676976caa30499e123c7aacb7934e13a47e1b15ecf5474c68355baeb7cf',
  unbindApiKeyProductScope: '7fa8648ff4a1036d385b39131fc2e332e08773555e8d6c73cbd093f36efa5439',
  unenrollPasskey: '2b50a56b3a54ac036fd9411d4eb8aef70432cddce156af6212d206298d2ab412',
  unlinkSigninMethod: 'bcd584c638a3dffe7354f5798d3bdcb51e2ccb028eb079b68999cde3d9267cc2',
  'users.payeeCard': '6b19b8e6ce0567dc28bdbab183a9e97aa5fd95e332e15439dfa4a63062862669',
  'users.resolveHandle': '5ba00230e4ebf57ada92f042a4fe15f484383caa1daf404ea1078042fc30ab42',
  'users.searchPayees': '96e7f49b44ff638da296f0a9279eddaebea0e097aa5fa57f126af9ef26d8f7ed',
  'users.setPayeeSearchConsent': '1f8d1d091f509e4afc45eda237d172c48c98deaf8e3f108e9b4d92b5b4be4ed6',
  verifyPasskey: 'cd49ec50d652be1d1b17e443a5068daa3451410c9a44d35813322c277f695412',
  'waitlist.enroll': 'bd6180ef09055b0567515bdddfa9201590c464592aaab074639f87dae29d6a7b',
  'waitlist.list': 'cdc321a87cefa2bbe487e58a75875d79fae554258b539b35fbd0d6b6db833500',
  'waitlist.mine': '6c73e2c1c2e773f0db5a8cc508cb79c5c96503db280fff90ffb0df97da30ff8c',
  'waitlist.position': 'dab817b16c45fbd3454e8e03b227c6f50687cad23e210e893bb60f5169944d98',
  'waitlist.waves.list': 'd2ea21e6d8348720984ff094954249df829b9abef26ec00edbf89f7cc9835575',
  'waitlist.waves.release': '047613944332b7ee09eb00e7b1778c28eb390b0de560abfb83acabbe2df10446',
  walletLinkChallenge: '632f7cc99b289bda593bc814ec5442e052760f927930c333448f904271c5d6fa',
  'webauthn.authOptions': '45d913045d550372fd76e0e15024ba831fc468e3ec7398ba94d50bb05d282fa7',
  'webauthn.authVerify': '7521f3f020dc983d3ad6b78a13ded61e153a0ba61eb191c82bf046e33692e84f',
  'webauthn.list': 'a2ea8c1b2bf51cd9ece3ee78e6cbe48c2b894bfa96b10db2db616b8c6d817e2a',
  'webauthn.registerOptions': '0ec3187de8c330b6120be251493dfaef5660a1d8967ce5b500464db007677c7c',
  'webauthn.registerVerify': '5391c9ca1c76636c16eb7cc77c18f536ede383b30dd17d6441f5dcd6b059bb2c',
  'webauthn.remove': 'd4f8ffb4fe189f87300be4b37273cba8fc2cf612c04909dca26c41a987fa353a',
  'workItems.list': '40368249a33084559b0041c69b5a56bf24df31be8747109a0f3c0a0396b56056',
};

describe('the wire replay: svc-identity answers every identity call as recorded', () => {
  let saved: NodeJS.ProcessEnv;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-19T00:00:00.000Z') });
    saved = process.env;
    process.env = { ...ENV_SOURCE };
  });
  afterEach(() => {
    process.env = saved;
    vi.useRealTimers();
  });

  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const index = JSON.parse(readFileSync(INDEX, 'utf8')) as { callers: unknown; shards: string[] };
    const savedInputs = JSON.parse(readFileSync(INPUTS_SHARD, 'utf8')) as { inputs: Golden['inputs'] };
    const now = await replay(savedInputs.inputs);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(index.callers).toEqual(now.callers);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
    expect(diffs).toEqual([]);
  }, 300_000);
});

function acceptsAnyJson(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return false;
  const options = (schema as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(options)) return false;
  const kinds = new Set(options.map((o: unknown) => (typeof o === 'object' && o !== null ? (o as { type?: unknown }).type : undefined)));
  return ['string', 'number', 'boolean', 'null', 'array', 'object'].every((k) => kinds.has(k));
}
