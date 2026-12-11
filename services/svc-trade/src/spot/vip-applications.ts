import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';

export const VIP_PROOF_MAX_BYTES_CEILING = 5 * 1024 * 1024;

export interface VipApplicationRules {
  readonly proofTypes: readonly string[];
  readonly maxBytes: number;
}

export const RECOGNISED_PROOF_TYPES: Readonly<Record<string, (bytes: Buffer) => boolean>> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

export type VipErrorCode =
  | 'vip.application_unset'
  | 'vip.proof_key_unset'
  | 'vip.file_type_unsupported'
  | 'vip.file_not_its_type'
  | 'vip.file_too_large'
  | 'vip.file_empty'
  | 'vip.file_invalid'
  | 'vip.request_invalid'
  | 'vip.application_open'
  | 'vip.request_reused';

export class VipError extends Error {
  constructor(
    message: string,
    readonly code: VipErrorCode,
    readonly data?: Readonly<Record<string, string | number | readonly string[]>>,
  ) {
    super(message);
    this.name = 'VipError';
  }
}

export const VIP_ERROR_STATUS: Readonly<Record<VipErrorCode, number>> = {
  'vip.application_unset': 503,
  'vip.proof_key_unset': 503,
  'vip.file_type_unsupported': 400,
  'vip.file_not_its_type': 400,
  'vip.file_too_large': 413,
  'vip.file_empty': 400,
  'vip.file_invalid': 400,
  'vip.request_invalid': 400,
  'vip.application_open': 409,
  'vip.request_reused': 409,
};

export function parseVipProofKey(raw: string | undefined | null): Buffer | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const buf = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  return buf.length === 32 ? buf : null;
}

export const proofAad = (applicationId: string, sha256: string): Buffer => Buffer.from(`vip-proof:${applicationId}:${sha256}`);

function encrypt(key: Buffer, plaintext: Buffer, additional: Buffer): { ciphertext: Buffer; nonce: Buffer } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(additional);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce };
}

export function openProof(key: Buffer, row: { id: string; sha256: string; ciphertext: Buffer; nonce: Buffer }): Buffer {
  if (row.ciphertext.length < 16) throw new Error('vip proof is shorter than its tag');
  const tag = row.ciphertext.subarray(row.ciphertext.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, row.nonce, { authTagLength: 16 });
  decipher.setAAD(proofAad(row.id, row.sha256));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(row.ciphertext.subarray(0, row.ciphertext.length - 16)), decipher.final()]);
  if (createHash('sha256').update(plaintext).digest('hex') !== row.sha256) throw new Error('vip proof does not match its digest');
  return plaintext;
}

export type VipApplicationStatus = 'pending' | 'approved' | 'approved_no_trial' | 'rejected';

export interface VipApplicationView {
  readonly id: string;
  readonly requestId: string;
  readonly status: VipApplicationStatus;
  readonly proof: { readonly fileName: string; readonly contentType: string; readonly byteLength: number; readonly sha256: string };
  readonly note: string | null;
  readonly scheduleVersion: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ApplicationRow {
  id: string;
  request_id: string;
  status: VipApplicationStatus;
  proof_file_name: string;
  proof_content_type: string;
  proof_byte_length: number;
  proof_sha256: string;
  note: string | null;
  schedule_version: string;
  created_at: Date;
  updated_at: Date;
}

export const VIEW_COLUMNS = `id, request_id, status, proof_file_name, proof_content_type, proof_byte_length, proof_sha256, note,
  schedule_version, created_at, updated_at`;

export function toView(row: ApplicationRow): VipApplicationView {
  return {
    id: row.id,
    requestId: row.request_id,
    status: row.status,
    proof: {
      fileName: row.proof_file_name,
      contentType: row.proof_content_type,
      byteLength: row.proof_byte_length,
      sha256: row.proof_sha256,
    },
    note: row.note,
    scheduleVersion: row.schedule_version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;
const NAME_UNSAFE = /[\u0000-\u001f\u007f/\\\u202a-\u202e\u2066-\u2069]/;
const NOTE_UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

function decodeProof(base64: string): Buffer {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw new VipError('The file is not valid base64', 'vip.file_invalid');
  return bytes;
}

export interface VipApplicationInput {
  readonly requestId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly bytesBase64: string;
  readonly note?: string | null;
}

const noteOf = (input: VipApplicationInput): string | null => (input.note == null ? null : input.note.trim() || null);

function sameRequest(row: ApplicationRow, input: VipApplicationInput, sha256: string): boolean {
  return (
    row.proof_sha256 === sha256 &&
    row.proof_content_type === input.contentType.trim().toLowerCase() &&
    row.proof_file_name === input.fileName.trim() &&
    (row.note ?? null) === noteOf(input)
  );
}

export function checkProof(
  rules: VipApplicationRules | null,
  key: Buffer | null,
  input: VipApplicationInput,
): { bytes: Buffer; contentType: string; sha256: string; fileName: string; note: string | null } {
  if (!rules) {
    throw new VipError(
      'VIP applications are not open: the owner has not published which proof files are accepted',
      'vip.application_unset',
    );
  }
  if (!key) throw new VipError('VIP applications are not open: the proof file key is not set', 'vip.proof_key_unset');
  if (!REQUEST_ID.test(input.requestId)) throw new VipError('requestId must be 8 to 64 letters, digits or ._:-', 'vip.request_invalid');
  const fileName = input.fileName.trim();
  if (fileName.length < 1 || fileName.length > 200 || NAME_UNSAFE.test(fileName)) {
    throw new VipError('fileName must be 1 to 200 characters with no path, control or direction characters', 'vip.request_invalid');
  }
  const note = noteOf(input);
  if (note !== null && ([...note].length > 1000 || NOTE_UNSAFE.test(note))) {
    throw new VipError('note must be at most 1000 characters with no control or direction characters', 'vip.request_invalid');
  }
  const contentType = input.contentType.trim().toLowerCase();
  if (!rules.proofTypes.includes(contentType)) {
    throw new VipError(`${input.contentType} is not an accepted proof file type`, 'vip.file_type_unsupported', {
      accepted: rules.proofTypes,
    });
  }
  const bytes = decodeProof(input.bytesBase64);
  if (bytes.length < 1) throw new VipError('The proof file is empty', 'vip.file_empty');
  if (bytes.length > rules.maxBytes) {
    throw new VipError(`The proof file is over the ${rules.maxBytes} byte limit`, 'vip.file_too_large', { maxBytes: rules.maxBytes });
  }
  if (!RECOGNISED_PROOF_TYPES[contentType]?.(bytes)) {
    throw new VipError(`The file sent as ${contentType} is not one`, 'vip.file_not_its_type', { accepted: rules.proofTypes });
  }
  return { bytes, contentType, sha256: createHash('sha256').update(bytes).digest('hex'), fileName, note };
}

export class VipApplicationStore {
  constructor(
    private readonly sql: Sql,
    private readonly key: Buffer | null,
  ) {}

  get keyed(): boolean {
    return this.key !== null;
  }

  async submit(
    userId: string,
    rules: VipApplicationRules | null,
    scheduleVersion: string,
    input: VipApplicationInput,
  ): Promise<{ application: VipApplicationView; created: boolean }> {
    const requestKey = `vip-application:${userId}:${input.requestId}`;
    if (REQUEST_ID.test(input.requestId)) {
      const replay = await this.replayOf(this.sql, requestKey, input);
      if (replay) return { application: replay, created: false };
    }
    const proof = checkProof(rules, this.key, input);
    const key = this.key!;
    return (await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.vip_application:${userId}`}, 0))`;
      const replay = await this.replayOf(tx, requestKey, input);
      if (replay) return { application: replay, created: false };
      const [open] = await tx<Array<{ id: string }>>`
        SELECT id FROM trade.vip_applications WHERE user_id = ${userId} AND status = 'pending' LIMIT 1
      `;
      if (open) throw new VipError('An application is already waiting for review', 'vip.application_open', { applicationId: open.id });
      const id = randomUUID();
      const { ciphertext, nonce } = encrypt(key, proof.bytes, proofAad(id, proof.sha256));
      const [row] = await tx<ApplicationRow[]>`
        INSERT INTO trade.vip_applications (
          id, user_id, request_id, request_key, status, proof_file_name, proof_content_type, proof_byte_length,
          proof_sha256, proof_ciphertext, proof_nonce, note, schedule_version
        ) VALUES (
          ${id}, ${userId}, ${input.requestId}, ${requestKey}, 'pending', ${proof.fileName}, ${proof.contentType},
          ${proof.bytes.length}, ${proof.sha256}, ${ciphertext}, ${nonce}, ${proof.note}, ${scheduleVersion}
        )
        RETURNING ${tx.unsafe(VIEW_COLUMNS)}
      `;
      await tx`
        INSERT INTO trade.vip_application_events (application_id, status, actor_id, actor_role)
        VALUES (${id}, 'pending', ${userId}, 'applicant')
      `;
      return { application: toView(row!), created: true };
    })) as { application: VipApplicationView; created: boolean };
  }

  private async replayOf(sql: Sql | TransactionSql, requestKey: string, input: VipApplicationInput): Promise<VipApplicationView | null> {
    const [same] = await sql<ApplicationRow[]>`
      SELECT ${sql.unsafe(VIEW_COLUMNS)} FROM trade.vip_applications WHERE request_key = ${requestKey}
    `;
    if (!same) return null;
    const bytes = Buffer.from(input.bytesBase64, 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (bytes.toString('base64') !== input.bytesBase64 || !sameRequest(same, input, sha256)) {
      throw new VipError('This request id was already used for another application', 'vip.request_reused');
    }
    return toView(same);
  }

  async listOwn(userId: string, limit = 20): Promise<VipApplicationView[]> {
    const rows = await this.sql<ApplicationRow[]>`
      SELECT ${this.sql.unsafe(VIEW_COLUMNS)} FROM trade.vip_applications
       WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT ${limit}
    `;
    return rows.map(toView);
  }
}
