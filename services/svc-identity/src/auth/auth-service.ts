import type { KeyRateLimit } from '@intafaced/contracts/api-rate-limits';
import type { ApiVersion } from '@intafaced/contracts/api-versions';
import { ApiVersionDefaults } from '../api-version-default.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import {
  type DeviceApprovalBinding,
  deviceApprovalMessage,
  WITHDRAW_TOKEN_APPROVAL,
  type WithdrawTokenApproval,
} from '@intafaced/contracts/device-signature';
import { API_KEY_CAP_WORDS, apiKeyCapRefusal, type ApiKeyCapByTier } from './api-key-cap.js';
import { verifyHybrid } from './hybrid-signature.js';
import { liveDeviceKeyOfSession, namesDeviceKey } from './live-device-key.js';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import {
  approveKycCase,
  assertRejectable,
  listKycCases,
  listKycCasesForStaff,
  openKycCase,
  rejectKycCase,
  type KycRejectDecision,
  type KycRejectReasons,
} from '../kyc/cases.js';
import {
  assertDeactivatable,
  assertRequestable,
  deactivateCapability,
  grantOnApproval,
  listCapabilities,
  markRequested,
  releaseOnReject,
  type KycCapabilityMap,
} from '../kyc/capabilities.js';
import type { KycCapabilitiesOutput, KycCapability } from '@intafaced/contracts/identity-kyc-capabilities';
import { assertAttemptsLeft, readKycAttempts, type KycAttemptLimit } from '../kyc/attempts.js';
import { TRADING_CAPABILITIES, TRADING_CHECKS_REVIEWER, tradingOnly } from '../kyc/trading-checks.js';
import type { KycAttempts } from '@intafaced/contracts/identity-kyc-attempts';
import type { KycCase, KycStaffCase } from '@intafaced/contracts/identity-kyc-cases';
import type { SelfFreezeState } from '@intafaced/contracts/identity';
import type { ApiKeyRevokedBy } from '@intafaced/contracts/api-keys';
import type {
  AccountState,
  CampaignParticipant,
  EmailProof,
  ServiceMailAccepted,
  ServiceMailRequest,
  TrustedDeviceState,
} from '@intafaced/contracts';
import {
  assertDelegatableScopes,
  FOUNDER_SESSION_SCOPE_ALLOWLIST,
  isPayStepUpScope,
  issueAccessToken,
  PAY_STEP_UP_ACCESS_TTL_SECONDS,
  PAY_STEP_UP_FACTOR_TTL_SECONDS,
  scopesForFounderSession,
  scopesForStaffTestSession,
  SESSION_SCOPES,
  staffTestClaim,
  staffTestRoleFor,
  type PayStepUpScope,
  type Scope,
  type StaffTestRoleName,
  type StaffTestRoster,
  type TokenConfig,
} from '@intafaced/auth';
import type { EventBus } from '@intafaced/events';
import {
  assertPasswordNotBreached,
  assertPasswordShape,
  assertPasswordNotIdentity,
  dummyPasswordHash,
  generateApiKey,
  generateToken,
  hashPassword,
  hashRecoveryCode,
  hashToken,
  indexOfVerifiedRecoveryCode,
  needsRehash,
  verifyPassword,
  WeakPasswordError,
} from './passwords.js';
import { assertNotSecurityLocked } from './security-lock.js';
import { assertLeavesAWayIn, lockedSigninMethods, startWalletChallenge, walletSigninAccount, type WalletConfig } from './signin-methods.js';
import {
  accountHasSecondFactor,
  assertFactorAddOpen,
  assertMayAddFactor,
  assertMayRemoveFactor,
  checkMayAddFactor,
  FactorGateRow,
  type FactorActor,
} from './factor-gate.js';
import {
  confirmEmail,
  confirmEmailCode,
  deadEmailLink,
  isEmailConfirmed,
  requestEmailConfirmation,
  type DeadLinkFacts,
} from './email-confirmation.js';
import { finishSignUp, type SignUpDeps, type SignUpDetails, type SignUpPolicy, type SignUpTicket } from './sign-up.js';
import {
  checkLoginCode,
  consumeLoginCode,
  openSignUp,
  requestLoginCode,
  resendLoginCode,
  type LoginCodeAccepted,
  type LoginCodeDeps,
  type NewAddressMayJoin,
  type LoginCodePolicy,
} from './login-code.js';
import { handleRetiredByOther, lockHandleClaim } from '../profile/handle-settings.js';
import { queueServiceMail } from './service-mail.js';
import { recordPasswordChange } from './password-changed-notice.js';
import { endOtherSignIns, recordFactorChange } from './factor-changed-notice.js';
import { applySelfFreeze, redeemFreezeLink, type FreezeLinkResult } from './freeze-link.js';
import {
  markCompromiseReviewed,
  openCompromiseCase,
  readCompromiseCase,
  reportStolenFunds,
  type OpenedCase,
} from '../account/compromise.js';
import type { CompromiseCase, CompromiseReviewItem } from '@intafaced/contracts/identity-compromise';
import {
  cancelMfaReset,
  completeDueMfaReset,
  confirmMfaReset,
  MfaResetError,
  mfaResetConfigured,
  mfaResetStatus,
  startMfaReset,
  stopMfaResetByProof,
  type MfaResetDeps,
  type MfaResetView,
} from './mfa-reset.js';
import type { SupportRecoveryDeps } from './support-recovery.js';
import {
  approveFromSession,
  approveWithCode,
  completeAuthorisation,
  confirmDeviceSignIn,
  deviceLabel,
  gateDevice,
  listDevices,
  pendingAuthorisations,
  removeDevice,
  trustDevice,
  trustedDeviceState,
  TrustedDeviceError,
  type NewDevicePolicy,
  type TrustedDeviceDeps,
  type TrustedDeviceRow,
} from './trusted-devices.js';
import {
  completePasswordReset,
  completePasswordResetByCode,
  passwordResetLimits,
  resetLinkSentAt,
  type CompletedReset,
  type PasswordResetLimits,
  publishedPasswordResetTtlSeconds,
  relayMailOutbox,
  requestHandleRecovery,
  requestPasswordReset,
  type PasswordResetMail,
} from './password-reset.js';
import type { MerchantEmailInviteClaimer } from './merchant-email-invite-claim.js';
import { generateRecoveryCodes, generateSecret, matchTotpStep, totpUri } from './totp.js';
import { encryptTotpSecret, materializeTotpSecret, parseTotpSecretKey } from './totp-crypto.js';
import { apiKeyOriginAllowed } from './api-key-origin.js';
import { currentRequestIp, currentRequestRegion, currentUserAgent } from './request-meta.js';
import { recordSignInSignal } from '../account/safety.js';
import { recordSuccess, reserveAttempt, type AttemptKind, type Reservation } from './attempt-lockout.js';
import { matchInvite, type FounderEnrolmentConfig } from './founder-enrolment.js';
import { SqlPendingTotpEnrolmentStore, type PendingTotpEnrolmentStore } from './pending-totp-store.js';
import {
  b64urlDecode,
  b64urlEncode,
  SqlChallengeStore,
  createAuthenticationOptions,
  createRegistrationOptions,
  decoyCredentialIds,
  generateChallenge,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  WebAuthnError,
} from './webauthn.js';
import type {
  AuthenticationOptionsJSON,
  AuthenticationResponseJSON,
  ChallengeStorePort,
  RegistrationOptionsJSON,
  RegistrationResponseJSON,
  StoredWebAuthnCredential,
  WebAuthnConfig,
} from './webauthn.js';
import {
  syncNavigatorSessionClosed,
  syncNavigatorSessionOpen,
  syncNavigatorSessionsClosedForUser,
} from '../agents/navigator-session-projection-sync.js';
import { DEFAULT_REFRESH_REUSE_GRACE_SECONDS, REFRESH_RECOVERY_SECONDS_CEILING } from './refresh-cookie.js';
import { openRefreshToken, sealRefreshToken } from './refresh-grace.js';
import { credentialsFor, type PasskeyPurpose } from './passkey-purposes.js';
import type { RankService } from '../rank/rank-service.js';
import { effectiveIdleSeconds, endOldestBeyondLimit, type SessionLimits } from './session-limits.js';
import { SELF_FREEZE_REASONS, SUB_ACCOUNT_KINDS } from '@intafaced/contracts/identity-call-schemas';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'auth.invalid_credentials'
      | 'auth.account_frozen'
      | 'auth.handle_taken'
      | 'auth.email_taken'
      | 'auth.mfa_required'
      | 'auth.second_step_expired'
      | 'auth.privileged_enrolment_requires_invite'
      | 'auth.mfa_invalid'
      | 'auth.mfa_already_enrolled'
      | 'auth.session_invalid'
      | 'auth.session_reused'
      | 'auth.session_idle'
      | 'auth.not_found'
      | 'auth.kyc_not_pending'
      | 'auth.kyc_self_review'
      | 'auth.kyc_agent_refused'
      | 'auth.kyc_reviewer_required'
      | 'kyc.screening_held'
      | 'auth.mfa_not_enrolled'
      | 'identity.passkey_limit'
      | 'identity.key_cap_unset'
      | 'identity.key_cap_reached'
      | 'auth.webauthn_invalid'
      | 'auth.webauthn_not_enrolled'
      | 'auth.device_signature_required'
      | 'auth.device_signature_invalid'
      | 'auth.webauthn_unconfigured'
      | 'identity.screening_unset'
      | 'auth.domain_not_allowed'
      | 'auth.sub_account_required'
      | 'auth.sub_account_denied'
      | 'auth.sub_account_revoked'
      | 'auth.sub_account_same'
      | 'auth.sub_account_limit'
      | 'auth.sub_account_cap_unset'
      | 'identity.account_frozen_self'
      | 'auth.sub_account_nickname_invalid'
      | 'auth.sub_account_nickname_taken'
      | 'auth.sub_account_kind_unavailable'
      | 'auth.api_key_denied'
      | 'auth.api_key_revoked'
      | 'auth.session_denied'
      | 'auth.session_revoked'
      | 'auth.totp_key_missing'
      | 'auth.delegate_cannot_grant'
      | 'auth.sandbox_scope_not_pay'
      | 'auth.password_unchanged'
      | 'auth.password_policy'
      | 'auth.password_breached'
      | 'auth.reset_proof_invalid'
      | 'auth.reset_unwired'
      | 'auth.reset_limit'
      | 'auth.email_confirm_invalid'
      | 'auth.email_confirm_unwired'
      | 'auth.email_confirm_rate_limited'
      | 'auth.email_confirm_resend_too_soon'
      | 'auth.email_confirm_expired'
      | 'auth.email_confirm_used'
      | 'auth.email_confirm_code_invalid'
      | 'auth.email_confirm_code_locked'
      | 'vendor.email'
      | 'auth.too_many_attempts'
      | 'auth.invite_invalid'
      | 'auth.invite_used'
      | 'auth.invite_expired'
      | 'auth.founder_enrolment_closed'
      | 'auth.request_unsigned'
      | 'auth.request_stale'
      | 'auth.request_future'
      | 'auth.request_tampered'
      | 'auth.request_replay'
      | 'auth.request_window_unset'
      | 'auth.api_key_expired'
      | 'auth.edge_unauthenticated'
      | 'auth.ip_allowlist_required'
      | 'auth.payee_email_unconfirmed'
      | 'auth.payee_phone_unverified'
      | 'auth.payee_phone_unset'
      | 'auth.step_up_required'
      | 'auth.step_up_expired'
      | 'pay.role_not_allowed',
    readonly details?: {
      readonly retryAfterSeconds?: number;
      readonly accountState?: 'frozen' | 'closed';
      readonly secondStep?: { readonly totp: boolean; readonly passkey: AuthenticationOptionsJSON | null };
    },
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const accountStateOf = (status: string) => ({ accountState: status === 'closed' ? ('closed' as const) : ('frozen' as const) });

export type SelfFreezeReason = (typeof SELF_FREEZE_REASONS)[number];
export type SubAccountKind = (typeof SUB_ACCOUNT_KINDS)[number];
const SUB_ACCOUNT_NICKNAME = /^[A-Za-z0-9]{5,20}$/;
export const IDENTITY_KYC_PENDING_LIMIT_UNSET = 'identity.kyc_pending_limit_unset' as const;
const KYC_PENDING_LIMIT_MAX = 200;

export class KycPendingLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_KYC_PENDING_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'KycPendingLimitUnsetError';
  }
}

function publishedKycPendingLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > KYC_PENDING_LIMIT_MAX) {
    throw new KycPendingLimitUnsetError('KYC pending limit is unset — refuse to invent 50', IDENTITY_KYC_PENDING_LIMIT_UNSET);
  }
  return value;
}

export const IDENTITY_API_KEYS_LIST_LIMIT_UNSET = 'identity.api_keys_list_limit_unset' as const;
export const API_KEYS_LIST_LIMIT_MAX = 200;

export class ApiKeysListLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_API_KEYS_LIST_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'ApiKeysListLimitUnsetError';
  }
}

export function publishedApiKeysListLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > API_KEYS_LIST_LIMIT_MAX) {
    throw new ApiKeysListLimitUnsetError('API keys list limit is unset — refuse to invent 50', IDENTITY_API_KEYS_LIST_LIMIT_UNSET);
  }
  return value;
}

export const IDENTITY_SUB_ACCOUNTS_LIST_LIMIT_UNSET = 'identity.sub_accounts_list_limit_unset' as const;
const SUB_ACCOUNTS_LIST_LIMIT_MAX = 200;

export class SubAccountsListLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_SUB_ACCOUNTS_LIST_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'SubAccountsListLimitUnsetError';
  }
}

export function publishedSubAccountsListLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > SUB_ACCOUNTS_LIST_LIMIT_MAX) {
    throw new SubAccountsListLimitUnsetError(
      'Sub-accounts list limit is unset — refuse to invent 50',
      IDENTITY_SUB_ACCOUNTS_LIST_LIMIT_UNSET,
    );
  }
  return value;
}

export const IDENTITY_KYC_RECORDS_LIST_LIMIT_UNSET = 'identity.kyc_records_list_limit_unset' as const;
const KYC_RECORDS_LIST_LIMIT_MAX = 200;

export class KycRecordsListLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_KYC_RECORDS_LIST_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'KycRecordsListLimitUnsetError';
  }
}

function publishedKycRecordsListLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > KYC_RECORDS_LIST_LIMIT_MAX) {
    throw new KycRecordsListLimitUnsetError('KYC records list limit is unset — refuse to invent 50', IDENTITY_KYC_RECORDS_LIST_LIMIT_UNSET);
  }
  return value;
}

export const IDENTITY_WEBAUTHN_LIST_LIMIT_UNSET = 'identity.webauthn_list_limit_unset' as const;
const WEBAUTHN_LIST_LIMIT_MAX = 200;

export class WebauthnListLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_WEBAUTHN_LIST_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'WebauthnListLimitUnsetError';
  }
}

function publishedWebauthnListLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > WEBAUTHN_LIST_LIMIT_MAX) {
    throw new WebauthnListLimitUnsetError('WebAuthn list limit is unset — refuse to invent 50', IDENTITY_WEBAUTHN_LIST_LIMIT_UNSET);
  }
  return value;
}

export type { WebAuthnConfig, StoredWebAuthnCredential };

export function assertOperatorKycReview(input: { service?: string | null; kid?: string | null }): void {
  if (input.service || input.kid) {
    throw new AuthError('KYC review is an operator action — an agent must never write reviewed_by', 'auth.kyc_agent_refused');
  }
}

export function requireKycReviewer(reviewerId: string | null | undefined): string {
  const trimmed = typeof reviewerId === 'string' ? reviewerId.trim() : '';
  if (trimmed === '') {
    throw new AuthError('KYC review requires a named operator reviewer', 'auth.kyc_reviewer_required');
  }
  return trimmed;
}

export function assertNotOwnKyc(subjectId: string, reviewers: readonly (string | null | undefined)[]): void {
  const subject = subjectId.trim().toLowerCase();
  if (reviewers.some((id) => typeof id === 'string' && id.trim().toLowerCase() === subject)) {
    throw new AuthError('Nobody may review their own verification', 'auth.kyc_self_review');
  }
}

export function assertDelegateCannotGrant(kid?: string | null): void {
  if (kid) {
    throw new AuthError('A delegate cannot grant further', 'auth.delegate_cannot_grant');
  }
}

export type KycTier = 'none' | 'basic' | 'full' | 'institutional';
export type SubmittableKycTier = Exclude<KycTier, 'none'>;

export interface KycRecordView {
  id: string;
  userId: string;
  tier: KycTier;
  jurisdiction: string;
  providerRef: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  reviewedBy: string | null;
  reviewedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
}

export interface KycPendingRecordView extends KycRecordView {
  screeningHeld: boolean;
}

const UserStatus = z.enum(['active', 'frozen', 'closed']);
const KycTierValue = z.enum(['none', 'basic', 'full', 'institutional']);

const KycRow = z.object({
  id: z.string(),
  user_id: z.string(),
  tier: KycTierValue,
  jurisdiction: z.string(),
  provider_ref: z.string().nullable(),
  status: z.enum(['pending', 'approved', 'rejected', 'expired']),
  reviewed_by: z.string().nullable(),
  reviewed_at: z.date().nullable(),
  expires_at: z.date().nullable(),
  created_at: z.date(),
});
type KycRow = z.infer<typeof KycRow>;

const KycPendingRow = KycRow.extend({ screening_held: z.boolean() });
const KycApprovableRow = z.object({ status: z.string(), held: z.boolean() });
const TradingCheckRecordRow = z.object({ record_id: z.string() });

const IdRow = z.object({ id: z.string() });
const UserIdRow = z.object({ user_id: z.string() });
const StatusRow = z.object({ status: UserStatus });
const IdStatusRow = z.object({ id: z.string(), status: UserStatus });
const HashRow = z.object({ hash: z.string() });
const PinnedRow = z.object({ pinned: z.boolean() });
const IntCountRow = z.object({ n: z.number() });
const TextCountRow = z.object({ n: z.string() });
const HandleEmailRow = z.object({ handle: z.string(), email: z.string() });
const IdHandleRow = z.object({ id: z.string(), handle: z.string() });
const PasswordStatusRow = z.object({ password_hash: z.string(), status: UserStatus });
const SecondStepUserRow = z.object({
  id: z.string(),
  status: UserStatus,
  totp_secret: z.string().nullable(),
  passkey_second_step: z.boolean(),
  webauthn_creds: z.unknown(),
});
const FirstFactorUserRow = SecondStepUserRow.extend({ password_hash: z.string() });
const PasswordChangeUserRow = z.object({
  password_hash: z.string(),
  status: UserStatus,
  totp_secret: z.string().nullable(),
  webauthn_creds: z.unknown(),
  handle: z.string(),
  email: z.string(),
});
const FactorUserRow = z.object({ totp_secret: z.string().nullable(), status: UserStatus, webauthn_creds: z.unknown() });
const TotpEnrolUserRow = z.object({ email: z.string(), totp_secret: z.string().nullable(), webauthn_creds: z.unknown() });
const WebauthnEnrolUserRow = z.object({
  email: z.string(),
  handle: z.string(),
  totp_secret: z.string().nullable(),
  webauthn_creds: z.unknown(),
});
const WebauthnCredsRow = z.object({ webauthn_creds: z.unknown() });
const PasskeyUserRow = z.object({ id: z.string(), status: UserStatus, webauthn_creds: z.unknown() });
const RecoveryHashesRow = z.object({ recovery_code_hashes: z.unknown() });
const TotpLastStepRow = z.object({ totp_last_step: z.string().nullable() });
const EmailVerifiedRow = z.object({ email: z.string(), email_verified_at: z.date().nullable() });
const EmailProofRow = z.object({ id: z.string(), email_verified_at: z.date().nullable() });
const SelfViewRow = z.object({ handle: z.string(), email_verified_at: z.date().nullable(), created_at: z.date() });
const AccountStateRow = z.object({ id: z.string(), status: UserStatus, archived: z.boolean() });
const CampaignParticipantRow = z.object({
  id: z.string(),
  status: UserStatus,
  account_type: z.string().nullable(),
  region: z.string().nullable(),
});
const HandleLookupRow = z.object({ id: z.string(), handle: z.string(), handle_discoverable: z.boolean() });
const PayeeCardRow = z.object({ display_name: z.string().nullable(), member_since: z.string(), handle_discoverable: z.boolean() });
const PayeeConsentRow = z.object({
  phone: z.string().nullable(),
  payee_email_consent: z.boolean(),
  payee_phone_consent: z.boolean(),
  status: UserStatus,
  email_verified_at: z.date().nullable(),
  phone_verified_at: z.date().nullable(),
});
const SelfFreezeRow = z.object({ reason: z.enum(SELF_FREEZE_REASONS), since: z.date() });
const SessionTierRow = z.object({ tier: KycTierValue, reviewed_by: z.string().nullable() });
const OwnershipRow = z.object({ id: z.string(), user_id: z.string(), revoked: z.boolean() });
const LiveSessionRow = OwnershipRow.extend({ expires_at: z.date() });
const LiveSessionWithUserRow = LiveSessionRow.extend({ user_status: UserStatus });
const LiveApiKeyRow = OwnershipRow.extend({
  expires_at: z.date().nullable(),
  account_id: z.string().nullable(),
  user_status: UserStatus,
  sub_account_id: z.string().nullable(),
  sub_account_owner: z.string().nullable(),
  sub_account_revoked: z.boolean().nullable(),
});
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SessionClaimsRow = z.object({ family_id: z.string(), trusted_device_id: z.string().nullable() });
const NewSessionRow = z.object({ id: z.string(), family_id: z.string() });
const SessionFamilyRow = z.object({ id: z.string(), user_id: z.string(), family_id: z.string() });
const GraceSuccessorRow = z.object({
  id: z.string(),
  user_id: z.string(),
  revoked: z.boolean(),
  mfa: z.boolean(),
  expires_at: z.date(),
  family_id: z.string(),
  trusted_device_id: z.string().nullable(),
});
const RecoverSuccessorRow = GraceSuccessorRow.extend({
  rotated_at: z.date().nullable(),
  successor_id: z.string().nullable(),
  idle_signout_seconds: z.number().nullable(),
  idle_for: z.number(),
});
const RefreshRow = z.object({
  id: z.string(),
  user_id: z.string(),
  revoked: z.boolean(),
  mfa: z.boolean(),
  expires_at: z.date(),
  user_status: UserStatus,
  rotated_at: z.date().nullable(),
  successor_id: z.string().nullable(),
  successor_refresh: z.string().nullable(),
  device: z.string().nullable(),
  family_id: z.string(),
  ip: z.string().nullable(),
  user_agent: z.string().nullable(),
  trusted_device_id: z.string().nullable(),
  idle_signout_seconds: z.number().nullable(),
  idle_for: z.number(),
  active_since: z.date(),
});
const ApiKeyAuthRow = z.object({
  id: z.string(),
  user_id: z.string(),
  scopes: z.array(z.string()),
  expires_at: z.date().nullable(),
  mode: z.string(),
  domain_whitelist: z.array(z.string()),
  account_id: z.string().nullable(),
});
const DeadApiKeyRow = z.object({ revoked: z.boolean(), expires_at: z.date().nullable(), status: UserStatus.nullable() });
const ApiKeyListRow = z.object({
  id: z.string(),
  name: z.string(),
  key_prefix: z.string(),
  scopes: z.array(z.string()),
  last_used_at: z.date().nullable(),
  revoked: z.boolean(),
  mode: z.string(),
  require_signature: z.boolean(),
  require_non_empty_ip_allowlist: z.boolean(),
  ip_allowlist: z.array(z.string()),
});
const PayStepUpProofRow = z.object({
  user_id: z.string(),
  session_id: z.string(),
  expires_at: z.date(),
  bound_action: z.string().nullable(),
});
const ProofIdRow = z.object({ proof_id: z.string() });
const ExpiresAtRow = z.object({ expires_at: z.date() });
const SubAccountListRow = z.object({
  id: z.string(),
  label: z.string(),
  purpose: z.string().nullable(),
  revoked: z.boolean(),
  frozen: z.number(),
  kind: z.enum(SUB_ACCOUNT_KINDS),
  nickname: z.string().nullable(),
  created_at: z.date(),
});
const SubAccountSessionRow = z.object({ family_id: z.string(), trusted_device_id: z.string().nullable(), mfa: z.boolean() });
const SubAccountRow = z.object({
  id: z.string(),
  parent_user_id: z.string(),
  revoked: z.boolean(),
  frozen: z.number(),
  label: z.string(),
});
const SubAccountOwnershipRow = z.object({ id: z.string(), parent_user_id: z.string(), revoked: z.boolean() });

function toKycRecord(row: KycRow): KycRecordView {
  return {
    id: row.id,
    userId: row.user_id,
    tier: row.tier,
    jurisdiction: row.jurisdiction,
    providerRef: row.provider_ref,
    status: row.status,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

const TIER_ORDER: Readonly<Record<KycTier, number>> = { none: 0, basic: 1, full: 2, institutional: 3 };
const STEP_UP_TTL_SECONDS = 300;
export type OwnerProof = { readonly password: string } | { readonly passkey: AuthenticationResponseJSON };

const SECOND_STEP_CHALLENGE_TTL_MS = 120_000;
const STEP_UP_SCOPES: readonly Scope[] = ['trade:withdraw'];

export type PayStepUpGrant = {
  readonly refundsCreate: boolean;
  readonly payoutSend: boolean;
};

export type ApiKeyActionScope = {
  readonly tx: TransactionSql;
  createApiKey: (input: Parameters<AuthService['createApiKey']>[0]) => ReturnType<AuthService['createApiKey']>;
  revokeApiKey: (userId: string, keyId: string, cause?: ApiKeyRevokedBy) => Promise<boolean>;
};

export type PayStepUpFactorProof =
  { readonly totpCode: string } | { readonly webauthn: AuthenticationResponseJSON } | { readonly proofId: string };

export interface RegisterInput {
  handle: string;
  email: string;
  password: string;
  region?: string;
  device?: string;
  ip?: string;
  deviceKey?: string | null;
}

type SignedInWith = 'sign_up' | 'password' | 'passkey' | 'email_code' | 'device' | 'wallet' | 'social';

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  sessionId: string;
  userId: string;
  mfaRequired: boolean;
  deviceKey?: string;
  recoveryCodesLeft?: number;
}

const DEFAULT_WEBAUTHN: WebAuthnConfig = {
  rpID: 'localhost',
  rpName: 'INTAFACED',
  origin: 'http://localhost:3000',
};

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '23505';
}

function uniqueConstraintName(err: unknown): string {
  const name = (err as { constraint_name?: unknown }).constraint_name;
  return typeof name === 'string' ? name : '';
}

function withSecondStep(session: SessionTokens, deviceKey: string | undefined, recoveryCodesLeft: number | undefined): SessionTokens {
  return {
    ...session,
    ...(deviceKey ? { deviceKey } : {}),
    ...(recoveryCodesLeft !== undefined ? { recoveryCodesLeft } : {}),
  };
}

function recoveryWindowMs(seconds: number | undefined): number {
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds)) return 0;
  if (seconds <= 0 || seconds > REFRESH_RECOVERY_SECONDS_CEILING) return 0;
  return seconds * 1000;
}

export function predecessorSealCleanup(userId: string, sessionId: string): { text: string; values: string[] } {
  return {
    text: 'UPDATE sessions SET successor_refresh = NULL WHERE user_id = $1 AND revoked = true AND successor_id = $2 AND successor_refresh IS NOT NULL',
    values: [userId, sessionId],
  };
}

async function clearPredecessorSeal(tx: Queryable, userId: string, sessionId: string): Promise<void> {
  const query = predecessorSealCleanup(userId, sessionId);
  await tx.unsafe(query.text, query.values);
}

function policyRefusal(check: () => void): void {
  try {
    check();
  } catch (err) {
    if (err instanceof WeakPasswordError) throw new AuthError(err.message, err.code);
    throw err;
  }
}

export class AuthService {
  private readonly pendingTotp: PendingTotpEnrolmentStore;
  private readonly challenges: ChallengeStorePort;
  private readonly webauthn: WebAuthnConfig;
  private readonly totpSecretKey: Buffer | null;
  private readonly maxSubAccounts: number | undefined;
  private readonly subAccountKinds: ReadonlySet<SubAccountKind>;
  private readonly reuseGraceMs: number;
  private readonly recoveryMs: number;
  private passwordResetTtlSeconds: number | undefined;
  private kycCapabilities: KycCapabilityMap = new Map();
  private kycAttemptLimit: KycAttemptLimit | null = null;
  private passwordResetMail: PasswordResetMail | undefined;
  private passwordResetMaxAttempts: number | undefined;
  private passwordResetRequestMax: number | undefined;
  private passwordResetRequestWindowSeconds: number | undefined;
  private passwordResetSourceRequestMax: number | undefined;
  private flowSubjectKey: string | undefined;
  private resetNotifyUnknown = false;
  private mailRelayTrigger: (() => void | Promise<void>) | undefined;
  private passwordResetNow: () => Date = () => new Date();
  private merchantEmailInviteClaimer: MerchantEmailInviteClaimer | undefined;
  private ownerPayScopeSource: ((userId: string) => Promise<readonly string[]>) | null = null;
  private payStepUpRoleSource: ((input: { userId: string; merchantId: string }) => Promise<PayStepUpGrant>) | null = null;
  private emailConfirmMail: PasswordResetMail | undefined;
  private emailConfirmTtlSeconds: number | undefined;
  private emailConfirmRateMax: number | undefined;
  private emailConfirmRateWindowSeconds: number | undefined;
  private emailConfirmSourceRateMax: number | undefined;
  private emailConfirmResendSeconds: number | undefined;
  private emailConfirmCodeMaxAttempts: number | undefined;
  private emailConfirmSubjectKey: string | undefined;
  private emailConfirmNow: () => Date = () => new Date();
  private founderDirectory: { isFounder(userId: string, query?: Queryable): Promise<boolean> } | undefined;
  private founderSessionScopes: readonly Scope[] = [];
  private founderSessionConfigValue = '';
  private staffTestRoster: StaffTestRoster | undefined;
  private sessionLimits: SessionLimits = { idleSeconds: null, maxConcurrent: null };

  setSessionLimits(limits: SessionLimits): void {
    this.sessionLimits = limits;
  }

  private countryListUnset: (() => boolean) | undefined;

  setCountryListGate(unset: () => boolean): void {
    this.countryListUnset = unset;
  }

  private assertCountryListSet(): void {
    if (this.countryListUnset?.())
      throw new AuthError(
        'Sign-in is paused: the blocked-countries list is not set. Nobody can sign in until it is.',
        'identity.screening_unset',
      );
  }

  constructor(
    private readonly sql: Sql,
    private readonly bus: EventBus,
    private readonly rank: RankService,
    private readonly tokens: TokenConfig & { refreshTtlSeconds: number },
    webauthn: WebAuthnConfig = DEFAULT_WEBAUTHN,
    totpSecretKeyMaterial?: string,
    challenges?: ChallengeStorePort,
    pendingTotp?: PendingTotpEnrolmentStore,
    maxSubAccounts?: number,
    reuseGraceSeconds: number = DEFAULT_REFRESH_REUSE_GRACE_SECONDS,
    recoverySeconds?: number,
    offeredSubAccountKinds?: readonly string[],
    private readonly apiKeyCapByTier?: () => ApiKeyCapByTier,
  ) {
    this.webauthn = webauthn;
    this.subAccountKinds = new Set(
      (offeredSubAccountKinds ?? []).filter((k): k is SubAccountKind => (SUB_ACCOUNT_KINDS as readonly string[]).includes(k)),
    );
    this.totpSecretKey = parseTotpSecretKey(totpSecretKeyMaterial);
    this.challenges = challenges ?? new SqlChallengeStore(sql, webauthn.challengeTtlMs);
    this.pendingTotp = pendingTotp ?? new SqlPendingTotpEnrolmentStore(sql);
    this.maxSubAccounts =
      maxSubAccounts !== undefined && Number.isFinite(maxSubAccounts) && maxSubAccounts >= 1 ? Math.floor(maxSubAccounts) : undefined;
    const grace = Number.isFinite(reuseGraceSeconds) ? Math.floor(reuseGraceSeconds) : DEFAULT_REFRESH_REUSE_GRACE_SECONDS;
    this.reuseGraceMs = Math.min(120, Math.max(0, grace)) * 1000;
    this.recoveryMs = recoveryWindowMs(recoverySeconds);
  }

  refreshLifetimeSeconds(): number {
    return this.tokens.refreshTtlSeconds;
  }

  private log: { warn(obj: Record<string, unknown>, msg: string): void } = {
    warn: (obj, msg) => process.stderr.write(`${JSON.stringify({ level: 'warn', ...obj, msg })}\n`),
  };

  useLogger(log: { warn(obj: Record<string, unknown>, msg: string): void }): void {
    this.log = log;
  }

  useKycCapabilities(map: KycCapabilityMap): void {
    this.kycCapabilities = map;
  }

  useKycAttemptLimit(limit: KycAttemptLimit | null): void {
    this.kycAttemptLimit = limit;
  }

  usePasswordResetMail(mail: PasswordResetMail | undefined): void {
    this.passwordResetMail = mail;
  }

  useMerchantEmailInviteClaimer(claimer: MerchantEmailInviteClaimer | undefined): void {
    this.merchantEmailInviteClaimer = claimer;
  }

  usePasswordResetTtl(seconds: number | undefined): void {
    this.passwordResetTtlSeconds = publishedPasswordResetTtlSeconds(seconds);
  }

  useOwnerPayScopeSource(source: ((userId: string) => Promise<readonly string[]>) | null): void {
    this.ownerPayScopeSource = source;
  }

  usePayStepUpRoleSource(source: ((input: { userId: string; merchantId: string }) => Promise<PayStepUpGrant>) | null): void {
    this.payStepUpRoleSource = source;
  }

  usePasswordResetPolicy(policy: {
    readonly maxAttempts?: number | undefined;
    readonly requestMax?: number | undefined;
    readonly requestWindowSeconds?: number | undefined;
    readonly sourceRequestMax?: number | undefined;
    readonly subjectKey?: string | undefined;
    readonly notifyUnknown?: boolean | undefined;
  }): void {
    this.passwordResetMaxAttempts = policy.maxAttempts;
    this.passwordResetRequestMax = policy.requestMax;
    this.passwordResetRequestWindowSeconds = policy.requestWindowSeconds;
    this.passwordResetSourceRequestMax = policy.sourceRequestMax;
    this.flowSubjectKey = policy.subjectKey;
    this.resetNotifyUnknown = policy.notifyUnknown === true;
  }

  useMailRelayTrigger(trigger: (() => void | Promise<void>) | undefined): void {
    this.mailRelayTrigger = trigger;
  }

  async queueServiceMail(input: ServiceMailRequest): Promise<ServiceMailAccepted> {
    return queueServiceMail(
      { sql: this.sql, now: this.passwordResetNow, mailWired: this.passwordResetMail !== undefined, afterCommit: this.mailRelayTrigger },
      input,
    );
  }

  async drainMailOutbox(): Promise<{ sent: number; undeliverable: number; unknown: number }> {
    return relayMailOutbox(this.resetDeps());
  }

  passwordResetChannel(): { emailDelivery: 'on' | 'off' } {
    return { emailDelivery: this.passwordResetMail ? 'on' : 'off' };
  }

  usePasswordResetClock(now: () => Date): void {
    this.passwordResetNow = now;
  }

  useEmailConfirmation(input: {
    mail: PasswordResetMail | undefined;
    ttlSeconds: number | undefined;
    rateMax: number | undefined;
    rateWindowSeconds: number | undefined;
    sourceRateMax: number | undefined;
    resendSeconds: number | undefined;
    codeMaxAttempts: number | undefined;
    subjectKey: string | undefined;
  }): void {
    this.emailConfirmMail = input.mail;
    this.emailConfirmTtlSeconds = input.ttlSeconds;
    this.emailConfirmRateMax = input.rateMax;
    this.emailConfirmRateWindowSeconds = input.rateWindowSeconds;
    this.emailConfirmSourceRateMax = input.sourceRateMax;
    this.emailConfirmResendSeconds = input.resendSeconds;
    this.emailConfirmCodeMaxAttempts = input.codeMaxAttempts;
    this.emailConfirmSubjectKey = input.subjectKey;
  }

  useEmailConfirmationClock(now: () => Date): void {
    this.emailConfirmNow = now;
  }

  useSignUpPolicy(policy: SignUpPolicy): void {
    this.signUpPolicy = policy;
  }

  private signUpPolicy: SignUpPolicy = {};

  private signUpDeps(): SignUpDeps {
    return { ...this.signUpPolicy, sql: this.sql, subjectKey: this.flowSubjectKey, now: this.passwordResetNow, log: this.log };
  }

  async signUpFinish<T>(input: {
    ticket: SignUpTicket;
    details: SignUpDetails;
    check: (userId: string) => Promise<T>;
    device?: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<{ session: SessionTokens; checked: T }> {
    this.assertCountryListSet();
    const { userId, account } = await finishSignUp(this.signUpDeps(), input, (tx, a) =>
      this.insertNewUser(tx, { handle: a.handle, email: a.email, password: '', region: a.country }, a.passwordHash),
    );
    const checked = await input.check(userId);
    const session = await this.finishRegistration(userId, {
      handle: account.handle,
      email: account.email,
      password: '',
      region: account.country,
      ...(input.device ? { device: input.device } : {}),
      ...(input.ip ? { ip: input.ip } : {}),
      deviceKey: input.deviceKey ?? null,
    });
    return { session, checked };
  }

  useLoginCodePolicy(policy: LoginCodePolicy): void {
    this.loginCodePolicy = policy;
  }

  private loginCodePolicy: LoginCodePolicy = {};

  useMfaResetWait(seconds: number | undefined): void {
    this.mfaResetWaitSeconds = seconds;
  }

  private mfaResetWaitSeconds: number | undefined;

  private mfaResetDeps(): MfaResetDeps {
    return {
      sql: this.sql,
      mail: this.passwordResetMail,
      waitSeconds: this.mfaResetWaitSeconds,
      codeTtlSeconds: this.loginCodePolicy.codeTtlSeconds,
      maxAttempts: this.loginCodePolicy.maxAttempts,
      subjectKey: this.flowSubjectKey,
      now: this.passwordResetNow,
      log: this.log,
      afterCommit: this.mailRelayTrigger,
    };
  }

  useSupportRecoveryLinkTtl(seconds: number | undefined): void {
    this.supportRecoveryLinkTtlSeconds = seconds;
  }

  private supportRecoveryLinkTtlSeconds: number | undefined;

  supportRecoveryDeps(): SupportRecoveryDeps {
    return {
      sql: this.sql,
      mail: this.passwordResetMail,
      linkTtlSeconds: this.supportRecoveryLinkTtlSeconds,
      subjectKey: this.flowSubjectKey,
      now: this.passwordResetNow,
      afterCommit: this.mailRelayTrigger,
    };
  }

  async mfaResetStart(input: { identifier: string } & OwnerProof): Promise<MfaResetView> {
    const deps = this.mfaResetDeps();
    if (!mfaResetConfigured(deps)) throw new MfaResetError('identity.mfa_reset_unconfigured');
    const user = 'passkey' in input ? await this.passPasskey(input.identifier, input.passkey) : await this.passFirstFactor(input);
    return startMfaReset(deps, user.id);
  }

  async mfaResetConfirm(input: { resetId: string; code: string }): Promise<MfaResetView> {
    return confirmMfaReset(this.mfaResetDeps(), input);
  }

  async mfaResetStatus(userId: string): Promise<{ resetId: string; waitingSince: string; completesAt: string } | null> {
    return mfaResetStatus(this.sql, userId);
  }

  async mfaResetCancel(input: { userId: string; sessionId: string }): Promise<{ cancelled: boolean }> {
    return cancelMfaReset(this.mfaResetDeps(), input);
  }

  useNewDevicePolicy(policy: NewDevicePolicy): void {
    this.newDevicePolicy = policy;
  }

  private newDevicePolicy: NewDevicePolicy = { check: false };

  newDeviceCheckOn(): boolean {
    return this.newDevicePolicy.check;
  }

  trustedDeviceState(userId: string, deviceId: string): Promise<TrustedDeviceState> {
    return trustedDeviceState(this.sql, this.newDevicePolicy, { userId, deviceId, now: this.passwordResetNow() });
  }

  private deviceDeps(): TrustedDeviceDeps {
    return {
      sql: this.sql,
      policy: this.newDevicePolicy,
      mail: this.passwordResetMail,
      subjectKey: this.flowSubjectKey,
      now: this.passwordResetNow,
      afterCommit: this.mailRelayTrigger,
    };
  }

  private async gateDeviceAfterSecondStep(
    userId: string,
    step: { mfa: boolean; recoveryCodesLeft?: number },
    deviceKey: string | null | undefined,
  ): Promise<{ trustedDeviceId: string; deviceKey?: string }> {
    try {
      return await gateDevice(this.deviceDeps(), {
        userId,
        mfa: step.mfa,
        deviceKey,
        label: deviceLabel(currentUserAgent()),
        recoveryCode: step.recoveryCodesLeft !== undefined,
      });
    } catch (err) {
      const waiting = err instanceof TrustedDeviceError ? err.details?.deviceAuthorisation : undefined;
      if (!(err instanceof TrustedDeviceError) || !waiting || step.recoveryCodesLeft === undefined) throw err;
      throw new TrustedDeviceError(err.message, err.code, {
        ...err.details,
        deviceAuthorisation: { ...waiting, recoveryCodesLeft: step.recoveryCodesLeft },
      });
    }
  }

  private gateDevice(
    userId: string,
    mfa: boolean,
    deviceKey: string | null | undefined,
  ): Promise<{ trustedDeviceId: string; deviceKey?: string }> {
    return gateDevice(this.deviceDeps(), { userId, mfa, deviceKey, label: deviceLabel(currentUserAgent()) });
  }

  async deviceApprove(input: {
    flowId: string;
    secret: string;
    code: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<SessionTokens> {
    await approveWithCode(this.deviceDeps(), input);
    return this.deviceComplete(input);
  }

  async deviceComplete(input: { flowId: string; secret: string; ip?: string; deviceKey?: string | null }): Promise<SessionTokens> {
    const done = await completeAuthorisation(this.deviceDeps(), {
      flowId: input.flowId,
      secret: input.secret,
      presentedKey: input.deviceKey,
    });
    const session = await this.issueSession(done.userId, {
      ip: input.ip,
      mfa: done.mfa,
      trustedDeviceId: done.trustedDeviceId,
      signedInWith: 'device',
    });
    return { ...session, deviceKey: done.deviceKey };
  }

  async deviceApproveFromSession(input: { flowId: string; userId: string; sessionId: string }): Promise<void> {
    await approveFromSession(this.deviceDeps(), input);
  }

  async pendingDeviceAuthorisations(userId: string) {
    return pendingAuthorisations(this.deviceDeps(), userId);
  }

  async trustedDevices(userId: string, sessionId: string | null): Promise<TrustedDeviceRow[]> {
    return listDevices(this.deviceDeps(), { userId, sessionId });
  }

  async removeTrustedDevice(userId: string, deviceId: string): Promise<{ removed: boolean; sessionsEnded: number }> {
    return removeDevice(this.deviceDeps(), { userId, deviceId });
  }

  async confirmTrustedDeviceSignIn(userId: string, deviceId: string, sessionId: string | null): Promise<{ confirmed: number }> {
    return confirmDeviceSignIn(this.deviceDeps(), { userId, deviceId, sessionId });
  }

  private loginCodeDeps(): LoginCodeDeps {
    return {
      ...this.loginCodePolicy,
      sql: this.sql,
      mail: this.passwordResetMail,
      subjectKey: this.flowSubjectKey,
      now: this.passwordResetNow,
      log: this.log,
      afterCommit: this.mailRelayTrigger,
    };
  }

  async loginCodeRequest(input: {
    identifier: string;
    sourceIp?: string | undefined;
    mayJoin: NewAddressMayJoin;
  }): Promise<LoginCodeAccepted> {
    this.assertCountryListSet();
    return requestLoginCode(this.loginCodeDeps(), input);
  }

  async loginCodeResend(input: { flowId: string; sourceIp?: string | undefined; mayJoin: NewAddressMayJoin }): Promise<LoginCodeAccepted> {
    return resendLoginCode(this.loginCodeDeps(), input);
  }

  async loginWithCode(input: {
    flowId: string;
    code: string;
    totpCode?: string;
    device?: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<SessionTokens | { signUp: SignUpTicket }> {
    const deps = this.loginCodeDeps();
    const { userId, codeHash } = await checkLoginCode(deps, input);
    if (userId === null) return { signUp: await openSignUp(deps, { flowId: input.flowId, codeHash }) };
    const [user] = SecondStepUserRow.array().parse(
      await this.sql`SELECT id, status, totp_secret, passkey_second_step, webauthn_creds FROM users WHERE id = ${userId}`,
    );
    if (!user) throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen', accountStateOf(user.status));
    const { mfa, recoveryCodesLeft } = await this.passSecondStep(user, input.totpCode);
    await consumeLoginCode(deps, { flowId: input.flowId, codeHash });
    const device = await this.gateDeviceAfterSecondStep(user.id, { mfa, recoveryCodesLeft }, input.deviceKey);
    const session = await this.issueSession(user.id, {
      device: input.device,
      ip: input.ip,
      mfa,
      trustedDeviceId: device.trustedDeviceId,
      signedInWith: 'email_code',
    });
    return withSecondStep(session, device.deviceKey, recoveryCodesLeft);
  }

  private emailConfirmDeps() {
    return {
      sql: this.sql,
      mail: this.emailConfirmMail,
      ttlSeconds: this.emailConfirmTtlSeconds,
      rateMax: this.emailConfirmRateMax,
      rateWindowSeconds: this.emailConfirmRateWindowSeconds,
      sourceRateMax: this.emailConfirmSourceRateMax,
      resendSeconds: this.emailConfirmResendSeconds,
      codeMaxAttempts: this.emailConfirmCodeMaxAttempts,
      subjectKey: this.emailConfirmSubjectKey,
      now: this.emailConfirmNow,
      log: this.log,
    };
  }

  private passkeyLimit: number | undefined;

  usePasskeyLimit(maxPerAccount: number | undefined): void {
    this.passkeyLimit = maxPerAccount;
  }

  useFounderDirectory(directory: { isFounder(userId: string, query?: Sql): Promise<boolean> } | undefined): void {
    this.founderDirectory = directory;
  }

  useFounderSessionScopes(input: { readonly scopes: readonly Scope[]; readonly configValue: string } | undefined): void {
    const scopes = input?.scopes ?? [];
    for (const scope of scopes) {
      if (!(FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(scope)) {
        throw new Error(`identity.founder_scope_invalid: ${scope}`);
      }
    }
    this.founderSessionScopes = [...scopes];
    this.founderSessionConfigValue = input?.configValue ?? '';
  }

  private founderConfigHash(): string {
    return createHash('sha256').update(this.founderSessionConfigValue).digest('hex');
  }

  private async founderScopesOn(
    base: readonly Scope[],
    userId: string,
    mfa: boolean,
    query: Queryable | undefined,
    gates: { readonly apiKey?: boolean; readonly subAccount?: boolean },
  ): Promise<{
    scopes: Scope[];
    founder: boolean;
    granted: Scope[];
    staff?: { readonly staffPermissions: readonly string[]; readonly staffEnv: string };
  }> {
    let founder = false;
    try {
      founder = (await this.founderDirectory?.isFounder(userId, query)) === true;
    } catch {
      founder = false;
    }
    const scopes = scopesForFounderSession(base, {
      founder,
      mfa,
      apiKey: gates.apiKey === true,
      subAccount: gates.subAccount === true,
      configured: this.founderSessionScopes,
    });
    const granted = scopes.filter(
      (scope) => (FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(scope) && !base.includes(scope),
    );
    if (founder || this.staffTestRoster === undefined) return { scopes, founder, granted };
    const role = await this.staffTestRole(userId, query);
    const staffScopes = scopesForStaffTestSession(scopes, {
      roster: this.staffTestRoster,
      role,
      mfa,
      apiKey: gates.apiKey === true,
      subAccount: gates.subAccount === true,
    });
    if (staffScopes.length === scopes.length) return { scopes, founder, granted };
    const staff = staffTestClaim(this.staffTestRoster, role);
    this.log.warn(
      { userId, role, scopes: staffScopes.filter((scope) => !scopes.includes(scope)), staffEnv: staff?.staffEnv ?? null },
      'TEST staff session scopes granted (local or test stack only)',
    );
    return { scopes: staffScopes, founder, granted, ...(staff ? { staff } : {}) };
  }

  useStaffTestRoster(roster: StaffTestRoster | undefined): void {
    this.staffTestRoster = roster;
  }

  async staffTestRole(userId: string, query?: Queryable): Promise<StaffTestRoleName | null> {
    if (this.staffTestRoster === undefined) return null;
    const rows = EmailVerifiedRow.array().parse(
      await (query ?? this.sql)`
      SELECT email::text AS email, email_verified_at FROM users WHERE id = ${userId} LIMIT 1
    `,
    );
    const row = rows[0];
    if (!row || row.email_verified_at === null) return null;
    return staffTestRoleFor(this.staffTestRoster, row.email);
  }

  private async recordFounderScopeGrant(
    query: Queryable,
    userId: string,
    sessionId: string,
    founder: boolean,
    granted: readonly Scope[],
  ): Promise<void> {
    if (!founder) return;
    await query`
      INSERT INTO founder_session_scope_audit (audit_id, user_id, session_id, scopes, config_hash)
      VALUES (${randomUUID()}, ${userId}, ${sessionId}, ${[...granted]}, ${this.founderConfigHash()})
    `;
  }

  private async scopesFor(userId: string, mfa: boolean, sessionId: string, extra: readonly Scope[] = [], query?: Sql): Promise<Scope[]> {
    return (await this.sessionGrant(userId, mfa, sessionId, extra, query)).scopes;
  }

  private async sessionGrant(
    userId: string,
    mfa: boolean,
    sessionId: string,
    extra: readonly Scope[] = [],
    query?: Sql,
  ): Promise<{ scopes: Scope[]; staff?: { readonly staffPermissions: readonly string[]; readonly staffEnv: string } }> {
    const pay = await this.scopesForNewAccessToken(userId);
    const decided = await this.founderScopesOn([...pay, ...extra], userId, mfa, query, {});
    await this.recordFounderScopeGrant(query ?? this.sql, userId, sessionId, decided.founder, decided.granted);
    return { scopes: decided.scopes, ...(decided.staff ? { staff: decided.staff } : {}) };
  }

  private resetDeps() {
    return {
      sql: this.sql,
      mail: this.passwordResetMail,
      ttlSeconds: this.passwordResetTtlSeconds,
      maxAttempts: this.passwordResetMaxAttempts,
      requestMax: this.passwordResetRequestMax,
      requestWindowSeconds: this.passwordResetRequestWindowSeconds,
      sourceRequestMax: this.passwordResetSourceRequestMax,
      subjectKey: this.flowSubjectKey,
      notifyUnknown: this.resetNotifyUnknown,
      now: this.passwordResetNow,
      log: this.log,
      afterCommit: this.mailRelayTrigger,
    };
  }

  private async reserve<K extends AttemptKind>(userId: string, kind: K): Promise<Reservation<K>> {
    const reservation = await reserveAttempt(this.sql, userId, kind);
    if (reservation.lockedForSeconds !== null)
      this.log.warn({ userId, kind, lockedForSeconds: reservation.lockedForSeconds }, 'identity.account_locked');
    return reservation;
  }

  private tryOpenTotpSecret(userId: string, stored: string): string | null {
    try {
      return materializeTotpSecret(this.totpSecretKey, stored);
    } catch {
      this.log.warn({ userId }, 'identity.totp_secret_undecryptable');
      return null;
    }
  }

  private async verifyMfaCode(mfa: Reservation<'mfa'>, storedSecret: string, code: string): Promise<{ recoveryCodesLeft: number } | null> {
    const { userId } = mfa;
    const secret = this.tryOpenTotpSecret(userId, storedSecret);
    if (secret !== null && matchTotpStep(secret, code) !== null) {
      await this.consumeTotpCode(userId, secret, code);
      return null;
    }
    const left = await this.tryRedeemRecoveryCode(mfa, code);
    if (left === null) throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
    return { recoveryCodesLeft: left };
  }

  async register(input: RegisterInput): Promise<SessionTokens> {
    this.assertCountryListSet();
    policyRefusal(() => {
      assertPasswordShape(input.password);
      assertPasswordNotIdentity(input.password, input);
      assertPasswordNotBreached(input.password);
    });
    const passwordHash = await hashPassword(input.password);
    const userId = await transaction(this.sql, (tx) => this.insertNewUser(tx, input, passwordHash), { isolation: 'read committed' });
    return this.finishRegistration(userId, input);
  }

  private async insertNewUser(tx: Queryable, input: RegisterInput, passwordHash: string): Promise<string> {
    const handleLower = input.handle.toLowerCase();
    const emailLower = input.email.toLowerCase();
    const claimKeys = [...new Set([handleLower, emailLower])].sort();
    for (const key of claimKeys) await lockHandleClaim(tx, key);
    if (await handleRetiredByOther(tx, input.handle, null)) throw new AuthError('That handle is taken', 'auth.handle_taken');
    const clash = HandleEmailRow.array().parse(
      await tx`SELECT handle, email FROM users WHERE handle = ${input.handle} OR email = ${input.email} OR handle = ${input.email} OR email = ${input.handle}`,
    );
    for (const row of clash) {
      if (row.handle.toLowerCase() === handleLower || row.email.toLowerCase() === handleLower) {
        throw new AuthError('That handle is taken', 'auth.handle_taken');
      }
      throw new AuthError('An account with that email already exists', 'auth.email_taken');
    }
    let inserted: Array<{ id: string }>;
    try {
      inserted = IdRow.array().parse(
        await tx`INSERT INTO users (handle, email, password_hash) VALUES (${input.handle}, ${input.email}, ${passwordHash}) RETURNING id`,
      );
    } catch (err) {
      if (isUniqueViolation(err) && /users_email/.test(uniqueConstraintName(err))) {
        throw new AuthError('An account with that email already exists', 'auth.email_taken');
      }
      if (isUniqueViolation(err) && /users_handle/.test(uniqueConstraintName(err)))
        throw new AuthError('That handle is taken', 'auth.handle_taken');
      throw err;
    }
    const id = inserted[0]!.id;
    await tx`INSERT INTO profiles (user_id, display_name, region) VALUES (${id}, ${input.handle}, ${input.region ?? null})`;
    await tx`INSERT INTO rank_state (user_id) VALUES (${id})`;
    return id;
  }

  async registerInvitedStaff(
    input: { email: string; password: string; deviceKey?: string | null },
    claim: (tx: Queryable, userId: string) => Promise<void>,
  ): Promise<string> {
    const handle = `staff_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    policyRefusal(() => {
      assertPasswordShape(input.password);
      assertPasswordNotIdentity(input.password, { handle, email: input.email });
      assertPasswordNotBreached(input.password);
    });
    const passwordHash = await hashPassword(input.password);
    let userId: string;
    try {
      userId = await transaction(this.sql, async (tx) => {
        const id = await this.insertNewUser(tx, { handle, email: input.email, password: input.password }, passwordHash);
        await tx`UPDATE users SET email_verified_at = now() WHERE id = ${id}`;
        await claim(tx, id);
        return id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AuthError('An account with that email already exists', 'auth.email_taken');
      throw err;
    }
    await this.bus.publish('userCreated', { userId, handle }, { idempotencyKey: `user.created:${userId}` });
    if (input.deviceKey) {
      await trustDevice(this.sql, this.newDevicePolicy, {
        userId,
        label: deviceLabel(currentUserAgent()),
        now: this.passwordResetNow(),
        trustedBy: 'sign-up',
        presentedKey: input.deviceKey,
      });
    }
    this.log.warn({ audit: 'staff.first_connection', userId }, 'staff.first_connection');
    return userId;
  }

  private async finishRegistration(userId: string, input: RegisterInput): Promise<SessionTokens> {
    await this.bus.publish(
      'userCreated',
      { userId, handle: input.handle, ...(input.region ? { region: input.region } : {}) },
      { idempotencyKey: `user.created:${userId}` },
    );
    await this.rank.awardXp({
      userId,
      sourceModule: 'identity',
      action: 'identity.registered',
      xpDelta: 50,
      idempotencyKey: `identity.registered:${userId}`,
    });
    const device = await trustDevice(this.sql, this.newDevicePolicy, {
      userId,
      label: deviceLabel(currentUserAgent()),
      now: this.passwordResetNow(),
      trustedBy: 'sign-up',
      presentedKey: input.deviceKey,
    });
    const session = await this.issueSession(userId, {
      device: input.device,
      ip: input.ip,
      mfa: false,
      trustedDeviceId: device.id,
      signedInWith: 'sign_up',
    });
    return { ...session, deviceKey: device.key };
  }

  async registerFounder(
    input: RegisterInput & { invite: string },
    config: FounderEnrolmentConfig | undefined,
    now: Date = new Date(),
  ): Promise<SessionTokens> {
    const closed = () => new AuthError('Founder enrolment is closed', 'auth.founder_enrolment_closed');
    if (!config) throw closed();
    if (await this.founderPairPinned(this.sql)) throw closed();
    const hash = matchInvite(input.invite, config.hashes);
    if (hash === null) throw new AuthError('That invite code is not valid', 'auth.invite_invalid');
    if (now.getTime() >= config.expiresAt.getTime()) throw new AuthError('That invite code has expired', 'auth.invite_expired');
    const usedError = () => new AuthError('That invite code has already been used', 'auth.invite_used');
    if (await this.founderInviteSpent(this.sql, hash)) throw usedError();

    policyRefusal(() => {
      assertPasswordShape(input.password);
      assertPasswordNotIdentity(input.password, input);
      assertPasswordNotBreached(input.password);
    });
    const passwordHash = await hashPassword(input.password);
    let userId: string;
    try {
      userId = await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`founder-invite:${hash}`}, 0))`;
          if (await this.founderPairPinned(tx)) throw closed();
          if (await this.founderInviteSpent(tx, hash)) throw usedError();
          const id = await this.insertNewUser(tx, input, passwordHash);
          const claimed = HashRow.array().parse(
            await tx`INSERT INTO founder_invites_used (hash, user_id) VALUES (${hash}, ${id}) ON CONFLICT (hash) DO NOTHING RETURNING hash`,
          );
          if (claimed.length !== 1) throw usedError();
          return id;
        },
        { isolation: 'read committed' },
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        if (/founder_invites_used/.test(uniqueConstraintName(err))) throw usedError();
        throw new AuthError(
          /email/i.test(uniqueConstraintName(err)) ? 'An account with that email already exists' : 'That handle is taken',
          /email/i.test(uniqueConstraintName(err)) ? 'auth.email_taken' : 'auth.handle_taken',
        );
      }
      throw err;
    }
    this.log.warn({ audit: 'founder.enrolled', userId }, 'founder.enrolled');
    return this.finishRegistration(userId, input);
  }

  async founderEnrolmentOpen(config: FounderEnrolmentConfig | undefined, now: Date = new Date()): Promise<boolean> {
    if (!config) return false;
    if (now.getTime() >= config.expiresAt.getTime()) return false;
    if (await this.founderPairPinned(this.sql)) return false;
    const spent = IntCountRow.array().parse(
      await this.sql`SELECT count(*)::int AS n FROM founder_invites_used WHERE hash IN ${this.sql(config.hashes as string[])}`,
    );
    return (spent[0]?.n ?? 0) < config.hashes.length;
  }

  private async founderPairPinned(q: Queryable): Promise<boolean> {
    const rows = PinnedRow.array().parse(await q`SELECT true AS pinned FROM founder_control_configuration LIMIT 1`);
    return rows.length > 0;
  }

  private async founderInviteSpent(q: Queryable, hash: string): Promise<boolean> {
    const rows = HashRow.array().parse(await q`SELECT hash FROM founder_invites_used WHERE hash = ${hash}`);
    return rows.length > 0;
  }

  async login(input: {
    identifier: string;
    password: string;
    totpCode?: string;
    device?: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<SessionTokens> {
    this.assertCountryListSet();
    const user = await this.passFirstFactor(input);
    const reset = user.totp_secret !== null && !input.totpCode && (await completeDueMfaReset(this.mfaResetDeps(), user.id));
    if (reset) await syncNavigatorSessionsClosedForUser(this.sql, user.id);
    const { mfa, recoveryCodesLeft } = await this.passSecondStep(reset ? { ...user, totp_secret: null } : user, input.totpCode);
    const device = await this.gateDeviceAfterSecondStep(user.id, { mfa, recoveryCodesLeft }, input.deviceKey);
    const session = await this.issueSession(user.id, {
      device: input.device,
      ip: input.ip,
      mfa,
      trustedDeviceId: device.trustedDeviceId,
      signedInWith: 'password',
    });
    return withSecondStep(session, device.deviceKey, recoveryCodesLeft);
  }

  async proveAppellant(input: { identifier: string } & OwnerProof): Promise<{ userId: string; status: 'active' | 'frozen' | 'closed' }> {
    const user = 'passkey' in input ? await this.verifyPasskey(input.identifier, input.passkey) : await this.verifyFirstFactor(input);
    return { userId: user.id, status: user.status === 'active' ? 'active' : accountStateOf(user.status).accountState };
  }

  private async passFirstFactor(input: { identifier: string; password: string }): Promise<{
    id: string;
    password_hash: string;
    status: string;
    totp_secret: string | null;
    passkey_second_step: boolean;
    webauthn_creds: unknown;
  }> {
    const user = await this.verifyFirstFactor(input);
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen', accountStateOf(user.status));
    if (await needsRehash(user.password_hash)) {
      const upgraded = await hashPassword(input.password);
      await this.sql`UPDATE users SET password_hash = ${upgraded} WHERE id = ${user.id}`;
    }
    return user;
  }

  private async verifyFirstFactor(input: { identifier: string; password: string }): Promise<{
    id: string;
    password_hash: string;
    status: string;
    totp_secret: string | null;
    passkey_second_step: boolean;
    webauthn_creds: unknown;
  }> {
    const rows = FirstFactorUserRow.array().parse(
      await this.sql`SELECT id, password_hash, status, totp_secret, passkey_second_step, webauthn_creds FROM users
      WHERE handle = ${input.identifier} OR email = ${input.identifier}
         OR id = (SELECT user_id FROM signin_phones WHERE phone = ${signinPhone(input.identifier)})`,
    );
    const user = rows.length === 1 ? rows[0] : undefined;
    let locked: AuthError | undefined;
    if (user) {
      try {
        await this.reserve(user.id, 'password');
      } catch (err) {
        if (!(err instanceof AuthError) || err.code !== 'auth.too_many_attempts') throw err;
        locked = err;
      }
    }
    const storedHash = user && !locked ? user.password_hash : await dummyPasswordHash();
    const passwordOk = await verifyPassword(storedHash, input.password);
    if (locked) throw locked;
    if (!user || !passwordOk) throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    await recordSuccess(this.sql, user.id, 'password');
    return user;
  }

  private async passSecondStep(
    user: { id: string; totp_secret: string | null; passkey_second_step: boolean; webauthn_creds: unknown },
    totpCode: string | undefined,
  ): Promise<{ mfa: boolean; recoveryCodesLeft?: number }> {
    const signinPasskeys = credentialsFor(asCredentialList(user.webauthn_creds), 'signin');
    const passkeyStep = signinPasskeys.length > 0 && (user.totp_secret !== null || user.passkey_second_step);
    if (!totpCode && (user.totp_secret !== null || passkeyStep)) {
      throw new AuthError('Second step required', 'auth.mfa_required', {
        secondStep: {
          totp: user.totp_secret !== null,
          passkey: passkeyStep ? await this.secondStepChallenge(user.id, signinPasskeys) : null,
        },
      });
    }
    if (user.totp_secret) {
      const mfa = await this.reserve(user.id, 'mfa');
      const recovery = await this.verifyMfaCode(mfa, user.totp_secret, totpCode!);
      await recordSuccess(this.sql, user.id, 'mfa');
      await stopMfaResetByProof(this.mfaResetDeps(), user.id);
      return { mfa: true, ...recovery };
    }
    if (passkeyStep) {
      await this.reserve(user.id, 'mfa');
      throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
    }
    return { mfa: false };
  }

  private async secondStepChallenge(userId: string, credentials: readonly StoredWebAuthnCredential[]): Promise<AuthenticationOptionsJSON> {
    const challenge = generateChallenge();
    await this.challenges.put('second-step', challenge, userId, SECOND_STEP_CHALLENGE_TTL_MS);
    return createAuthenticationOptions(this.webauthn, credentials, challenge);
  }

  async loginSecondStepPasskey(input: {
    credential: AuthenticationResponseJSON;
    device?: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<SessionTokens> {
    const refuse = (): never => {
      throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
    };
    const clientChallenge = readClientChallenge(input.credential.response.clientDataJSON);
    if (!clientChallenge) return refuse();
    const held = await this.challenges.take(clientChallenge, 'second-step');
    if (!held?.userId) throw new AuthError('This sign-in step timed out', 'auth.second_step_expired');
    const userId = held.userId;
    const [user] = StatusRow.array().parse(await this.sql`SELECT status FROM users WHERE id = ${userId}`);
    if (!user) return refuse();
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen', accountStateOf(user.status));
    await this.reserve(userId, 'mfa');
    await this.verifyAssertionAndAdvanceCounter(userId, held.challenge, input.credential, refuse, 'signin');
    await recordSuccess(this.sql, userId, 'mfa');
    const device = await this.gateDevice(userId, true, input.deviceKey);
    const session = await this.issueSession(userId, {
      device: input.device,
      ip: input.ip,
      mfa: true,
      trustedDeviceId: device.trustedDeviceId,
      signedInWith: 'password',
    });
    return device.deviceKey ? { ...session, deviceKey: device.deviceKey } : session;
  }

  async signInVerifiedIdentity(
    userId: string,
    input: { signedInWith?: 'wallet'; totpCode?: string; device?: string; ip?: string; deviceKey?: string | null },
  ): Promise<SessionTokens> {
    const [user] = SecondStepUserRow.array().parse(
      await this.sql`SELECT id, status, totp_secret, passkey_second_step, webauthn_creds FROM users WHERE id = ${userId}`,
    );
    if (!user) throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen', accountStateOf(user.status));
    const { mfa, recoveryCodesLeft } = await this.passSecondStep(user, input.totpCode);
    const device = await this.gateDeviceAfterSecondStep(user.id, { mfa, recoveryCodesLeft }, input.deviceKey);
    const session = await this.issueSession(user.id, {
      device: input.device,
      ip: input.ip,
      mfa,
      trustedDeviceId: device.trustedDeviceId,
      signedInWith: input.signedInWith ?? 'social',
    });
    return withSecondStep(session, device.deviceKey, recoveryCodesLeft);
  }

  walletConfig(): WalletConfig {
    return { origins: [this.webauthn.origin].flat() };
  }

  async walletSigninChallenge(input: { address: string; chainId: number; origin?: string }) {
    return startWalletChallenge(this.sql, this.walletConfig(), { purpose: 'signin', ...input });
  }

  async loginWithWallet(input: {
    flowId: string;
    message: string;
    signature: string;
    totpCode?: string;
    device?: string;
    ip?: string;
    deviceKey?: string | null;
  }): Promise<SessionTokens> {
    const userId = await walletSigninAccount(this.sql, this.walletConfig(), input);
    if (!userId) throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    return this.signInVerifiedIdentity(userId, {
      signedInWith: 'wallet',
      ...(input.totpCode === undefined ? {} : { totpCode: input.totpCode }),
      ...(input.device === undefined ? {} : { device: input.device }),
      ...(input.ip === undefined ? {} : { ip: input.ip }),
      deviceKey: input.deviceKey ?? null,
    });
  }

  private async sessionClaimsOf(userId: string, sessionId: string): Promise<{ familyId: string; trustedDeviceId: string | null }> {
    const rows = SessionClaimsRow.array().parse(
      await this.sql`
      SELECT family_id, trusted_device_id FROM sessions
      WHERE id = ${sessionId} AND user_id = ${userId} AND revoked = false AND expires_at > now()
    `,
    );
    const row = rows[0];
    if (!row) throw new AuthError('Session not found', 'auth.session_invalid');
    return { familyId: row.family_id, trustedDeviceId: row.trusted_device_id };
  }

  private async issueSession(
    userId: string,
    options: {
      device?: string | undefined;
      ip?: string | undefined;
      mfa: boolean;
      trustedDeviceId?: string | null;
      signedInWith: SignedInWith;
    },
  ): Promise<SessionTokens> {
    this.assertCountryListSet();
    const refreshToken = generateToken(48);
    const expiresAt = new Date(Date.now() + this.tokens.refreshTtlSeconds * 1000);
    const inserted = await transaction(
      this.sql,
      async (tx) => {
        const [user] = StatusRow.array().parse(await tx`SELECT status FROM users WHERE id = ${userId} FOR UPDATE`);
        if (!user || user.status !== 'active') throw new AuthError('Account is unavailable', 'auth.account_frozen');
        const endedIds = await endOldestBeyondLimit(tx, userId, this.sessionLimits.maxConcurrent);
        const rows = NewSessionRow.array().parse(
          await tx`INSERT INTO sessions (user_id, refresh_hash, device, ip, user_agent, mfa, expires_at, trusted_device_id, signed_in_with, country) VALUES (${userId}, ${hashToken(refreshToken)}, ${options.device ?? null}, ${options.ip ?? currentRequestIp()}, ${currentUserAgent()}, ${options.mfa}, ${expiresAt}, ${options.trustedDeviceId ?? null}, ${options.signedInWith}, ${currentRequestRegion()}) RETURNING id, family_id`,
        );
        return { rows, endedIds };
      },
      { isolation: 'read committed' },
    );
    if (inserted.endedIds.length > 0) {
      for (const id of inserted.endedIds) await syncNavigatorSessionClosed(this.sql, id);
      this.log.warn(
        { userId, endedSessions: inserted.endedIds.length, maxDevices: this.sessionLimits.maxConcurrent },
        'identity.security.session_limit',
      );
    }
    const sessionId = inserted.rows[0]!.id;
    const familyId = inserted.rows[0]!.family_id;
    void syncNavigatorSessionOpen(this.sql, sessionId, userId);
    await recordSignInSignal(this.sql, { userId, sessionId, region: currentRequestRegion() }, (detail, msg) => this.log.warn(detail, msg));
    void this.claimConfirmedEmailInvites(userId).catch((err: unknown) => {
      this.log.warn({ userId, reason: err instanceof Error ? err.name : 'error' }, 'merchant email invite claim failed');
    });
    const { tier, tradingCleared } = await this.sessionTier(userId);
    const { scopes, staff } = await this.sessionGrant(userId, options.mfa, sessionId);
    const { token: accessToken, expiresAt: accessExpiresAt } = await issueAccessToken(
      {
        userId,
        sessionId,
        scopes,
        tier,
        tradingCleared,
        mfa: options.mfa,
        familyId,
        trustedDeviceId: options.trustedDeviceId ?? null,
        ...staff,
      },
      this.tokens,
    );
    return { accessToken, refreshToken, expiresAt: accessExpiresAt, sessionId, userId, mfaRequired: false };
  }

  async refresh(refreshToken: string, options: { device?: string; ip?: string; idle?: boolean } = {}): Promise<SessionTokens> {
    const hash = hashToken(refreshToken);
    const peek = this.ownerPayScopeSource
      ? UserIdRow.array().parse(await this.sql`SELECT user_id FROM sessions WHERE refresh_hash = ${hash} LIMIT 1`)
      : [];
    const peekedUserId = peek[0]?.user_id;
    const peekedScopes = peekedUserId ? await this.scopesForNewAccessToken(peekedUserId) : null;
    type RefreshOutcome =
      | { kind: 'idle'; sessionId: string }
      | { kind: 'reuse'; userId: string; sessionId: string }
      | { kind: 'frozen'; userId: string; sessionId: string; status: string }
      | { kind: 'expired'; sessionId: string }
      | { kind: 'grace'; tokens: SessionTokens }
      | {
          kind: 'recovered';
          tokens: SessionTokens;
          userId: string;
          predecessorId: string;
          successorId: string;
          ageSeconds: number;
        }
      | { kind: 'rotated'; previousSessionId: string; tokens: SessionTokens };
    const result = await transaction<RefreshOutcome>(
      this.sql,
      async (tx) => {
        const [owner] = UserIdRow.array().parse(await tx`SELECT user_id FROM sessions WHERE refresh_hash = ${hash} LIMIT 1`);
        if (!owner) throw new AuthError('Session not found', 'auth.session_invalid');
        await tx`SELECT id FROM users WHERE id = ${owner.user_id} FOR UPDATE`;
        const rows = RefreshRow.array().parse(
          await tx`SELECT s.id, s.user_id, s.revoked, s.mfa, s.expires_at, u.status AS user_status, s.rotated_at, s.successor_id, s.successor_refresh, s.device, s.family_id, s.ip, s.user_agent, s.trusted_device_id, u.idle_signout_seconds, floor(extract(epoch FROM now() - coalesce(s.active_at, s.last_used_at, s.created_at)))::int AS idle_for, coalesce(s.active_at, s.last_used_at, s.created_at) AS active_since FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.refresh_hash = ${hash} FOR UPDATE OF s, u`,
        );
        const session = rows[0];
        if (!session) throw new AuthError('Session not found', 'auth.session_invalid');
        if (session.revoked) {
          if (session.user_status !== 'active') {
            if (session.successor_id) {
              await tx`UPDATE sessions SET revoked = true WHERE id = ${session.successor_id}`;
            }
            return { kind: 'frozen', userId: session.user_id, sessionId: session.id, status: session.user_status };
          }
          const grace = await this.graceTokens(tx, session, session.user_id === peekedUserId ? peekedScopes : null);
          if (grace) return { kind: 'grace', tokens: grace };
          const recovered = await this.recoverTokens(tx, session, session.user_id === peekedUserId ? peekedScopes : null, options.device);
          if (recovered === 'idle') return { kind: 'idle', sessionId: session.successor_id ?? session.id };
          if (recovered) {
            return {
              kind: 'recovered',
              tokens: recovered.tokens,
              userId: session.user_id,
              predecessorId: session.id,
              successorId: recovered.tokens.sessionId,
              ageSeconds: recovered.ageSeconds,
            };
          }
          if (!session.rotated_at && !session.successor_id) {
            throw new AuthError('Session not found', 'auth.session_invalid');
          }
          return { kind: 'reuse', userId: session.user_id, sessionId: session.id };
        }
        if (session.expires_at.getTime() < Date.now()) {
          await tx`UPDATE sessions SET revoked = true WHERE id = ${session.id}`;
          return { kind: 'expired', sessionId: session.id };
        }
        if (session.user_status !== 'active') {
          await tx`UPDATE sessions SET revoked = true WHERE id = ${session.id}`;
          return { kind: 'frozen', userId: session.user_id, sessionId: session.id, status: session.user_status };
        }
        const idleLimit = this.idleLimitFor(session.idle_signout_seconds);
        if (idleLimit !== null && session.idle_for > idleLimit) {
          await tx`UPDATE sessions SET revoked = true WHERE id = ${session.id}`;
          return { kind: 'idle', sessionId: session.id };
        }
        const rotatedAt = new Date();
        await tx`UPDATE sessions SET revoked = true, last_used_at = now(), rotated_at = ${rotatedAt} WHERE id = ${session.id}`;
        await clearPredecessorSeal(tx, session.user_id, session.id);
        const nextToken = generateToken(48);
        const expiresAt = new Date(Math.min(Date.now() + this.tokens.refreshTtlSeconds * 1000, session.expires_at.getTime()));
        const nextSession = IdRow.array().parse(
          await tx`INSERT INTO sessions (user_id, family_id, refresh_hash, device, ip, user_agent, mfa, expires_at, trusted_device_id, active_at, country) VALUES (${session.user_id}, ${session.family_id}, ${hashToken(nextToken)}, ${options.device ?? session.device}, ${options.ip ?? currentRequestIp() ?? session.ip}, ${currentUserAgent() ?? session.user_agent}, ${session.mfa}, ${expiresAt}, ${session.trusted_device_id}, ${options.idle === true ? session.active_since : null}, coalesce(${currentRequestRegion()}, (SELECT country FROM sessions WHERE id = ${session.id}))) RETURNING id`,
        );
        const sessionId = nextSession[0]!.id;
        await tx`UPDATE sessions SET successor_id = ${sessionId}, successor_refresh = ${sealRefreshToken(this.tokens.secret, nextToken)} WHERE id = ${session.id}`;
        const { tier, tradingCleared } = await this.sessionTier(session.user_id, tx);
        const payScopes = session.user_id === peekedUserId && peekedScopes ? peekedScopes : this.defaultScopes();
        const decided = await this.founderScopesOn(payScopes, session.user_id, session.mfa, tx, {});
        await this.recordFounderScopeGrant(tx, session.user_id, sessionId, decided.founder, decided.granted);
        const scopes = decided.scopes;
        const { token: accessToken, expiresAt: accessExpiresAt } = await issueAccessToken(
          {
            userId: session.user_id,
            sessionId,
            scopes,
            tier,
            tradingCleared,
            mfa: session.mfa,
            familyId: session.family_id,
            trustedDeviceId: session.trusted_device_id,
            ...decided.staff,
          },
          this.tokens,
        );
        return {
          kind: 'rotated',
          previousSessionId: session.id,
          tokens: {
            accessToken,
            refreshToken: nextToken,
            expiresAt: accessExpiresAt,
            sessionId,
            userId: session.user_id,
            mfaRequired: false,
          },
        };
      },
      { isolation: 'read committed' },
    );
    if (result.kind === 'grace') return result.tokens;
    if (result.kind === 'recovered') {
      this.log.warn(
        {
          userId: result.userId,
          predecessorId: result.predecessorId,
          successorId: result.successorId,
          ageSeconds: result.ageSeconds,
        },
        'auth.refresh_recovered',
      );
      return result.tokens;
    }
    if (result.kind === 'reuse') {
      await this.sql`UPDATE sessions SET revoked = true, reuse_detected_at = now() WHERE user_id = ${result.userId} AND revoked = false`;
      await this.sql`UPDATE sessions SET reuse_detected_at = now() WHERE id = ${result.sessionId}`;
      await syncNavigatorSessionsClosedForUser(this.sql, result.userId);
      throw new AuthError('Refresh token reuse detected — all sessions revoked', 'auth.session_reused');
    }
    if (result.kind === 'frozen') {
      await this.sql`UPDATE sessions SET revoked = true WHERE id = ${result.sessionId}`;
      await syncNavigatorSessionClosed(this.sql, result.sessionId);
      throw new AuthError(`Account is ${result.status}`, 'auth.account_frozen');
    }
    if (result.kind === 'expired') {
      await syncNavigatorSessionClosed(this.sql, result.sessionId);
      throw new AuthError('Session expired', 'auth.session_invalid');
    }
    if (result.kind === 'idle') {
      await syncNavigatorSessionClosed(this.sql, result.sessionId);
      throw new AuthError('Signed out after being idle', 'auth.session_idle');
    }
    await syncNavigatorSessionClosed(this.sql, result.previousSessionId);
    void syncNavigatorSessionOpen(this.sql, result.tokens.sessionId, result.tokens.userId);
    return result.tokens;
  }

  private idleLimitFor(ownSeconds: number | null): number | null {
    const own = ownSeconds === null ? null : Math.max(ownSeconds, this.tokens.accessTtlSeconds);
    return effectiveIdleSeconds(this.sessionLimits.idleSeconds, own);
  }

  private async graceTokens(
    tx: Queryable,
    session: {
      rotated_at: Date | null;
      successor_id: string | null;
      successor_refresh: string | null;
      user_id: string;
    },
    peekedScopes: readonly Scope[] | null,
  ): Promise<SessionTokens | null> {
    if (this.reuseGraceMs <= 0 || !session.rotated_at || !session.successor_id || !session.successor_refresh) return null;
    if (Date.now() - session.rotated_at.getTime() > this.reuseGraceMs) return null;
    const nextToken = this.openSealedSuccessor(session.rotated_at, session.successor_refresh);
    if (!nextToken) return null;
    const rows = GraceSuccessorRow.array().parse(
      await tx`
      SELECT id, user_id, revoked, mfa, expires_at, family_id, trusted_device_id FROM sessions WHERE id = ${session.successor_id} FOR UPDATE
    `,
    );
    const successor = rows[0];
    if (!successor || successor.revoked || successor.expires_at.getTime() < Date.now()) return null;
    const { tier, tradingCleared } = await this.sessionTier(successor.user_id, tx);
    const scopes = successor.user_id === session.user_id && peekedScopes ? peekedScopes : this.defaultScopes();
    const { token: accessToken, expiresAt: accessExpiresAt } = await issueAccessToken(
      {
        userId: successor.user_id,
        sessionId: successor.id,
        scopes,
        tier,
        tradingCleared,
        mfa: successor.mfa,
        familyId: successor.family_id,
        trustedDeviceId: successor.trusted_device_id,
      },
      this.tokens,
    );
    return {
      accessToken,
      refreshToken: nextToken,
      expiresAt: accessExpiresAt,
      sessionId: successor.id,
      userId: successor.user_id,
      mfaRequired: false,
    };
  }

  private async recoverTokens(
    tx: Queryable,
    session: {
      id: string;
      user_id: string;
      user_status: string;
      rotated_at: Date | null;
      successor_id: string | null;
      successor_refresh: string | null;
      device: string | null;
    },
    peekedScopes: readonly Scope[] | null,
    requestDevice: string | undefined,
  ): Promise<{ tokens: SessionTokens; ageSeconds: number } | 'idle' | null> {
    if (this.recoveryMs <= 0) return null;
    if (session.user_status !== 'active') return null;
    if (!session.rotated_at || !session.successor_id || !session.successor_refresh) return null;
    if (!this.deviceAllowsRecovery(session.device, requestDevice)) return null;
    const age = Date.now() - session.rotated_at.getTime();
    if (!Number.isFinite(age) || age <= this.reuseGraceMs || age > this.recoveryMs) return null;
    const nextToken = this.openSealedSuccessor(session.rotated_at, session.successor_refresh);
    if (!nextToken) return null;
    const rows = RecoverSuccessorRow.array().parse(
      await tx`
      SELECT s.id, s.user_id, s.revoked, s.mfa, s.expires_at, s.rotated_at, s.successor_id, s.family_id, s.trusted_device_id,
        u.idle_signout_seconds, floor(extract(epoch FROM now() - coalesce(s.active_at, s.last_used_at, s.created_at)))::int AS idle_for
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ${session.successor_id} FOR UPDATE OF s
    `,
    );
    const successor = rows[0];
    if (!successor || successor.user_id !== session.user_id) return null;
    if (successor.revoked !== false) return null;
    if (successor.rotated_at !== null) return null;
    if (successor.successor_id !== null) return null;
    if (successor.expires_at.getTime() <= Date.now()) return null;
    const idleLimit = this.idleLimitFor(successor.idle_signout_seconds);
    if (idleLimit !== null && successor.idle_for > idleLimit) {
      await tx`UPDATE sessions SET revoked = true WHERE id = ${successor.id}`;
      return 'idle';
    }
    const { tier, tradingCleared } = await this.sessionTier(successor.user_id, tx);
    const scopes = successor.user_id === session.user_id && peekedScopes ? peekedScopes : this.defaultScopes();
    const { token: accessToken, expiresAt: accessExpiresAt } = await issueAccessToken(
      {
        userId: successor.user_id,
        sessionId: successor.id,
        scopes,
        tier,
        tradingCleared,
        mfa: successor.mfa,
        familyId: successor.family_id,
        trustedDeviceId: successor.trusted_device_id,
      },
      this.tokens,
    );
    return {
      tokens: {
        accessToken,
        refreshToken: nextToken,
        expiresAt: accessExpiresAt,
        sessionId: successor.id,
        userId: successor.user_id,
        mfaRequired: false,
      },
      ageSeconds: Math.floor(age / 1000),
    };
  }

  private openSealedSuccessor(rotatedAt: Date, sealed: string): string | null {
    const age = Date.now() - rotatedAt.getTime();
    if (!Number.isFinite(age)) return null;
    if (age > Math.max(this.reuseGraceMs, this.recoveryMs)) return null;
    if (typeof sealed !== 'string' || sealed.length === 0) return null;
    return openRefreshToken(this.tokens.secret, sealed);
  }

  private deviceAllowsRecovery(stored: string | null, presented: string | undefined): boolean {
    if (presented !== undefined && typeof presented !== 'string') return false;
    const storedLabel = typeof stored === 'string' && stored.length > 0 ? stored : null;
    const presentedLabel = typeof presented === 'string' && presented.length > 0 ? presented : null;
    if (storedLabel !== null && presentedLabel !== null && storedLabel !== presentedLabel) return false;
    return true;
  }

  private async revokeSessionFamily(root: { id: string; user_id: string; family_id: string }, tx: Queryable): Promise<string[]> {
    const revoked = IdRow.array().parse(
      await tx`
      UPDATE sessions SET revoked = true
      WHERE user_id = ${root.user_id} AND family_id = ${root.family_id} AND revoked = false
      RETURNING id
    `,
    );
    return [...new Set([root.id, ...revoked.map((row) => row.id)])];
  }

  async logout(refreshToken: string): Promise<void> {
    const hash = hashToken(refreshToken);
    const closed = await transaction(this.sql, async (tx) => {
      const rows = SessionFamilyRow.array().parse(
        await tx`
        SELECT id, user_id, family_id FROM sessions WHERE refresh_hash = ${hash} LIMIT 1 FOR UPDATE
      `,
      );
      const root = rows[0];
      if (!root) return [];
      return this.revokeSessionFamily(root, tx);
    });
    for (const id of closed) {
      await syncNavigatorSessionClosed(this.sql, id);
    }
  }

  async logoutSession(userId: string, sessionId: string): Promise<void> {
    const closed = await transaction(this.sql, async (tx) => {
      const rows = SessionFamilyRow.array().parse(
        await tx`
        SELECT id, user_id, family_id FROM sessions WHERE id = ${sessionId} AND user_id = ${userId} LIMIT 1 FOR UPDATE
      `,
      );
      const root = rows[0];
      if (!root) return [];
      return this.revokeSessionFamily(root, tx);
    });
    for (const id of closed) {
      await syncNavigatorSessionClosed(this.sql, id);
    }
  }

  async logoutAll(userId: string): Promise<number> {
    const result = await this.sql`UPDATE sessions SET revoked = true WHERE user_id = ${userId} AND revoked = false`;
    if (result.count > 0) await syncNavigatorSessionsClosedForUser(this.sql, userId);
    return result.count;
  }

  async changePassword(input: {
    userId: string;
    sessionId: string;
    actor: FactorActor;
    currentPassword: string;
    newPassword: string;
  }): Promise<void> {
    const { userId, sessionId, actor } = input;
    if (actor.delegated) {
      throw new AuthError('Sign in yourself to change your password; an API key or sub-account cannot', 'auth.mfa_required');
    }
    const rows = PasswordChangeUserRow.array().parse(
      await this.sql`SELECT password_hash, status, totp_secret, webauthn_creds, handle, email FROM users WHERE id = ${userId}`,
    );
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    if ((accountHasSecondFactor(user) || actor.privileged) && !actor.mfa) {
      throw new AuthError('Verify with your second factor before changing your password', 'auth.mfa_required');
    }
    await assertNotSecurityLocked(this.sql, userId);
    await this.reserve(userId, 'password');
    if (!(await verifyPassword(user.password_hash, input.currentPassword))) {
      throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    }
    await recordSuccess(this.sql, userId, 'password');
    try {
      assertPasswordShape(input.newPassword);
      assertPasswordNotIdentity(input.newPassword, user);
      assertPasswordNotBreached(input.newPassword);
    } catch (err) {
      if (err instanceof WeakPasswordError) throw new AuthError(err.message, err.code);
      throw err;
    }
    if (input.newPassword === input.currentPassword) {
      throw new AuthError('The new password must differ from the current one', 'auth.password_unchanged');
    }
    const nextHash = await hashPassword(input.newPassword);
    const { revokedIds, noticed } = await transaction(this.sql, async (tx) => {
      const locked = PasswordStatusRow.array().parse(await tx`SELECT password_hash, status FROM users WHERE id = ${userId} FOR UPDATE`);
      if (!locked[0] || locked[0].password_hash !== user.password_hash) {
        throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
      }
      if (locked[0].status !== 'active') throw new AuthError(`Account is ${locked[0].status}`, 'auth.account_frozen');
      await assertNotSecurityLocked(tx, userId);
      const live = IdRow.array().parse(
        await tx`SELECT id FROM sessions WHERE id = ${sessionId} AND user_id = ${userId} AND revoked = false AND expires_at > now()`,
      );
      if (!live[0]) throw new AuthError('Session is no longer valid', 'auth.session_invalid');
      await tx`UPDATE users SET password_hash = ${nextHash}, updated_at = now() WHERE id = ${userId}`;
      await recordSuccess(tx, userId, 'password');
      return recordPasswordChange(tx, { userId, signIns: { endAllBut: sessionId }, now: this.passwordResetNow() });
    });
    if (noticed) await Promise.resolve(this.mailRelayTrigger?.()).catch(() => undefined);
    for (const id of revokedIds) await syncNavigatorSessionClosed(this.sql, id);
    this.log.warn({ userId, sessionId, otherSessionsRevoked: revokedIds.length }, 'auth.password_changed');
  }

  async requestPasswordReset(input: { email: string; sourceIp?: string | undefined }): Promise<{ accepted: true }> {
    return requestPasswordReset(this.resetDeps(), input);
  }

  passwordResetLimits(): (PasswordResetLimits & { secondStepWaitSeconds: number | null }) | null {
    const limits = passwordResetLimits(this.resetDeps());
    return limits && { ...limits, secondStepWaitSeconds: this.mfaResetWaitSeconds ?? null };
  }

  async requestHandleRecovery(input: { email: string; sourceIp?: string | undefined }): Promise<{ accepted: true }> {
    return requestHandleRecovery(this.resetDeps(), input);
  }

  async requestEmailConfirmation(input: { userId: string; sourceIp?: string | undefined }): Promise<{ accepted: true }> {
    return requestEmailConfirmation(this.emailConfirmDeps(), input);
  }

  async deadLink(input: { kind: 'email' | 'reset'; token: string; userId: string | undefined }): Promise<DeadLinkFacts> {
    if (input.kind === 'email') return deadEmailLink(this.emailConfirmDeps(), input);
    const worksSeconds = passwordResetLimits(this.resetDeps())?.codeSeconds ?? null;
    return { sentAt: await resetLinkSentAt(this.sql, input.token), worksSeconds, newGoesTo: null, verified: false };
  }

  async confirmEmail(input: { token: string }): Promise<{ userId: string }> {
    const confirmed = await confirmEmail(this.emailConfirmDeps(), input);
    await this.claimConfirmedEmailInvites(confirmed.userId);
    return confirmed;
  }

  async confirmEmailCode(input: { userId: string; code: string }): Promise<{ userId: string }> {
    const confirmed = await confirmEmailCode(this.emailConfirmDeps(), input);
    await this.claimConfirmedEmailInvites(confirmed.userId);
    return confirmed;
  }

  async completePasswordReset(input: { email?: string | undefined; code: string; newPassword: string }): Promise<CompletedReset> {
    const result =
      input.email === undefined
        ? await completePasswordResetByCode(this.resetDeps(), { code: input.code, newPassword: input.newPassword })
        : await completePasswordReset(this.resetDeps(), { email: input.email, code: input.code, newPassword: input.newPassword });
    if (result.sessionsRevoked > 0) await syncNavigatorSessionsClosedForUser(this.sql, result.userId);
    this.log.warn({ userId: result.userId, sessionsRevoked: result.sessionsRevoked }, 'auth.password_reset');
    return result;
  }

  async selfFreeze(
    input: { userId: string; actor: FactorActor; reason: SelfFreezeReason } & OwnerProof,
  ): Promise<{ frozen: true; reason: SelfFreezeReason; since: Date; changed: boolean }> {
    if (input.actor.delegated) {
      throw new AuthError('Sign in yourself to freeze your account; an API key or sub-account cannot', 'auth.mfa_required');
    }
    await this.proveOwner(input.userId, input);
    const result = await transaction(this.sql, (tx) => applySelfFreeze(tx, input.userId, input.reason));
    if (result.changed) await syncNavigatorSessionsClosedForUser(this.sql, input.userId);
    this.log.warn({ userId: input.userId, reason: result.reason, changed: result.changed }, 'auth.self_frozen');
    return { frozen: true, reason: result.reason, since: result.since, changed: result.changed };
  }

  async startCompromise(input: { userId: string; actor: FactorActor } & OwnerProof): Promise<OpenedCase> {
    if (input.actor.delegated) {
      throw new AuthError('Sign in yourself to secure your account; an API key or sub-account cannot', 'auth.mfa_required');
    }
    await this.proveOwner(input.userId, input);
    const opened = await transaction(this.sql, (tx) => openCompromiseCase(tx, input.userId));
    if (opened.sessionsEnded > 0) await syncNavigatorSessionsClosedForUser(this.sql, input.userId);
    this.log.warn({ userId: input.userId, caseId: opened.caseId, changed: opened.changed }, 'identity.compromise_started');
    return opened;
  }

  async confirmOwner(input: { userId: string; actor: FactorActor } & OwnerProof): Promise<void> {
    if (input.actor.delegated) throw new AuthError('Sign in yourself; an API key or sub-account cannot', 'auth.mfa_required');
    await this.proveOwner(input.userId, input);
  }

  async startOwnerProof(userId: string): Promise<AuthenticationOptionsJSON> {
    const [user] = PasskeyUserRow.array().parse(await this.sql`SELECT id, status, webauthn_creds FROM users WHERE id = ${userId}`);
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status === 'closed') throw new AuthError('Account is closed', 'auth.account_frozen');
    const creds = asCredentialList(user.webauthn_creds);
    if (creds.length === 0) throw new AuthError('No security key enrolled', 'auth.webauthn_not_enrolled');
    const challenge = generateChallenge();
    await this.challenges.put('owner-proof', challenge, user.id);
    return createAuthenticationOptions(this.webauthn, credentialsFor(creds, 'security_change'), challenge);
  }

  private async proveOwner(userId: string, proof: OwnerProof): Promise<void> {
    const rows = PasswordStatusRow.array().parse(
      await this.sql`
      SELECT password_hash, status FROM users WHERE id = ${userId}`,
    );
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status === 'closed') throw new AuthError('Account is closed', 'auth.account_frozen');
    if ('passkey' in proof) {
      const refuse = (): never => {
        throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
      };
      const clientChallenge = readClientChallenge(proof.passkey.response.clientDataJSON);
      const held = clientChallenge ? await this.challenges.take(clientChallenge, 'owner-proof') : null;
      if (!held || held.userId !== userId) return refuse();
      return this.verifyAssertionAndAdvanceCounter(userId, held.challenge, proof.passkey, refuse, 'security_change');
    }
    await this.reserve(userId, 'password');
    if (!(await verifyPassword(user.password_hash, proof.password))) {
      throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    }
    await recordSuccess(this.sql, userId, 'password');
  }

  get safetySql(): Sql {
    return this.sql;
  }

  async compromiseCase(userId: string, actor: FactorActor): Promise<CompromiseCase | null> {
    if (actor.delegated) throw new AuthError('Sign in yourself; an API key or sub-account cannot', 'auth.mfa_required');
    return readCompromiseCase(this.sql, userId);
  }

  async reportStolenFunds(input: { userId: string; actor: FactorActor; body: string; clientRequestId: string }) {
    if (input.actor.delegated) throw new AuthError('Sign in yourself; an API key or sub-account cannot', 'auth.mfa_required');
    return reportStolenFunds(this.sql, input);
  }

  async markCompromiseReviewed(input: { userId: string; actor: FactorActor; item: CompromiseReviewItem }) {
    if (input.actor.delegated) throw new AuthError('Sign in yourself; an API key or sub-account cannot', 'auth.mfa_required');
    return markCompromiseReviewed(this.sql, input);
  }

  async redeemFreezeLink(input: { token: string }): Promise<FreezeLinkResult> {
    const result = await redeemFreezeLink(this.sql, input);
    if (result.changed) await syncNavigatorSessionsClosedForUser(this.sql, result.userId);
    if (result.firstUse) this.log.warn({ userId: result.userId, changed: result.changed, via: 'mailed-link' }, 'auth.self_frozen');
    return result;
  }

  async selfFreezeState(userId: string): Promise<SelfFreezeState | null> {
    const users = await this.sql`SELECT 1 FROM users WHERE id = ${userId}`;
    if (users.length === 0) return null;
    const { frozen, since } = await this.selfFreezeStatus(userId);
    return { userId, frozen, since: since ? since.toISOString() : null };
  }

  async selfFreezeStatus(userId: string): Promise<{ frozen: boolean; reason: SelfFreezeReason | null; since: Date | null }> {
    const rows = SelfFreezeRow.array().parse(
      await this.sql`
      SELECT reason, since FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`,
    );
    return rows[0] ? { frozen: true, reason: rows[0].reason, since: rows[0].since } : { frozen: false, reason: null, since: null };
  }

  async getSessionOwnership(sessionId: string): Promise<{ id: string; userId: string; revoked: boolean } | null> {
    if (!UUID_RE.test(sessionId)) return null;
    const rows = LiveSessionRow.array().parse(
      await this.sql`SELECT id, user_id, revoked, expires_at FROM sessions WHERE id = ${sessionId} LIMIT 1`,
    );
    const row = rows[0];
    if (!row) return null;
    return { id: row.id, userId: row.user_id, revoked: row.revoked || row.expires_at.getTime() <= Date.now() };
  }

  async assertSessionLive(sessionId: string): Promise<{ id: string; userId: string }> {
    const id = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!id || !UUID_RE.test(id)) {
      throw new AuthError('Session not found', 'auth.session_denied');
    }
    const rows = LiveSessionWithUserRow.array().parse(
      await this.sql`
        SELECT s.id, s.user_id, s.revoked, s.expires_at, u.status AS user_status
          FROM sessions s
          JOIN users u ON u.id = s.user_id
         WHERE s.id = ${id}
         LIMIT 1
      `,
    );
    const row = rows[0];
    if (!row) {
      throw new AuthError('Session not found', 'auth.session_denied');
    }
    if (row.revoked || row.expires_at.getTime() <= Date.now() || row.user_status !== 'active') {
      throw new AuthError('Session is revoked', 'auth.session_revoked');
    }
    return { id: row.id, userId: row.user_id };
  }

  private async tryRedeemRecoveryCode(mfa: Reservation<'mfa'>, code: string): Promise<number | null> {
    const { userId } = mfa;
    const trimmed = code.trim();
    if (!trimmed) return null;
    return transaction(
      this.sql,
      async (tx) => {
        const rows = RecoveryHashesRow.array().parse(await tx`SELECT recovery_code_hashes FROM users WHERE id = ${userId} FOR UPDATE`);
        const hashes = asStringList(rows[0]?.recovery_code_hashes);
        const idx = await indexOfVerifiedRecoveryCode(mfa, hashes, trimmed);
        if (idx < 0) return null;
        const next = hashes.slice(0, idx).concat(hashes.slice(idx + 1));
        await tx`UPDATE users SET recovery_code_hashes = ${tx.json(next as never)}, updated_at = now() WHERE id = ${userId}`;
        return next.length;
      },
      { isolation: 'read committed' },
    );
  }

  private async consumeTotpCode(userId: string, secret: string, code: string, at?: Date): Promise<void> {
    if (matchTotpStep(secret, code, at ? { at } : {}) === null) {
      throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
    }
    await transaction(this.sql, async (tx) => {
      const rows = TotpLastStepRow.array().parse(await tx`SELECT totp_last_step FROM users WHERE id = ${userId} FOR UPDATE`);
      if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
      const lastRaw = rows[0].totp_last_step;
      const lastStep = lastRaw === null || lastRaw === undefined ? null : BigInt(lastRaw);
      const matched = matchTotpStep(secret, code, { ...(at ? { at } : {}), after: lastStep });
      if (matched === null) {
        throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
      }
      await tx`UPDATE users SET totp_last_step = ${matched.toString()} WHERE id = ${userId}`;
    });
  }

  async hasSecondFactor(userId: string): Promise<boolean> {
    const rows = FactorGateRow.array().parse(await this.sql`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
    if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
    return accountHasSecondFactor(rows[0]);
  }

  async assertNotSecurityLocked(userId: string): Promise<void> {
    await assertNotSecurityLocked(this.sql, userId);
  }

  assertTotpSecretKeyConfigured(): void {
    if (!this.totpSecretKey) {
      throw new AuthError(
        'IDENTITY_TOTP_SECRET_KEY is not set to a 32-byte key (base64 or hex) — cannot enrol TOTP',
        'auth.totp_key_missing',
      );
    }
  }

  async startTotpEnrolment(userId: string, actor: FactorActor): Promise<{ secret: string; uri: string; recoveryCodes: string[] }> {
    this.assertTotpSecretKeyConfigured();
    const rows = TotpEnrolUserRow.array().parse(await this.sql`SELECT email, totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    await assertFactorAddOpen(this.sql, userId);
    checkMayAddFactor({ totp_secret: user.totp_secret, webauthn_creds: user.webauthn_creds }, actor);
    if (user.totp_secret) throw new AuthError('Two-factor is already enrolled', 'auth.mfa_already_enrolled');
    const secret = generateSecret();
    const recoveryCodes = generateRecoveryCodes();
    const recoveryHashes = await Promise.all(recoveryCodes.map((c) => hashRecoveryCode(c)));
    await this.pendingTotp.put(userId, hashToken(secret), recoveryHashes);
    return { secret, uri: totpUri(secret, user.email), recoveryCodes };
  }

  async confirmTotpEnrolment(userId: string, actor: FactorActor, secret: string, code: string): Promise<void> {
    const matched = matchTotpStep(secret, code);
    if (matched === null) throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
    if (!this.totpSecretKey) {
      throw new AuthError(
        'IDENTITY_TOTP_SECRET_KEY is not set to a 32-byte key (base64 or hex) — cannot enrol TOTP',
        'auth.totp_key_missing',
      );
    }
    const sealed = encryptTotpSecret(this.totpSecretKey, secret);
    const revokedIds = await transaction(
      this.sql,
      async (tx) => {
        await assertMayAddFactor(tx, userId, actor, true);
        const pending = await this.pendingTotp.takeIfSecretHash(userId, hashToken(secret), tx);
        if (!pending) {
          throw new AuthError('TOTP enrolment session expired or secret mismatch — start enrolment again', 'auth.mfa_invalid');
        }
        const turnedOn =
          await tx`UPDATE users SET totp_secret = ${sealed}, totp_enrolled_at = now(), totp_last_step = ${matched.toString()}, recovery_code_hashes = ${tx.json(pending.recoveryHashes as never)}, updated_at = now() WHERE id = ${userId} AND totp_secret IS NULL RETURNING id`;
        if (turnedOn.length === 0) {
          throw new AuthError('Two-factor is already enrolled', 'auth.mfa_already_enrolled');
        }
        const { ended } = await recordFactorChange(tx, {
          userId,
          change: 'totp_added',
          signIns: endOtherSignIns(actor),
          now: this.passwordResetNow(),
        });
        return ended;
      },
      { isolation: 'read committed' },
    );
    for (const id of revokedIds) await syncNavigatorSessionClosed(this.sql, id);
    await this.rank.awardXp({
      userId,
      sourceModule: 'identity',
      action: 'identity.totp.enrolled',
      xpDelta: 100,
      idempotencyKey: `identity.totp.enrolled:${userId}`,
    });
  }

  async startWebauthnRegistration(userId: string, actor: FactorActor): Promise<RegistrationOptionsJSON> {
    const rows = WebauthnEnrolUserRow.array().parse(
      await this.sql`SELECT email, handle, totp_secret, webauthn_creds FROM users WHERE id = ${userId}`,
    );
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    await assertFactorAddOpen(this.sql, userId);
    checkMayAddFactor(user, actor);
    const existing = asCredentialList(user.webauthn_creds);
    const challenge = generateChallenge();
    await this.challenges.put('registration', challenge, userId);
    return createRegistrationOptions(this.webauthn, { id: userId, name: user.email, displayName: user.handle }, existing, challenge);
  }

  async confirmWebauthnRegistration(
    userId: string,
    actor: FactorActor,
    response: RegistrationResponseJSON,
  ): Promise<{ credentialId: string }> {
    const rows = WebauthnCredsRow.array().parse(await this.sql`SELECT webauthn_creds FROM users WHERE id = ${userId}`);
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    const clientChallenge = readClientChallenge(response.response.clientDataJSON);
    if (!clientChallenge) throw new AuthError('Invalid WebAuthn response', 'auth.webauthn_invalid');
    const held = await this.challenges.take(clientChallenge, 'registration');
    if (!held || held.userId !== userId) {
      throw new AuthError('WebAuthn challenge expired or already used', 'auth.webauthn_invalid');
    }
    let stored: StoredWebAuthnCredential;
    try {
      stored = verifyRegistrationResponse(this.webauthn, held.challenge, response);
    } catch (err) {
      throw mapWebAuthnError(err);
    }
    const { existingCount, revokedIds } = await transaction(this.sql, async (tx) => {
      await assertMayAddFactor(tx, userId, actor, true);
      const locked = FactorGateRow.array().parse(await tx`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
      if (!locked[0]) throw new AuthError('User not found', 'auth.not_found');
      const existing = asCredentialList(locked[0].webauthn_creds);
      if (existing.some((c) => c.credentialId === stored.credentialId)) {
        throw new AuthError('That authenticator is already registered', 'auth.webauthn_invalid');
      }
      if (this.passkeyLimit !== undefined && existing.length >= this.passkeyLimit) {
        throw new AuthError('Passkey limit reached', 'identity.passkey_limit');
      }
      const isFirstFactor = !accountHasSecondFactor(locked[0]);
      const next = [...existing, stored];
      await tx`UPDATE users SET webauthn_creds = ${tx.json(next as never)}, updated_at = now() WHERE id = ${userId}`;
      const { ended: revokedIds } = await recordFactorChange(tx, {
        userId,
        change: 'passkey_added',
        signIns: isFirstFactor ? endOtherSignIns(actor) : { endNone: 'another_factor_already_guards' },
        now: this.passwordResetNow(),
      });
      return { existingCount: existing.length, revokedIds };
    });
    for (const id of revokedIds) await syncNavigatorSessionClosed(this.sql, id);
    if (existingCount === 0) {
      await this.rank.awardXp({
        userId,
        sourceModule: 'identity',
        action: 'identity.webauthn.enrolled',
        xpDelta: 100,
        idempotencyKey: `identity.webauthn.enrolled:${userId}`,
      });
    }
    return { credentialId: stored.credentialId };
  }

  async startWebauthnAuthentication(identifier: string): Promise<AuthenticationOptionsJSON> {
    if (!this.tokens.secret) throw new AuthError('The sign-in secret is not set', 'auth.webauthn_unconfigured');
    const rows = PasskeyUserRow.array().parse(
      await this.sql`SELECT id, status, webauthn_creds FROM users WHERE handle = ${identifier} OR email = ${identifier}`,
    );
    const user = rows.length === 1 ? rows[0] : undefined;
    const challenge = generateChallenge();
    const creds = user ? credentialsFor(asCredentialList(user.webauthn_creds), 'signin') : [];
    const real = user !== undefined && creds.length > 0;
    await this.challenges.put('authentication', challenge, real ? user.id : null);
    const listed = real
      ? creds.map((c) => ({ credentialId: c.credentialId }) as StoredWebAuthnCredential)
      : decoyCredentialIds(this.tokens.secret, identifier).map((credentialId) => ({ credentialId }) as StoredWebAuthnCredential);
    return createAuthenticationOptions(this.webauthn, listed, challenge);
  }

  async confirmWebauthnAuthentication(
    identifier: string,
    response: AuthenticationResponseJSON,
    options: { device?: string; ip?: string; deviceKey?: string | null } = {},
  ): Promise<SessionTokens> {
    const user = await this.passPasskey(identifier, response);
    if (await completeDueMfaReset(this.mfaResetDeps(), user.id)) await syncNavigatorSessionsClosedForUser(this.sql, user.id);
    const device = await this.gateDevice(user.id, true, options.deviceKey);
    const session = await this.issueSession(user.id, {
      device: options.device,
      ip: options.ip,
      mfa: true,
      trustedDeviceId: device.trustedDeviceId,
      signedInWith: 'passkey',
    });
    return device.deviceKey ? { ...session, deviceKey: device.deviceKey } : session;
  }

  private async passPasskey(identifier: string, response: AuthenticationResponseJSON): Promise<{ id: string }> {
    const user = await this.verifyPasskey(identifier, response);
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen', accountStateOf(user.status));
    return user;
  }

  private async verifyPasskey(identifier: string, response: AuthenticationResponseJSON): Promise<z.infer<typeof PasskeyUserRow>> {
    const rows = PasskeyUserRow.array().parse(
      await this.sql`SELECT id, status, webauthn_creds FROM users WHERE handle = ${identifier} OR email = ${identifier}`,
    );
    const user = rows.length === 1 ? rows[0] : undefined;
    const refuse = (): never => {
      throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
    };
    if (!user || asCredentialList(user.webauthn_creds).length === 0) return refuse();
    const clientChallenge = readClientChallenge(response.response.clientDataJSON);
    if (!clientChallenge) return refuse();
    const held = await this.challenges.take(clientChallenge, 'authentication');
    if (!held || held.userId !== user.id) return refuse();
    await this.verifyAssertionAndAdvanceCounter(user.id, held.challenge, response, refuse, 'signin');
    return user;
  }

  private async verifyAssertionAndAdvanceCounter(
    userId: string,
    challenge: string,
    response: AuthenticationResponseJSON,
    refuse: () => never,
    purpose?: PasskeyPurpose,
  ): Promise<void> {
    await transaction(this.sql, async (tx) => {
      const rows = WebauthnCredsRow.array().parse(await tx`SELECT webauthn_creds FROM users WHERE id = ${userId} FOR UPDATE`);
      if (!rows[0]) return refuse();
      const creds = asCredentialList(rows[0].webauthn_creds);
      const responseId = normalizeCredId(response.id);
      const allowed = purpose ? credentialsFor(creds, purpose) : creds;
      const credential = allowed.find((c) => c.credentialId === responseId);
      if (!credential) return refuse();
      let newCounter: number;
      try {
        ({ newCounter } = await verifyAuthenticationResponse(this.webauthn, challenge, credential, response));
      } catch (err) {
        if (err instanceof WebAuthnError) return refuse();
        throw err;
      }
      const lastVerifiedAt = new Date().toISOString();
      const next = creds.map((c) => (c.credentialId === credential.credentialId ? { ...c, counter: newCounter, lastVerifiedAt } : c));
      await tx`UPDATE users SET webauthn_creds = ${tx.json(next as never)} WHERE id = ${userId}`;
    });
  }

  async listWebauthnCredentials(
    userId: string,
    limit: number,
  ): Promise<Array<{ credentialId: string; createdAt: string; transports?: string[] }>> {
    const published = publishedWebauthnListLimit(limit);
    const rows = WebauthnCredsRow.array().parse(await this.sql`SELECT webauthn_creds FROM users WHERE id = ${userId}`);
    if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
    return asCredentialList(rows[0].webauthn_creds)
      .map((c) => ({
        credentialId: c.credentialId,
        createdAt: c.createdAt,
        ...(c.transports ? { transports: c.transports } : {}),
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .slice(0, published);
  }

  async removeWebauthnCredential(userId: string, actor: FactorActor, credentialId: string): Promise<boolean> {
    assertMayRemoveFactor(actor);
    const target = normalizeCredId(credentialId);
    return transaction(this.sql, async (tx) => {
      const rows = WebauthnCredsRow.array().parse(await tx`SELECT webauthn_creds FROM users WHERE id = ${userId} FOR UPDATE`);
      if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
      await assertNotSecurityLocked(tx, userId);
      const creds = asCredentialList(rows[0].webauthn_creds);
      const next = creds.filter((c) => c.credentialId !== target);
      if (next.length === creds.length) return false;
      assertLeavesAWayIn(await lockedSigninMethods(tx, userId));
      await tx`UPDATE users SET webauthn_creds = ${tx.json(next as never)}, updated_at = now() WHERE id = ${userId}`;
      await recordFactorChange(tx, {
        userId,
        change: 'passkey_removed',
        signIns: { endNone: 'owner_proved_the_factor' },
        now: this.passwordResetNow(),
      });
      return true;
    });
  }

  async startWebauthnStepUp(userId: string) {
    const rows = PasskeyUserRow.array().parse(await this.sql`SELECT id, status, webauthn_creds FROM users WHERE id = ${userId}`);
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    const creds = asCredentialList(user.webauthn_creds);
    if (creds.length === 0) {
      throw new AuthError('No security key enrolled', 'auth.webauthn_not_enrolled');
    }
    const challenge = generateChallenge();
    await this.challenges.put('step-up', challenge, userId);
    return createAuthenticationOptions(this.webauthn, credentialsFor(creds, 'money_out'), challenge);
  }

  async createApiKey(input: {
    userId: string;
    name: string;
    scopes: string[];
    grantorScopes: readonly string[];
    grantorKid?: string | null;
    domainWhitelist?: string[];
    expiresAt?: Date;
    mode?: 'live' | 'sandbox';
    payStepUp?: boolean;
    replacesKeyId?: string;
    executor?: Queryable;
  }): Promise<{ id: string; key: string; prefix: string; mode: 'live' | 'sandbox'; scopes: string[] }> {
    assertDelegateCannotGrant(input.grantorKid);
    assertDelegatableScopes(input.scopes, input.grantorScopes, { payStepUp: input.payStepUp === true });
    const mode = input.mode === 'sandbox' ? 'sandbox' : 'live';
    if (mode === 'sandbox' && input.scopes.some((scope) => !scope.startsWith('pay:'))) {
      throw new AuthError('A sandbox key can only hold pay scopes', 'auth.sandbox_scope_not_pay');
    }
    const { key, hash, prefix } = generateApiKey(mode);
    const insert = async (tx: Queryable) => {
      const [user] = StatusRow.array().parse(await tx`SELECT status FROM users WHERE id = ${input.userId} FOR UPDATE`);
      if (!user || user.status !== 'active') throw new AuthError('Account is unavailable', 'auth.account_frozen');
      const own = IdRow.array().parse(await tx`SELECT id FROM account_self_freezes WHERE user_id = ${input.userId} AND state = 'frozen'`);
      if (own[0]) throw new AuthError('You froze this account', 'identity.account_frozen_self');
      if (this.apiKeyCapByTier !== undefined && input.replacesKeyId === undefined) {
        const source = { capByTier: this.apiKeyCapByTier(), kycTier: (userId: string, sql?: Queryable) => this.kycTier(userId, sql) };
        const refusal = await apiKeyCapRefusal(source, input.userId, tx);
        if (refusal !== null) throw new AuthError(API_KEY_CAP_WORDS[refusal], refusal);
      }
      return IdRow.array().parse(
        await tx`INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes, domain_whitelist, expires_at, mode) VALUES (${input.userId}, ${input.name}, ${hash}, ${prefix}, ${input.scopes}, ${input.domainWhitelist ?? []}, ${input.expiresAt ?? null}, ${mode}) RETURNING id`,
      );
    };
    const rows = input.executor ? await insert(input.executor) : await transaction(this.sql, insert, { isolation: 'read committed' });
    return { id: rows[0]!.id, key, prefix, mode, scopes: [...input.scopes] };
  }

  async verifyApiKey(key: string): Promise<{
    userId: string;
    scopes: string[];
    keyId: string;
    mode: 'live' | 'sandbox';
    domainWhitelist: string[];
    accountId: string | null;
  } | null> {
    const rows = ApiKeyAuthRow.array().parse(
      await this
        .sql`SELECT id, user_id, scopes, expires_at, mode, domain_whitelist, account_id FROM api_keys WHERE key_hash = ${hashToken(key)} AND revoked = false`,
    );
    const row = rows[0];
    if (!row) return null;
    if (row.expires_at && row.expires_at.getTime() < Date.now()) return null;
    await this.sql`UPDATE api_keys SET last_used_at = now() WHERE id = ${row.id}`;
    const mode: 'live' | 'sandbox' = row.mode === 'sandbox' ? 'sandbox' : 'live';
    return {
      userId: row.user_id,
      scopes: row.scopes,
      keyId: row.id,
      mode,
      domainWhitelist: row.domain_whitelist ?? [],
      accountId: row.account_id ?? null,
    };
  }

  private async deadApiKeyRefusal(key: string): Promise<AuthError> {
    const rows = DeadApiKeyRow.array().parse(
      await this.sql`
      SELECT k.revoked, k.expires_at, u.status
      FROM api_keys k LEFT JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = ${hashToken(key)}
    `,
    );
    const row = rows[0];
    if (!row) return new AuthError('Invalid credentials', 'auth.invalid_credentials');
    if (row.status !== null && row.status !== 'active') return new AuthError(`Account is ${row.status}`, 'auth.account_frozen');
    if (row.revoked) return new AuthError('API key is revoked', 'auth.api_key_revoked');
    if (row.expires_at && row.expires_at.getTime() < Date.now()) return new AuthError('API key has expired', 'auth.api_key_expired');
    return new AuthError('Invalid credentials', 'auth.invalid_credentials');
  }

  async exchangeApiKey(
    key: string,
    requestOrigin?: string | null,
  ): Promise<{
    accessToken: string;
    expiresAt: Date;
    userId: string;
    keyId: string;
    scopes: string[];
    mode: 'live' | 'sandbox';
    requireSignature?: boolean;
    requireNonEmptyIpAllowlist?: boolean;
    ipAllowlist?: string[];
    rateLimit?: KeyRateLimit | null;
    apiVersionDefault: ApiVersion | null;
  }> {
    const verified = await this.verifyApiKey(key);
    if (!verified) throw await this.deadApiKeyRefusal(key);
    if (!apiKeyOriginAllowed(verified.domainWhitelist, requestOrigin)) {
      throw new AuthError('API key is not allowed from this origin', 'auth.domain_not_allowed');
    }
    const users = StatusRow.array().parse(await this.sql`SELECT status FROM users WHERE id = ${verified.userId}`);
    const user = users[0];
    if (!user) throw new AuthError('Account not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    if (verified.accountId) {
      const bound = SubAccountOwnershipRow.array().parse(
        await this.sql`SELECT id, parent_user_id, revoked FROM sub_accounts WHERE id = ${verified.accountId}`,
      );
      if (!bound[0] || bound[0].revoked || bound[0].parent_user_id !== verified.userId) {
        throw new AuthError('API key is revoked', 'auth.api_key_revoked');
      }
    }
    const { tier, tradingCleared } = await this.sessionTier(verified.userId);
    const { token: accessToken, expiresAt } = await issueAccessToken(
      {
        userId: verified.userId,
        sessionId: verified.keyId,
        scopes: verified.scopes,
        tier,
        tradingCleared,
        mfa: false,
        apiKeyId: verified.keyId,
        keyEnv: verified.mode,
        ...(verified.accountId ? { subAccountId: verified.accountId } : {}),
      },
      this.tokens,
    );
    const apiVersionDefault = await new ApiVersionDefaults(this.sql).versionOf(verified.userId);
    return {
      accessToken,
      expiresAt,
      userId: verified.userId,
      keyId: verified.keyId,
      scopes: verified.scopes,
      mode: verified.mode,
      apiVersionDefault,
    };
  }

  async revokeApiKey(userId: string, keyId: string, cause: ApiKeyRevokedBy = 'owner', executor?: Queryable): Promise<boolean> {
    const result = await (executor ??
      this
        .sql)`UPDATE api_keys SET revoked = true, revoked_at = now(), revoked_cause = ${cause} WHERE id = ${keyId} AND user_id = ${userId} AND revoked = false`;
    return result.count > 0;
  }

  async getApiKeyOwnership(keyId: string): Promise<{ id: string; userId: string; revoked: boolean } | null> {
    const rows = OwnershipRow.array().parse(await this.sql`SELECT id, user_id, revoked FROM api_keys WHERE id = ${keyId} LIMIT 1`);
    const row = rows[0];
    if (!row) return null;
    return { id: row.id, userId: row.user_id, revoked: row.revoked };
  }

  async assertApiKeyLive(keyId: string): Promise<{ id: string; userId: string }> {
    const id = typeof keyId === 'string' ? keyId.trim() : '';
    if (!id || !UUID_RE.test(id)) {
      throw new AuthError('API key not found', 'auth.api_key_denied');
    }
    const rows = LiveApiKeyRow.array().parse(
      await this.sql`
        SELECT k.id, k.user_id, k.revoked, k.expires_at, k.account_id,
               u.status AS user_status,
               s.id AS sub_account_id, s.parent_user_id AS sub_account_owner, s.revoked AS sub_account_revoked
          FROM api_keys k
          JOIN users u ON u.id = k.user_id
          LEFT JOIN sub_accounts s ON s.id = k.account_id
         WHERE k.id = ${id}
         LIMIT 1
      `,
    );
    const row = rows[0];
    if (!row) {
      throw new AuthError('API key not found', 'auth.api_key_denied');
    }
    const expired = row.expires_at !== null && row.expires_at.getTime() <= Date.now();
    const boundSubInvalid =
      row.account_id !== null && (!row.sub_account_id || row.sub_account_owner !== row.user_id || row.sub_account_revoked === true);
    if (row.revoked || expired || row.user_status !== 'active' || boundSubInvalid) {
      throw new AuthError('API key is revoked', 'auth.api_key_revoked');
    }
    return { id: row.id, userId: row.user_id };
  }

  async listApiKeys(userId: string, limit: number) {
    const published = publishedApiKeysListLimit(limit);
    return ApiKeyListRow.array().parse(
      await this
        .sql`SELECT id, name, key_prefix, scopes, last_used_at, revoked, mode, require_signature, require_non_empty_ip_allowlist, ip_allowlist FROM api_keys WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${published}`,
    );
  }

  async claimConfirmedEmailInvites(userId: string): Promise<void> {
    const claimer = this.merchantEmailInviteClaimer;
    if (!claimer) return;
    try {
      const rows = EmailVerifiedRow.array().parse(
        await this.sql`
        SELECT email::text AS email, email_verified_at FROM users WHERE id = ${userId} LIMIT 1
      `,
      );
      const row = rows[0];
      if (!row?.email || !isEmailConfirmed(row)) return;
      await claimer.claim({ userId, email: row.email });
    } catch (err) {
      this.log.warn({ userId, reason: err instanceof Error ? err.name : 'error' }, 'merchant email invite claim failed');
    }
  }

  async sessionTier(
    userId: string,
    sql: Queryable = this.sql,
  ): Promise<{ tier: 'none' | 'basic' | 'full' | 'institutional'; tradingCleared: boolean }> {
    const rows = SessionTierRow.array().parse(
      await sql`
      SELECT tier, reviewed_by FROM kyc_records
      WHERE user_id = ${userId} AND status = 'approved' AND (expires_at IS NULL OR expires_at > now())`,
    );
    const order = { none: 0, basic: 1, full: 2, institutional: 3 } as const;
    let tier: 'none' | 'basic' | 'full' | 'institutional' = 'none';
    let tradingCleared = false;
    for (const row of rows) {
      if (row.reviewed_by === TRADING_CHECKS_REVIEWER) tradingCleared = true;
      else if (order[row.tier] > order[tier]) tier = row.tier;
    }
    return { tier, tradingCleared };
  }

  async kycTier(userId: string, sql: Queryable = this.sql): Promise<'none' | 'basic' | 'full' | 'institutional'> {
    return (await this.sessionTier(userId, sql)).tier;
  }

  async accountState(userId: string): Promise<AccountState | null> {
    const rows = AccountStateRow.array().parse(
      await this.sql`SELECT id, status, archived_at IS NOT NULL AS archived FROM users WHERE id = ${userId} LIMIT 1`,
    );
    const user = rows[0];
    if (!user) return null;
    const { tier, tradingCleared } = await this.sessionTier(user.id);
    return { userId: user.id, status: user.status, kycTier: tier, tradingCleared, archived: user.archived };
  }

  async campaignParticipant(userId: string): Promise<CampaignParticipant | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return null;
    const rows = CampaignParticipantRow.array().parse(
      await this.sql`
      SELECT u.id, u.status, p.account_type, p.region
      FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.id = ${userId} LIMIT 1
    `,
    );
    const row = rows[0];
    if (!row) return null;
    const region = row.region?.trim().toUpperCase() ?? '';
    return {
      userId: row.id,
      accountType: row.account_type === 'business' ? 'business' : 'individual',
      region: /^[A-Z]{2}$/.test(region) ? region : null,
      status: row.status,
      kycTier: await this.kycTier(row.id),
    };
  }

  async emailProof(userId: string): Promise<EmailProof | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return null;
    const rows = EmailProofRow.array().parse(
      await this.sql`
      SELECT id, email_verified_at FROM users WHERE id = ${userId} LIMIT 1
    `,
    );
    const row = rows[0];
    if (!row) return null;
    return { userId: row.id, emailProof: isEmailConfirmed(row) ? 'accepted' : 'missing' };
  }

  async handleOf(userId: string): Promise<string | null> {
    const view = await this.selfView(userId);
    return view?.handle ?? null;
  }

  async selfView(userId: string): Promise<{ handle: string; emailVerified: boolean; createdAt: Date } | null> {
    const rows = SelfViewRow.array().parse(
      await this.sql`
      SELECT handle, email_verified_at, created_at FROM users WHERE id = ${userId} LIMIT 1
    `,
    );
    const row = rows[0];
    if (!row) return null;
    return { handle: row.handle, emailVerified: isEmailConfirmed(row), createdAt: row.created_at };
  }

  async selfEmail(userId: string): Promise<{ email: string; emailVerified: boolean } | null> {
    const rows = EmailVerifiedRow.array().parse(
      await this.sql`
      SELECT email, email_verified_at FROM users WHERE id = ${userId} LIMIT 1
    `,
    );
    const row = rows[0];
    if (!row?.email) return null;
    return { email: row.email, emailVerified: isEmailConfirmed(row) };
  }

  async findActiveByHandle(handle: string): Promise<{ userId: string; handle: string; discoverable: boolean } | null> {
    const rows = HandleLookupRow.array().parse(
      await this.sql`
      SELECT id, handle, handle_discoverable FROM users WHERE handle = ${handle} AND status = 'active' LIMIT 1`,
    );
    const row = rows[0];
    return row ? { userId: row.id, handle: row.handle, discoverable: row.handle_discoverable } : null;
  }

  async payeeCardOf(userId: string): Promise<{ name: string | null; memberSince: string; discoverable: boolean } | null> {
    const rows = PayeeCardRow.array().parse(
      await this.sql`
      SELECT p.display_name, to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS member_since, u.handle_discoverable
        FROM users u LEFT JOIN profiles p ON p.user_id = u.id
       WHERE u.id = ${userId} AND u.status = 'active' LIMIT 1`,
    );
    const row = rows[0];
    return row ? { name: row.display_name, memberSince: row.member_since, discoverable: row.handle_discoverable } : null;
  }

  async searchPayee(query: { email: string } | { phone: string }): Promise<{ userId: string; handle: string } | null> {
    const rows =
      'email' in query
        ? IdHandleRow.array().parse(
            await this.sql`
            SELECT id, handle FROM users
             WHERE email = ${query.email}
               AND status = 'active'
               AND payee_email_consent = true
               AND email_verified_at IS NOT NULL
            UNION ALL
            SELECT u.id, u.handle FROM receive_contacts c JOIN users u ON u.id = c.user_id
             WHERE c.channel = 'email' AND c.target = ${query.email}
               AND c.verified_at IS NOT NULL
               AND u.status = 'active'
             LIMIT 3`,
          )
        : IdHandleRow.array().parse(
            await this.sql`
            SELECT id, handle FROM users
             WHERE phone = ${query.phone}
               AND status = 'active'
               AND payee_phone_consent = true
               AND phone_verified_at IS NOT NULL
            UNION ALL
            SELECT u.id, u.handle FROM receive_contacts c JOIN users u ON u.id = c.user_id
             WHERE c.channel = 'phone' AND c.target = ${query.phone}
               AND c.verified_at IS NOT NULL
               AND u.status = 'active'
             LIMIT 3`,
          );
    const ids = new Set(rows.map((row) => row.id));
    if (ids.size !== 1) return null;
    const row = rows[0]!;
    return { userId: row.id, handle: row.handle };
  }

  async setPayeeSearchConsent(
    userId: string,
    input: { emailConsent?: boolean; phoneConsent?: boolean; phone?: string | null },
  ): Promise<{ emailConsent: boolean; phoneConsent: boolean; phoneOnFile: boolean }> {
    return transaction(this.sql, async (tx) => {
      const rows = PayeeConsentRow.array().parse(
        await tx`
        SELECT phone, payee_email_consent, payee_phone_consent, status, email_verified_at, phone_verified_at
          FROM users WHERE id = ${userId} FOR UPDATE
      `,
      );
      const row = rows[0];
      if (!row || row.status !== 'active') throw new AuthError('Account is unavailable', 'auth.account_frozen');
      let phone = row.phone;
      let emailConsent = row.payee_email_consent;
      let phoneConsent = row.payee_phone_consent;
      let phoneVerifiedAt = row.phone_verified_at;
      let phoneEvent: 'phone_set' | 'phone_cleared' | null = null;
      if (input.phone === null) {
        if (phone !== null) phoneEvent = 'phone_cleared';
        phone = null;
        phoneConsent = false;
        phoneVerifiedAt = null;
      } else if (typeof input.phone === 'string') {
        phone = input.phone;
        phoneEvent = 'phone_set';
        phoneConsent = false;
        phoneVerifiedAt = null;
      }
      if (input.emailConsent !== undefined) emailConsent = input.emailConsent;
      if (input.phoneConsent !== undefined) phoneConsent = input.phoneConsent;
      if (emailConsent && row.email_verified_at == null) {
        throw new AuthError('Confirm your email before people can find you by it', 'auth.payee_email_unconfirmed');
      }
      if (phoneConsent && phoneVerifiedAt == null) {
        throw new AuthError('Verify your phone before people can find you by it', 'auth.payee_phone_unverified');
      }
      if (phoneConsent && phone === null) {
        throw new AuthError('Add a phone number before people can find you by it', 'auth.payee_phone_unset');
      }
      await tx`
        UPDATE users
           SET phone = ${phone},
               phone_verified_at = ${phoneVerifiedAt},
               payee_email_consent = ${emailConsent},
               payee_phone_consent = ${phoneConsent},
               updated_at = now()
         WHERE id = ${userId}
      `;
      await tx`
        INSERT INTO payee_search_audit (user_id, event, email_consent, phone_consent)
        VALUES (${userId}, 'consent', ${emailConsent}, ${phoneConsent})
      `;
      if (phoneEvent) {
        await tx`
          INSERT INTO payee_search_audit (user_id, event, email_consent, phone_consent)
          VALUES (${userId}, ${phoneEvent}, ${emailConsent}, ${phoneConsent})
        `;
      }
      return { emailConsent, phoneConsent, phoneOnFile: phone !== null };
    });
  }

  async submitKyc(input: { userId: string; tier: SubmittableKycTier; jurisdiction: string; providerRef?: string }): Promise<KycRecordView> {
    return transaction(this.sql, async (tx) => {
      const users = IdRow.array().parse(await tx`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
      if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
      const existing = KycRow.array().parse(
        await tx`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at FROM kyc_records WHERE user_id = ${input.userId} AND ((status = 'approved' AND (expires_at IS NULL OR expires_at > now())) OR (status = 'pending' AND tier = ${input.tier})) ORDER BY created_at DESC`,
      );
      const levels = existing.filter((r) => r.status !== 'approved' || r.reviewed_by !== TRADING_CHECKS_REVIEWER);
      const approved = levels.find((r) => r.status === 'approved' && TIER_ORDER[r.tier] >= TIER_ORDER[input.tier]);
      if (approved) return toKycRecord(approved);
      const pending = levels.find((r) => r.status === 'pending');
      if (pending) return toKycRecord(pending);
      await assertRequestable(tx, this.kycCapabilities, input.userId, input.tier);
      await assertAttemptsLeft(tx, this.kycAttemptLimit, input.userId);
      const inserted = KycRow.array().parse(
        await tx`INSERT INTO kyc_records (user_id, tier, jurisdiction, provider_ref, status) VALUES (${input.userId}, ${input.tier}, ${input.jurisdiction}, ${input.providerRef ?? null}, 'pending') RETURNING id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at`,
      );
      const record = toKycRecord(inserted[0]!);
      const caseId = await openKycCase(tx, record);
      const heldTier = levels
        .filter((r) => r.status === 'approved')
        .reduce<KycTier>((best, r) => (TIER_ORDER[r.tier] > TIER_ORDER[best] ? r.tier : best), 'none');
      const tradingCleared = existing.some((r) => r.status === 'approved' && r.reviewed_by === TRADING_CHECKS_REVIEWER);
      const alsoHeld = tradingCleared ? TRADING_CAPABILITIES : [];
      await markRequested(tx, this.kycCapabilities, {
        userId: record.userId,
        tier: record.tier,
        heldTier,
        caseId,
        at: record.createdAt,
        alsoHeld,
      });
      return record;
    });
  }

  async listKycRecords(userId: string, limit: number): Promise<KycRecordView[]> {
    const published = publishedKycRecordsListLimit(limit);
    const rows = KycRow.array().parse(
      await this
        .sql`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at FROM kyc_records WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${published}`,
    );
    return rows.map(toKycRecord);
  }

  async listKycCases(userId: string, limit: number, reasons: KycRejectReasons): Promise<KycCase[]> {
    const published = publishedKycRecordsListLimit(limit);
    const users = IdRow.array().parse(await this.sql`SELECT id FROM users WHERE id = ${userId}`);
    if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
    return listKycCases(this.sql, userId, published, reasons);
  }

  async listKycCasesForStaff(userId: string, limit: number, reasons: KycRejectReasons): Promise<KycStaffCase[]> {
    const published = publishedKycRecordsListLimit(limit);
    const users = IdRow.array().parse(await this.sql`SELECT id FROM users WHERE id = ${userId}`);
    if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
    return listKycCasesForStaff(this.sql, { userId, limit: published, reasons });
  }

  async kycAttempts(userId: string): Promise<KycAttempts> {
    const { now: _now, ...standing } = await readKycAttempts(this.sql, this.kycAttemptLimit, userId);
    return standing;
  }

  async listKycCapabilities(userId: string, reasons: KycRejectReasons): Promise<KycCapabilitiesOutput> {
    const users = IdRow.array().parse(await this.sql`SELECT id FROM users WHERE id = ${userId}`);
    if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
    const { tier, tradingCleared } = await this.sessionTier(userId);
    return listCapabilities(this.sql, this.kycCapabilities, userId, tier, reasons, tradingCleared ? TRADING_CAPABILITIES : []);
  }

  async assertKycCapabilityDeactivatable(userId: string, capability: KycCapability, reasonCode: string): Promise<void> {
    await assertDeactivatable(this.sql, userId, capability, reasonCode);
  }

  async deactivateKycCapability(input: {
    userId: string;
    capability: KycCapability;
    reasonCode: string;
    reviewerId: string;
    approvalParties: readonly string[];
    reasons: KycRejectReasons;
  }): Promise<KycCapabilitiesOutput> {
    await transaction(this.sql, async (tx) => {
      const users = IdRow.array().parse(await tx`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
      if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
      assertNotOwnKyc(input.userId, [input.reviewerId, ...input.approvalParties]);
      await deactivateCapability(tx, { ...input, by: input.reviewerId, at: new Date() });
    });
    return this.listKycCapabilities(input.userId, input.reasons);
  }

  async assertKycApprovable(recordId: string): Promise<void> {
    const [row] = KycApprovableRow.array().parse(
      await this.sql`
        SELECT r.status,
               EXISTS(SELECT 1 FROM trading_checks tc WHERE tc.user_id = r.user_id AND tc.outcome = 'held') AS held
        FROM kyc_records r
        WHERE r.id = ${recordId}`,
    );
    if (row?.status === 'pending' && row.held) {
      throw new AuthError(
        'This account is held on a sanctions match; resolve the screening hold before approving any verification',
        'kyc.screening_held',
      );
    }
  }

  async assertKycRejectable(recordId: string, decision: KycRejectDecision): Promise<void> {
    await assertRejectable(this.sql, recordId, decision);
  }

  async listPendingKyc(limit: number): Promise<KycPendingRecordView[]> {
    const published = publishedKycPendingLimit(limit);
    const rows = KycPendingRow.array().parse(
      await this
        .sql`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at, EXISTS(SELECT 1 FROM trading_checks tc WHERE tc.user_id = kyc_records.user_id AND tc.outcome = 'held') AS screening_held FROM kyc_records WHERE status = 'pending' ORDER BY created_at ASC LIMIT ${published}`,
    );
    return rows.map((row) => ({ ...toKycRecord(row), screeningHeld: row.screening_held }));
  }

  async getKycRecord(recordId: string): Promise<KycRecordView | null> {
    const rows = KycRow.array().parse(
      await this
        .sql`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at FROM kyc_records WHERE id = ${recordId}`,
    );
    return rows[0] ? toKycRecord(rows[0]) : null;
  }

  async approveKycRecord(input: {
    recordId: string;
    reviewerId: string;
    expiresAt?: Date | null;
    service?: string | null;
    kid?: string | null;
    confirmActorId?: string | null;
    approvalId?: string | null;
    operationId?: string | null;
    approvalParties: readonly string[];
  }): Promise<KycRecordView> {
    assertOperatorKycReview({ service: input.service, kid: input.kid });
    const reviewerId = requireKycReviewer(input.reviewerId);
    const outcome = await transaction(this.sql, async (tx) => {
      await tx`SELECT id FROM users WHERE id = (SELECT user_id FROM kyc_records WHERE id = ${input.recordId}) FOR UPDATE`;
      const rows = KycRow.array().parse(
        await tx`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at FROM kyc_records WHERE id = ${input.recordId} FOR UPDATE`,
      );
      const row = rows[0];
      if (!row) throw new AuthError('KYC record not found', 'auth.not_found');
      assertNotOwnKyc(row.user_id, [reviewerId, input.confirmActorId, ...input.approvalParties]);
      if (row.status === 'approved') return { record: toKycRecord(row), granted: false };
      if (row.status !== 'pending') {
        throw new AuthError(`KYC record is ${row.status}; only a pending record can be approved`, 'auth.kyc_not_pending');
      }
      const [held] = TradingCheckRecordRow.array().parse(
        await tx`SELECT record_id FROM trading_checks WHERE user_id = ${row.user_id} AND outcome = 'held' FOR UPDATE`,
      );
      if (held) {
        throw new AuthError(
          'This account is held on a sanctions match; resolve the screening hold before approving any verification',
          'kyc.screening_held',
        );
      }
      const updated = KycRow.array().parse(
        await tx`UPDATE kyc_records SET status = 'approved', reviewed_at = now(), reviewed_by = ${reviewerId}, expires_at = ${input.expiresAt ?? null} WHERE id = ${row.id} RETURNING id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at`,
      );
      const record = toKycRecord(updated[0]!);
      const at = record.reviewedAt ?? new Date();
      const caseId = await approveKycCase(tx, toKycRecord(row), { by: reviewerId, at });
      await grantOnApproval(tx, this.kycCapabilities, { userId: record.userId, tier: record.tier, caseId, by: reviewerId, at });
      return { record, granted: true };
    });
    if (outcome.granted) await this.announceKycApproval(outcome.record);
    return outcome.record;
  }

  async rejectKycRecord(input: {
    recordId: string;
    reviewerId: string;
    reasonCode: string;
    customerNote?: string | null;
    noteVisible?: boolean;
    service?: string | null;
    kid?: string | null;
    confirmActorId?: string | null;
    approvalId?: string | null;
    operationId?: string | null;
    approvalParties: readonly string[];
  }): Promise<KycRecordView> {
    assertOperatorKycReview({ service: input.service, kid: input.kid });
    const reviewerId = requireKycReviewer(input.reviewerId);
    return transaction(this.sql, async (tx) => {
      const rows = KycRow.array().parse(
        await tx`SELECT id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at FROM kyc_records WHERE id = ${input.recordId} FOR UPDATE`,
      );
      const row = rows[0];
      if (!row) throw new AuthError('KYC record not found', 'auth.not_found');
      assertNotOwnKyc(row.user_id, [reviewerId, input.confirmActorId, ...input.approvalParties]);
      const decision = {
        by: reviewerId,
        reasonCode: input.reasonCode,
        customerNote: input.customerNote?.trim() || null,
        noteVisible: input.noteVisible ?? false,
      };
      if (row.status === 'rejected') {
        const record = toKycRecord(row);
        await rejectKycCase(tx, record, { ...decision, at: record.reviewedAt ?? record.createdAt });
        return record;
      }
      if (row.status !== 'pending') {
        throw new AuthError(`KYC record is ${row.status}; only a pending record can be rejected`, 'auth.kyc_not_pending');
      }
      const updated = KycRow.array().parse(
        await tx`UPDATE kyc_records SET status = 'rejected', reviewed_at = now(), reviewed_by = ${reviewerId} WHERE id = ${row.id} RETURNING id, user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at, expires_at, created_at`,
      );
      const record = toKycRecord(updated[0]!);
      const at = record.reviewedAt ?? new Date();
      const caseId = await rejectKycCase(tx, toKycRecord(row), { ...decision, at });
      await releaseOnReject(tx, this.kycCapabilities, { userId: record.userId, tier: record.tier, caseId, by: reviewerId, at });
      return record;
    });
  }

  async kycTradingOnly(userId: string): Promise<boolean> {
    return tradingOnly(this.sql, userId);
  }

  private async announceKycApproval(record: { userId: string; tier: KycTier; jurisdiction: string }): Promise<void> {
    if (record.tier === 'none') return;
    await this.bus.publish(
      'kycApproved',
      { userId: record.userId, tier: record.tier, jurisdiction: record.jurisdiction },
      { idempotencyKey: `kyc.approved:${record.userId}:${record.tier}` },
    );
    await this.rank.awardXp({
      userId: record.userId,
      sourceModule: 'identity',
      action: 'identity.kyc.approved',
      xpDelta: 200,
      idempotencyKey: `identity.kyc.approved:${record.userId}:${record.tier}`,
    });
  }

  async customerStepUpMaterial(
    userId: string,
    purpose: PasskeyPurpose,
  ): Promise<{ totp: boolean; credentials: StoredWebAuthnCredential[] }> {
    const rows = FactorUserRow.array().parse(await this.sql`SELECT status, totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
    const user = rows[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    const credentials = asCredentialList(user.webauthn_creds);
    const totpEnrolled = typeof user.totp_secret === 'string' && user.totp_secret.length > 0;
    if (!totpEnrolled && credentials.length === 0) {
      throw new AuthError('Enrol two-factor authentication before confirming this payment', 'auth.mfa_not_enrolled');
    }
    return { totp: totpEnrolled, credentials: credentialsFor(credentials, purpose) };
  }

  passkeyOptions(credentials: readonly StoredWebAuthnCredential[], challenge: string): AuthenticationOptionsJSON {
    return createAuthenticationOptions(this.webauthn, credentials, challenge);
  }

  async proveFreshFactor(input: {
    userId: string;
    sessionId: string;
    totpCode?: string;
    recoveryCode?: string;
    webauthn?: AuthenticationResponseJSON;
    webauthnChallenge?: string;
    purpose: PasskeyPurpose;
  }): Promise<void> {
    const hasTotp = typeof input.totpCode === 'string' && input.totpCode.length > 0;
    const hasRecovery = typeof input.recoveryCode === 'string' && input.recoveryCode.trim().length > 0;
    const hasWebauthn = input.webauthn !== undefined && input.webauthn !== null;
    if (Number(hasTotp) + Number(hasRecovery) + Number(hasWebauthn) !== 1) {
      throw new AuthError('Provide exactly one of a TOTP code, a recovery code or a WebAuthn assertion', 'auth.mfa_invalid');
    }
    const users = FactorUserRow.array().parse(
      await this.sql`SELECT totp_secret, status, webauthn_creds FROM users WHERE id = ${input.userId}`,
    );
    const user = users[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    const sessions = IdRow.array().parse(
      await this
        .sql`SELECT id FROM sessions WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND revoked = false AND expires_at > now()`,
    );
    if (!sessions[0]) throw new AuthError('Session is no longer valid', 'auth.session_invalid');
    if (hasRecovery) {
      if (!user.totp_secret) throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
      const mfa = await this.reserve(input.userId, 'mfa');
      if ((await this.tryRedeemRecoveryCode(mfa, input.recoveryCode!)) === null) {
        throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
      }
      await recordSuccess(this.sql, input.userId, 'mfa');
      return;
    }
    if (hasTotp) {
      if (!/^\d{6}$/.test(input.totpCode!)) {
        throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
      }
      if (!user.totp_secret) {
        throw new AuthError('Enrol two-factor authentication before confirming this payment', 'auth.mfa_not_enrolled');
      }
      await this.reserve(input.userId, 'mfa');
      const secret = this.tryOpenTotpSecret(input.userId, user.totp_secret);
      if (secret === null) throw new AuthError('Invalid two-factor code', 'auth.mfa_invalid');
      await this.consumeTotpCode(input.userId, secret, input.totpCode!);
      await recordSuccess(this.sql, input.userId, 'mfa');
      return;
    }
    const expected = input.webauthnChallenge;
    if (!expected) throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
    if (asCredentialList(user.webauthn_creds).length === 0) {
      throw new AuthError('Enrol a security key before confirming with a passkey', 'auth.webauthn_not_enrolled');
    }
    const clientChallenge = readClientChallenge(input.webauthn!.response.clientDataJSON);
    if (!clientChallenge || clientChallenge !== expected) {
      throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
    }
    await this.verifyAssertionAndAdvanceCounter(
      input.userId,
      expected,
      input.webauthn!,
      () => {
        throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
      },
      input.purpose,
    );
  }

  async stepUp(input: {
    userId: string;
    sessionId: string;
    totpCode?: string;
    webauthn?: AuthenticationResponseJSON;
    deviceApproval?: WithdrawTokenApproval;
    deviceBinding?: DeviceApprovalBinding;
  }): Promise<{ accessToken: string; expiresAt: Date; scopes: Scope[] }> {
    const hasTotp = typeof input.totpCode === 'string' && input.totpCode.length > 0;
    const hasWebauthn = input.webauthn !== undefined && input.webauthn !== null;
    if (hasTotp === hasWebauthn) {
      throw new AuthError('Provide either a TOTP code or a WebAuthn assertion', 'auth.mfa_invalid');
    }
    const users = FactorUserRow.array().parse(
      await this.sql`SELECT totp_secret, status, webauthn_creds FROM users WHERE id = ${input.userId}`,
    );
    const user = users[0];
    if (!user) throw new AuthError('User not found', 'auth.not_found');
    if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    const sessions = IdRow.array().parse(
      await this
        .sql`SELECT id FROM sessions WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND revoked = false AND expires_at > now()`,
    );
    if (!sessions[0]) throw new AuthError('Session is no longer valid', 'auth.session_invalid');
    await this.requireDeviceSignature(input);
    if (hasTotp) {
      if (!user.totp_secret) {
        throw new AuthError('Enrol two-factor authentication before withdrawing', 'auth.mfa_not_enrolled');
      }
      const mfa = await this.reserve(input.userId, 'mfa');
      await this.verifyMfaCode(mfa, user.totp_secret, input.totpCode!);
      await recordSuccess(this.sql, input.userId, 'mfa');
    } else {
      if (asCredentialList(user.webauthn_creds).length === 0) {
        throw new AuthError('Enrol a security key before withdrawing with passkey step-up', 'auth.webauthn_not_enrolled');
      }
      const response = input.webauthn!;
      const clientChallenge = readClientChallenge(response.response.clientDataJSON);
      if (!clientChallenge) throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
      const held = await this.challenges.take(clientChallenge, 'step-up');
      if (!held || held.userId !== input.userId) {
        throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
      }
      await this.verifyAssertionAndAdvanceCounter(
        input.userId,
        held.challenge,
        response,
        () => {
          throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
        },
        'money_out',
      );
    }
    const pay = await this.scopesForNewAccessToken(input.userId);
    const scopes = [...pay];
    for (const scope of STEP_UP_SCOPES) if (!scopes.includes(scope)) scopes.push(scope);
    const { tier, tradingCleared } = await this.sessionTier(input.userId);
    const claims = await this.sessionClaimsOf(input.userId, input.sessionId);
    const { token, expiresAt } = await issueAccessToken(
      { userId: input.userId, sessionId: input.sessionId, scopes, tier, tradingCleared, mfa: true, ...claims },
      { ...this.tokens, accessTtlSeconds: Math.min(this.tokens.accessTtlSeconds, STEP_UP_TTL_SECONDS) },
    );
    return { accessToken: token, expiresAt, scopes };
  }

  private async requireDeviceSignature(input: {
    userId: string;
    sessionId: string;
    deviceApproval?: WithdrawTokenApproval;
    deviceBinding?: DeviceApprovalBinding;
  }): Promise<void> {
    const key = await liveDeviceKeyOfSession(this.sql, { userId: input.userId, sessionId: input.sessionId, now: new Date() });
    if (!key) return;
    const approval = input.deviceApproval;
    if (!approval) throw new AuthError('This device must sign this confirmation', 'auth.device_signature_required');
    const held = await this.challenges.take(approval.challengeId, 'device-approval');
    const message = deviceApprovalMessage({
      keyId: key.id,
      challengeId: approval.challengeId,
      ...(input.deviceBinding ?? WITHDRAW_TOKEN_APPROVAL),
    });
    if (
      held?.userId !== input.userId ||
      !namesDeviceKey(key, approval.keyId) ||
      !verifyHybrid(key.publicKey, message, approval.signature)
    ) {
      throw new AuthError('This device’s signature did not verify', 'auth.device_signature_invalid');
    }
  }

  async stepUpPay(input: {
    userId: string;
    sessionId: string;
    merchantId: string;
    scopes: readonly string[];
    factorProof: PayStepUpFactorProof;
  }): Promise<{ accessToken: string; expiresAt: Date; scopes: Scope[]; refreshable: false }> {
    const requested = payStepUpScopes(input.scopes);
    if (requested.length === 0) {
      throw new AuthError('A fresh confirmation is required. Confirm again.', 'auth.step_up_required');
    }
    const factor = await this.acceptPayStepUpFactor(input.userId, input.sessionId, input.factorProof);
    await this.assertPayStepUpRole(input.userId, input.merchantId, requested);
    const base = await this.scopesForNewAccessToken(input.userId);
    const scopes = [...base];
    for (const scope of requested) if (!scopes.includes(scope)) scopes.push(scope);
    const claims = await this.sessionClaimsOf(input.userId, input.sessionId);
    await this.sql`
      INSERT INTO pay_step_up_mints (audit_id, user_id, session_id, merchant_id, scopes, factor)
      VALUES (${randomUUID()}, ${input.userId}, ${input.sessionId}, ${input.merchantId}, ${[...requested]}, ${factor})
    `;
    const { tier, tradingCleared } = await this.sessionTier(input.userId);
    const { token, expiresAt } = await issueAccessToken(
      {
        userId: input.userId,
        sessionId: input.sessionId,
        scopes,
        tier,
        tradingCleared,
        mfa: true,
        ...claims,
        stepUpScopes: requested,
      },
      { ...this.tokens, accessTtlSeconds: Math.min(this.tokens.accessTtlSeconds, PAY_STEP_UP_ACCESS_TTL_SECONDS) },
    );
    return { accessToken: token, expiresAt, scopes, refreshable: false };
  }

  private async acceptPayStepUpFactor(
    userId: string,
    sessionId: string,
    proof: PayStepUpFactorProof,
  ): Promise<'totp' | 'passkey' | 'proof'> {
    if ('proofId' in proof) {
      const rows = PayStepUpProofRow.array().parse(
        await this.sql`
        SELECT user_id, session_id, expires_at, bound_action FROM pay_step_up_proofs WHERE proof_id = ${proof.proofId}
      `,
      );
      const row = rows[0];
      if (!row || row.bound_action !== null || row.user_id !== userId || row.session_id !== sessionId) {
        throw new AuthError('A fresh confirmation is required. Confirm again.', 'auth.step_up_required');
      }
      const expires = row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at);
      if (expires.getTime() <= Date.now()) {
        throw new AuthError('This confirmation timed out. Confirm again.', 'auth.step_up_expired');
      }
      const sessions = IdRow.array().parse(
        await this.sql`
        SELECT id FROM sessions WHERE id = ${sessionId} AND user_id = ${userId} AND revoked = false AND expires_at > now()
      `,
      );
      if (!sessions[0]) throw new AuthError('Session is no longer valid', 'auth.session_invalid');
      return 'proof';
    }
    const method = await this.verifyFreshFactorOnly(userId, sessionId, proof);
    await this.recordPayStepUpProof(userId, sessionId, method);
    return method;
  }

  private async verifyFreshFactorOnly(
    userId: string,
    sessionId: string,
    proof: { readonly totpCode: string } | { readonly webauthn: AuthenticationResponseJSON },
  ): Promise<'totp' | 'passkey'> {
    if ('totpCode' in proof) {
      await this.proveFreshFactor({ userId, sessionId, totpCode: proof.totpCode, purpose: 'money_out' });
      return 'totp';
    }
    const clientChallenge = readClientChallenge(proof.webauthn.response.clientDataJSON);
    if (!clientChallenge) throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
    const held = await this.challenges.take(clientChallenge, 'step-up');
    if (!held || held.userId !== userId) {
      throw new AuthError('Invalid two-factor assertion', 'auth.webauthn_invalid');
    }
    await this.proveFreshFactor({
      userId,
      sessionId,
      webauthn: proof.webauthn,
      webauthnChallenge: held.challenge,
      purpose: 'money_out',
    });
    return 'passkey';
  }

  async withApiKeyAction<T>(
    input: {
      userId: string;
      sessionId: string;
      proof?: PayStepUpFactorProof | undefined;
      action: string;
      keyId?: string | undefined;
      scopes?: readonly string[] | undefined;
    },
    run: (scope: ApiKeyActionScope) => Promise<T>,
  ): Promise<T> {
    if (!input.proof) {
      throw new AuthError('A fresh confirmation is required. Confirm again.', 'auth.step_up_required');
    }
    const proof = input.proof;
    let factor: 'totp' | 'passkey' | 'proof';
    if ('proofId' in proof) {
      factor = 'proof';
    } else {
      factor = await this.verifyFreshFactorOnly(input.userId, input.sessionId, proof);
    }
    return transaction(
      this.sql,
      async (tx) => {
        let proofId: string | null = null;
        if ('proofId' in proof) {
          const consumed = ProofIdRow.array().parse(
            await tx`
            UPDATE pay_step_up_proofs
            SET consumed_at = clock_timestamp()
            WHERE proof_id = ${proof.proofId}
              AND user_id = ${input.userId}
              AND session_id = ${input.sessionId}
              AND bound_action = ${input.action}
              AND bound_key_id IS NOT DISTINCT FROM ${input.keyId ?? null}
              AND consumed_at IS NULL
              AND expires_at > clock_timestamp()
            RETURNING proof_id
          `,
          );
          if (!consumed[0]) {
            const stale = ExpiresAtRow.array().parse(
              await tx`
              SELECT expires_at FROM pay_step_up_proofs
              WHERE proof_id = ${proof.proofId} AND user_id = ${input.userId} AND session_id = ${input.sessionId}
                AND bound_action = ${input.action} AND consumed_at IS NULL AND expires_at <= clock_timestamp()
            `,
            );
            throw new AuthError(
              stale[0] ? 'This confirmation timed out. Confirm again.' : 'A fresh confirmation is required. Confirm again.',
              stale[0] ? 'auth.step_up_expired' : 'auth.step_up_required',
            );
          }
          proofId = consumed[0].proof_id;
          const sessions = IdRow.array().parse(
            await tx`
            SELECT id FROM sessions WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND revoked = false AND expires_at > now()
          `,
          );
          if (!sessions[0]) throw new AuthError('Session is no longer valid', 'auth.session_invalid');
        }
        const scope: ApiKeyActionScope = {
          tx: tx,
          createApiKey: (create) => this.createApiKey({ ...create, executor: tx }),
          revokeApiKey: (userId, keyId, cause) => this.revokeApiKey(userId, keyId, cause, tx),
        };
        const result = await run(scope);
        await tx`
          INSERT INTO api_key_action_audit (audit_id, user_id, session_id, action, key_id, scopes, factor, proof_id)
          VALUES (${randomUUID()}, ${input.userId}, ${input.sessionId}, ${input.action}, ${input.keyId ?? null}, ${[...(input.scopes ?? [])]}, ${factor}, ${proofId})
        `;
        return result;
      },
      { isolation: 'read committed' },
    );
  }

  private async recordPayStepUpProof(userId: string, sessionId: string, method: 'totp' | 'passkey'): Promise<void> {
    const verifiedAt = new Date();
    const expiresAt = new Date(verifiedAt.getTime() + PAY_STEP_UP_FACTOR_TTL_SECONDS * 1000);
    await this.sql`
      INSERT INTO pay_step_up_proofs (proof_id, user_id, session_id, method, verified_at, expires_at)
      VALUES (${randomUUID()}, ${userId}, ${sessionId}, ${method}, ${verifiedAt}, ${expiresAt})
    `;
  }

  private async assertPayStepUpRole(userId: string, merchantId: string, scopes: readonly PayStepUpScope[]): Promise<void> {
    if (!this.payStepUpRoleSource) {
      throw new AuthError('Your role on this merchant does not allow this', 'pay.role_not_allowed');
    }
    let grant: PayStepUpGrant;
    try {
      grant = await this.payStepUpRoleSource({ userId, merchantId });
    } catch {
      throw new AuthError('Your role on this merchant does not allow this', 'pay.role_not_allowed');
    }
    for (const scope of scopes) {
      const allowed = scope === 'pay:refund' ? grant.refundsCreate === true : grant.payoutSend === true;
      if (!allowed) {
        const permission = scope === 'pay:refund' ? 'refunds.create' : 'payout.send';
        throw new AuthError(`Your role on this merchant does not allow ${permission}`, 'pay.role_not_allowed');
      }
    }
  }

  async freezeIdentity(userId: string): Promise<{ userId: string; status: 'frozen'; subAccountsRevoked: number; apiKeysRevoked: number }> {
    const result = await transaction(this.sql, async (tx) => {
      const users = IdStatusRow.array().parse(await tx`SELECT id, status FROM users WHERE id = ${userId} LIMIT 1 FOR UPDATE`);
      if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
      if (users[0].status === 'closed') throw new AuthError('Closed accounts cannot be frozen', 'auth.account_frozen');
      await tx`UPDATE users SET status = 'frozen', updated_at = now() WHERE id = ${userId}`;
      await tx`UPDATE sessions SET revoked = true WHERE user_id = ${userId} AND revoked = false`;
      const revokedRows = IdRow.array().parse(
        await tx`UPDATE sub_accounts SET revoked = true WHERE parent_user_id = ${userId} AND revoked = false RETURNING id`,
      );
      const revokedKeys = IdRow.array().parse(
        await tx`UPDATE api_keys SET revoked = true, revoked_at = now(), revoked_cause = 'account_freeze' WHERE user_id = ${userId} AND revoked = false RETURNING id`,
      );
      return { userId, status: 'frozen' as const, subAccountsRevoked: revokedRows.length, apiKeysRevoked: revokedKeys.length };
    });
    await syncNavigatorSessionsClosedForUser(this.sql, userId);
    return result;
  }

  async unfreezeIdentity(userId: string): Promise<{ userId: string; status: 'active' }> {
    const users = IdStatusRow.array().parse(await this.sql`SELECT id, status FROM users WHERE id = ${userId} LIMIT 1`);
    if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
    if (users[0].status === 'closed') {
      throw new AuthError('Closed accounts cannot be unfrozen', 'auth.account_frozen');
    }
    await this.sql`UPDATE users SET status = 'active', updated_at = now() WHERE id = ${userId}`;
    return { userId, status: 'active' };
  }

  async createSubAccount(
    userId: string,
    label: string,
    purpose?: string,
    options: { kind?: SubAccountKind; nickname?: string } = {},
  ): Promise<{ id: string }> {
    const kind = options.kind ?? 'standard';
    const nickname = options.nickname;
    if (nickname !== undefined && !SUB_ACCOUNT_NICKNAME.test(nickname)) {
      throw new AuthError('Nickname must be 5 to 20 letters or digits', 'auth.sub_account_nickname_invalid');
    }
    if (kind !== 'standard' && (kind === 'derivatives' || !this.subAccountKinds.has(kind))) {
      throw new AuthError(`Sub-account kind ${kind} is not offered`, 'auth.sub_account_kind_unavailable');
    }
    const users = StatusRow.array().parse(await this.sql`SELECT status FROM users WHERE id = ${userId} LIMIT 1`);
    if (!users[0]) throw new AuthError('User not found', 'auth.not_found');
    if (users[0].status !== 'active') {
      throw new AuthError(`Account is ${users[0].status}`, 'auth.account_frozen');
    }
    const cap = this.maxSubAccounts;
    if (cap === undefined) {
      throw new AuthError('IDENTITY_MAX_SUB_ACCOUNTS is unset — owner must publish a live-partition cap', 'auth.sub_account_cap_unset');
    }
    return transaction(this.sql, async (tx) => {
      const locked = IdStatusRow.array().parse(await tx`SELECT id, status FROM users WHERE id = ${userId} LIMIT 1 FOR UPDATE`);
      if (!locked[0]) throw new AuthError('User not found', 'auth.not_found');
      if (locked[0].status !== 'active') throw new AuthError('Account is unavailable', 'auth.account_frozen');
      const live = TextCountRow.array().parse(
        await tx`SELECT count(*)::text AS n FROM sub_accounts WHERE parent_user_id = ${userId} AND revoked = false`,
      );
      const count = Number(live[0]?.n ?? '0');
      if (count >= cap) {
        throw new AuthError(
          `Sub-account limit reached (${cap}). Retire a live partition or raise IDENTITY_MAX_SUB_ACCOUNTS.`,
          'auth.sub_account_limit',
        );
      }
      if (nickname !== undefined) {
        const taken = IdRow.array().parse(
          await tx`SELECT id FROM sub_accounts WHERE parent_user_id = ${userId} AND lower(nickname) = ${nickname.toLowerCase()} LIMIT 1`,
        );
        if (taken[0]) throw new AuthError('Nickname already used on this account', 'auth.sub_account_nickname_taken');
      }
      const rows = IdRow.array().parse(
        await tx`INSERT INTO sub_accounts (parent_user_id, label, purpose, kind, nickname) VALUES (${userId}, ${label}, ${purpose ?? null}, ${kind}, ${nickname ?? null}) RETURNING id`,
      );
      return rows[0]!;
    });
  }

  async listSubAccounts(
    userId: string,
    limit: number,
  ): Promise<
    Array<{
      id: string;
      label: string;
      purpose: string | null;
      revoked: boolean;
      frozen: boolean;
      kind: SubAccountKind;
      nickname: string | null;
      createdAt: Date;
    }>
  > {
    const published = publishedSubAccountsListLimit(limit);
    const rows = SubAccountListRow.array().parse(
      await this
        .sql`SELECT id, label, purpose, revoked, frozen, kind, nickname, created_at FROM sub_accounts WHERE parent_user_id = ${userId} ORDER BY created_at DESC LIMIT ${published}`,
    );
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      purpose: r.purpose,
      revoked: r.revoked,
      frozen: r.frozen === 1,
      kind: r.kind,
      nickname: r.nickname,
      createdAt: r.created_at,
    }));
  }

  async revokeSubAccount(userId: string, subAccountId: string): Promise<boolean> {
    const result = await this
      .sql`UPDATE sub_accounts SET revoked = true WHERE id = ${subAccountId} AND parent_user_id = ${userId} AND revoked = false`;
    return result.count > 0;
  }

  async subAccountSession(input: {
    userId: string;
    sessionId: string;
    subAccountId: string;
  }): Promise<{ accessToken: string; expiresAt: Date; userId: string; subAccountId: string; label: string }> {
    const [user] = StatusRow.array().parse(await this.sql`SELECT status FROM users WHERE id = ${input.userId}`);
    if (!user || user.status !== 'active') throw new AuthError('Account is unavailable', 'auth.account_frozen');
    const [session] = SubAccountSessionRow.array().parse(
      await this.sql`
      SELECT family_id, trusted_device_id, mfa FROM sessions
      WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND revoked = false AND expires_at > now()
    `,
    );
    if (!session) throw new AuthError('Session not found', 'auth.session_invalid');
    const [sub] = SubAccountRow.array().parse(
      await this.sql`
      SELECT id, parent_user_id, revoked, frozen, label FROM sub_accounts WHERE id = ${input.subAccountId} LIMIT 1
    `,
    );
    if (!sub || sub.parent_user_id !== input.userId) {
      throw new AuthError('Sub-account not found or not owned by caller', 'auth.sub_account_denied');
    }
    if (sub.revoked) throw new AuthError('Sub-account is revoked', 'auth.sub_account_revoked');
    if (Number(sub.frozen) !== 0) throw new AuthError('Sub-account is frozen', 'auth.sub_account_denied');
    const { tier, tradingCleared } = await this.sessionTier(input.userId);
    const { token, expiresAt } = await issueAccessToken(
      {
        userId: input.userId,
        sessionId: input.sessionId,
        scopes: this.defaultScopes(),
        tier,
        tradingCleared,
        mfa: session.mfa,
        familyId: session.family_id,
        trustedDeviceId: session.trusted_device_id,
        subAccountId: sub.id,
      },
      this.tokens,
    );
    return { accessToken: token, expiresAt, userId: input.userId, subAccountId: sub.id, label: sub.label };
  }

  async getSubAccountOwnership(subAccountId: string): Promise<{ id: string; parentUserId: string; revoked: boolean } | null> {
    const rows = SubAccountOwnershipRow.array().parse(
      await this.sql`SELECT id, parent_user_id, revoked FROM sub_accounts WHERE id = ${subAccountId} LIMIT 1`,
    );
    const row = rows[0];
    if (!row) return null;
    return { id: row.id, parentUserId: row.parent_user_id, revoked: row.revoked };
  }

  async assertSubAccountOwned(userId: string, subAccountId: string | null | undefined): Promise<{ id: string; parentUserId: string }> {
    const id = typeof subAccountId === 'string' ? subAccountId.trim() : '';
    if (!id) {
      throw new AuthError(
        'Sub-account id is required — a missing id is a refusal, never a default to primary',
        'auth.sub_account_required',
      );
    }
    const row = await this.getSubAccountOwnership(id);
    if (!row || row.parentUserId !== userId) {
      throw new AuthError('Sub-account not found or not owned by caller', 'auth.sub_account_denied');
    }
    if (row.revoked) {
      throw new AuthError('Sub-account is revoked', 'auth.sub_account_revoked');
    }
    return { id: row.id, parentUserId: row.parentUserId };
  }

  async assertSubAccountTransferDoor(
    userId: string,
    fromSubAccountId: string | null | undefined,
    toSubAccountId: string | null | undefined,
  ): Promise<{ fromId: string; toId: string }> {
    const fromId = typeof fromSubAccountId === 'string' ? fromSubAccountId.trim() : '';
    const toId = typeof toSubAccountId === 'string' ? toSubAccountId.trim() : '';
    if (!fromId || !toId) {
      throw new AuthError(
        'Both from and to sub-account ids are required — a missing id is a refusal, never a default to primary',
        'auth.sub_account_required',
      );
    }
    if (fromId === toId) {
      throw new AuthError('A transfer needs two different sub-accounts', 'auth.sub_account_same');
    }
    const from = await this.assertSubAccountOwned(userId, fromId);
    const to = await this.assertSubAccountOwned(userId, toId);
    return { fromId: from.id, toId: to.id };
  }

  private defaultScopes(): Scope[] {
    return [...SESSION_SCOPES];
  }

  async scopesForNewAccessToken(userId: string): Promise<Scope[]> {
    const base = this.defaultScopes();
    if (!this.ownerPayScopeSource) return base;
    let granted: readonly string[];
    try {
      granted = await this.ownerPayScopeSource(userId);
    } catch (err) {
      this.log.warn(
        { err: err instanceof Error ? err.message : 'grant lookup failed' },
        'owner pay scope grant lookup failed; session keeps ordinary scopes',
      );
      return base;
    }
    const extra: Scope[] = [];
    if (granted.includes('pay:read')) extra.push('pay:read');
    if (granted.includes('pay:write')) extra.push('pay:write');
    if (granted.includes('pay:onboard')) extra.push('pay:onboard');
    return [...base, ...extra];
  }
}

function asCredentialList(raw: unknown): StoredWebAuthnCredential[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (c): c is StoredWebAuthnCredential =>
      !!c &&
      typeof c === 'object' &&
      typeof (c as StoredWebAuthnCredential).credentialId === 'string' &&
      typeof (c as StoredWebAuthnCredential).publicKey === 'string' &&
      typeof (c as StoredWebAuthnCredential).counter === 'number',
  );
}

function asStringList(raw: unknown): string[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

function normalizeCredId(id: string): string {
  try {
    return b64urlEncode(b64urlDecode(id));
  } catch {
    return id;
  }
}

function readClientChallenge(clientDataJSONB64: string): string | null {
  try {
    const parsed = JSON.parse(b64urlDecode(clientDataJSONB64).toString('utf8')) as { challenge?: string };
    return typeof parsed.challenge === 'string' ? parsed.challenge : null;
  } catch {
    return null;
  }
}

function payStepUpScopes(scopes: readonly string[]): PayStepUpScope[] {
  if (scopes.length === 0) return [];
  const out: PayStepUpScope[] = [];
  for (const scope of scopes) {
    if (!isPayStepUpScope(scope)) return [];
    if (!out.includes(scope)) out.push(scope);
  }
  return out;
}

function mapWebAuthnError(err: unknown): AuthError {
  if (err instanceof WebAuthnError) {
    return new AuthError(err.message, 'auth.webauthn_invalid');
  }
  return new AuthError('Invalid WebAuthn response', 'auth.webauthn_invalid');
}

function signinPhone(identifier: string): string {
  const trimmed = identifier.trim();
  if (!/^\+[0-9 ()-]+$/.test(trimmed)) return '';
  return `+${trimmed.replace(/\D/g, '')}`;
}
export { SUB_ACCOUNT_KINDS };
