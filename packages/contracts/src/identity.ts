import { z } from 'zod';
import { API_KEY_CALL_LIMIT_MAX, apiKeyCallSchema } from './api-keys.js';

export const kycTierSchema = z.enum(['none', 'basic', 'full', 'institutional']);
export type KycTierValue = z.infer<typeof kycTierSchema>;

export const accountStateSchema = z.object({
  userId: z.string().guid(),
  status: z.enum(['active', 'frozen', 'closed']),
  kycTier: kycTierSchema,
  archived: z.boolean().optional(),
});
export type AccountState = z.infer<typeof accountStateSchema>;

export function accountArchiveOf(state: Pick<AccountState, 'archived'>): 'archived' | 'not_archived' | 'unread' {
  if (state.archived === undefined) return 'unread';
  return state.archived ? 'archived' : 'not_archived';
}

export const emailProofSchema = z
  .object({
    userId: z.string().guid(),
    emailProof: z.enum(['accepted', 'missing']),
  })
  .strict();
export type EmailProof = z.infer<typeof emailProofSchema>;

export const campaignParticipantSchema = z
  .object({
    userId: z.string().guid(),
    accountType: z.enum(['individual', 'business']),
    region: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    status: z.enum(['active', 'frozen', 'closed']),
    kycTier: kycTierSchema,
  })
  .strict();
export type CampaignParticipant = z.infer<typeof campaignParticipantSchema>;

export const securityLockSchema = z
  .object({
    userId: z.string().guid(),
    locked: z.boolean(),
    lockedAt: z.string().datetime({ offset: true }).nullable(),
    setBy: z.enum(['self', 'support']).nullable(),
    unlockRequestedAt: z.string().datetime({ offset: true }).nullable(),
    unlocksAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type SecurityLockView = z.infer<typeof securityLockSchema>;

export const selfFreezeStateSchema = z
  .object({
    userId: z.string().guid(),
    frozen: z.boolean(),
    since: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type SelfFreezeState = z.infer<typeof selfFreezeStateSchema>;

export const IDENTITY_HOLDER_NAME_CHECK_PATH = '/internal/holder-name-check';
export const holderNameCheckInputSchema = z
  .object({
    userId: z.string().guid(),
    name: z.string().min(1).max(200),
  })
  .strict();
export type HolderNameCheckInput = z.infer<typeof holderNameCheckInputSchema>;
export const holderNameCheckSchema = z
  .object({
    userId: z.string().guid(),
    outcome: z.enum(['match', 'mismatch', 'unverified', 'unconfigured', 'inactive']),
  })
  .strict();
export type HolderNameCheck = z.infer<typeof holderNameCheckSchema>;

export const mfaResetViewSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('code_sent'),
      resetId: z.string().guid(),
      email: z.string(),
      codeExpiresAt: z.string().datetime({ offset: true }),
    })
    .strict(),
  z
    .object({
      state: z.literal('waiting'),
      resetId: z.string().guid(),
      completesAt: z.string().datetime({ offset: true }),
      told: z.object({ email: z.string(), also: z.array(z.string()), sms: z.literal('vendor.sms').nullable() }).strict(),
    })
    .strict(),
]);
export type MfaResetView = z.infer<typeof mfaResetViewSchema>;
export const mfaResetStatusSchema = z
  .object({
    waiting: z
      .object({
        resetId: z.string().guid(),
        waitingSince: z.string().datetime({ offset: true }),
        completesAt: z.string().datetime({ offset: true }),
      })
      .strict()
      .nullable(),
  })
  .strict();
export const mfaResetCancelSchema = z.object({ cancelled: z.boolean() }).strict();
export const supportRecoveryCaseSchema = z
  .object({
    caseId: z.string().guid(),
    userId: z.string().guid(),
    handle: z.string(),
    state: z.enum(['open', 'link_sent', 'used', 'cancelled', 'expired']),
    reason: z.string(),
    openedBy: z.string().guid(),
    openedAt: z.string().datetime({ offset: true }),
    approvedBy: z.string().guid().nullable(),
    linkSentAt: z.string().datetime({ offset: true }).nullable(),
    linkExpiresAt: z.string().datetime({ offset: true }).nullable(),
    usedAt: z.string().datetime({ offset: true }).nullable(),
    closedAt: z.string().datetime({ offset: true }).nullable(),
    contact: z.object({ email: z.string().nullable(), emailProved: z.boolean() }).strict(),
    sessions: z.array(
      z
        .object({
          deviceLabel: z.string().nullable(),
          created: z.string().datetime({ offset: true }),
          lastSeen: z.string().datetime({ offset: true }),
        })
        .strict(),
    ),
    approvalProposal: z
      .object({
        actionType: z.literal('identity.support_recovery_link'),
        targetService: z.literal('svc-identity'),
        targetId: z.string().guid(),
        expectedVersion: z.literal('1'),
        payloadHash: z.string(),
      })
      .strict(),
  })
  .strict();
export type SupportRecoveryCase = z.infer<typeof supportRecoveryCaseSchema>;
export const supportRecoveryRedeemSchema = z.object({ recovered: z.literal(true) }).strict();
export const freezeLinkRedeemSchema = z
  .object({ frozen: z.literal(true), since: z.string(), firstUse: z.boolean(), frozenNow: z.boolean() })
  .strict();
export const SERVICE_MAIL_PATH = '/internal/mail' as const;
export const serviceMailPurposeSchema = z.enum(['withdraw-address-approval', 'support-chat-email']);
export type ServiceMailPurpose = z.infer<typeof serviceMailPurposeSchema>;
export const serviceMailRequestSchema = z
  .object({
    key: z
      .string()
      .min(8)
      .max(200)
      .regex(/^[A-Za-z0-9:._-]+$/),
    userId: z.string().guid(),
    purpose: serviceMailPurposeSchema,
    token: z
      .string()
      .min(16)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/),
    detail: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[A-Za-z0-9 .:,()_-]+$/)
      .optional(),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type ServiceMailRequest = z.infer<typeof serviceMailRequestSchema>;
export const serviceMailAcceptedSchema = z.object({ accepted: z.literal(true), mailId: z.string().guid() }).strict();
export type ServiceMailAccepted = z.infer<typeof serviceMailAcceptedSchema>;
export const TRUSTED_DEVICE_READ_PATH = '/internal/trusted-devices/:userId/:deviceId' as const;
export function trustedDeviceReadPath(userId: string, deviceId: string): string {
  return `/internal/trusted-devices/${encodeURIComponent(userId)}/${encodeURIComponent(deviceId)}`;
}
export const trustedDeviceTrustedBySchema = z.enum(['sign-up', 'sign-in', 'approval']);
export type TrustedDeviceTrustedBy = z.infer<typeof trustedDeviceTrustedBySchema>;
export const trustedDeviceStateSchema = z
  .object({
    live: z.boolean(),
    trustedBy: trustedDeviceTrustedBySchema.nullable(),
    newDeviceCheck: z.enum(['on', 'off']),
  })
  .strict();
export type TrustedDeviceState = z.infer<typeof trustedDeviceStateSchema>;
export const WALLET_SIGNATURE_VERIFY_PATH = '/internal/wallet-signatures/verify' as const;
export const walletSignatureVerifyRequestSchema = z
  .object({
    userId: z.string().guid(),
    message: z.string().min(1).max(4096),
    signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
  })
  .strict();
export type WalletSignatureVerifyRequest = z.infer<typeof walletSignatureVerifyRequestSchema>;
export const walletSignatureVerifySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('linked'), address: z.string().regex(/^0x[0-9a-f]{40}$/) }).strict(),
  z.object({ state: z.literal('no_wallet') }).strict(),
  z.object({ state: z.literal('not_linked') }).strict(),
  z.object({ state: z.literal('account_inactive') }).strict(),
  z.object({ state: z.literal('invalid') }).strict(),
]);
export type WalletSignatureVerify = z.infer<typeof walletSignatureVerifySchema>;

export const LINKED_WALLETS_PATH = '/internal/linked-wallets' as const;
export const linkedWalletsRequestSchema = z.object({ userId: z.string().guid() }).strict();
export type LinkedWalletsRequest = z.infer<typeof linkedWalletsRequestSchema>;
export const linkedWalletsSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('usable'),
      wallets: z.array(z.object({ address: z.string().regex(/^0x[0-9a-f]{40}$/), linkedAt: z.string().datetime() }).strict()),
    })
    .strict(),
  z.object({ state: z.literal('account_inactive') }).strict(),
]);
export type LinkedWallets = z.infer<typeof linkedWalletsSchema>;

export const AGENT_KEY_READ_PATH = '/internal/agent-keys/read' as const;
export const agentKeyReadRequestSchema = z.object({ userId: z.string().guid(), keyId: z.string().guid() }).strict();
export type AgentKeyReadRequest = z.infer<typeof agentKeyReadRequestSchema>;
export const agentKeyReadSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('found'),
      keyId: z.string().guid(),
      kind: z.enum(['personal', 'agent']),
      scopes: z.array(z.string().min(1).max(64)).max(200),
      revoked: z.boolean(),
      expiresAt: z.string().datetime().nullable().optional(),
    })
    .strict(),
  z.object({ state: z.literal('none') }).strict(),
]);
export type AgentKeyRead = z.infer<typeof agentKeyReadSchema>;

export const AGENT_KEY_CALLS_PATH = '/internal/agent-keys/calls' as const;
export const agentKeyCallsRequestSchema = z
  .object({ userId: z.string().guid(), keyId: z.string().guid(), limit: z.number().int().min(1).max(API_KEY_CALL_LIMIT_MAX) })
  .strict();
export type AgentKeyCallsRequest = z.infer<typeof agentKeyCallsRequestSchema>;
export const agentKeyCallsSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('found'), keyId: z.string().guid(), asOf: z.string().datetime(), calls: z.array(apiKeyCallSchema) }).strict(),
  z.object({ state: z.literal('none') }).strict(),
]);
export type AgentKeyCalls = z.infer<typeof agentKeyCallsSchema>;
export const SECURITY_LOCK_UNLOCK_STEP_UP_SCOPE = 'identity.step_up.security_lock_unlock' as const;
export const SECURITY_LOCK_UNLOCK_STEP_UP_PURPOSE = 'account.securityLock.unlock' as const;

/**
 * The perk table other services query (§4.1). Machine-readable on purpose:
 * svc-trade reads `feeDiscountBps` and applies it without knowing what a rank
 * means, which is why rank can be re-tuned without touching a second service.
 */
export const rankPerksSchema = z.object({
  feeDiscountBps: z.number().int().min(0).max(10_000),
  p2pLimitMultiplier: z.number().min(1),
  copyFollowerCap: z.number().int().min(0),
  lobbyHostRights: z.boolean(),
  cardTier: z.enum(['none', 'standard', 'metal', 'obsidian']),
  otcAccess: z.boolean(),
  launchpadTier: z.number().int().min(0),
});
export type RankPerks = z.infer<typeof rankPerksSchema>;

export const rankStateSchema = z.object({
  userId: z.string().guid(),
  rank: z.number().int().min(0),
  xp: z.string(),
  seasonXp: z.string(),
  nextRankAt: z.string().nullable(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type RankState = z.infer<typeof rankStateSchema>;

export const getRankInput = z.object({ userId: z.string().guid() });
export const getPerksInput = z.object({ userId: z.string().guid() });

export const awardXpInput = z.object({
  userId: z.string().guid(),
  sourceModule: z.string().min(1),
  action: z.string().min(1),
  xpDelta: z.number().int(),
  idempotencyKey: z.string().min(8),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export const principalSummarySchema = z.object({
  userId: z.string().guid(),
  handle: z.string(),
  tier: kycTierSchema,
  region: z.string().length(2).nullable(),
  rank: z.number().int(),
  modes: z.array(z.enum(['trader', 'merchant', 'creator', 'student'])),
  blueprintId: z.string().guid().nullable(),
});
export type PrincipalSummary = z.infer<typeof principalSummarySchema>;

export interface IdentityContract {
  rank: {
    get(input: z.infer<typeof getRankInput>): Promise<RankState>;
    perks(input: z.infer<typeof getPerksInput>): Promise<RankPerks>;
    awardXp(input: z.infer<typeof awardXpInput>): Promise<RankState>;
  };
  me(): Promise<PrincipalSummary>;
}

export const BASE_PERKS: RankPerks = {
  feeDiscountBps: 0,
  p2pLimitMultiplier: 1,
  copyFollowerCap: 0,
  lobbyHostRights: false,
  cardTier: 'none',
  otcAccess: false,
  launchpadTier: 0,
};

export const subAccountOwnershipSchema = z.object({
  id: z.string().guid(),
  parentUserId: z.string().guid(),
  revoked: z.boolean(),
});
export type SubAccountOwnership = z.infer<typeof subAccountOwnershipSchema>;

export const apiKeyOwnershipSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  revoked: z.boolean(),
});
export type ApiKeyOwnership = z.infer<typeof apiKeyOwnershipSchema>;

export const sessionOwnershipSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  revoked: z.boolean(),
});
export type SessionOwnership = z.infer<typeof sessionOwnershipSchema>;

export const ANTI_PHISHING_CODE_PATTERN = /^[A-Za-z0-9]{4,20}$/;
export const ANTI_PHISHING_STEP_UP_SCOPE = 'identity.step_up.anti_phishing_set' as const;
export const ANTI_PHISHING_STEP_UP_PURPOSE = 'account.antiPhishing.set' as const;
export const antiPhishingCodeSchema = z.object({
  code: z.string().nullable(),
  updatedAt: z.string().datetime({ offset: true }).nullable(),
});
export type AntiPhishingCodeView = z.infer<typeof antiPhishingCodeSchema>;
export const antiPhishingSetResultSchema = antiPhishingCodeSchema.extend({ changed: z.boolean() });
export type AntiPhishingSetResult = z.infer<typeof antiPhishingSetResultSchema>;

export const serverTimeSchema = z.object({ now: z.string().datetime({ offset: true }) });
export type ServerTime = z.infer<typeof serverTimeSchema>;
export const TOTP_STEP_SECONDS = 30;
