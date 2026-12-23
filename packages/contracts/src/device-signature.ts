import { z } from 'zod';

export const HYBRID_ALG = 'mldsa65+p256.v1' as const;
export const HYBRID_ALGS = [HYBRID_ALG] as const;
export type HybridAlg = (typeof HYBRID_ALGS)[number];

export const MLDSA65_PUBLIC_KEY_B64URL_LENGTH = 2603;
export const MLDSA65_SIGNATURE_B64URL_LENGTH = 4412;

const b64url = (length: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${length}}$`));

export const p256PublicJwkSchema = z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: b64url(43), y: b64url(43) }).strict();
export type P256PublicJwk = z.infer<typeof p256PublicJwkSchema>;

export const hybridPublicKeySchema = z
  .object({ alg: z.enum(HYBRID_ALGS), mldsa: b64url(MLDSA65_PUBLIC_KEY_B64URL_LENGTH), p256: p256PublicJwkSchema })
  .strict();
export type HybridPublicKey = z.infer<typeof hybridPublicKeySchema>;

export const hybridSignatureSchema = z
  .object({ alg: z.enum(HYBRID_ALGS), mldsa: b64url(MLDSA65_SIGNATURE_B64URL_LENGTH), p256: b64url(86) })
  .strict();
export type HybridSignature = z.infer<typeof hybridSignatureSchema>;

export function hybridSignedText(alg: HybridAlg, message: string): string {
  return `INTAFACED hybrid signature\nalg:${alg}\n${message}`;
}

export function hybridKeyMaterial(key: HybridPublicKey): string {
  return `${key.alg}.${key.mldsa}.${key.p256.x}.${key.p256.y}`;
}

export async function hybridKeyFingerprint(key: HybridPublicKey): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(hybridKeyMaterial(key)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const DEVICE_SIGNED_ACTIONS = {
  'bank.step_up.ramps.setWithdrawDestination': 'address',
  'pay.step_up.payoutDestination.set': 'address',
  'trade.step_up.venue.agentAccount': 'agent-key',
  'trade.step_up.venue.agentConnect': 'agent-key',
  'trade.step_up.venue.agentLimits': 'agent-key',
  'agents.step_up.own.limits': 'agent-key',
  'identity.step_up.trusted_device_approve': 'new-device',
  'identity.step_up.recovery_key_change': 'recovery',
} as const satisfies Readonly<Record<string, 'address' | 'agent-key' | 'new-device' | 'recovery'>>;
export type DeviceSignedScope = keyof typeof DEVICE_SIGNED_ACTIONS;

export function isDeviceSignedScope(scope: string): scope is DeviceSignedScope {
  return Object.prototype.hasOwnProperty.call(DEVICE_SIGNED_ACTIONS, scope);
}

export const DEVICE_KEY_STEP_UP_SCOPE = 'identity.step_up.device_key_add' as const;
export const DEVICE_KEY_STEP_UP_PURPOSE = 'account.deviceKey.add' as const;

export function deviceApprovalMessage(input: { keyId: string; challengeId: string; scope: string; payloadHash: string }): string {
  return [
    'INTAFACED device approval v1',
    `device-key:${input.keyId.toLowerCase()}`,
    `challenge:${input.challengeId.toLowerCase()}`,
    `scope:${input.scope}`,
    `payload:${input.payloadHash}`,
  ].join('\n');
}

export function deviceKeyProofMessage(input: { fingerprint: string; clientRequestId: string }): string {
  return ['INTAFACED device key v1', `fingerprint:${input.fingerprint}`, `request:${input.clientRequestId}`].join('\n');
}

export const deviceApprovalSchema = z.object({ keyId: z.string().guid(), signature: hybridSignatureSchema }).strict();
export type DeviceApproval = z.infer<typeof deviceApprovalSchema>;

export const WITHDRAW_TOKEN_APPROVAL = { scope: 'identity.auth.stepUp', payloadHash: 'trade:withdraw' } as const;

export type DeviceApprovalBinding = { readonly scope: string; readonly payloadHash: string };

export const withdrawTokenApprovalSchema = deviceApprovalSchema.extend({ challengeId: z.string().guid() }).strict();
export type WithdrawTokenApproval = z.infer<typeof withdrawTokenApprovalSchema>;

export const deviceSigningStateSchema = z.discriminatedUnion('required', [
  z.object({ required: z.literal(true), keyId: z.string().guid(), alg: z.enum(HYBRID_ALGS) }).strict(),
  z.object({ required: z.literal(false) }).strict(),
]);
export type DeviceSigningState = z.infer<typeof deviceSigningStateSchema>;

export const deviceKeyViewSchema = z
  .object({
    key: z
      .object({
        id: z.string().guid(),
        alg: z.enum(HYBRID_ALGS),
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
        createdAt: z.string().datetime({ offset: true }),
      })
      .strict()
      .nullable(),
    trustedDevice: z.boolean(),
  })
  .strict();
export type DeviceKeyView = z.infer<typeof deviceKeyViewSchema>;

export const DEVICE_SIGNATURE_REFUSALS = [
  'identity.device_signature_required',
  'identity.device_signature_invalid',
  'identity.device_key_exists',
  'identity.device_key_invalid',
  'identity.device_not_trusted',
] as const;
export type DeviceSignatureRefusal = (typeof DEVICE_SIGNATURE_REFUSALS)[number];
