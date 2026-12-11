import { z } from 'zod';
import {
  HYBRID_ALG,
  hybridKeyFingerprint,
  hybridPublicKeySchema,
  hybridSignatureSchema,
  type HybridPublicKey,
} from './device-signature.js';

export const RECOVERY_KEY_KINDS = ['key', 'passkey', 'guardian'] as const;
export type RecoveryKeyKind = (typeof RECOVERY_KEY_KINDS)[number];

export const RECOVERY_KEY_STEP_UP_SCOPE = 'identity.step_up.recovery_key_change' as const;
export const RECOVERY_KEY_STEP_UP_PURPOSE = 'account.recoveryKey.change' as const;
export const RECOVERY_KEY_CHANGES = ['add', 'revoke', 'plan'] as const;
export type RecoveryKeyChange = (typeof RECOVERY_KEY_CHANGES)[number];

const base64url = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const recoveryPublicJwkSchema = z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: base64url, y: base64url }).strict();
export type RecoveryPublicJwk = z.infer<typeof recoveryPublicJwkSchema>;

export const RECOVERY_P256_ALG = 'p256.v1' as const;
export const RECOVERY_KEY_ALGS = [RECOVERY_P256_ALG, HYBRID_ALG] as const;
export type RecoveryKeyAlg = (typeof RECOVERY_KEY_ALGS)[number];

export const recoveryPublicKeySchema = z.union([hybridPublicKeySchema, recoveryPublicJwkSchema]);
export type RecoveryPublicKey = z.infer<typeof recoveryPublicKeySchema>;

export function isHybridRecoveryKey(key: RecoveryPublicKey): key is HybridPublicKey {
  return 'alg' in key;
}

export function recoveryKeyAlg(key: RecoveryPublicKey): RecoveryKeyAlg {
  return isHybridRecoveryKey(key) ? key.alg : RECOVERY_P256_ALG;
}

export async function recoveryPublicKeyFingerprint(key: RecoveryPublicKey): Promise<string> {
  return isHybridRecoveryKey(key) ? hybridKeyFingerprint(key) : recoveryKeyFingerprint(key);
}

export const RECOVERY_FINGERPRINT_RE = /^[0-9a-f]{64}$/;
export const RECOVERY_LABEL_MAX = 64;
export const RECOVERY_HANDLE_RE = /^[a-zA-Z0-9_]{3,32}$/;

export function recoveryKeyMaterial(jwk: RecoveryPublicJwk): string {
  return `p256.${jwk.x}.${jwk.y}`;
}

export async function recoveryKeyFingerprint(jwk: RecoveryPublicJwk): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(recoveryKeyMaterial(jwk)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function recoveryPlanTarget(heirHandle: string, threshold: number): string {
  return `plan:${heirHandle.replace(/^@/, '').toLowerCase()}:${threshold}`;
}

export const recoveryKeyRowSchema = z
  .object({
    id: z.string().guid(),
    kind: z.enum(RECOVERY_KEY_KINDS),
    alg: z.enum(RECOVERY_KEY_ALGS).optional(),
    label: z.string(),
    fingerprint: z.string().regex(RECOVERY_FINGERPRINT_RE),
    createdAt: z.string().datetime({ offset: true }),
    revokedAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type RecoveryKeyRow = z.infer<typeof recoveryKeyRowSchema>;

export const recoveryViewSchema = z
  .object({
    heir: z.object({ handle: z.string(), active: z.boolean() }).strict().nullable(),
    threshold: z.number().int().min(1).nullable(),
    keys: z.array(recoveryKeyRowSchema),
    activeKeys: z.number().int().min(0),
    ready: z.boolean(),
    missing: z.array(z.enum(['heir', 'threshold', 'keys'])),
  })
  .strict();
export type RecoveryView = z.infer<typeof recoveryViewSchema>;

export const RECOVERY_REFUSAL_CODES = [
  'identity.recovery_staff_forbidden',
  'identity.recovery_key_invalid',
  'identity.recovery_key_revoked',
  'identity.recovery_key_not_found',
  'identity.recovery_kind_not_wired',
  'identity.recovery_heir_unknown',
  'identity.recovery_heir_self',
  'identity.recovery_threshold_too_high',
] as const;
export type RecoveryRefusalCode = (typeof RECOVERY_REFUSAL_CODES)[number];

export const DEATH_NOTICE_STATES = ['received', 'confirmed', 'rejected'] as const;
export const DEATH_NOTICE_REPORTERS = ['executor', 'administrator', 'family', 'other'] as const;
export const DEATH_NOTICE_CONFIRM_ACTION_TYPE = 'identity.death_notice_confirm' as const;
export const DEATH_NOTICE_TARGET_SERVICE = 'svc-identity' as const;
export const DEATH_NOTICE_VERSION = '1' as const;

export const deathNoticeViewSchema = z
  .object({
    noticeId: z.string().guid(),
    userId: z.string().guid(),
    caseRef: z.string(),
    status: z.enum(DEATH_NOTICE_STATES),
    reporterKind: z.enum(DEATH_NOTICE_REPORTERS),
    evidenceDocumentIds: z.array(z.string().guid()),
    recordedBy: z.string().guid(),
    receivedAt: z.string().datetime({ offset: true }),
    decidedAt: z.string().datetime({ offset: true }).nullable(),
    decidedBy: z.string().guid().nullable(),
    approvedBy: z.string().guid().nullable(),
    approvalProposal: z
      .object({
        actionType: z.literal(DEATH_NOTICE_CONFIRM_ACTION_TYPE),
        targetService: z.literal(DEATH_NOTICE_TARGET_SERVICE),
        targetId: z.string().guid(),
        expectedVersion: z.literal(DEATH_NOTICE_VERSION),
        payloadHash: z.string(),
      })
      .strict(),
  })
  .strict();
export type DeathNoticeView = z.infer<typeof deathNoticeViewSchema>;

export function recoveryClaimMessage(claim: { userId: string; heirUserId: string; claimId: string }): string {
  return [
    'INTAFACED recovery claim v1',
    `account:${claim.userId.toLowerCase()}`,
    `heir:${claim.heirUserId.toLowerCase()}`,
    `claim:${claim.claimId.toLowerCase()}`,
  ].join('\n');
}

export const RECOVERY_CLAIM_VERIFY_PATH = '/internal/recovery-claims/verify' as const;

export const RECOVERY_ESTATES_PATH = '/internal/recovery-claims/estates/:heirUserId' as const;
export function recoveryEstatesPath(heirUserId: string): string {
  return `/internal/recovery-claims/estates/${encodeURIComponent(heirUserId)}`;
}
export const recoveryEstateSchema = z
  .object({
    userId: z.string().guid(),
    handle: z.string(),
    noticeId: z.string().guid(),
    threshold: z.number().int().min(1),
    liveKeys: z.number().int().min(0),
  })
  .strict();
export type RecoveryEstate = z.infer<typeof recoveryEstateSchema>;
export const recoveryEstatesSchema = z.object({ estates: z.array(recoveryEstateSchema) }).strict();
export const RECOVERY_CLAIM_SIGNATURES_MAX = 32;

export const recoveryClaimSignatureSchema = z.union([
  z.object({ publicKey: hybridPublicKeySchema, signature: hybridSignatureSchema }).strict(),
  z.object({ publicKey: recoveryPublicJwkSchema, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) }).strict(),
]);
export type RecoveryClaimSignature = z.infer<typeof recoveryClaimSignatureSchema>;
export const recoveryClaimVerifyRequestSchema = z
  .object({
    userId: z.string().guid(),
    heirUserId: z.string().guid(),
    claimId: z.string().guid(),
    signatures: z.array(recoveryClaimSignatureSchema).min(1).max(RECOVERY_CLAIM_SIGNATURES_MAX),
  })
  .strict();
export type RecoveryClaimVerifyRequest = z.infer<typeof recoveryClaimVerifyRequestSchema>;

export const RECOVERY_CLAIM_REFUSALS = [
  'identity.recovery_notice_unconfirmed',
  'identity.recovery_account_changed',
  'identity.recovery_changed_after_notice',
  'identity.recovery_heir_mismatch',
  'identity.recovery_heir_inactive',
  'identity.recovery_threshold_unset',
  'identity.recovery_key_unknown',
  'identity.recovery_key_revoked',
  'identity.recovery_signature_invalid',
  'identity.recovery_signatures_short',
] as const;
export type RecoveryClaimRefusal = (typeof RECOVERY_CLAIM_REFUSALS)[number];

export const recoveryClaimVerdictSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      noticeId: z.string().guid(),
      threshold: z.number().int().min(1),
      signerKeyIds: z.array(z.string().guid()),
    })
    .strict(),
  z.object({ ok: z.literal(false), code: z.enum(RECOVERY_CLAIM_REFUSALS) }).strict(),
]);
export type RecoveryClaimVerdict = z.infer<typeof recoveryClaimVerdictSchema>;
