import type { Sql } from 'postgres';
import { createHash, randomBytes } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import type {
  KycSelfie,
  KycSelfieDecision,
  KycSelfieForCompliance,
  KycSelfieHandoff,
  KycSelfieHandoffCheck,
  KycSelfieRead,
} from '@intafaced/contracts/identity-kyc-selfie';
import type { KycProfileUploadCaps } from '@intafaced/contracts/identity-kyc-profile';
import type { KycDocumentVault } from './document-store.js';
import { assertWithinUploadCaps } from './profile.js';
import { assertNotOwnKyc } from '../auth/auth-service.js';

export type KycSelfieErrorCode =
  | 'kyc.selfie_type'
  | 'kyc.handoff_unset'
  | 'kyc.handoff_unknown'
  | 'kyc.handoff_used'
  | 'kyc.handoff_expired'
  | 'kyc.selfie_unconfigured'
  | 'kyc.selfie_unknown'
  | 'kyc.selfie_decided';

export class KycSelfieError extends Error {
  constructor(
    message: string,
    readonly code: KycSelfieErrorCode,
  ) {
    super(message);
    this.name = 'KycSelfieError';
  }
}

const ACTION = /^[a-z][a-z0-9_.]{1,63}$/;

export function parseKycHandoffTtlSeconds(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(value) || value < 60 || value > 3600)
    throw new Error('IDENTITY_KYC_HANDOFF_TTL_SECONDS must be a whole number of seconds from 60 to 3600');
  return value;
}

export function parseKycLivenessRecheckFor(raw: string | undefined): string[] | null {
  if (raw === undefined || raw.trim() === '') return null;
  const names = raw.split(',').map((name) => name.trim());
  if (names.some((name) => !ACTION.test(name)) || new Set(names).size !== names.length)
    throw new Error('IDENTITY_KYC_LIVENESS_RECHECK_FOR must be distinct action names such as withdraw.crypto, comma-separated');
  return names;
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

type Row = { id: string; via: 'this_device' | 'handoff'; status: 'provided' | 'accepted' | 'rejected'; created_at: Date };
type ComplianceRow = Row & { user_id: string; document_id: string; decided_at: Date | null };
type HandoffRow = { user_id: string; expires_at: Date; used_at: Date | null; open: boolean };

const toView = (row: Row): KycSelfie => ({ id: row.id, status: row.status, via: row.via, createdAt: row.created_at.toISOString() });
const toComplianceView = (row: ComplianceRow): KycSelfieForCompliance => ({
  ...toView(row),
  documentId: row.document_id,
  captureCheck: 'not_checked',
  decidedAt: row.decided_at?.toISOString() ?? null,
});

export class KycSelfieDesk {
  constructor(
    private readonly sql: Sql,
    private readonly settings: {
      readonly handoffTtlSeconds: number | null;
      readonly recheckFor: readonly string[] | null;
      readonly uploadCaps: KycProfileUploadCaps | null;
      readonly vault: KycDocumentVault | undefined;
    },
  ) {}

  async read(userId: string): Promise<KycSelfieRead> {
    const [latest] = await this.sql<Row[]>`
      SELECT id, via, status, created_at FROM kyc_selfies WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1`;
    return {
      latest: latest ? toView(latest) : null,
      faceCheck: 'not_connected',
      liveness: { check: 'not_connected', recheckFor: this.settings.recheckFor ? [...this.settings.recheckFor] : null },
      handoffTtlSeconds: this.settings.handoffTtlSeconds,
      uploadCaps: this.settings.uploadCaps,
    };
  }

  async startHandoff(userId: string): Promise<KycSelfieHandoff> {
    const ttl = this.settings.handoffTtlSeconds;
    if (!ttl) throw new KycSelfieError('No hand-off link life is set, so a phone hand-off is refused', 'kyc.handoff_unset');
    const token = randomBytes(32).toString('base64url');
    return await transaction(this.sql, async (tx) => {
      await tx`
        DELETE FROM kyc_selfie_handoffs
        WHERE user_id = ${userId} AND ((used_at IS NULL AND expires_at <= now()) OR (used_at IS NOT NULL AND selfie_id IS NULL))`;
      await tx`UPDATE kyc_selfie_handoffs SET expires_at = now() WHERE user_id = ${userId} AND used_at IS NULL AND expires_at > now()`;
      const [row] = await tx<Array<{ expires_at: Date }>>`
        INSERT INTO kyc_selfie_handoffs (token_sha256, user_id, expires_at)
        VALUES (${tokenHash(token)}, ${userId}, now() + make_interval(secs => ${ttl}))
        RETURNING expires_at`;
      return { token, expiresAt: row!.expires_at.toISOString() };
    });
  }

  async checkHandoff(userId: string, token: string): Promise<KycSelfieHandoffCheck> {
    const row = await this.handoff(this.sql, userId, token, false);
    return { state: row.used_at ? 'used' : row.open ? 'open' : 'expired', expiresAt: row.expires_at.toISOString() };
  }

  private async handoff(sql: Queryable, userId: string, token: string, lock: boolean): Promise<HandoffRow> {
    const [row] = await sql<HandoffRow[]>`
      SELECT user_id, expires_at, used_at, expires_at > now() AS open FROM kyc_selfie_handoffs
      WHERE token_sha256 = ${tokenHash(token)} AND user_id = ${userId} ${lock ? sql`FOR UPDATE` : sql``}`;
    if (!row) throw new KycSelfieError('That hand-off link is not known', 'kyc.handoff_unknown');
    return row;
  }

  private assertUsable(row: HandoffRow): void {
    if (row.used_at) throw new KycSelfieError('That hand-off link was already used', 'kyc.handoff_used');
    if (!row.open) throw new KycSelfieError('That hand-off link has expired', 'kyc.handoff_expired');
  }

  async submit(userId: string, input: { contentType: string; bytes: Buffer; handoff?: string }): Promise<KycSelfie> {
    const contentType = assertWithinUploadCaps(this.settings.uploadCaps, input.contentType, input.bytes);
    if (!contentType.startsWith('image/')) throw new KycSelfieError('A selfie must be a photo', 'kyc.selfie_type');
    const vault = this.settings.vault;
    if (!vault) throw new KycSelfieError('The document vault is not configured', 'kyc.selfie_unconfigured');
    const handoff = input.handoff;
    if (handoff) this.assertUsable(await this.handoff(this.sql, userId, handoff, false));
    const stored = await vault.put({ userId, contentType, bytes: input.bytes, storedBy: userId });
    let replaced: string[] = [];
    let view: KycSelfie;
    try {
      view = await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext('kyc-selfie'), hashtext(${userId}::text))`;
          if (handoff) this.assertUsable(await this.handoff(tx, userId, handoff, true));
          const gone = await tx<Array<{ document_id: string }>>`
            DELETE FROM kyc_selfies WHERE user_id = ${userId} AND status = 'provided' RETURNING document_id`;
          const ids = gone.map((r) => r.document_id);
          const bound = ids.length
            ? new Set(
                (
                  await tx<Array<{ provider_ref: string }>>`
                    SELECT provider_ref FROM kyc_records WHERE user_id = ${userId} AND provider_ref = ANY(${ids}::text[])`
                ).map((r) => r.provider_ref),
              )
            : new Set<string>();
          replaced = ids.filter((id) => !bound.has(id));
          const [row] = await tx<Row[]>`
            INSERT INTO kyc_selfies (user_id, document_id, via)
            VALUES (${userId}, ${stored.id}, ${handoff ? 'handoff' : 'this_device'})
            RETURNING id, via, status, created_at`;
          if (handoff)
            await tx`UPDATE kyc_selfie_handoffs SET used_at = now(), selfie_id = ${row!.id} WHERE token_sha256 = ${tokenHash(handoff)}`;
          return toView(row!);
        },
        { isolation: 'read committed' },
      );
    } catch (err) {
      await vault.deleteFor(stored.id, { kind: 'owner', userId }).catch(() => undefined);
      throw err;
    }
    for (const id of replaced) await vault.deleteFor(id, { kind: 'owner', userId }).catch(() => undefined);
    return view;
  }

  async listFor(userId: string, limit: number): Promise<KycSelfieForCompliance[]> {
    const rows = await this.sql<ComplianceRow[]>`
      SELECT id, user_id, document_id, via, status, created_at, decided_at FROM kyc_selfies
      WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}`;
    return rows.map(toComplianceView);
  }

  async assertDecidable(selfieId: string, decision: KycSelfieDecision): Promise<string> {
    const [row] = await this.sql<Array<{ user_id: string; status: Row['status'] }>>`
      SELECT user_id, status FROM kyc_selfies WHERE id = ${selfieId}`;
    if (!row) throw new KycSelfieError('That selfie is not known', 'kyc.selfie_unknown');
    if (row.status !== 'provided' && row.status !== decision)
      throw new KycSelfieError('That selfie was already decided', 'kyc.selfie_decided');
    return row.user_id;
  }

  async decide(input: {
    selfieId: string;
    decision: KycSelfieDecision;
    reviewerId: string;
    approvalParties: readonly string[];
  }): Promise<KycSelfieForCompliance> {
    return await transaction(this.sql, async (tx) => {
      const [row] = await tx<ComplianceRow[]>`
        SELECT id, user_id, document_id, via, status, created_at, decided_at FROM kyc_selfies WHERE id = ${input.selfieId} FOR UPDATE`;
      if (!row) throw new KycSelfieError('That selfie is not known', 'kyc.selfie_unknown');
      assertNotOwnKyc(row.user_id, [input.reviewerId, ...input.approvalParties]);
      if (row.status === input.decision) return toComplianceView(row);
      if (row.status !== 'provided') throw new KycSelfieError('That selfie was already decided', 'kyc.selfie_decided');
      const [updated] = await tx<ComplianceRow[]>`
        UPDATE kyc_selfies SET status = ${input.decision}, decided_by = ${input.reviewerId}, decided_at = now()
        WHERE id = ${input.selfieId}
        RETURNING id, user_id, document_id, via, status, created_at, decided_at`;
      return toComplianceView(updated!);
    });
  }
}
