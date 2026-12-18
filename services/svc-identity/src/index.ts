import { z } from 'zod';
import { parseKycRequirementsByLevel, parseKycReviewHoursByLevel } from './kyc/levels.js';
import { extraControlsFor } from './account/safety.js';
import { parseKycRejectReasons, relayKycCaseEvents } from './kyc/cases.js';
import { parseKycCapabilitiesByLevel } from './kyc/capabilities.js';
import { parseKycAttemptLimit } from './kyc/attempts.js';
import { KycProfileDesk, parseKycDocumentTypes, parseKycUploadCaps } from './kyc/profile.js';
import { KycPoaDesk, parseKycPoaMaxAgeDays, parseKycPoaTypes } from './kyc/proof-of-address.js';
import { KycSelfieDesk, parseKycHandoffTtlSeconds, parseKycLivenessRecheckFor } from './kyc/selfie.js';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyRequestHandler, fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { mergeRouters } from '@intafaced/contracts/trpc';
import { serviceOfRequest } from './s2s-door.js';
import { mintStreamToken, parseStreamTokenTtl, StreamTokenError } from './stream-token.js';
import { readIdentityWatermark } from './restore-watermark.js';
import { JetStreamEventBus } from '@intafaced/events';
import { env } from './env.js';
import { SignInChallengeService, parseSignInChallengePolicy } from './auth/signin-challenge.js';
import { relaySecurityFactorEvents } from './auth/factor-changed-notice.js';
import { AuthService } from './auth/auth-service.js';
import { countryListUnset } from './auth/sign-up.js';
import { parseStaffTestRoster } from '@intafaced/auth';
import { createPayMerchantEmailInviteClaimer } from './auth/merchant-email-invite-claim.js';
import { openIdentityMail } from './auth/local-mail.js';
import { openIdentitySms } from './auth/local-sms.js';
import { withAntiPhishingCode } from './profile/anti-phishing-mail.js';
import { PlaceDoor } from './auth/place-door.js';
import { founderEnrolmentConfig } from './auth/founder-enrolment.js';
import { selectOnboardingUser } from './auth/onboarding-user.js';
import { fetchOwnerPayScopes } from './auth/owner-pay-scopes.js';
import { fetchPayStepUpGrant } from './auth/pay-step-up-grant.js';
import { registerApiKeyOwnershipRoute } from './auth/api-key-ownership-route.js';
import { registerServiceMailRoute } from './auth/service-mail.js';
import { registerRotationRequestRoutes } from './auth/key-rotation-requests.js';
import { registerWalletSignatureVerifyRoute, signingAccount, verifyWalletSignature } from './auth/wallet-signature-verify.js';
import { linkedWallets, registerLinkedWalletsRoute } from './auth/linked-wallets.js';
import { deskLayoutsFor, registerSupportDeskLayoutsRoute } from './preferences/desk-layouts-support-read.js';
import { readAgentKey, readAgentKeyCalls, registerAgentKeyCallsRoute, registerAgentKeyReadRoute } from './auth/agent-key-read.js';
import { registerTrustedDeviceReadRoute } from './auth/trusted-device-read.js';
import { assertProdTotpKey, assertSigningEncKey, parseTotpSecretKey } from './auth/totp-crypto.js';
import { RankService } from './rank/rank-service.js';
import { ReferralService } from './affiliates/referral-service.js';
import { ShareService } from './affiliates/share-service.js';
import { parseShareTagHitsPerIpMinute, parseShareTagKey } from './affiliates/share-tag.js';
import { ReferralRebindService } from './affiliates/referral-rebind.js';
import { PartnerApplicationService, parsePartnerMinQualified, parsePartnerReapplyDays } from './affiliates/partner-application.js';
import { parseProgrammeDepth } from './affiliates/programme-depth.js';
import {
  ReferralLapseService,
  lapseSweepStatusLine,
  parseLapsePeriodSeconds,
  parseLapseSweepSeconds,
} from './affiliates/referral-lapse.js';
import { ReferralCodeService, parseReferralCodeLength } from './affiliates/referral-code.js';
import { parseAttachWindowSeconds } from './affiliates/attach-window.js';
import { FreezeService } from './affiliates/freeze-service.js';
import { SqlAccrualStore } from './affiliates/accrual-store.js';
import { parseAccrualTierLawJson } from './affiliates/commission-rate-law.js';
import { parseDmaHierarchyLawJson } from './orgs/dma-hierarchy.js';
import { createLedgerClient } from './ledger-client.js';
import { assertArgon2Available, argon2Available, parseBreachedPasswords, useBreachedPasswords } from './auth/passwords.js';
import { createIdentityRouter } from './router.js';
import { PgHandleLookupLimiter } from './handle-lookup.js';
import { createTradeIdentityAuthRouter } from './auth/trade-identity-auth-router.js';
import { assertStaffSessionLive, createSqlTradeIdentityStore } from './auth/trade-identity-auth.js';
import { gateFrozenSubAccount } from './auth/sub-account-place-gate.js';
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
import { FounderControls, parseFounderPair } from './controls/founder-controls.js';
import { createFounderControlsRouter } from './controls/founder-controls-router.js';
import { registerCurrentAuthorityDoor } from './controls/current-authority-door.js';
import { createHotDoorsHttpInterceptor } from './controls/hot-doors-http.js';
import { CustomerDetailsDesk } from './controls/customer-details.js';
import { AccountLimitsDesk, parseLimitPolicy } from './controls/account-limits.js';
import { parseAccountTiers } from './controls/account-tiers.js';
import { parseDormancyDays } from './controls/account-archive.js';
import { createOperatorOpsRouter } from './ops/ops-router.js';
import { createLearnerCardRouter } from './ops/learner-card.js';
import { SocialSignin } from './social/social-signin.js';
import { createPreferencesRouter } from './preferences/preferences-router.js';
import { createMembershipRouter } from './membership/membership-router.js';
import { OAuthService } from './oauth/oauth.js';
import { createOAuthRouter } from './oauth/oauth-router.js';
import { edgeTrustFromEnv, isExplicitDevOrTest } from '@intafaced/config';
import { createIdentityRequestContext, configuredIdentityOperationOwners } from './controls/founder-context.js';
import { AuthKeyRing, parseAuthKeys } from './auth/auth-key-ring.js';
import { createAuthKeysRouter } from './auth-keys-router.js';
import { OperationIdentityDecisions } from './controls/operation-identity-decisions.js';
import { createOperationIdentityRouter } from './controls/operation-identity-router.js';
import { createLimitFeeTierRouter } from './limit-fee-tier-router.js';
import { SavedRecipientService } from './saved-recipients.js';
import { createSavedRecipientsRouter } from './saved-recipients.router.js';
import { ApiVersionDefaults, createApiVersionRouter } from './api-version-default.js';
import { createDeveloperSupportRouter } from './ops/developer-support.js';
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
import { createEmbeddedWalletRouter } from './embedded-wallet/router.js';
import { turnkeyFromSettings } from './embedded-wallet/turnkey.js';
import { embeddedWalletRouteFor, embeddedWalletRouteFromSettings } from './embedded-wallet/route.js';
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
import { AccountAppeals } from './account/appeals.js';
import { createAppealsRouter } from './account/appeals-router.js';
import { withFreezeLink } from './auth/freeze-link.js';
import { createRecoveryKeysRouter } from './recovery-keys-router.js';
import { createDeathNoticesRouter } from './death-notices-router.js';
import { listRecoveryEstates, relayDeathNoticeEvents, verifyRecoveryClaim } from './auth/death-notices.js';
import { relaySelfFreezeEvents } from './auth/self-freeze-events.js';
import { registerTradingRestrictionRoute } from './auth/trading-restriction-door.js';
import { registerLiveSignInsRoute } from './auth/live-sign-ins-door.js';
import { registerSupportAccountFreezeRoutes, relaySupportAccountFreezeEvents } from './auth/support-account-freeze.js';
import { relayStaffAccountFreezeEvents } from './controls/staff-account-freeze.js';
import { registerRecoveryClaimVerifyRoute } from './auth/recovery-claim-verify.js';
import { RecoveryKeys } from './auth/recovery-keys.js';
import { createTrustedDevicesRouter } from './trusted-devices-router.js';
import { createDeviceKeyRouter } from './device-key-router.js';
import { createSocialFeedRouter } from './social-feed-router.js';
import { SocialFeedService } from './social/social-feed.js';
import { DeviceKeys } from './auth/device-keys.js';
import { SecurityLock } from './auth/security-lock.js';
import {
  freezeWithdrawalsForSupport,
  registerSupportWithdrawalFreezeRoute,
  supportWithdrawalFreezeRecords,
} from './auth/support-withdrawal-freeze.js';
import { SelfFreezeLift } from './auth/self-freeze-lift.js';
import { TotpLifecycle } from './auth/totp-lifecycle.js';
import { SqlPendingTotpEnrolmentStore } from './auth/pending-totp-store.js';
import { requireEnrolledSecondFactor } from './auth/passkey-manage.js';
import { SecurityStepUp } from './auth/security-step-up.js';
import { createUnenrollPasskeyRouter } from './unenroll-passkey-router.js';
import { installDisabledMintRefuse } from './auth/disable-user.js';
import { installPasskeyMintRefuse } from './auth/mint-api-key-passkey.js';
import { installApiKeyAttribution } from './auth/four-eyes.js';
import { installFreezeDualControl, installPrivilegedDualControl } from './auth/privileged-dual-control.js';
import { installLimitFeeTierDualControl } from './rank/limit-fee-tier.js';
import { requestMetaAls } from './auth/request-meta.js';
import { installApiKeyIpExchange, requestIpAls } from './auth/auth-service-ip.js';
import { installRefreshCookieHooks } from './auth/refresh-cookie.js';
import { installApiKeyRequestSignExchange, parseRequestSignWindow } from './auth/api-key-request-sign.js';
import { createRequestSigningPolicyRouter } from './request-signing-policy-router.js';
import { createApiKeyRequestSignRouter } from './api-key-request-sign-router.js';
import { createDeveloperKeysRouter } from './developer-keys-router.js';
import { httpLeadCheck } from './auth/lead-key-check.js';
import { parseApiKeyCapByTier, parsePortfolioKeyCap, parseApiKeyIdleExpirySeconds, passkeyMintRule } from './auth/developer-keys.js';
import { parseDeveloperRoles } from './auth/developer-team.js';
import { installApiKeyRateExchange, parseRatePolicy } from './auth/api-rate-limits.js';
import { createApiRateLimitsRouter } from './api-rate-limits-router.js';
import { parseRotateOverlapMaxSeconds } from './auth/developer-key-rotate.js';
import { createDeveloperSandboxesRouter } from './developer-sandboxes-router.js';
import { parseSandboxBaseUrl, parseSandboxCapByTier } from './auth/developer-sandboxes.js';
import { installApiKeyProductExchange, requestProductAls } from './auth/auth-service-product.js';
import { installApiKeyAccountExchange } from './auth/bind-api-key-account.js';
import { bootKycVault } from './kyc/boot-vault.js';
import { parseKycDocKey } from './kyc/document-crypto.js';
import { TradingChecksDesk, parseSanctionsPersonsList } from './kyc/trading-checks.js';
import { identityReadyHonesty } from './ready-honesty.js';
import { SqlActionApprovalStore } from './auth/action-approval-store.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { ConsolePolicyRows } from './staff/policy-rows.js';
import { StaffDirectory } from './staff/staff-directory.js';
import { createStaffRouter } from './staff/staff-router.js';
import { createActionApprovalRouter } from './action-approval-router.js';
import { createStepUpRouter } from './step-up-router.js';
import { CustomerStepUpService } from './auth/customer-step-up.js';
import { SqlCustomerStepUpStore } from './auth/customer-step-up-store.js';
import { ProfileService } from './profile/profile-service.js';
import { AccountChange } from './account/account-router.js';
import { checkClosureDoors, httpClosureChecker, type ClosureDoors } from './closure/closure-client.js';
import { SubAccountDeleteService } from './sub-accounts/sub-account-delete.js';
import { SubAccountEditService } from './sub-accounts/sub-account-edit.js';
import { AntiPhishingService, antiPhishingKey } from './profile/anti-phishing.js';
import { SubAccountFeatureService, parseFeatureEligibility } from './sub-accounts/sub-account-features.js';
import { registerClosureFinalize, registerGraceClosureFinalize } from './closure/closure-job.js';
import { createClosureOpsRouter } from './closure/closure-ops-router.js';
import { AccountClosureService } from './closure/closure-service.js';
import { SqlWaitlistStore } from './waitlist/waitlist-store.js';
import { parseWaveSize, WaitlistService } from './waitlist/waitlist-service.js';
import { registerAffiliateProducerAccrue } from './affiliates/producer-accrue.js';
import { registerBusinessDirectoryRoutes, sqlBusinessDirectory } from './business-directory.js';
import { registerHolderNameCheck } from './holder-name-check.js';
import { registerAffiliateProducerPayout } from './affiliates/producer-payout.js';
import { sweepAffiliatePayouts } from './affiliates/payout-settlement.js';
import { createNavigatorSessionStore } from './agents/navigator-session-store.js';
import { registerNavigatorSessionRoutes } from './agents/navigator-session-routes.js';
import { subscribeBlueprintProfileEvents, subscribeXpEvents } from './events.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { registerTestAgeDoor, testAgeDoorOpen } from '@intafaced/service-kit';
import { ageEmailConfirmation } from './test-age-door.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

if (env.APP_ENV === 'prod') {
  await assertArgon2Available();
  assertProdTotpKey(env);
}
if (env.IDENTITY_BREACHED_PASSWORDS_FILE) {
  const listPath = resolvePath(fileURLToPath(new URL('..', import.meta.url)), env.IDENTITY_BREACHED_PASSWORDS_FILE);
  useBreachedPasswords(parseBreachedPasswords(readFileSync(listPath, 'utf8')));
}
const testAgeDoor = testAgeDoorOpen(process.env);
assertSigningEncKey(env);
const signingEncKey = parseTotpSecretKey(env.API_KEY_SIGNING_ENC_KEY);
const requestSignWindowSeconds = parseRequestSignWindow(env.IDENTITY_REQUEST_SIGN_WINDOW_SECONDS);
const streamTokenTtlSeconds = parseStreamTokenTtl(env.IDENTITY_STREAM_TOKEN_TTL_SECONDS);

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'identity,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM users LIMIT 1`.catch((cause) => {
  throw new Error('identity schema is missing — run migrations before starting svc-identity', { cause });
});
await sql`SELECT consecutive_failures FROM auth_attempts LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: auth_attempts (with consecutive_failures) is missing — apply drizzle/0027_auth_attempt_lockouts.sql before starting svc-identity',
    { cause },
  );
});

await sql`SELECT hits FROM handle_lookup_budget LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: handle_lookup_budget is missing — apply drizzle/20261113152845_handle_lookup_budget.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT source_hash FROM mail_source_attempts LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: mail_source_attempts is missing — apply drizzle/20261202045506_mail_source_attempts.sql before starting svc-identity',
    { cause },
  );
});

await sql`SELECT hash FROM founder_invites_used LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: founder_invites_used is missing — apply drizzle/0028_founder_invites_used.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT require_signature FROM api_keys LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: api_keys.require_signature is missing — apply drizzle/0030_api_keys_request_sign.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT code_hash FROM password_reset_proofs LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: password_reset_proofs is missing — apply drizzle/0031_password_reset_proofs.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT successor_refresh FROM sessions LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: sessions.successor_refresh is missing — apply drizzle/0032_session_refresh_grace.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT challenge_id FROM customer_step_ups LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: customer_step_ups is missing — apply drizzle/0033_customer_step_up.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT email_verified_at FROM users LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: users.email_verified_at is missing — apply drizzle/0034_email_confirmation.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT consumed_by_service, consumed_by_principal, consumed_request_id FROM action_approvals LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: action_approvals consume provenance is missing — apply drizzle/0038_action_approval_consume_provenance.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT user_id, restricted, version FROM trading_restrictions LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: trading_restrictions is missing — apply drizzle/0038_action_approval_consume_provenance.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT reason_code FROM trading_restrictions LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: trading_restrictions.reason_code is missing — apply drizzle/20261030013000_trading_restriction_reason.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT id FROM account_appeals LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: account_appeals is missing — apply drizzle/20261030140000_account_appeals.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT version FROM profiles LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: profiles.version is missing — apply drizzle/0042_profile_version.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT code_hash FROM contact_change_proofs LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: contact_change_proofs is missing — apply drizzle/0043_contact_change.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT phone FROM user_phones LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: user_phones is missing — apply drizzle/0043_contact_change.sql before starting svc-identity',
    { cause },
  );
});

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['identity'],
});

const rank = new RankService(sql, bus);
await rank.seedTiers();

const blueprintSubs = await subscribeBlueprintProfileEvents(bus, sql);

const xpSub = await subscribeXpEvents(bus, rank);

const authKeyRing = new AuthKeyRing(sql, env.JWT_ACCESS_SECRET, parseAuthKeys(env.IDENTITY_AUTH_KEYS), {
  consume: (service, input) => actionApprovals.consume(service, input),
});
await authKeyRing.refresh();
authKeyRing.start();

const accessTokenConfig = authKeyRing.tokenConfig({
  secret: env.JWT_ACCESS_SECRET,
  issuer: env.JWT_ISSUER,
  audience: env.JWT_AUDIENCE,
  accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
  refreshTtlSeconds: env.JWT_REFRESH_TTL_SECONDS,
});
const apiKeyCapByTier = parseApiKeyCapByTier(env.IDENTITY_API_KEYS_MAX_BY_TIER);
const auth = new AuthService(
  sql,
  bus,
  rank,
  accessTokenConfig,
  {
    rpID: env.WEBAUTHN_RP_ID,
    rpName: env.WEBAUTHN_RP_NAME,
    origin: env.WEBAUTHN_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },
  env.IDENTITY_TOTP_SECRET_KEY,
  undefined,
  undefined,
  env.IDENTITY_MAX_SUB_ACCOUNTS,
  env.REFRESH_REUSE_GRACE_SECONDS,
  env.REFRESH_RECOVERY_SECONDS,
  env.IDENTITY_SUB_ACCOUNT_KINDS,
  () => apiKeyCapByTier,
);
const sessionLimits = parseSessionLimits(env, { accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS });
auth.setSessionLimits(sessionLimits);
auth.setCountryListGate(countryListUnset);
const s2s = s2sFromEnv(env, 'svc-identity');
const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const outS2s = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
if (env.PAY_URL) {
  const payUrl = env.PAY_URL;
  auth.useOwnerPayScopeSource(async (userId) => {
    const user = await selectOnboardingUser(sql, userId);
    return fetchOwnerPayScopes({
      payUrl,
      secret: env.INTERNAL_SERVICE_SECRET,
      userId,
      ...(user ? { user } : {}),
      s2s: outS2s,
    });
  });
  auth.usePayStepUpRoleSource(async ({ userId, merchantId }) => {
    const grant = await fetchPayStepUpGrant({
      payUrl,
      secret: env.INTERNAL_SERVICE_SECRET,
      userId,
      merchantId,
      s2s: outS2s,
    });
    return {
      refundsCreate: grant.permissions['refunds.create'] === true,
      payoutSend: grant.permissions['payout.send'] === true,
    };
  });
}
const transportMail = openIdentityMail({
  appEnv: process.env.APP_ENV,
  transport: env.IDENTITY_MAIL_TRANSPORT,
  outboxPath: env.IDENTITY_LOCAL_MAIL_OUTBOX,
  gateway: {
    url: env.IDENTITY_MAIL_GATEWAY_URL,
    key: env.IDENTITY_MAIL_GATEWAY_KEY,
    from: env.IDENTITY_MAIL_FROM,
    linkBase: env.IDENTITY_MAIL_LINK_BASE,
    consoleLinkBase: env.IDENTITY_MAIL_CONSOLE_LINK_BASE,
  },
});
const sms = openIdentitySms({
  appEnv: process.env.APP_ENV,
  transport: env.IDENTITY_SMS_TRANSPORT,
  outboxPath: env.IDENTITY_LOCAL_SMS_OUTBOX,
});
const antiPhishingMailKey = antiPhishingKey(parseTotpSecretKey(env.IDENTITY_TOTP_SECRET_KEY));
const mail =
  transportMail &&
  withAntiPhishingCode(withFreezeLink(transportMail, sql, { warn: (obj, msg) => app.log.warn(obj, msg) }), sql, antiPhishingMailKey);
auth.usePasswordResetMail(mail);
const kycCapabilityMap = parseKycCapabilitiesByLevel(env.IDENTITY_KYC_CAPABILITIES_BY_LEVEL);
auth.useKycCapabilities(kycCapabilityMap);
auth.useKycAttemptLimit(parseKycAttemptLimit(env));
auth.usePasswordResetTtl(env.IDENTITY_PASSWORD_RESET_TTL_SECONDS);
auth.usePasswordResetPolicy({
  maxAttempts: env.IDENTITY_PASSWORD_RESET_MAX_ATTEMPTS,
  requestMax: env.IDENTITY_PASSWORD_RESET_REQUEST_MAX,
  requestWindowSeconds: env.IDENTITY_PASSWORD_RESET_REQUEST_WINDOW_SECONDS,
  sourceRequestMax: env.IDENTITY_PASSWORD_RESET_SOURCE_REQUEST_MAX,
  subjectKey: env.IDENTITY_FLOW_SUBJECT_KEY,
  notifyUnknown: env.IDENTITY_RESET_NOTIFY_UNKNOWN,
});
let mailDrainRunning = false;
const drainRecoveryMail = () => {
  if (mailDrainRunning) return;
  mailDrainRunning = true;
  void (async () => {
    for (let i = 0; i < 10; i++) {
      const r = await auth.drainMailOutbox();
      if (r.sent + r.undeliverable + r.unknown < 25) break;
    }
  })()
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'auth.mail_relay_failed'))
    .finally(() => {
      mailDrainRunning = false;
    });
};
auth.useMailRelayTrigger(() => {
  setImmediate(drainRecoveryMail);
});
setInterval(drainRecoveryMail, 15_000).unref();
if (env.PAY_URL) {
  auth.useMerchantEmailInviteClaimer(createPayMerchantEmailInviteClaimer(env.PAY_URL, env.INTERNAL_SERVICE_SECRET, fetch, outS2s));
}
auth.useEmailConfirmation({
  mail,
  ttlSeconds: env.IDENTITY_EMAIL_CONFIRM_TTL_SECONDS,
  rateMax: env.IDENTITY_EMAIL_CONFIRM_RATE_MAX,
  rateWindowSeconds: env.IDENTITY_EMAIL_CONFIRM_RATE_WINDOW_SECONDS,
  sourceRateMax: env.IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX,
  resendSeconds: env.IDENTITY_EMAIL_CONFIRM_RESEND_SECONDS,
  codeMaxAttempts: env.IDENTITY_EMAIL_CONFIRM_CODE_MAX_ATTEMPTS,
  subjectKey: env.IDENTITY_FLOW_SUBJECT_KEY,
});
auth.useSignUpPolicy({
  minAgeYears: env.IDENTITY_SIGNUP_MIN_AGE_YEARS,
  closedCountries: env.IDENTITY_SIGNUP_CLOSED_COUNTRIES,
  birthDateKey: parseKycDocKey(env.IDENTITY_KYC_DOC_KEY),
});
auth.useLoginCodePolicy({
  codeTtlSeconds: env.IDENTITY_LOGIN_CODE_TTL_SECONDS,
  maxAttempts: env.IDENTITY_LOGIN_CODE_MAX_ATTEMPTS,
  resendSeconds: env.IDENTITY_LOGIN_CODE_RESEND_SECONDS,
  requestMax: env.IDENTITY_LOGIN_CODE_REQUEST_MAX,
  requestWindowSeconds: env.IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS,
  sourceRequestMax: env.IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX,
});
auth.useMfaResetWait(env.IDENTITY_MFA_RESET_WAIT_SECONDS);
auth.useSupportRecoveryLinkTtl(env.IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS);
auth.useNewDevicePolicy({
  check: env.IDENTITY_NEW_DEVICE_CHECK === 'on',
  flowTtlSeconds: env.IDENTITY_NEW_DEVICE_TTL_SECONDS,
  maxAttempts: env.IDENTITY_NEW_DEVICE_MAX_ATTEMPTS,
  trustedTtlSeconds: env.IDENTITY_TRUSTED_DEVICE_TTL_SECONDS,
});

const placeDoor = new PlaceDoor(sql);
const founderPair = parseFounderPair(env.IDENTITY_FOUNDER_NITRO_USER_ID, env.IDENTITY_FOUNDER_PHANTOM_USER_ID);
const tradingRestrictionReasons = parseKycRejectReasons(env.IDENTITY_TRADING_RESTRICTION_REASONS, 'IDENTITY_TRADING_RESTRICTION_REASONS');
const founderControls = new FounderControls(sql, founderPair, {
  tradingRestrictRequiresApproval: env.IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL === true,
  tradingRestrictionReasons,
});
await founderControls.bootstrap();
const appeals = new AccountAppeals(sql, {
  windowDays: env.IDENTITY_APPEAL_WINDOW_DAYS,
  decisionReasons: parseKycRejectReasons(env.IDENTITY_APPEAL_DECISION_REASONS, 'IDENTITY_APPEAL_DECISION_REASONS'),
  controls: env.IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL === true ? founderControls : undefined,
});
auth.useFounderDirectory({ isFounder: (userId, query) => founderControls.isLiveFounder(userId, query) });
auth.useFounderSessionScopes(env.IDENTITY_FOUNDER_SESSION_SCOPES);
auth.useStaffTestRoster(parseStaffTestRoster(env.IDENTITY_STAFF_TEST_ROSTER, process.env.APP_ENV));

const referral = new ReferralService(sql, undefined, async (edge) => {
  try {
    await bus.publish(
      'referralCreated',
      { userId: edge.userId, referrerId: edge.referrerId, attachedAt: edge.attributedAt.toISOString() },
      { idempotencyKey: `identity.referral.created:${edge.userId}` },
    );
  } catch (err) {
    app.log.error({ err, userId: edge.userId }, 'identity.referral.created could not be announced');
  }
});
const share = new ShareService(sql, {
  tagKey: parseShareTagKey(env.IDENTITY_SHARE_TAG_KEY),
  hitsPerIpMinute: parseShareTagHitsPerIpMinute(env.IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE),
});
const signInChallenge = new SignInChallengeService(sql, parseSignInChallengePolicy(env));
const referralCodes = new ReferralCodeService(sql, parseReferralCodeLength(env.IDENTITY_REFERRAL_CODE_LENGTH));
const referralAttachWindowSeconds = parseAttachWindowSeconds(env.IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS);
const referralLapsePeriodSeconds = parseLapsePeriodSeconds(env.IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS);
const programmeDepth = parseProgrammeDepth(env.IDENTITY_PARTNER_PROGRAMME_DEPTH);
const partnerApplications = new PartnerApplicationService(sql, {
  minQualifiedInvitees: parsePartnerMinQualified(env.IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES),
  reapplyDays: parsePartnerReapplyDays(env.IDENTITY_PARTNER_REAPPLY_DAYS),
  programmeDepth,
});
const referralLapseSweepSeconds = parseLapseSweepSeconds(env.IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS);
const referralLapse = new ReferralLapseService(sql, { periodSeconds: referralLapsePeriodSeconds });
const freeze = new FreezeService(sql);
const accruals = new SqlAccrualStore(sql);
const accrualTierLaw = parseAccrualTierLawJson(env.IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON);
const dmaHierarchyLaw = parseDmaHierarchyLawJson(env.IDENTITY_DMA_HIERARCHY_LAW_JSON);

const ledger = env.LEDGER_URL ? createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, outS2s) : undefined;

const vault = bootKycVault(sql, env.IDENTITY_KYC_DOC_KEY);
const kycUploadCaps = parseKycUploadCaps(env);
const kycProfile = new KycProfileDesk(sql, parseKycDocKey(env.IDENTITY_KYC_DOC_KEY), {
  documentTypes: parseKycDocumentTypes(env.IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY),
  uploadCaps: kycUploadCaps,
  vault: vault?.kycDocs,
  submit: (input) => auth.submitKyc(input),
});
const tradingChecks = new TradingChecksDesk(sql, {
  key: parseKycDocKey(env.IDENTITY_KYC_DOC_KEY),
  list: parseSanctionsPersonsList(env.IDENTITY_SANCTIONS_PERSONS_LIST, process.env.APP_ENV),
  capabilities: kycCapabilityMap,
  kycTier: (userId, tx) => auth.kycTier(userId, tx),
});
const kycPoa = new KycPoaDesk(sql, {
  maxAgeDays: parseKycPoaMaxAgeDays(env.IDENTITY_KYC_POA_MAX_AGE_DAYS),
  types: parseKycPoaTypes(env.IDENTITY_KYC_POA_TYPES_BY_COUNTRY),
  uploadCaps: kycUploadCaps,
  vault: vault?.kycDocs,
});
const kycSelfie = new KycSelfieDesk(sql, {
  handoffTtlSeconds: parseKycHandoffTtlSeconds(env.IDENTITY_KYC_HANDOFF_TTL_SECONDS),
  recheckFor: parseKycLivenessRecheckFor(env.IDENTITY_KYC_LIVENESS_RECHECK_FOR),
  uploadCaps: kycUploadCaps,
  vault: vault?.kycDocs,
});
const customerDetails = new CustomerDetailsDesk(sql, founderControls, parseKycDocKey(env.IDENTITY_KYC_DOC_KEY));
const accountLimits = new AccountLimitsDesk(sql, founderControls, parseLimitPolicy(env.IDENTITY_LIMIT_OVERRIDE_POLICY));

const waitlist = new WaitlistService(
  new SqlWaitlistStore(sql),
  {
    drop: env.LAUNCH_DROP,
    env: {
      INTAFACED_FLAG_WAITLIST_ENABLED: env.INTAFACED_FLAG_WAITLIST_ENABLED,
      INTAFACED_FLAG_REFERRAL_QUEUE: env.INTAFACED_FLAG_REFERRAL_QUEUE,
    },
  },
  parseWaveSize(env.IDENTITY_WAITLIST_WAVE_SIZE),
);

const ratePolicy = parseRatePolicy(env.IDENTITY_API_RATE_LIMITS);
installApiKeyRateExchange(auth, sql, ratePolicy);
installApiKeyIpExchange(auth, sql);
installApiKeyAccountExchange(auth, sql);
installApiKeyProductExchange(auth, sql);
installDisabledMintRefuse(auth, sql);
installPasskeyMintRefuse(auth, sql);
auth.usePasskeyLimit(env.PASSKEY_MAX_PER_ACCOUNT);
installApiKeyAttribution(auth);
installApiKeyRequestSignExchange(auth, sql, signingEncKey, requestSignWindowSeconds);

const stepUpStore = new SqlCustomerStepUpStore(sql);
const consolePolicyRows = new ConsolePolicyRows(sql, () => env.IDENTITY_ACTION_APPROVAL_POLICIES, {
  warn: (obj, msg) => app.log.warn(obj, msg),
});
await consolePolicyRows.refresh();
consolePolicyRows.start();
const actionApprovals = new ActionApprovalService(
  new SqlActionApprovalStore(sql),
  {
    ttlSeconds: env.IDENTITY_ACTION_APPROVAL_TTL_SECONDS,
    founders: { isFounder: (userId) => founderControls.isLiveFounder(userId) },
    policies: consolePolicyRows.source,
  },
  () => new Date(),
  (row, at) =>
    stepUpStore.auditConsumed({
      approvalId: row.approvalId,
      requesterId: row.requesterId,
      sessionId: row.sessionId,
      actionType: row.actionType,
      at,
    }),
);
const customerStepUp = new CustomerStepUpService(sql, stepUpStore, auth);
const securityStepUp = new SecurityStepUp({ sql, approvals: actionApprovals, secondFactor: requireEnrolledSecondFactor(sql) });
const kycCapabilityReasons = parseKycRejectReasons(env.IDENTITY_KYC_CAPABILITY_REASONS, 'IDENTITY_KYC_CAPABILITY_REASONS');
const selfFreezeLift = new SelfFreezeLift(
  sql,
  env.IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS,
  mail && { afterQueue: () => void setImmediate(drainRecoveryMail) },
);
const securityLock = new SecurityLock(sql, env.IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS);
await sql`SELECT frozen FROM sub_accounts LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: sub_accounts.frozen is missing — apply drizzle/0044_sub_account_frozen.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT id FROM account_security_locks LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: account_security_locks is missing — apply drizzle/0072_account_security_locks.sql before starting svc-identity',
    { cause },
  );
});
await sql`SELECT id FROM account_closures LIMIT 0`.catch((cause) => {
  throw new Error(
    'identity schema is out of date: account_closures is missing — apply drizzle/0048_account_closures.sql before starting svc-identity',
    { cause },
  );
});
const profile = new ProfileService(sql);
const account = new AccountChange({
  sql,
  approvals: actionApprovals,
  mail,
  phone: undefined,
  ttlSeconds: env.IDENTITY_CONTACT_CHANGE_TTL_SECONDS,
  maxAttempts: env.IDENTITY_CONTACT_CHANGE_MAX_ATTEMPTS,
  now: () => new Date(),
  log: { warn() {} },
});
const closureSecret = env.INTERNAL_SERVICE_SECRET;
const bankClosureCheck = httpClosureChecker({
  url: env.IDENTITY_CLOSURE_BANK_URL,
  secret: closureSecret,
  ...(outS2s ? { s2s: { ...outS2s, audience: 'svc-bank' } } : {}),
});
const tradeClosureCheck = httpClosureChecker({
  url: env.IDENTITY_CLOSURE_TRADE_URL,
  secret: closureSecret,
  ...(outS2s ? { s2s: { ...outS2s, audience: 'svc-trade' } } : {}),
});
const p2pClosureCheck = httpClosureChecker({
  url: env.IDENTITY_CLOSURE_P2P_URL,
  secret: closureSecret,
  ...(outS2s ? { s2s: { ...outS2s, audience: 'svc-p2p' } } : {}),
});
const payClosureCheck = httpClosureChecker({
  url: env.IDENTITY_CLOSURE_PAY_URL,
  secret: closureSecret,
  ...(outS2s ? { s2s: { ...outS2s, audience: 'svc-pay' } } : {}),
});
const closureDoors: ClosureDoors = { bank: bankClosureCheck, trade: tradeClosureCheck, p2p: p2pClosureCheck, pay: payClosureCheck };
founderControls.useAccountTiers(parseAccountTiers(env.IDENTITY_ACCOUNT_TIERS));
founderControls.useDormancyDays(parseDormancyDays(env.IDENTITY_DORMANCY_DAYS));
founderControls.useClosureChecks((input) => checkClosureDoors(closureDoors, input));
const subAccountDelete = new SubAccountDeleteService({ sql, approvals: actionApprovals, bank: bankClosureCheck, trade: tradeClosureCheck });
const subAccountEdit = new SubAccountEditService({ sql, approvals: actionApprovals });
const antiPhishing = new AntiPhishingService({
  sql,
  approvals: actionApprovals,
  key: antiPhishingMailKey,
});
const subAccountFeatures = new SubAccountFeatureService({ sql, eligibility: parseFeatureEligibility(env.IDENTITY_SUB_ACCOUNT_FEATURES) });
const closure = new AccountClosureService({
  sql,
  approvals: actionApprovals,
  enabled: env.IDENTITY_ACCOUNT_CLOSE_ENABLED,
  coolingOffDays: env.IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS,
  founderUserIds: founderPair ?? [],
  doors: closureDoors,
  now: () => new Date(),
});
account.email.useOnConfirmed((userId) => auth.claimConfirmedEmailInvites(userId));
installPrivilegedDualControl(auth, actionApprovals);
installFreezeDualControl(freeze, actionApprovals);
installLimitFeeTierDualControl(rank, sql, actionApprovals);

const social = new SocialSignin(sql, { providers: new Map(), flowTtlSeconds: env.IDENTITY_SOCIAL_FLOW_TTL_SECONDS });

const embeddedWalletMaker = turnkeyFromSettings({
  organizationId: env.TURNKEY_ORGANIZATION_ID,
  apiPublicKey: env.TURNKEY_API_PUBLIC_KEY,
  apiPrivateKey: env.TURNKEY_API_PRIVATE_KEY,
});
const embeddedWalletRoute = embeddedWalletRouteFromSettings(env.IDENTITY_EMBEDDED_WALLET_WALKERS, env.IDENTITY_EMBEDDED_WALLET_OWNER_WALK);
const inlineSchema1 = z.object({ email: z.string().nullable() }).array();

const embeddedWalletRouteOf = async (userId: string) => {
  const [row] = inlineSchema1.parse(await sql`SELECT email::text AS email FROM users WHERE id = ${userId}`);
  return embeddedWalletRouteFor(embeddedWalletRoute, row?.email ?? null);
};
export const appRouter = mergeRouters(
  createIdentityRouter(auth, rank, {
    securityStepUp,
    registrationOpen: env.REGISTRATION_OPEN,
    ...(env.REGISTRATION_EMAIL_ALLOWLIST ? { registrationAllowlist: env.REGISTRATION_EMAIL_ALLOWLIST } : {}),
    extraControlsMin: env.IDENTITY_EXTRA_CONTROLS_MIN,
    handleLookupLimiter: new PgHandleLookupLimiter(sql),
    directRegister: isExplicitDevOrTest(process.env.APP_ENV),
    signInChallenge,
    founderEnrolment: { invites: founderEnrolmentConfig(env.IDENTITY_FOUNDER_INVITE_HASHES, env.IDENTITY_FOUNDER_INVITE_EXPIRES_AT) },
    webauthnEnabled: env.WEBAUTHN_ENABLED,
    kycLadder: {
      requirements: parseKycRequirementsByLevel(env.IDENTITY_KYC_REQUIREMENTS_BY_LEVEL),
      reviewHours: parseKycReviewHoursByLevel(env.IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL),
    },
    kycRejectReasons: parseKycRejectReasons(env.IDENTITY_KYC_REJECT_REASONS),
    kycCapabilityReasons,
    kycProfile,
    tradingChecks,
    kycPoa,
    kycSelfie,
    social,
    referral,
    share,
    referralCodes,
    referralAttachWindowSeconds,
    referralRebind: new ReferralRebindService(sql, actionApprovals, { attachWindowSeconds: referralAttachWindowSeconds }),
    partnerApplications,
    programmeDepth,
    referralLapse,
    freeze,
    accruals,
    accrualTierLaw,
    ledger,
    ...(vault ?? {}),
    waitlist,
    actionApprovals,
    founderControls,
    privilegedUserIds: founderPair ?? [],
    assertStaffSessionLive: (sessionId, userId) => assertStaffSessionLive(createSqlTradeIdentityStore(sql), sessionId, userId),
    profile,
    account,
    closure,
    subAccountDelete,
    subAccountFeatures,
    subAccountEdit,
    antiPhishing,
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
    kycTier: (userId, executor) => auth.kycTier(userId, executor),
    capByTier: apiKeyCapByTier,
    ratePolicy,
    portfolioKeyCap: parsePortfolioKeyCap(env.IDENTITY_PORTFOLIO_KEYS_MAX),
    developerRoles: parseDeveloperRoles(env.IDENTITY_DEVELOPER_ROLES),
    idleExpirySeconds: parseApiKeyIdleExpirySeconds(env.IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS),
    rotateOverlapMaxSeconds: parseRotateOverlapMaxSeconds(env.IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS),
    mayMint: passkeyMintRule(sql),
    signingEncKey,
    signingWindowSeconds: requestSignWindowSeconds,
    leadCheck: httpLeadCheck({
      url: env.IDENTITY_CLOSURE_TRADE_URL,
      secret: closureSecret,
      s2s: outS2s ? { signer: outS2s.signer, mode: outS2s.mode } : undefined,
    }),
  }),
  createApiRateLimitsRouter(sql, ratePolicy),
  createDeveloperSandboxesRouter({
    sql,
    gate: auth,
    kycTier: (userId, executor) => auth.kycTier(userId, executor),
    capByTier: apiKeyCapByTier,
    ratePolicy,
    mayMint: passkeyMintRule(sql),
    sandboxCapByTier: parseSandboxCapByTier(env.IDENTITY_SANDBOXES_MAX_BY_TIER),
    baseUrl: parseSandboxBaseUrl(env.IDENTITY_SANDBOX_BASE_URL),
  }),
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
  createFounderControlsRouter(founderControls, customerDetails, accountLimits),
  createOperatorOpsRouter(sql),
  createLearnerCardRouter(sql),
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
  createAuthKeysRouter(authKeyRing, { isFounder: (userId) => founderControls.isLiveFounder(userId) }),
  createStaffRouter({
    rows: consolePolicyRows,
    approvals: actionApprovals,
    founders: { isFounder: (userId) => founderControls.isLiveFounder(userId) },
    directory: new StaffDirectory({
      sql,
      approvals: actionApprovals,
      mail,
      inviteTtlSeconds: env.IDENTITY_STAFF_INVITE_TTL_SECONDS,
      registerAccount: (input, claim) => auth.registerInvitedStaff(input, claim),
    }),
  }),
  createLimitFeeTierRouter(sql, rank, actionApprovals),
  createSavedRecipientsRouter(new SavedRecipientService(sql)),
  createApiVersionRouter(new ApiVersionDefaults(sql)),
  createDeveloperSupportRouter(sql),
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
      log: { warn: (obj, msg) => app.log.warn(obj, msg) },
    }),
  ),
  createPayQrRouter(new PayQrService(sql, payQrKeyFromEnv(env.IDENTITY_PAY_QR_KEY, process.env.APP_ENV))),
  createOrgRouter(sql, dmaHierarchyLaw),
  createEnrollPasskeyRouter(
    sql,
    {
      rpId: env.WEBAUTHN_RP_ID,
      rpName: env.WEBAUTHN_RP_NAME,
      origin: env.WEBAUTHN_ORIGIN,
    },
    founderPair ?? [],
    { maxPerAccount: env.PASSKEY_MAX_PER_ACCOUNT },
    securityStepUp,
  ),
  createVerifyPasskeyRouter(sql, {
    rpId: env.WEBAUTHN_RP_ID,
    rpName: env.WEBAUTHN_RP_NAME,
    origin: env.WEBAUTHN_ORIGIN,
  }),
  createUnenrollPasskeyRouter(sql, securityStepUp),
  createTotpLifecycleRouter(
    new TotpLifecycle({ sql, key: parseTotpSecretKey(env.IDENTITY_TOTP_SECRET_KEY), pending: new SqlPendingTotpEnrolmentStore(sql) }),
    securityStepUp,
  ),
  createPasskeyManageRouter(sql, securityStepUp, { maxPerAccount: env.PASSKEY_MAX_PER_ACCOUNT }),
  createFactorStatusRouter(sql),
  createSecurityLogRouter(sql),
  createEmbeddedWalletRouter(embeddedWalletMaker, embeddedWalletRouteOf),
  createSigninMethodsRouter(sql, securityStepUp, { wallet: auth.walletConfig(), social, phone: { sms } }),
  createWorkItemsRouter(sql),
  createServerTimeRouter(),
  createSelfFreezeLiftRouter(selfFreezeLift, securityStepUp),
  createSecurityLockRouter(securityLock, securityStepUp),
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
  createSupportRecoveryRouter(() => auth.supportRecoveryDeps()),
  createFreezeLinkRouter(auth),
  createAppealsRouter(appeals, auth),
  createTrustedDevicesRouter(auth, securityStepUp),
  createDeviceKeyRouter(new DeviceKeys(sql, securityStepUp)),
  createSocialFeedRouter(new SocialFeedService(sql)),
  createRecoveryKeysRouter(new RecoveryKeys(sql, securityStepUp, founderPair ?? [])),
  createDeathNoticesRouter(() => ({ sql, now: () => new Date() })),
  createActionApprovalRouter(actionApprovals, {
    privilegedUserIds: founderPair ?? [],
    verifyFactor: async (input) => {
      await auth.stepUp(input);
    },
    assertStaffSessionLive: (sessionId, userId) => assertStaffSessionLive(createSqlTradeIdentityStore(sql), sessionId, userId),
  }),
  createStepUpRouter(customerStepUp),
  createTradeIdentityAuthRouter(sql, {
    tokens: authKeyRing.tokenConfig({
      secret: env.JWT_ACCESS_SECRET,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
    }),
  }),
);
export type AppRouter = typeof appRouter;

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
  ...(doorS2s ? { serviceVerifier: doorS2s.verifier, s2sMode: doorS2s.mode } : {}),
  bodyBindMode: 'require',
});

const infoLogsEnabled = env.LOG_LEVEL === 'trace' || env.LOG_LEVEL === 'debug' || env.LOG_LEVEL === 'info';
let reqLogBuf = '';
let reqLogTimer: ReturnType<typeof setTimeout> | null = null;
const flushReqLog = () => {
  if (reqLogTimer) {
    clearTimeout(reqLogTimer);
    reqLogTimer = null;
  }
  if (!reqLogBuf) return;
  const chunk = reqLogBuf;
  reqLogBuf = '';
  process.stdout.write(chunk);
};
const recordIncomingRequest = infoLogsEnabled
  ? (method: string, url: string) => {
      reqLogBuf += `{"level":30,"time":${Date.now()},"msg":"incoming request","req":{"method":${JSON.stringify(method)},"url":${JSON.stringify(url)}}}\n`;
      if (reqLogBuf.length >= 8192) {
        flushReqLog();
      } else if (!reqLogTimer) {
        reqLogTimer = setTimeout(flushReqLog, 100);
        reqLogTimer.unref();
      }
    }
  : undefined;

const interceptHotDoors = createHotDoorsHttpInterceptor({
  sql,
  rank,
  readCurrentAuthority: (input) => founderControls.readCurrentAuthority(input),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
  edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
  operationAdmissionSecrets: {
    'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET,
    'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET,
  },
  s2s: doorS2s,
  onIncomingRequest: recordIncomingRequest,
});

const app = Fastify({
  logger: { level: env.LOG_LEVEL },
  disableRequestLogging: true,
  maxParamLength: 5_000,
  serverFactory: (handler) =>
    http.createServer((req, res) => {
      if (interceptHotDoors(req, res)) return;
      handler(req, res);
    }),
});
auth.useLogger(app.log);
selfFreezeLift.useLogger(app.log);
securityLock.useLogger(app.log);
account.useLog({
  warn(obj, msg) {
    app.log.warn(obj, msg);
  },
});

if (recordIncomingRequest) {
  app.addHook('onRequest', (req, _reply, done) => {
    recordIncomingRequest(req.method, req.url);
    done();
  });
  app.addHook('onClose', (_instance, done) => {
    flushReqLog();
    done();
  });
  process.on('beforeExit', flushReqLog);
}

app.addHook('onError', async (req, reply, err) => {
  if (reply.statusCode >= 500) {
    app.log.error({ err, method: req.method, url: req.url, statusCode: reply.statusCode }, err.message);
  }
});

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async () => ({
  ...identityReadyHonesty({
    kycDocKey: env.IDENTITY_KYC_DOC_KEY,
    ledgerUrl: env.LEDGER_URL,
    registrationOpen: env.REGISTRATION_OPEN,
    waitlistEnabled: env.INTAFACED_FLAG_WAITLIST_ENABLED,
    referralQueue: env.INTAFACED_FLAG_REFERRAL_QUEUE,
    launchDrop: env.LAUNCH_DROP,
  }),
  argon2: await argon2Available(),
  founderControls: founderControls.readiness(),
  signInChallenge: ((unset) => ({ ready: unset.length === 0, unset }))(signInChallenge.unset()),
  operationAdmission: configuredIdentityOperationOwners({
    privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
    edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
    secret: env.EDGE_PRINCIPAL_SECRET,
    serviceName: env.SERVICE_NAME,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    operationAdmissionSecrets: { 'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET, 'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET },
  }),
}));

registerAffiliateProducerAccrue(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  referral,
  freeze,
  accruals,
  accrualTierLaw,
  programmeDepth,
  activity: referralLapse,
});

registerBusinessDirectoryRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  store: sqlBusinessDirectory(sql),
  installRawBody: false,
});

registerHolderNameCheck(app, { internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, details: customerDetails });

registerClosureFinalize(app, { secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, closure });
registerGraceClosureFinalize(app, { secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, controls: founderControls });
const affiliateSettlement = { freeze, accounts: auth, accruals, accrualTierLaw, programmeDepth, ledger };
registerAffiliateProducerPayout(app, {
  ...affiliateSettlement,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
});

registerTestAgeDoor(app, {
  open: testAgeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subjects: { email_confirmation: ageEmailConfirmation(sql) },
  installRawBody: false,
});

const navigatorSessionStore = createNavigatorSessionStore(sql);
registerNavigatorSessionRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  store: navigatorSessionStore,
  bodyBind: 'require',
  installRawBody: false,
});

app.post('/api/v1/stream/token', async (req, reply) => {
  const { principal } = identityRequestContext(req);
  try {
    return await mintStreamToken({ principal, ttlSeconds: streamTokenTtlSeconds, tokens: accessTokenConfig });
  } catch (err) {
    if (err instanceof StreamTokenError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    throw err;
  }
});

app.get('/internal/restore/watermark', async (req, reply) => {
  const caller = serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service;
  if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  if (caller !== 'svc-ops') return reply.code(403).send({ error: 'caller not allowed', code: 'identity.caller_forbidden' });
  return readIdentityWatermark(sql);
});

app.get<{ Params: { userId: string } }>('/internal/rank/:userId/perks', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  return rank.perks(req.params.userId);
});

app.get<{ Params: { subAccountId: string } }>('/internal/sub-accounts/:subAccountId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const row = await auth.getSubAccountOwnership(req.params.subAccountId);
  if (!row) {
    return reply.code(404).send({ error: 'sub-account not found', code: 'identity.sub_account_not_found' });
  }
  const gated = await gateFrozenSubAccount(sql, row);
  if (gated.status !== 200) return reply.code(gated.status).send(gated.body);
  return gated.body;
});

registerRotationRequestRoutes(app, {
  sql,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerServiceMailRoute(app, {
  queue: (input) => auth.queueServiceMail(input),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerWalletSignatureVerifyRoute(app, {
  verify: (input) => verifyWalletSignature((userId) => signingAccount(sql, userId), input),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerLinkedWalletsRoute(app, {
  read: (userId) => linkedWallets(sql, userId),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerSupportDeskLayoutsRoute(app, {
  read: (userId) => deskLayoutsFor(sql, userId),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerAgentKeyReadRoute(app, {
  read: (userId, keyId) => readAgentKey(sql, userId, keyId),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerAgentKeyCallsRoute(app, {
  read: (userId, keyId, limit) => readAgentKeyCalls(sql, userId, keyId, limit),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerTrustedDeviceReadRoute(app, {
  read: (userId, deviceId) => auth.trustedDeviceState(userId, deviceId),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerRecoveryClaimVerifyRoute(app, {
  verify: (input) => verifyRecoveryClaim(sql, input),
  estates: (heirUserId) => listRecoveryEstates(sql, heirUserId),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerApiKeyOwnershipRoute(app, {
  privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
  edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
  operationAdmissionSecrets: { 'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET, 'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET },
  door: placeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  installRawBody: false,
});

app.get<{ Params: { sessionId: string } }>('/internal/sessions/:sessionId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const row = await placeDoor.getSessionOwnership(req.params.sessionId);
  if (!row) {
    return reply.code(404).send({ error: 'session not found', code: 'identity.session_not_found' });
  }
  return row;
});

app.get<{ Params: { userId: string } }>('/internal/account/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const state = await auth.accountState(req.params.userId);
  if (!state) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return state;
});

app.get<{ Params: { userId: string } }>('/internal/campaign-participant/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const participant = await auth.campaignParticipant(req.params.userId);
  if (!participant) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return participant;
});

app.get<{ Params: { userId: string } }>('/internal/email-proof/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const proof = await auth.emailProof(req.params.userId);
  if (!proof) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return proof;
});

app.get<{ Params: { userId: string } }>('/internal/security-lock/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const userId = req.params.userId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  const view = await securityLock.read(userId);
  if (!view) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return view;
});

app.get<{ Params: { userId: string } }>('/internal/extra-controls/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const userId = req.params.userId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return extraControlsFor(sql, userId);
});

registerSupportWithdrawalFreezeRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  freeze: (input) => freezeWithdrawalsForSupport(securityLock, input),
  records: (input) => supportWithdrawalFreezeRecords(sql, input),
});

registerSupportAccountFreezeRoutes(app, { sql, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });

registerLiveSignInsRoute(app, {
  sql,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
});

registerTradingRestrictionRoute(app, {
  sql,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  s2s: doorS2s,
  rank,
});

app.get<{ Params: { userId: string } }>('/internal/self-freeze/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const userId = req.params.userId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  const state = await auth.selfFreezeState(userId);
  if (!state) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return state;
});

app.get<{ Params: { userId: string }; Querystring: { rail?: string; assetId?: string } }>(
  '/internal/limit-override/:userId',
  async (req, reply) => {
    if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    const read = await accountLimits.overrideInForce(req.params.userId, req.query.rail ?? '', req.query.assetId ?? '');
    if (read === 'bad_query') {
      return reply.code(400).send({ error: 'rail or asset not recognised', code: 'identity.limit_query_invalid' });
    }
    if (read === 'not_found') {
      return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
    }
    return read;
  },
);

app.get<{ Params: { userId: string } }>('/internal/handle/:userId', async (req, reply) => {
  if (serviceOfRequest(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s).service === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
  }
  const userId = req.params.userId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  const handle = await auth.handleOf(userId);
  if (!handle) {
    return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  }
  return { userId, handle };
});

const trpcCreateContext = (
  refreshCookieOf: (req: object) => ReturnType<ReturnType<typeof installRefreshCookieHooks>>,
): FastifyTRPCPluginOptions<AppRouter>['trpcOptions']['createContext'] => {
  return ({ req }) => {
    const base = identityRequestContext(req);
    const raw = req.headers.origin ?? req.headers['x-forwarded-origin'];
    const clientOrigin = Array.isArray(raw) ? raw[0] : raw;
    const refreshCookie = refreshCookieOf(req) ?? null;
    return clientOrigin ? { ...base, clientOrigin, refreshCookie } : { ...base, refreshCookie };
  };
};

registerCurrentAuthorityDoor(app, {
  readCurrentAuthority: (input) => founderControls.readCurrentAuthority(input),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  privateAuthoritySecret: env.IDENTITY_WS_AUTHORITY_SECRET,
  edgeAuthoritySecret: env.IDENTITY_EDGE_AUTHORITY_SECRET,
  operationAdmissionSecrets: {
    'svc-trade': env.IDENTITY_TRADE_ADMISSION_SECRET,
    'svc-pay': env.IDENTITY_PAY_ADMISSION_SECRET,
  },
  s2s: doorS2s,
  installRawBody: false,
  trpcFallback: async (req, res) => {
    await fastifyRequestHandler({
      router: appRouter,
      createContext: trpcCreateContext(() => undefined),
      req,
      res,
      path: 'accountControls.currentAuthority',
    });
  },
});

await app.register(async (trpcApp) => {
  const refreshCookieOf = installRefreshCookieHooks(trpcApp);
  trpcApp.addHook('onRequest', (req, _reply, done) => {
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
  await trpcApp.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: trpcCreateContext(refreshCookieOf),
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });
});

let factorRelayRunning = false;
const relayFactorChanges = () => {
  if (factorRelayRunning) return;
  factorRelayRunning = true;
  void relaySecurityFactorEvents({ sql, bus, now: () => new Date() })
    .then((published) => {
      if (published > 0) drainRecoveryMail();
    })
    .catch((err) => {
      app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'auth.factor_change_relay_failed');
      drainRecoveryMail();
    })
    .finally(() => {
      factorRelayRunning = false;
    });
};
setInterval(relayFactorChanges, 3_000).unref();
let deathNoticeRelayRunning = false;
setInterval(() => {
  if (deathNoticeRelayRunning) return;
  deathNoticeRelayRunning = true;
  void relayDeathNoticeEvents({ sql, bus, now: () => new Date() })
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.death_notice_relay_failed'))
    .finally(() => {
      deathNoticeRelayRunning = false;
    });
}, 3_000).unref();
let selfFreezeRelayRunning = false;
setInterval(() => {
  if (selfFreezeRelayRunning) return;
  selfFreezeRelayRunning = true;
  void relaySelfFreezeEvents({ sql, bus, now: () => new Date() })
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.self_freeze_relay_failed'))
    .finally(() => {
      selfFreezeRelayRunning = false;
    });
}, 1_000).unref();
let supportFreezeRelayRunning = false;
setInterval(() => {
  if (supportFreezeRelayRunning) return;
  supportFreezeRelayRunning = true;
  void relaySupportAccountFreezeEvents({ sql, bus, now: () => new Date() })
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.support_account_freeze_relay_failed'))
    .finally(() => {
      supportFreezeRelayRunning = false;
    });
}, 1_000).unref();
let staffFreezeRelayRunning = false;
setInterval(() => {
  if (staffFreezeRelayRunning) return;
  staffFreezeRelayRunning = true;
  void relayStaffAccountFreezeEvents({ sql, bus, now: () => new Date() })
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.staff_account_freeze_relay_failed'))
    .finally(() => {
      staffFreezeRelayRunning = false;
    });
}, 1_000).unref();
let kycCaseRelayRunning = false;
setInterval(() => {
  if (kycCaseRelayRunning) return;
  kycCaseRelayRunning = true;
  void relayKycCaseEvents({ sql, bus, now: () => new Date() }, 200)
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.kyc_case_relay_failed'))
    .finally(() => {
      kycCaseRelayRunning = false;
    });
}, 3_000).unref();
await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  { port: env.HTTP_PORT, argon2: await argon2Available(), registrationOpen: env.REGISTRATION_OPEN, trpc: true },
  'svc-identity ready',
);

app.log.info(lapseSweepStatusLine(referralLapsePeriodSeconds, referralLapseSweepSeconds));
let lapseSweep: Promise<unknown> | null = null;
let lapseTimer: NodeJS.Timeout | undefined;
if (referralLapsePeriodSeconds !== undefined && referralLapseSweepSeconds !== undefined) {
  lapseTimer = setInterval(() => {
    if (lapseSweep) return;
    lapseSweep = referralLapse
      .sweep()
      .then((ended) => {
        if (ended.length) app.log.info({ ended: ended.length }, 'referral.lapse_swept');
      })
      .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'referral.lapse_sweep_failed'))
      .finally(() => {
        lapseSweep = null;
      });
  }, referralLapseSweepSeconds * 1000).unref();
}

let payoutSweep: Promise<unknown> | null = null;
const payoutTimer = setInterval(() => {
  if (payoutSweep) return;
  payoutSweep = sweepAffiliatePayouts(affiliateSettlement)
    .then(({ events, unpaid, errors }) => {
      if (unpaid + errors.length > 0) app.log.warn({ events, unpaid, errors: errors.map(String) }, 'affiliate.payout_sweep_left_unpaid');
    })
    .catch((err) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'affiliate.payout_sweep_failed'))
    .finally(() => {
      payoutSweep = null;
    });
}, 5_000).unref();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(lapseTimer);
      clearInterval(payoutTimer);
      await app.close();
      await lapseSweep;
      await payoutSweep;
      await Promise.all([...blueprintSubs, xpSub].map((s) => s.unsubscribe()));
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
