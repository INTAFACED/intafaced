import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { securityLockSchema } from './identity.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { SAME_PERSON_ACTION_TYPES } from './action-approval.js';
import { uiViewPreferenceSchema } from './ui-view-preferences.js';
import { homeTilesPreferenceSchema } from './home-tiles-preferences.js';
import { perpOneClickPreferenceSchema, tradeInstantPreferenceSchema } from './trade-instant-preferences.js';
import { watchlistsPreferenceSchema, savedScreensPreferenceSchema } from './watchlists-preferences.js';
import { tokenWatchlistPreferenceSchema, addressWatchesPreferenceSchema } from './protocol-watch-preferences.js';
import { deskLayoutsPreferenceSchema } from './desk-layouts-preferences.js';
import { chartTemplatesPreferenceSchema } from './chart-templates-preferences.js';
import { deskSettingsPreferenceSchema, ticketDefaultsPreferenceSchema } from './desk-settings-preferences.js';
import { favoritesPreferenceSchema } from './favorites-preferences.js';
import { socialSettingsPreferenceSchema } from './social-settings-preferences.js';

export const sessionOutput = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  expiresAt: z.string(),
  userId: z.string().guid(),
  /** This account is on the server's list for the new front. Absent for everybody else. */
  front: z.literal('next').optional(),
  deviceKey: z.string().optional(),
  recoveryCodesLeft: z.number().int().min(0).optional(),
});

export const SELF_FREEZE_REASONS = ['compromise', 'temporary', 'personal'] as const;

export const loginCodeAccepted = z.object({
  accepted: z.literal(true),
  flowId: z.string().guid(),
  resendAfterSeconds: z.number().int().positive(),
  expiresAt: z.string().datetime({ offset: true }),
});

export const ACCOUNT_TYPES = ['individual', 'business'] as const;

export const signUpOpened = z.object({ next: z.literal('about_you'), flowId: z.string().guid(), ticket: z.string() });

export const signUpTradingSchema = z.object({ state: z.enum(['cleared', 'held', 'not_run']), code: z.string().optional() });

export const socialProviderName = z.string().regex(/^[a-z0-9-]{1,32}$/);

export const HANDLES_CAP = 200;

export const waveOutput = z.object({
  waveNumber: z.number().int().positive(),
  size: z.number().int().positive(),
  releasedCount: z.number().int().positive(),
  flagKey: z.string(),
  releasedBy: z.string().guid(),
  approvedBy: z.string().guid(),
  releasedAt: z.string(),
});

export const waitlistPlaceOutput = z.object({
  position: z.number().int().positive(),
  referralCode: z.string(),
  referredCount: z.number().int().min(0),
  queueLength: z.number().int().min(0),
  rank: z.number().int().positive().nullable(),
  waiting: z.number().int().min(0),
  release: z.object({ waveNumber: z.number().int().positive(), releasedAt: z.string() }).nullable(),
});

export const kycRecordOutput = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  tier: z.enum(['none', 'basic', 'full', 'institutional']),
  jurisdiction: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'expired']),
  reviewedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});

export const kycPendingRecordOutput = kycRecordOutput.extend({
  screeningHeld: z.boolean(),
});

export const submittableTier = z.enum(['basic', 'full', 'institutional']);

export const profileOutput = z.object({
  displayName: z.string().nullable(),
  locale: z.string(),
  region: z.string().nullable(),
  version: z.number().int(),
});

export const settingsOutput = z.object({
  handle: z.string(),
  discoverable: z.boolean(),
  changesUsed: z.number().int().min(0),
  changeCap: z.number().int().min(1).nullable(),
  changesLeft: z.number().int().min(0).nullable(),
});

export const listOutput = z.object({
  contacts: z.array(z.object({ id: z.string().guid(), channel: z.enum(['email', 'phone']), target: z.string(), verified: z.boolean() })),
  max: z.number().int().min(1).nullable(),
});

export const SUB_ACCOUNT_KINDS = ['standard', 'managed', 'derivatives', 'spot'] as const;

export const blocker = z.object({ code: z.string(), count: z.number().int() });

export const balance = z.object({ assetId: assetIdSchema, amount: z.string() });

export const SUB_ACCOUNT_FEATURES = ['spot', 'convert', 'futures', 'algo', 'copy'] as const;

export const feature = z.enum(SUB_ACCOUNT_FEATURES);

export const status = z.object({
  enabled: z.boolean(),
  label: z.string().nullable(),
  enrolledAt: z.string().nullable(),
  recoveryCodesLeft: z.number().int(),
});

export const requestId = z.string().min(1).max(128);

export const approvalId = z.string().min(1).max(128).nullish();

export const code = z.string().trim().min(6).max(64);

export const PARTNER_REJECT_CATEGORIES = ['not_enough_activity', 'incomplete_application', 'compliance', 'other'] as const;

export const partnerForCustomer = z.object({
  applicationId: z.string().uuid(),
  state: z.enum(['submitted', 'approved', 'rejected']),
  qualifiedCount: z.number().int().nonnegative(),
  requiredCount: z.number().int().positive(),
  approvalReason: z.string().nullable(),
  rejectCategory: z.enum(PARTNER_REJECT_CATEGORIES).nullable(),
  reapplyAt: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});

export const lapseOutput = z.object({
  userId: z.string().uuid(),
  referrerId: z.string().uuid(),
  attributedAt: z.string(),
  lastActivityAt: z.string(),
  periodSeconds: z.number().int(),
  lapsedAt: z.string(),
});

export const SHARE_SURFACES = ['promotion', 'card', 'token', 'strategy', 'receipt'] as const;

export const rebindStateSchema = z.enum(['submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'expired']);

export const rebindForCustomer = z.object({
  requestId: z.string().uuid(),
  state: rebindStateSchema,
  fromReferrerId: z.string().uuid().nullable(),
  toReferrerId: z.string().uuid(),
  reason: z.string(),
  decisionReason: z.string().nullable(),
  createdAt: z.string(),
  reviewEndsAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  appliedAt: z.string().nullable(),
});

export const SESSION_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export const changeSchema = securityLockSchema.extend({ changed: z.boolean() }).strict();

export const settingsOut = z
  .object({
    owner: z.object({ idleSeconds: z.number().int().nullable(), maxDevices: z.number().int().nullable() }).strict(),
    own: z.object({ idleSeconds: z.number().int().nullable() }).strict(),
    range: z.object({ minSeconds: z.number().int(), maxSeconds: z.number().int() }).strict(),
    appliedIdleSeconds: z.number().int().nullable(),
    absoluteSeconds: z.number().int(),
  })
  .strict();

export const methodsOutput = z.object({
  password: z.boolean(),
  emailCode: z.object({ on: z.boolean(), address: z.string().nullable(), proved: z.boolean() }),
  passkeys: z.number().int(),
  wallets: z.array(z.object({ address: z.string(), linkedAt: z.string() })),
  providers: z.array(z.string()),
  phone: z.string().nullable(),
});

export const clientRequestId = z.string().min(1).max(128);

export const stepUpApprovalId = z.string().min(1).max(128).nullish();

export const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);

export const walletAnswerFields = {
  flowId: z.string().guid(),
  message: z.string().min(1).max(2000),
  signature: z.string().min(1).max(4000),
};

export const walletAnswer = z.object(walletAnswerFields).strict();

export const walletChallengeInput = z
  .object({
    address: z.string().min(1).max(64),
    chainId: z
      .number()
      .int()
      .positive()
      .max(2 ** 53 - 1),
    origin: z.string().max(256).optional(),
  })
  .strict();

export const walletChallengeOutput = z.object({ flowId: z.string(), message: z.string(), expiresAt: z.string() });

export const iso = z.string().datetime({ offset: true });

export const factorProofSchema = z.union([
  z.object({ totpCode: z.string().regex(/^\d{6}$/) }).strict(),
  z
    .object({
      webauthn: z.object({
        id: z.string().min(1),
        rawId: z.string().min(1),
        type: z.literal('public-key'),
        response: z.object({
          clientDataJSON: z.string().min(1),
          authenticatorData: z.string().min(1),
          signature: z.string().min(1),
          userHandle: z.string().nullish(),
        }),
        clientExtensionResults: z.record(z.string(), jsonValueSchema).optional(),
      }),
    })
    .strict(),
  z.object({ proofId: z.string().guid() }).strict(),
]);

export const optionalFactorProof = factorProofSchema.optional();

export const credentialDescriptor = z.object({ id: z.string(), type: z.literal('public-key'), transports: z.array(z.string()).optional() });

export const authenticationOptions = z.object({
  challenge: z.string(),
  timeout: z.number().optional(),
  rpId: z.string().optional(),
  allowCredentials: z.array(credentialDescriptor).optional(),
  userVerification: z.enum(['required', 'preferred', 'discouraged']).optional(),
});

export const registrationOptions = z.object({
  challenge: z.string(),
  rp: z.object({ id: z.string().optional(), name: z.string() }),
  user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(z.object({ type: z.literal('public-key'), alg: z.number().int() })),
  timeout: z.number().optional(),
  excludeCredentials: z.array(credentialDescriptor).optional(),
  authenticatorSelection: z
    .object({
      authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
      residentKey: z.enum(['discouraged', 'preferred', 'required']).optional(),
      requireResidentKey: z.boolean().optional(),
      userVerification: z.enum(['required', 'preferred', 'discouraged']).optional(),
    })
    .optional(),
  attestation: z.enum(['none', 'indirect', 'direct', 'enterprise']).optional(),
});

export const stateOut = z.object({
  activeKeyId: z.string(),
  previousKeyIds: z.array(z.string()),
  activatedAt: z.string().nullable(),
  nextRemoval: z.array(z.string()).nullable(),
  availableKeyIds: z.array(z.string()),
});

export const approval = {
  approvalId: z.string().min(1).max(128),
  operationId: z.string().min(1).max(128),
};

export const amountField = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const beginInput = z
  .object({
    scope: z.enum(SAME_PERSON_ACTION_TYPES),
    purpose: z.string().min(1).max(64),
    amount: amountField.optional(),
    target: z.string().min(1).max(256).optional(),
    fields: z.record(z.string().min(1).max(64), z.string().max(4000)),
  })
  .strict();

export const ceremonyOutput = z.object({
  challengeId: z.string().guid(),
  expiresAt: z.string().datetime({ offset: true }),
  scope: z.string(),
  purpose: z.string(),
  amount: z.string().nullable(),
  target: z.string().nullable(),
  totp: z.boolean(),
  webauthn: z
    .object({
      challenge: z.string(),
      timeout: z.number(),
      rpId: z.string(),
      allowCredentials: z.array(
        z.object({
          type: z.literal('public-key'),
          id: z.string(),
          transports: z.array(z.string()).optional(),
        }),
      ),
      userVerification: z.literal('required'),
    })
    .nullable(),
});

export const webauthnShape = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().nullish(),
  }),
  clientExtensionResults: z.record(z.string(), jsonValueSchema).optional(),
});

export function withOwnerProof<Shape extends z.core.$ZodLooseShape>(shape: Shape, passwordMax = 200) {
  return z.union([
    z.object({ ...shape, password: z.string().min(1).max(passwordMax) }).strict(),
    z.object({ ...shape, passkey: webauthnShape }).strict(),
  ]);
}

export const completeInput = z
  .object({
    challengeId: z.string().guid(),
    totpCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    recoveryCode: z.string().trim().min(6).max(64).optional(),
    webauthn: webauthnShape.optional(),
  })
  .strict()
  .refine((value) => [value.totpCode, value.recoveryCode, value.webauthn].filter(Boolean).length === 1, {
    message: 'Provide exactly one of totpCode, recoveryCode or webauthn',
  });

export const approvalOutput = z.object({
  stepUpApprovalId: z.string().guid(),
  expiresAt: z.string().datetime({ offset: true }),
  scope: z.string(),
  purpose: z.string(),
  amount: z.string().nullable(),
  target: z.string().nullable(),
});

export const PASSKEY_PURPOSES = ['signin', 'money_out', 'security_change'] as const;

export const row = z.object({
  credentialId: z.string(),
  label: z.string().nullable(),
  kind: z.enum(['platform', 'cross_device', 'security_key', 'unknown']),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  purposes: z.array(z.enum(PASSKEY_PURPOSES)),
});

export const orgRoleSchema = z.enum(['admin', 'trader', 'auditor', 'risk-manager']);

export const TRADE_VIEWS_NAMESPACE = 'trade.views' as const;

export const view = z
  .object({
    id: z.string(),
    name: z.string(),
    sort: z.string(),
    filters: z.record(z.string(), z.string()),
    columns: z.array(z.string()),
  })
  .strict();

export const tradeViewsPreference = z
  .object({ namespace: z.literal(TRADE_VIEWS_NAMESPACE), version: z.number().int(), value: z.array(view).nullable() })
  .strict();

export const ACCOUNT_DISPLAY_NAMESPACE = 'account.display' as const;

export const accountDisplay = z.object({ locale: z.string().nullable(), displayCurrency: z.string().nullable() }).strict();

export const accountDisplayPreference = z
  .object({ namespace: z.literal(ACCOUNT_DISPLAY_NAMESPACE), version: z.number().int(), value: accountDisplay.nullable() })
  .strict();

export const preference = z.union([
  tradeViewsPreference,
  accountDisplayPreference,
  uiViewPreferenceSchema,
  homeTilesPreferenceSchema,
  tradeInstantPreferenceSchema,
  watchlistsPreferenceSchema,
  savedScreensPreferenceSchema,
  tokenWatchlistPreferenceSchema,
  addressWatchesPreferenceSchema,
  deskLayoutsPreferenceSchema,
  chartTemplatesPreferenceSchema,
  deskSettingsPreferenceSchema,
  favoritesPreferenceSchema,
  socialSettingsPreferenceSchema,
  ticketDefaultsPreferenceSchema,
  perpOneClickPreferenceSchema,
]);

export const stored = z.literal('stored');

export const storedPreference = z.union([
  tradeViewsPreference.extend({ outcome: stored }).strict(),
  accountDisplayPreference.extend({ outcome: stored }).strict(),
  uiViewPreferenceSchema.extend({ outcome: stored }).strict(),
  homeTilesPreferenceSchema.extend({ outcome: stored }).strict(),
  tradeInstantPreferenceSchema.extend({ outcome: stored }).strict(),
  watchlistsPreferenceSchema.extend({ outcome: stored }).strict(),
  savedScreensPreferenceSchema.extend({ outcome: stored }).strict(),
  tokenWatchlistPreferenceSchema.extend({ outcome: stored }).strict(),
  addressWatchesPreferenceSchema.extend({ outcome: stored }).strict(),
  deskLayoutsPreferenceSchema.extend({ outcome: stored }).strict(),
  chartTemplatesPreferenceSchema.extend({ outcome: stored }).strict(),
  deskSettingsPreferenceSchema.extend({ outcome: stored }).strict(),
  favoritesPreferenceSchema.extend({ outcome: stored }).strict(),
  socialSettingsPreferenceSchema.extend({ outcome: stored }).strict(),
  ticketDefaultsPreferenceSchema.extend({ outcome: stored }).strict(),
  perpOneClickPreferenceSchema.extend({ outcome: stored }).strict(),
]);
