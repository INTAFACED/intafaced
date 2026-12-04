/**
 * A trusted device's hybrid signing key. The browser makes an ML-DSA-65 key and a P-256 key together and adds
 * their public halves here, bound to the trusted device the session is signed in on. From then on, every step-up of a
 * sensitive action that session (or any later session on that device) confirms must also be signed by that key, and
 * identity mints the approval only when both halves verify (`CustomerStepUpService.complete`).
 *
 * Adding a key spends the security step-up `device_key_add` for that key's fingerprint, and the key proves itself by
 * signing `deviceKeyProofMessage` with both halves, so only a browser holding both private halves can add it. A device
 * holds one live key: the same key again answers the view unchanged, a different one is refused, and removing the device
 * ends its key with it. A device that holds no key approves as it always did.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import {
  DEVICE_KEY_STEP_UP_SCOPE,
  HYBRID_ALGS,
  deviceKeyProofMessage,
  hybridPublicKeySchema,
  type DeviceKeyView,
  type DeviceSignatureRefusal,
  type HybridAlg,
  type HybridPublicKey,
} from '@intafaced/contracts/device-signature';
import { hybridFingerprintOf, verifyHybrid } from './hybrid-signature.js';
import { SecurityStepUpError, type SecurityStepUp, type SecurityStepUpPrincipal } from './security-step-up.js';

export class DeviceKeyError extends Error {
  constructor(
    readonly code: DeviceSignatureRefusal,
    message: string = DEVICE_KEY_COPY[code],
  ) {
    super(message);
    this.name = 'DeviceKeyError';
  }
}

export const DEVICE_KEY_COPY: Readonly<Record<DeviceSignatureRefusal, string>> = {
  'identity.device_signature_required':
    'This device holds a signing key, so this confirmation must be signed by it. Confirm again in the browser that made the key.',
  'identity.device_signature_invalid': 'This device’s signature on the confirmation did not verify. Nothing was approved.',
  'identity.device_key_exists': 'This device already holds a signing key. Remove the device and sign in again to make a new one.',
  'identity.device_key_invalid': 'That is not a signing key this service can use. Make a new one on this page.',
  'identity.device_not_trusted': 'Add a signing key from a session on a trusted device.',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LiveKeyRow = z.object({ id: z.string(), alg: z.enum(HYBRID_ALGS), public_key: hybridPublicKeySchema });
const DeviceRow = z.object({ id: z.string() });
const KeyViewRow = z.object({ id: z.string(), alg: z.enum(HYBRID_ALGS), fingerprint: z.string(), created_at: z.date() });
const UserStatusRow = z.object({ status: z.string() });
const FingerprintRow = z.object({ fingerprint: z.string() });

export type LiveDeviceKey = { readonly id: string; readonly alg: HybridAlg; readonly publicKey: HybridPublicKey };

/**
 * The live signing key of the live trusted device this session is signed in on, or null. A session that is not on a
 * trusted device, a removed or lapsed device, and a revoked key all read as no key.
 */
export async function liveDeviceKeyOfSession(
  q: Queryable,
  input: { userId: string; sessionId: string; now: Date },
): Promise<LiveDeviceKey | null> {
  if (!UUID_RE.test(input.sessionId)) return null;
  const [row] = LiveKeyRow.array().parse(
    await q`
    SELECT k.id, k.alg, k.public_key
      FROM sessions s
      JOIN trusted_devices t ON t.id = s.trusted_device_id
      JOIN device_signing_keys k ON k.trusted_device_id = t.id AND k.revoked_at IS NULL
     WHERE s.id = ${input.sessionId} AND s.user_id = ${input.userId} AND k.user_id = ${input.userId}
       AND t.removed_at IS NULL AND (t.trusted_until IS NULL OR t.trusted_until > ${input.now})`,
  );
  return row ? { id: row.id, alg: row.alg, publicKey: row.public_key } : null;
}

async function trustedDeviceOfSession(q: Queryable, input: { userId: string; sessionId: string; now: Date }): Promise<string | null> {
  if (!UUID_RE.test(input.sessionId)) return null;
  const [row] = DeviceRow.array().parse(
    await q`
    SELECT t.id FROM sessions s JOIN trusted_devices t ON t.id = s.trusted_device_id
     WHERE s.id = ${input.sessionId} AND s.user_id = ${input.userId} AND s.revoked = false AND s.expires_at > ${input.now}
       AND t.removed_at IS NULL AND (t.trusted_until IS NULL OR t.trusted_until > ${input.now})`,
  );
  return row?.id ?? null;
}

export class DeviceKeys {
  constructor(
    private readonly sql: Sql,
    private readonly stepUp: Pick<SecurityStepUp, 'require'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** This session's device: whether it is trusted, and its live key. */
  async view(principal: SecurityStepUpPrincipal, q: Queryable = this.sql): Promise<DeviceKeyView> {
    refuseDelegated(principal);
    const now = this.now();
    const device = await trustedDeviceOfSession(q, { userId: principal.userId, sessionId: principal.sid, now });
    if (!device) return { key: null, trustedDevice: false };
    const [key] = KeyViewRow.array().parse(
      await q`
      SELECT id, alg, fingerprint, created_at FROM device_signing_keys
       WHERE trusted_device_id = ${device} AND user_id = ${principal.userId} AND revoked_at IS NULL`,
    );
    return {
      key: key ? { id: key.id, alg: key.alg, fingerprint: key.fingerprint, createdAt: key.created_at.toISOString() } : null,
      trustedDevice: true,
    };
  }

  /**
   * Add this device's key. Everything that would refuse is checked before the step-up, so a refusal spends no
   * confirmation, and again under the account's row lock after it.
   */
  async add(
    principal: SecurityStepUpPrincipal,
    input: { publicKey: unknown; proof: unknown; clientRequestId: string; stepUpApprovalId?: string | null },
  ): Promise<DeviceKeyView> {
    refuseDelegated(principal);
    const checked = await hybridFingerprintOf(input.publicKey);
    if (!checked) throw new DeviceKeyError('identity.device_key_invalid');
    const { key, fingerprint } = checked;
    const proofText = deviceKeyProofMessage({ fingerprint, clientRequestId: input.clientRequestId });
    if (!verifyHybrid(key, proofText, input.proof)) throw new DeviceKeyError('identity.device_key_invalid');

    const deviceTakingKey = async (tx: Queryable): Promise<string | null> => {
      const [user] = UserStatusRow.array().parse(await tx`SELECT status FROM users WHERE id = ${principal.userId} FOR UPDATE`);
      if (!user || user.status !== 'active') throw new DeviceKeyError('identity.device_not_trusted');
      const device = await trustedDeviceOfSession(tx, { userId: principal.userId, sessionId: principal.sid, now: this.now() });
      if (!device) throw new DeviceKeyError('identity.device_not_trusted');
      const [live] = FingerprintRow.array().parse(
        await tx`SELECT fingerprint FROM device_signing_keys WHERE trusted_device_id = ${device} AND revoked_at IS NULL`,
      );
      if (live && live.fingerprint === fingerprint) return null;
      if (live) throw new DeviceKeyError('identity.device_key_exists');
      return device;
    };
    if ((await transaction(this.sql, deviceTakingKey)) === null) return this.view(principal);
    await this.stepUp.require(
      principal,
      DEVICE_KEY_STEP_UP_SCOPE,
      { fingerprint, clientRequestId: input.clientRequestId },
      input.stepUpApprovalId,
    );
    return transaction(this.sql, async (tx) => {
      const device = await deviceTakingKey(tx);
      if (device !== null) {
        await tx`
          INSERT INTO device_signing_keys (user_id, trusted_device_id, alg, public_key, fingerprint, client_request_id, created_at)
          VALUES (${principal.userId}, ${device}, ${key.alg}, ${tx.json({ alg: key.alg, mldsa: key.mldsa, p256: { ...key.p256 } })}, ${fingerprint}, ${input.clientRequestId}, ${this.now()})`;
      }
      return this.view(principal, tx);
    });
  }
}

function refuseDelegated(principal: SecurityStepUpPrincipal): void {
  if (principal.kid || principal.sub_account) throw new SecurityStepUpError('identity.delegated_refused');
}
