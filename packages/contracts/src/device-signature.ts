/**
 * Hybrid device signatures: an ML-DSA-65 key and a P-256 key, made together in the person's browser, that sign
 * the same bytes. A verifier accepts only when both halves verify, so the pair holds while either algorithm holds: P-256
 * against today's attacks, ML-DSA-65 (FIPS 204) against a future quantum computer.
 *
 * Every stored key and every signature names its algorithm (`alg`). A verifier refuses an algorithm it does not know, so
 * a later pair is added beside this one, and moved to, without anyone redoing anything by hand.
 *
 * Two uses: a trusted device's signing key, which signs the step-up of the sensitive actions below, and a recovery key
 * (`identity-recovery.ts`), which signs a recovery claim. Nothing here signs or verifies; the browser signs
 * (`apps/customer/src/shared/hybrid-key.ts`) and svc-identity verifies (`services/svc-identity/src/auth/hybrid-signature.ts`).
 */
import { z } from 'zod';

/** ML-DSA-65 and ECDSA P-256 with SHA-256, both over `hybridSignedText(alg, message)`. */
export const HYBRID_ALG = 'mldsa65+p256.v1' as const;
/** The one hybrid pair verifiers accept today. A new pair is added here first. */
export const HYBRID_ALGS = [HYBRID_ALG] as const;
export type HybridAlg = (typeof HYBRID_ALGS)[number];

/** ML-DSA-65 sizes (FIPS 204), as unpadded base64url: a 1952-byte public key and a 3309-byte signature. */
export const MLDSA65_PUBLIC_KEY_B64URL_LENGTH = 2603;
export const MLDSA65_SIGNATURE_B64URL_LENGTH = 4412;

const b64url = (length: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${length}}$`));

/** The P-256 half of a key: these four members only, so a private `d` sent by mistake is refused, never dropped. */
export const p256PublicJwkSchema = z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: b64url(43), y: b64url(43) }).strict();
export type P256PublicJwk = z.infer<typeof p256PublicJwkSchema>;

export const hybridPublicKeySchema = z
  .object({ alg: z.enum(HYBRID_ALGS), mldsa: b64url(MLDSA65_PUBLIC_KEY_B64URL_LENGTH), p256: p256PublicJwkSchema })
  .strict();
export type HybridPublicKey = z.infer<typeof hybridPublicKeySchema>;

/** Both halves, each over the same text. The P-256 half is r and s as Web Crypto writes them (64 bytes). */
export const hybridSignatureSchema = z
  .object({ alg: z.enum(HYBRID_ALGS), mldsa: b64url(MLDSA65_SIGNATURE_B64URL_LENGTH), p256: b64url(86) })
  .strict();
export type HybridSignature = z.infer<typeof hybridSignatureSchema>;

/**
 * What both halves sign: the algorithm id first, so a signature made for one pair can never be read as another's, and
 * the halves cannot be split off and replayed as a plain P-256 or ML-DSA signature of the message.
 */
export function hybridSignedText(alg: HybridAlg, message: string): string {
  return `INTAFACED hybrid signature\nalg:${alg}\n${message}`;
}

/** The bytes a hybrid key's fingerprint is taken over: one line, so a key can never be read two ways. */
export function hybridKeyMaterial(key: HybridPublicKey): string {
  return `${key.alg}.${key.mldsa}.${key.p256.x}.${key.p256.y}`;
}

/** Hex SHA-256 of the key's public material, computed with Web Crypto so the browser and the service agree. */
export async function hybridKeyFingerprint(key: HybridPublicKey): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(hybridKeyMaterial(key)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The step-ups a device that holds a signing key must also sign with it: changing a withdrawal or payout
 * address, approving a new trading (agent) key, approving a sign-in on a new device, and changing account recovery.
 * The passkey or authenticator code each already asks for is still asked for; the device signature is on top of it.
 */
export const DEVICE_SIGNED_ACTIONS = {
  'bank.step_up.ramps.setWithdrawDestination': 'address',
  'pay.step_up.payoutDestination.set': 'address',
  'trade.step_up.venue.agentAccount': 'agent-key',
  'trade.step_up.venue.agentConnect': 'agent-key',
  'identity.step_up.trusted_device_approve': 'new-device',
  'identity.step_up.recovery_key_change': 'recovery',
} as const satisfies Readonly<Record<string, 'address' | 'agent-key' | 'new-device' | 'recovery'>>;
export type DeviceSignedScope = keyof typeof DEVICE_SIGNED_ACTIONS;

export function isDeviceSignedScope(scope: string): scope is DeviceSignedScope {
  return Object.prototype.hasOwnProperty.call(DEVICE_SIGNED_ACTIONS, scope);
}

/** The step-up that adding this device's signing key spends. */
export const DEVICE_KEY_STEP_UP_SCOPE = 'identity.step_up.device_key_add' as const;
export const DEVICE_KEY_STEP_UP_PURPOSE = 'account.deviceKey.add' as const;

/**
 * What a device signs to approve one step-up: its own key, the step-up and the exact payload that step-up binds. The key
 * and the step-up are each bound to one account by identity, so the account is not repeated here.
 */
export function deviceApprovalMessage(input: { keyId: string; challengeId: string; scope: string; payloadHash: string }): string {
  return [
    'INTAFACED device approval v1',
    `device-key:${input.keyId.toLowerCase()}`,
    `challenge:${input.challengeId.toLowerCase()}`,
    `scope:${input.scope}`,
    `payload:${input.payloadHash}`,
  ].join('\n');
}

/**
 * What a new key signs when it is added, so only a browser holding both private halves can add it. The step-up it is
 * added with binds the account and this fingerprint.
 */
export function deviceKeyProofMessage(input: { fingerprint: string; clientRequestId: string }): string {
  return ['INTAFACED device key v1', `fingerprint:${input.fingerprint}`, `request:${input.clientRequestId}`].join('\n');
}

/** A device signature on one step-up, sent with `stepUp.complete`. */
export const deviceApprovalSchema = z.object({ keyId: z.string().guid(), signature: hybridSignatureSchema }).strict();
export type DeviceApproval = z.infer<typeof deviceApprovalSchema>;

/**
 * What a device signs, over `deviceApprovalMessage` with the single-use challenge, to take the short token that changes a
 * withdrawal address or sends money out (`auth.stepUp`).
 */
export const WITHDRAW_TOKEN_APPROVAL = { scope: 'identity.auth.stepUp', payloadHash: 'trade:withdraw' } as const;

/**
 * The scope and payload a device signature over a `deviceKey.challenge` challenge binds: `WITHDRAW_TOKEN_APPROVAL` for the
 * withdrawal token, or an action type and its payload hash for `actionApproval.createSamePerson`.
 */
export type DeviceApprovalBinding = { readonly scope: string; readonly payloadHash: string };

/** A device signature on `auth.stepUp`, with the challenge from `deviceKey.challenge` it signs. */
export const withdrawTokenApprovalSchema = deviceApprovalSchema.extend({ challengeId: z.string().guid() }).strict();
export type WithdrawTokenApproval = z.infer<typeof withdrawTokenApprovalSchema>;

/** What `stepUp.begin` says about this device: `required` names the key the step-up must be signed with. */
export const deviceSigningStateSchema = z.discriminatedUnion('required', [
  z.object({ required: z.literal(true), keyId: z.string().guid(), alg: z.enum(HYBRID_ALGS) }).strict(),
  z.object({ required: z.literal(false) }).strict(),
]);
export type DeviceSigningState = z.infer<typeof deviceSigningStateSchema>;

/** The current device's key as the Security page shows it. */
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
    /** False when this session is not on a trusted device, so no key can be added here. */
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
