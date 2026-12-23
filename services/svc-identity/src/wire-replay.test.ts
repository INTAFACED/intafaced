import Fastify, { type FastifyRequest } from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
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

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'mutation' },
    [
      'acceptOrgInvite',
      'accountAppeal.decide',
      'accountAppeal.submit',
      'accountClose.request',
      'actionApproval.consumeForEdge',
      'addOrgMember',
      'affiliates.accrue',
      'affiliates.applyPartner',
      'affiliates.attribute',
      'affiliates.createCode',
      'affiliates.createShare',
      'affiliates.decidePartner',
      'affiliates.decideRebind',
      'affiliates.freeze',
      'affiliates.requestRebind',
      'affiliates.revokeShare',
      'affiliates.shareTag',
      'affiliates.unfreeze',
      'affiliates.withdrawRebind',
      'apiKeyOps.revoke',
      'apiKeys.create',
      'apiKeys.revoke',
      'apiLimitDesk.review',
      'apiLimitRequests.create',
      'assertApiKeyAccount',
      'assertOrgActor',
      'assertOrgPlace',
      'assertOrgRisk',
      'attribution.mint',
      'beginEnrollPasskey',
      'beginVerifyPasskey',
      'bindApiKeyAccount',
      'bindApiKeyIpAllowlist',
      'bindApiKeyOriginAllowlist',
      'bindApiKeyProductScope',
      'changeFeeTier',
      'changeLimit',
      'createDmaHierarchyProduct',
      'createOrg',
      'deathNotice.confirm',
      'deathNotice.record',
      'deathNotice.reject',
      'declineOrgInvite',
      'developerKeys.approveRotation',
      'developerKeys.create',
      'developerKeys.reportLeaked',
      'developerKeys.revoke',
      'developerKeys.rotate',
      'developerKeys.setExpiry',
      'developerKeys.setTeamRole',
      'deviceKey.add',
      'deviceKey.challenge',
      'enrollPasskey',
      'expireApiKey',
      'frozenRead.open',
      'frozenRead.place',
      'grantOrgRole',
      'grants.revoke',
      'kyc.approve',
      'kyc.bindDocument',
      'kyc.capabilities.set',
      'kyc.getDocument',
      'kyc.profile.get',
      'kyc.profile.saveStep',
      'kyc.profile.start',
      'kyc.profile.submit',
      'kyc.profile.upload',
      'kyc.proofOfAddress.submit',
      'kyc.reject',
      'kyc.selfie.decide',
      'kyc.selfie.handoff.start',
      'kyc.selfie.submit',
      'kyc.storeDocument',
      'kyc.submit',
      'kyc.tradingChecks.run',
      'linkProviderComplete',
      'linkProviderStart',
      'linkSigninMethod',
      'mfaReset.cancel',
      'mintApiKeyBoundToAccount',
      'mintApiKeyWithIpAllowlist',
      'mintApiKeyWithOriginAllowlist',
      'mintApiKeyWithProductScope',
      'oauth.apps.register',
      'oauth.apps.review',
      'oauth.apps.rollSecret',
      'oauth.authorize.decide',
      'panicRevoke',
      'preferences.set',
      'recipients.add',
      'recipients.remove',
      'recovery.keys.add',
      'recovery.keys.revoke',
      'recovery.plan.set',
      'removeOrgMember',
      'renameOrg',
      'renamePasskey',
      'revokeAllApiKeys',
      'revokeAllSessions',
      'revokeOtherSessions',
      'revokeSession',
      'revokeSessionFamily',
      'rotateApiKey',
      'rotateSigningSecret',
      'securityLock.requestUnlock',
      'securityLock.set',
      'selfFreezeManage.ask',
      'selfFreezeManage.lift',
      'sessions.revokeForUser',
      'setApiKeyRequestSigning',
      'setIdleSignout',
      'setPasskeyPurposes',
      'setPasskeySecondStep',
      'subAccountFrozen.set',
      'subAccounts.assertOwned',
      'subAccounts.assertTransferDoor',
      'subAccounts.update',
      'totpManage.disable',
      'totpManage.rename',
      'totpManage.replaceConfirm',
      'totpManage.replaceStart',
      'trustedDevices.approve',
      'trustedDevices.confirmSignIn',
      'trustedDevices.remove',
      'unbindApiKeyIpAllowlist',
      'unbindApiKeyOriginAllowlist',
      'unbindApiKeyProductScope',
      'unenrollPasskey',
      'unlinkSigninMethod',
      'verifyPasskey',
      'waitlist.waves.release',
      'walletLinkChallenge',
    ],
  ],
  [
    { caller: 'scope', type: 'query' },
    [
      'accountAppeal.mine',
      'accountAppeal.queue',
      'accountClosures.list',
      'accountControls.listRestricted',
      'accountDirectory.counts',
      'accountDirectory.handles',
      'accountDirectory.search',
      'accountStatus.mine',
      'accountStatus.of',
      'affiliates.accrueDryRun',
      'affiliates.attachWindow',
      'affiliates.freezes',
      'affiliates.lapseLog',
      'affiliates.members',
      'affiliates.myAccruals',
      'affiliates.myAncestors',
      'affiliates.myCode',
      'affiliates.myLapse',
      'affiliates.myPartnerApplication',
      'affiliates.myRebind',
      'affiliates.myReferrer',
      'affiliates.mySubTree',
      'affiliates.node',
      'affiliates.partnerEligibility',
      'affiliates.partnerQueue',
      'affiliates.rebindQueue',
      'affiliates.shareStats',
      'affiliates.treeStatus',
      'affiliates.unpaidCommissions',
      'apiKeys.list',
      'apiLimitDesk.queue',
      'apiLimitRequests.listMine',
      'deathNotice.forAccount',
      'developerKeys.approvals',
      'developerKeys.calls',
      'developerKeys.get',
      'developerKeys.list',
      'developerKeys.operatorAudit',
      'developerKeys.rotationRequest',
      'developerKeys.scopes',
      'developerKeys.team',
      'deviceKey.view',
      'factorStatus',
      'frozenRead.fillsForOrder',
      'getOrg',
      'grants.list',
      'kyc.attempts.read',
      'kyc.capabilities.get',
      'kyc.capabilities.getFor',
      'kyc.documentTypes.read',
      'kyc.history',
      'kyc.historyFor',
      'kyc.levels.describe',
      'kyc.listDocuments',
      'kyc.pending',
      'kyc.profile.read',
      'kyc.proofOfAddress.listFor',
      'kyc.proofOfAddress.read',
      'kyc.selfie.handoff.check',
      'kyc.selfie.listFor',
      'kyc.selfie.read',
      'kyc.status',
      'kyc.tradingChecks.read',
      'listOrgInvites',
      'listOrgs',
      'listPasskeys',
      'listSessions',
      'membership.offer',
      'mfaReset.status',
      'oauth.apps.list',
      'oauth.apps.queue',
      'oauth.authorize.preview',
      'oauth.lifetimes',
      'preferences.get',
      'preferences.options',
      'rank.get',
      'rank.perks',
      'recipients.list',
      'recovery.keys.list',
      'securityLock.read',
      'securityLog',
      'selfFreezeManage.wait',
      'sessions.listForUser',
      'sessionSettings',
      'signinMethods',
      'subAccounts.list',
      'totpManage.status',
      'trustedDevices.list',
      'users.payeeCard',
      'users.resolveHandle',
      'users.searchPayees',
      'waitlist.list',
      'waitlist.waves.list',
    ],
  ],
  [
    { type: 'mutation' },
    [
      'account.compromised.markReviewed',
      'account.compromised.reportStolenFunds',
      'account.compromised.start',
      'account.email.begin',
      'account.email.confirm',
      'account.phone.begin',
      'account.phone.confirm',
      'account.phone.remove',
      'account.safety.clearExtraControls',
      'account.safety.setExtraControls',
      'account.safety.setLocationConsent',
      'accountClosure.cancel',
      'accountClosure.request',
      'accountControls.archive',
      'accountControls.change',
      'accountControls.changeOperatorEntitlement',
      'accountControls.closure',
      'accountControls.detailsDecide',
      'accountControls.detailsEdit',
      'accountControls.limitsClear',
      'accountControls.limitsSet',
      'accountControls.tierMove',
      'actionApproval.approve',
      'actionApproval.createSamePerson',
      'actionApproval.propose',
      'actionApproval.reject',
      'actionApproval.revoke',
      'approvalPolicy.set',
      'auth.changePassword',
      'auth.confirmEmailCode',
      'auth.requestEmailConfirmation',
      'auth.selfFreeze',
      'auth.stepUp',
      'auth.stepUpOptions',
      'auth.stepUpPay',
      'auth.subAccountSession',
      'authKeys.removeOld',
      'authKeys.rotate',
      'compliance.freezeIdentity',
      'compliance.unfreezeIdentity',
      'disableUser',
      'handle.change',
      'handle.setDiscoverable',
      'profile.antiPhishing.set',
      'profile.update',
      'receiveContacts.add',
      'receiveContacts.remove',
      'receiveContacts.verify',
      'staff.invite',
      'stepUp.begin',
      'stepUp.complete',
      'subAccounts.delete',
      'subAccounts.setFeatures',
      'supportRecovery.cancel',
      'supportRecovery.open',
      'supportRecovery.sendLink',
      'totp.confirm',
      'totp.enrol',
      'users.setPayeeSearchConsent',
      'webauthn.registerOptions',
      'webauthn.registerVerify',
      'webauthn.remove',
    ],
  ],
  [
    { type: 'query' },
    [
      'account.compromised.mine',
      'account.safety.read',
      'accountClosure.check',
      'accountClosure.status',
      'accountControls.archiveHistory',
      'accountControls.archiveProposals',
      'accountControls.archiveState',
      'accountControls.closureHistory',
      'accountControls.closureState',
      'accountControls.details',
      'accountControls.detailsHistory',
      'accountControls.detailsReviews',
      'accountControls.getState',
      'accountControls.history',
      'accountControls.limits',
      'accountControls.limitsHistory',
      'accountControls.operatorStatus',
      'accountControls.tierHistory',
      'accountControls.tiers',
      'accountControls.tierState',
      'actionApproval.get',
      'actionApproval.list',
      'actionApproval.policies',
      'approvalPolicy.rows',
      'auth.selfFreezeStatus',
      'authKeys.state',
      'handle.get',
      'me',
      'profile.antiPhishing.get',
      'profile.get',
      'qr.mine',
      'qr.resolve',
      'receiveContacts.list',
      'staff.list',
      'staffTestStatus',
      'subAccounts.assets',
      'subAccounts.deleteCheck',
      'subAccounts.getFeatures',
      'supportRecovery.case',
      'waitlist.mine',
      'webauthn.list',
      'workItems.list',
    ],
  ],
  [
    { caller: 'public', type: 'mutation' },
    [
      'accountAppeal.submitSignedOut',
      'affiliates.shareHits',
      'affiliates.shareTagHit',
      'apiKeys.exchange',
      'attribution.exchange',
      'attribution.stamp',
      'auth.challenge',
      'auth.completePasswordReset',
      'auth.confirmEmail',
      'auth.deadLink',
      'auth.deviceApprove',
      'auth.deviceComplete',
      'auth.login',
      'auth.loginCodeRequest',
      'auth.loginCodeResend',
      'auth.loginSecondStepPasskey',
      'auth.loginWithCode',
      'auth.logout',
      'auth.oauthComplete',
      'auth.oauthStart',
      'auth.refresh',
      'auth.register',
      'auth.registerFounder',
      'auth.requestHandleRecovery',
      'auth.requestPasswordReset',
      'auth.signUpFinish',
      'auth.walletChallenge',
      'auth.walletSignIn',
      'exchangeApiKeyForAccount',
      'exchangeApiKeyForProduct',
      'freezeLink.redeem',
      'mfaReset.confirm',
      'mfaReset.start',
      'oauth.token',
      'staff.acceptInvite',
      'supportRecovery.redeem',
      'waitlist.enroll',
      'webauthn.authOptions',
      'webauthn.authVerify',
    ],
  ],
  [
    { caller: 'public', type: 'query' },
    [
      'apiRateTiers',
      'auth.founderEnrolmentStatus',
      'auth.passwordResetChannel',
      'auth.passwordResetLimits',
      'auth.signUpPasswordScreening',
      'auth.visitorFront',
      'health',
      'requestSigningPolicy',
      'serverTime',
      'staff.invitation',
      'waitlist.position',
    ],
  ],
  [
    { caller: 'service', type: 'mutation' },
    [
      'accountControls.currentAuthority',
      'accountControls.operatorEntitlement',
      'accountControls.serviceOperatorEntitlement',
      'actionApproval.consume',
      'developerKeys.holdAgentAction',
      'developerKeys.recordCall',
      'operationAdmission.decide',
      'preferences.watchlistsFor',
      'rank.awardXp',
    ],
  ],
  [{ caller: 'person', type: 'mutation' }, ['auth.logoutAll', 'auth.ownerProofOptions', 'subAccounts.create']],
  [{ caller: 'scope-or-service', type: 'mutation' }, ['attribution.assert']],
  [{ caller: 'service', type: 'query' }, ['kyc.gates.read']],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: { '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '500:INTERNAL_SERVER_ERROR': 'all|all-US|no-scope' },
  P1: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P2: { '400:BAD_REQUEST': 'wt:all', '500:INTERNAL_SERVER_ERROR': 'all|all-US|anon|no-scope' },
  P3: { '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:read)': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P4: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P5: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P6: { '400:BAD_REQUEST': 'all|all-US|wt:all', '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:write)': 'no-scope' },
  P7: { '401:UNAUTHORIZED': 'anon', '500:INTERNAL_SERVER_ERROR': 'all|all-US|no-scope|wt:all' },
  P8: { '400:BAD_REQUEST': 'all|all-US|no-scope|wt:all', '401:UNAUTHORIZED': 'anon' },
  P9: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P10: { '401:UNAUTHORIZED': 'anon', '403:FORBIDDEN': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P11: { '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:write)': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P12: { '200:OK': 'all|all-US|anon|no-scope|wt:all' },
  P13: {
    '400:BAD_REQUEST': 'wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
    '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|wt:all',
    '500:INTERNAL_SERVER_ERROR': 'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
  },
  P14: { '400:BAD_REQUEST': 'all|all-US|anon|no-scope|wt:all' },
  P15: { '500:INTERNAL_SERVER_ERROR': 'all|all-US|anon|no-scope|wt:all' },
  P16: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
    '412:action_approval.missing': 'all|all-US',
  },
  P17: { '200:OK': 'all|all-US|wt:all', '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:read)': 'no-scope' },
  P18: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:write)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P19: {
    '401:UNAUTHORIZED':
      'all|all-US|anon|no-scope|svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:all|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P20: { '400:BAD_REQUEST': 'all|all-US|wt:all', '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:read)': 'no-scope' },
  P21: {
    '400:BAD_REQUEST': 'wt:all',
    '400:identity.method_invalid': 'all|all-US',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P22: { '200:OK': 'all|all-US', '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '403:scope.denied(identity:write)': 'no-scope' },
  P23: {
    '400:identity.agent_key_read_invalid': 'svc-trade|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.agent_key_reader_refused':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay',
  },
  P24: {
    '400:identity.rotation_key_only': 'svc-trade|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.caller_forbidden':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay',
  },
  P25: {
    '400:identity.directory_query': 'svc-bank|wt:svc-bank',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.forbidden':
      'svc-agents|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P26: {
    '400:identity.close_finalize_limit_unset':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
  },
  P27: {
    '400:identity.support_freeze_input': 'svc-support',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.support_freeze_forbidden':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P28: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '401:mfa.required': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P29: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:write)': 'no-scope',
    '412:action_approval.missing': 'all|all-US',
  },
  P30: { '401:UNAUTHORIZED': 'anon', '403:scope.denied(admin:read)': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P31: { '400:BAD_REQUEST': 'wt:all', '412:identity.registration_open_unset': 'all|all-US|anon|no-scope' },
  P32: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(trade:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P33: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
    '412:PRECONDITION_FAILED': 'all|all-US',
  },
  P34: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(identity:write)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all',
  },
  P35: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:identity.recovery_staff_forbidden': 'all|all-US',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P36: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope',
    '500:Internal Server Error': 'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
  },
  P37: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|svc-edge',
    '500:Internal Server Error': 'svc-agents|svc-bank|svc-campaigns|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
  },
  P38: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope',
    '403:identity.desk_layouts_reader_refused': 'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-token|svc-trade',
    '500:Internal Server Error': 'svc-support',
  },
  P39: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope',
    '403:identity.recovery_verifier_refused': 'svc-agents|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
    '500:Internal Server Error': 'svc-bank',
  },
  P40: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope',
    '403:identity.device_reader_refused': 'svc-agents|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
    '500:Internal Server Error': 'svc-bank',
  },
  P41: {
    '400:identity.validation_failed': 'svc-pay|svc-trade|wt:svc-pay|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:affiliate.accrual.producer_forbidden':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-support|svc-token|wt:svc-bank|wt:svc-edge|wt:svc-ops',
  },
  P42: {
    '400:OK':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
  },
  P43: {
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '500:Internal Server Error':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P44: {
    '400:identity.holder_name_query': 'svc-p2p|svc-trade|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.forbidden':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-pay|svc-support|svc-token|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay',
  },
  P45: {
    '400:identity.linked_wallets_request_invalid': 'svc-agents',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.linked_wallet_reader_refused':
      'svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P46: {
    '400:identity.mail_request_invalid':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
  },
  P47: {
    '400:identity.recovery_claim_invalid': 'svc-bank|wt:svc-bank',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.recovery_verifier_refused':
      'svc-agents|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P48: {
    '400:identity.wallet_signature_request_invalid': 'svc-token',
    '401:identity.unauthenticated': 'all|all-US|anon|no-scope|wt:all',
    '403:identity.wallet_signature_reader_refused':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P49: { '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '412:identity.extra_controls_unset': 'all|all-US|no-scope' },
  P50: { '400:BAD_REQUEST': 'all|all-US|wt:all', '401:UNAUTHORIZED': 'anon', '403:scope.denied(admin:compliance)': 'no-scope' },
  P51: {
    '400:BAD_REQUEST': 'wt:all',
    '400:identity.closure_list_limit_unset': 'all|all-US',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
  },
  P52: {
    '400:BAD_REQUEST': 'wt:svc-bank|wt:svc-ops|wt:svc-pay|wt:svc-trade',
    '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|svc-edge|wt:all|wt:svc-edge',
    '500:INTERNAL_SERVER_ERROR': 'svc-agents|svc-bank|svc-campaigns|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade',
  },
  P53: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
    '412:identity.account_search_unset': 'all|all-US',
  },
  P54: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:FORBIDDEN': 'all|all-US',
    '403:scope.denied(admin:write)': 'no-scope',
  },
  P55: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:action_approval.operator_only': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P56: { '401:UNAUTHORIZED': 'anon', '403:action_approval.operator_only': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P57: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:write)': 'no-scope',
    '412:affiliate.programme_depth_unset': 'all|all-US',
  },
  P58: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:read)': 'no-scope',
    '412:affiliate.programme_depth_unset': 'all|all-US',
  },
  P59: { '401:UNAUTHORIZED': 'anon', '403:scope.denied(support:ops)': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P60: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|all-US',
  },
  P61: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
    '412:identity.rate_limits_unset': 'all|all-US',
  },
  P62: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:read)': 'no-scope',
    '412:attribution_missing': 'all|all-US',
  },
  P63: { '400:BAD_REQUEST': 'wt:all', '412:attribution_missing': 'all|all-US|anon|no-scope' },
  P64: { '200:OK': 'anon', '400:BAD_REQUEST': 'wt:all', '500:INTERNAL_SERVER_ERROR': 'all|all-US|no-scope' },
  P65: { '400:BAD_REQUEST': 'wt:all', '401:auth.session_invalid': 'all|all-US|anon|no-scope' },
  P66: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
    '412:identity.portfolio_key_cap_unset': 'all|all-US',
  },
  P67: {
    '400:BAD_REQUEST': 'wt:all',
    '400:auth.expires_at_missing': 'all|all-US',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P68: { '401:UNAUTHORIZED': 'anon', '403:scope.denied(trade:read)': 'no-scope', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P69: { '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '412:identity.handle_change_cap_unset': 'all|all-US|no-scope' },
  P70: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(admin:compliance)': 'no-scope',
    '412:kyc.reason_codes_unset': 'all|all-US',
  },
  P71: {
    '400:BAD_REQUEST': 'wt:svc-bank|wt:svc-pay|wt:svc-trade',
    '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|wt:all',
    '403:s2s.caller_forbidden': 'svc-agents|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-support|svc-token|wt:svc-edge|wt:svc-ops',
    '500:INTERNAL_SERVER_ERROR': 'svc-bank|svc-pay|svc-trade',
  },
  P72: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:FORBIDDEN': 'all|all-US',
    '403:scope.denied(identity:read)': 'no-scope',
  },
  P73: { '400:BAD_REQUEST': 'wt:all', '412:oauth.lifetime_unset': 'all|all-US|anon|no-scope' },
  P74: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:read)': 'no-scope',
    '412:identity.preferences_namespace_unknown': 'all|all-US',
  },
  P75: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
    '412:identity.preferences_namespace_unknown': 'all|all-US',
  },
  P76: {
    '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|wt:all',
    '403:s2s.caller_forbidden':
      'svc-agents|svc-bank|svc-campaigns|svc-edge|svc-ops|svc-p2p|svc-pay|svc-support|svc-token|svc-trade|wt:svc-bank|wt:svc-edge|wt:svc-ops|wt:svc-pay|wt:svc-trade',
  },
  P77: { '401:UNAUTHORIZED': 'anon', '412:identity.qr_key_unset': 'all|all-US|no-scope|wt:all' },
  P78: { '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '412:identity.qr_key_unset': 'all|all-US|no-scope' },
  P79: { '400:BAD_REQUEST': 'wt:all', '400:identity.receive_contact_invalid': 'all|all-US|no-scope', '401:UNAUTHORIZED': 'anon' },
  P80: { '400:BAD_REQUEST': 'wt:all', '401:UNAUTHORIZED': 'anon', '412:identity.receive_contact_unset': 'all|all-US|no-scope' },
  P81: {
    '400:BAD_REQUEST': 'wt:all',
    '400:identity.saved_recipient_list_limit_unset': 'all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(identity:read)': 'no-scope',
  },
  P82: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:identity.recovery_staff_forbidden': 'all|all-US',
    '403:scope.denied(identity:read)': 'no-scope',
  },
  P83: {
    '400:BAD_REQUEST': 'wt:all',
    '400:identity.session_setting_out_of_range': 'all|all-US',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P84: {
    '400:BAD_REQUEST': 'wt:all',
    '400:identity.passkey_purposes_invalid': 'all|all-US',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P85: { '200:OK': 'no-scope', '401:UNAUTHORIZED': 'anon', '500:INTERNAL_SERVER_ERROR': 'all|all-US|wt:all' },
  P86: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:auth.parent_key_required': 'all|all-US',
    '403:scope.denied(identity:write)': 'no-scope',
  },
  P87: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:auth.totp_key_missing': 'all|all-US',
    '403:scope.denied(identity:write)': 'no-scope',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'account.compromised.markReviewed',
    'account.compromised.reportStolenFunds',
    'account.compromised.start',
    'account.email.begin',
    'account.email.confirm',
    'account.phone.begin',
    'account.phone.confirm',
    'account.phone.remove',
    'account.safety.clearExtraControls',
    'account.safety.setLocationConsent',
    'accountClosure.cancel',
    'accountClosure.request',
    'accountControls.archive',
    'accountControls.archiveHistory',
    'accountControls.archiveProposals',
    'accountControls.archiveState',
    'accountControls.change',
    'accountControls.changeOperatorEntitlement',
    'accountControls.closure',
    'accountControls.closureHistory',
    'accountControls.closureState',
    'accountControls.details',
    'accountControls.detailsDecide',
    'accountControls.detailsHistory',
    'accountControls.detailsReviews',
    'accountControls.getState',
    'accountControls.history',
    'accountControls.limits',
    'accountControls.limitsClear',
    'accountControls.limitsHistory',
    'accountControls.limitsSet',
    'accountControls.operatorStatus',
    'accountControls.tierHistory',
    'accountControls.tierMove',
    'accountControls.tierState',
    'accountControls.tiers',
    'actionApproval.get',
    'actionApproval.propose',
    'actionApproval.revoke',
    'auth.changePassword',
    'auth.selfFreeze',
    'auth.subAccountSession',
    'compliance.freezeIdentity',
    'disableUser',
    'handle.setDiscoverable',
    'profile.antiPhishing.set',
    'profile.update',
    'receiveContacts.remove',
    'stepUp.begin',
    'subAccounts.assets',
    'subAccounts.delete',
    'subAccounts.deleteCheck',
    'subAccounts.getFeatures',
    'subAccounts.setFeatures',
    'supportRecovery.cancel',
    'supportRecovery.case',
    'supportRecovery.open',
    'supportRecovery.sendLink',
    'totp.enrol',
    'webauthn.list',
    'webauthn.registerOptions',
    'webauthn.registerVerify',
    'webauthn.remove',
  ],
  P1: [
    'acceptOrgInvite',
    'accountAppeal.submit',
    'addOrgMember',
    'affiliates.applyPartner',
    'affiliates.attribute',
    'affiliates.requestRebind',
    'affiliates.shareTag',
    'affiliates.withdrawRebind',
    'apiKeys.revoke',
    'assertOrgActor',
    'assertOrgPlace',
    'assertOrgRisk',
    'beginEnrollPasskey',
    'bindApiKeyIpAllowlist',
    'bindApiKeyOriginAllowlist',
    'createDmaHierarchyProduct',
    'createOrg',
    'declineOrgInvite',
    'developerKeys.approveRotation',
    'developerKeys.revoke',
    'developerKeys.rotate',
    'developerKeys.setTeamRole',
    'deviceKey.challenge',
    'enrollPasskey',
    'grantOrgRole',
    'grants.revoke',
    'kyc.profile.saveStep',
    'kyc.profile.start',
    'kyc.profile.submit',
    'kyc.submit',
    'kyc.tradingChecks.run',
    'linkProviderComplete',
    'linkProviderStart',
    'mfaReset.cancel',
    'oauth.apps.rollSecret',
    'removeOrgMember',
    'renameOrg',
    'renamePasskey',
    'revokeOtherSessions',
    'revokeSession',
    'revokeSessionFamily',
    'rotateSigningSecret',
    'securityLock.requestUnlock',
    'securityLock.set',
    'selfFreezeManage.ask',
    'selfFreezeManage.lift',
    'setPasskeySecondStep',
    'subAccounts.assertOwned',
    'subAccounts.assertTransferDoor',
    'subAccounts.create',
    'subAccounts.update',
    'totpManage.disable',
    'totpManage.rename',
    'trustedDevices.approve',
    'trustedDevices.confirmSignIn',
    'trustedDevices.remove',
    'unbindApiKeyIpAllowlist',
    'unbindApiKeyOriginAllowlist',
    'unenrollPasskey',
    'verifyPasskey',
  ],
  P2: [
    'accountAppeal.submitSignedOut',
    'affiliates.shareHits',
    'affiliates.shareTagHit',
    'apiKeys.exchange',
    'auth.completePasswordReset',
    'auth.confirmEmail',
    'auth.deadLink',
    'auth.deviceApprove',
    'auth.deviceComplete',
    'auth.login',
    'auth.loginCodeRequest',
    'auth.loginCodeResend',
    'auth.loginSecondStepPasskey',
    'auth.loginWithCode',
    'auth.oauthComplete',
    'auth.oauthStart',
    'auth.registerFounder',
    'auth.requestHandleRecovery',
    'auth.requestPasswordReset',
    'auth.walletChallenge',
    'auth.walletSignIn',
    'freezeLink.redeem',
    'mfaReset.confirm',
    'mfaReset.start',
    'staff.acceptInvite',
    'staff.invitation',
    'supportRecovery.redeem',
    'waitlist.enroll',
    'webauthn.authOptions',
    'webauthn.authVerify',
  ],
  P3: [
    'accountAppeal.mine',
    'accountStatus.mine',
    'affiliates.attachWindow',
    'affiliates.myAncestors',
    'affiliates.myCode',
    'affiliates.myLapse',
    'affiliates.myPartnerApplication',
    'affiliates.myRebind',
    'affiliates.myReferrer',
    'affiliates.mySubTree',
    'affiliates.partnerEligibility',
    'affiliates.shareStats',
    'apiLimitRequests.listMine',
    'factorStatus',
    'kyc.attempts.read',
    'kyc.capabilities.get',
    'kyc.profile.read',
    'kyc.selfie.read',
    'kyc.tradingChecks.read',
    'listOrgInvites',
    'listOrgs',
    'mfaReset.status',
    'securityLock.read',
    'selfFreezeManage.wait',
    'totpManage.status',
    'trustedDevices.list',
  ],
  P4: [
    'affiliates.myAccruals',
    'apiKeys.list',
    'developerKeys.approvals',
    'developerKeys.calls',
    'developerKeys.get',
    'developerKeys.list',
    'developerKeys.rotationRequest',
    'developerKeys.team',
    'deviceKey.view',
    'getOrg',
    'grants.list',
    'kyc.documentTypes.read',
    'kyc.history',
    'kyc.levels.describe',
    'kyc.proofOfAddress.read',
    'kyc.status',
    'listPasskeys',
    'oauth.apps.list',
    'rank.get',
    'rank.perks',
    'securityLog',
    'sessionSettings',
    'signinMethods',
    'subAccounts.list',
    'users.payeeCard',
    'users.resolveHandle',
  ],
  P5: [
    'accountAppeal.queue',
    'accountDirectory.handles',
    'affiliates.decidePartner',
    'affiliates.decideRebind',
    'affiliates.lapseLog',
    'affiliates.partnerQueue',
    'affiliates.rebindQueue',
    'deathNotice.confirm',
    'deathNotice.forAccount',
    'deathNotice.record',
    'deathNotice.reject',
    'developerKeys.operatorAudit',
    'developerKeys.reportLeaked',
    'kyc.approve',
    'kyc.capabilities.getFor',
    'kyc.historyFor',
    'kyc.pending',
    'kyc.profile.get',
    'kyc.proofOfAddress.listFor',
    'kyc.reject',
    'kyc.selfie.decide',
    'kyc.selfie.listFor',
    'oauth.apps.queue',
    'oauth.apps.review',
    'sessions.listForUser',
  ],
  P6: [
    'apiKeys.create',
    'assertApiKeyAccount',
    'attribution.mint',
    'bindApiKeyProductScope',
    'developerKeys.create',
    'developerKeys.setExpiry',
    'deviceKey.add',
    'kyc.profile.upload',
    'kyc.proofOfAddress.submit',
    'kyc.selfie.submit',
    'mintApiKeyBoundToAccount',
    'mintApiKeyWithIpAllowlist',
    'mintApiKeyWithOriginAllowlist',
    'mintApiKeyWithProductScope',
    'oauth.apps.register',
    'oauth.authorize.decide',
    'recovery.keys.add',
    'rotateApiKey',
    'setApiKeyRequestSigning',
    'totpManage.replaceConfirm',
    'unbindApiKeyProductScope',
  ],
  P7: [
    'account.compromised.mine',
    'account.safety.read',
    'accountClosure.check',
    'accountClosure.status',
    'auth.logoutAll',
    'auth.ownerProofOptions',
    'auth.requestEmailConfirmation',
    'auth.selfFreezeStatus',
    'auth.stepUpOptions',
    'handle.get',
    'me',
    'profile.antiPhishing.get',
    'profile.get',
    'receiveContacts.list',
    'waitlist.mine',
    'workItems.list',
  ],
  P8: [
    'accountControls.detailsEdit',
    'actionApproval.createSamePerson',
    'auth.confirmEmailCode',
    'auth.stepUp',
    'auth.stepUpPay',
    'compliance.unfreezeIdentity',
    'stepUp.complete',
    'totp.confirm',
    'users.setPayeeSearchConsent',
  ],
  P9: [
    'accountControls.listRestricted',
    'accountDirectory.counts',
    'accountStatus.of',
    'affiliates.freezes',
    'affiliates.members',
    'affiliates.node',
    'affiliates.unpaidCommissions',
    'waitlist.list',
  ],
  P10: [
    'approvalPolicy.rows',
    'approvalPolicy.set',
    'authKeys.removeOld',
    'authKeys.rotate',
    'authKeys.state',
    'staff.invite',
    'staff.list',
  ],
  P11: [
    'accountClose.request',
    'affiliates.createCode',
    'affiliates.createShare',
    'affiliates.revokeShare',
    'beginVerifyPasskey',
    'kyc.selfie.handoff.start',
  ],
  P12: ['apiRateTiers', 'auth.signUpPasswordScreening', 'auth.visitorFront', 'health', 'requestSigningPolicy', 'serverTime'],
  P13: ['accountControls.operatorEntitlement', 'accountControls.serviceOperatorEntitlement', 'actionApproval.consume', 'rank.awardXp'],
  P14: ['attribution.exchange', 'exchangeApiKeyForAccount', 'exchangeApiKeyForProduct', 'waitlist.position'],
  P15: ['auth.challenge', 'auth.founderEnrolmentStatus', 'auth.passwordResetChannel', 'auth.passwordResetLimits'],
  P16: ['changeFeeTier', 'changeLimit', 'kyc.bindDocument', 'kyc.storeDocument'],
  P17: ['developerKeys.scopes', 'membership.offer', 'oauth.lifetimes', 'preferences.options'],
  P18: ['apiKeyOps.revoke', 'sessions.revokeForUser', 'waitlist.waves.release'],
  P19: ['developerKeys.holdAgentAction', 'developerKeys.recordCall', 'operationAdmission.decide'],
  P20: ['kyc.selfie.handoff.check', 'oauth.authorize.preview', 'users.searchPayees'],
  P21: ['linkSigninMethod', 'unlinkSigninMethod', 'walletLinkChallenge'],
  P22: ['panicRevoke', 'revokeAllApiKeys', 'revokeAllSessions'],
  P23: ['POST /internal/agent-keys/calls', 'POST /internal/agent-keys/read'],
  P24: ['POST /internal/api-key-rotation/approve-by-key', 'POST /internal/api-key-rotation/request'],
  P25: ['POST /internal/business-directory/handles', 'POST /internal/business-directory/recipient'],
  P26: ['POST /internal/jobs/finalize-account-closures', 'POST /internal/jobs/finalize-grace-closures'],
  P27: ['POST /internal/support/withdrawal-freeze', 'POST /internal/support/withdrawal-freeze/records'],
  P28: ['actionApproval.approve', 'actionApproval.reject'],
  P29: ['affiliates.freeze', 'affiliates.unfreeze'],
  P30: ['affiliates.treeStatus', 'waitlist.waves.list'],
  P31: ['auth.register', 'auth.signUpFinish'],
  P32: ['frozenRead.fillsForOrder', 'frozenRead.open'],
  P33: ['kyc.getDocument', 'kyc.listDocuments'],
  P34: ['recipients.add', 'recipients.remove'],
  P35: ['recovery.keys.revoke', 'recovery.plan.set'],
  P36: ['GET /internal/agents/navigator-session/:sessionId'],
  P37: ['GET /internal/api-keys/:keyId'],
  P38: ['GET /internal/desk-layouts/:userId'],
  P39: ['GET /internal/recovery-claims/estates/:heirUserId'],
  P40: ['GET /internal/trusted-devices/:userId/:deviceId'],
  P41: ['POST /internal/affiliates/accrue'],
  P42: ['POST /internal/agents/navigator-session/publish'],
  P43: ['POST /internal/agents/navigator-session/refresh'],
  P44: ['POST /internal/holder-name-check'],
  P45: ['POST /internal/linked-wallets'],
  P46: ['POST /internal/mail'],
  P47: ['POST /internal/recovery-claims/verify'],
  P48: ['POST /internal/wallet-signatures/verify'],
  P49: ['account.safety.setExtraControls'],
  P50: ['accountAppeal.decide'],
  P51: ['accountClosures.list'],
  P52: ['accountControls.currentAuthority'],
  P53: ['accountDirectory.search'],
  P54: ['actionApproval.consumeForEdge'],
  P55: ['actionApproval.list'],
  P56: ['actionApproval.policies'],
  P57: ['affiliates.accrue'],
  P58: ['affiliates.accrueDryRun'],
  P59: ['apiLimitDesk.queue'],
  P60: ['apiLimitDesk.review'],
  P61: ['apiLimitRequests.create'],
  P62: ['attribution.assert'],
  P63: ['attribution.stamp'],
  P64: ['auth.logout'],
  P65: ['auth.refresh'],
  P66: ['bindApiKeyAccount'],
  P67: ['expireApiKey'],
  P68: ['frozenRead.place'],
  P69: ['handle.change'],
  P70: ['kyc.capabilities.set'],
  P71: ['kyc.gates.read'],
  P72: ['listSessions'],
  P73: ['oauth.token'],
  P74: ['preferences.get'],
  P75: ['preferences.set'],
  P76: ['preferences.watchlistsFor'],
  P77: ['qr.mine'],
  P78: ['qr.resolve'],
  P79: ['receiveContacts.add'],
  P80: ['receiveContacts.verify'],
  P81: ['recipients.list'],
  P82: ['recovery.keys.list'],
  P83: ['setIdleSignout'],
  P84: ['setPasskeyPurposes'],
  P85: ['staffTestStatus'],
  P86: ['subAccountFrozen.set'],
  P87: ['totpManage.replaceStart'],
};

function sigOf(status: number, body: string): string {
  if (!body) return `${status}:empty`;
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return `${status}:raw`;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    if (b.error && typeof b.error === 'object') {
      const err = b.error as {
        code?: unknown;
        message?: string;
        data?: { code?: unknown; intafacedCode?: unknown; cause?: { code?: unknown } };
      };
      const code = err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? err.code;
      const scope = /Scope "([^"]+)" is required/.exec(String(err.message ?? ''));
      return scope ? `${status}:${String(code)}(${scope[1]})` : `${status}:${String(code)}`;
    }
    if ('code' in b) return `${status}:${String(b.code)}`;
    if (typeof b.error === 'string') return `${status}:${b.error}`;
    if (b.reached && typeof b.reached === 'object') {
      const r = b.reached as { method?: string };
      const hdrs = Array.isArray(b.headers) ? (b.headers as string[]) : [];
      return `${status}:proxied(${String(r.method)}${hdrs.includes('x-intafaced-principal') ? '+p' : ''})`;
    }
    if ('result' in b || 'ok' in b || 'ready' in b || 'status' in b) return `${status}:OK`;
  }
  return `${status}:json`;
}

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [pid, calls] of Object.entries(DOORS)) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) for (const k of keys.split('|')) row[k] = sig;
    for (const call of calls) out[call] = row;
  }
  return out;
}

function expandCallers() {
  return EXPECTED_CALLER_GROUPS.flatMap(([meta, paths]) => paths.map((path) => ({ path, ...meta }))).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

const WT_SERVICES = ['svc-edge', 'svc-trade', 'svc-bank', 'svc-pay', 'svc-ops'] as const;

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
  return { status: res.statusCode, sig: sigOf(res.statusCode, res.body) };
}

async function replay() {
  const r = createReplayIdentityRouter();
  const anyRouter: AnyRouter = r;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Record<string, Record<string, string>> = {};
  const inputs: Record<string, Record<string, string>> = {};
  const routes: Array<{ method: string; url: string; body: unknown }> = [];
  const allCaller = CALLERS.find(([n]) => n === 'all')![1];
  const app = await serve(routes);
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      const valid = sampleInput(proc) ?? null;
      inputs[path] = { sample: JSON.stringify(valid) };
      const query = proc._def.type === 'query';
      const mk = (input: unknown) => ({
        method: query ? 'GET' : 'POST',
        url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
        payload: query ? undefined : input === undefined ? '' : JSON.stringify(input),
      });
      const row: Record<string, string> = {};
      const v = mk(valid);
      const personStatuses: number[] = [];
      for (const [callerName, caller] of CALLERS) {
        const res = await send(app, v.method, v.url, v.payload, headers(caller));
        row[callerName] = res.sig;
        if (callerName === 'all' || callerName === 'all-US') personStatuses.push(res.status);
      }
      const w = mk(7);
      row['wt:all'] = (await send(app, w.method, w.url, w.payload, headers(allCaller))).sig;
      if (personStatuses.every((st) => st === 401)) {
        for (const service of SERVICES)
          row[service] = (await send(app, v.method, v.url, v.payload, serviceAuthHeadersForBody(service, INTERNAL, v.payload ?? ''))).sig;
        for (const service of WT_SERVICES)
          row[`wt:${service}`] = (
            await send(app, w.method, w.url, w.payload, serviceAuthHeadersForBody(service, INTERNAL, w.payload ?? ''))
          ).sig;
      }
      answers[path] = row;
    }
    for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
      const name = `${route.method} ${route.url}`;
      const url = route.url.replace(/:[A-Za-z]+/g, ID);
      const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
      const valid = takesBody ? ((route.body === undefined ? {} : sample(route.body)) ?? null) : undefined;
      const payload = takesBody ? JSON.stringify(valid) : undefined;
      if (takesBody) inputs[name] = { sample: payload! };
      const row: Record<string, string> = {};
      for (const [callerName, caller] of CALLERS) row[callerName] = (await send(app, route.method, url, payload, headers(caller))).sig;
      for (const service of SERVICES)
        row[service] = (await send(app, route.method, url, payload, serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''))).sig;
      if (takesBody) {
        const wp = JSON.stringify(7);
        row['wt:all'] = (await send(app, route.method, url, wp, headers(allCaller))).sig;
        for (const service of WT_SERVICES)
          row[`wt:${service}`] = (await send(app, route.method, url, wp, serviceAuthHeadersForBody(service, INTERNAL, wp))).sig;
      }
      answers[name] = row;
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r as never), inputs, answers };
}

describe('the wire replay: svc-identity enforces every door caller and policy', () => {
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

  it('every identity door enforces its caller table, scopes, region block, S2S allowlist, fail-closed posture, and validation', async () => {
    const now = await replay();
    expect(now.callers).toEqual(expandCallers());
    const index = JSON.parse(readFileSync(INDEX, 'utf8')) as { callers: unknown; shards: string[] };
    expect(index.callers).toEqual(now.callers);
    const savedInputs = JSON.parse(readFileSync(INPUTS_SHARD, 'utf8')) as { inputs: Record<string, Record<string, string>> };
    expect(savedInputs.inputs).toEqual(now.inputs);
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs = Object.entries(expected).flatMap(([call, row]) =>
      Object.entries(row)
        .filter(([k, want]) => now.answers[call]?.[k] !== want)
        .map(([k, want]) => `${call} ${k}: want ${want}, got ${now.answers[call]?.[k] ?? 'MISSING'}`),
    );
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
