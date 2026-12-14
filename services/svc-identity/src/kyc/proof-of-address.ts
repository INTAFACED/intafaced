import type { Sql } from 'postgres';
import type { KycPoaRead, KycPoaSubmission } from '@intafaced/contracts/identity-kyc-poa';
import type { KycProfileUploadCaps } from '@intafaced/contracts/identity-kyc-profile';
import { createHash } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import type { KycDocumentVault } from './document-store.js';
import { assertWithinUploadCaps, parseListedRow } from './profile.js';
import { TRADING_CHECKS_REVIEWER } from './trading-checks.js';

export type KycPoaErrorCode =
  | 'kyc.poa_not_requested'
  | 'kyc.poa_rule_unset'
  | 'kyc.poa_types_unset'
  | 'kyc.poa_type_unlisted'
  | 'kyc.poa_type_refused'
  | 'kyc.poa_too_old'
  | 'kyc.poa_pending'
  | 'kyc.poa_date_invalid'
  | 'kyc.poa_unconfigured';

export class KycPoaError extends Error {
  constructor(
    message: string,
    readonly code: KycPoaErrorCode,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'KycPoaError';
  }
}

type Listed = { type: string; label: string };
export type KycPoaTypeList = ReadonlyMap<string, { accepted: readonly Listed[]; rejected: readonly Listed[] }>;

const DAY = 86_400_000;
const HOUR = 3_600_000;

export function parseKycPoaMaxAgeDays(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(value) || value < 1 || value > 3660)
    throw new Error('IDENTITY_KYC_POA_MAX_AGE_DAYS must be a whole number of days from 1 to 3660');
  return value;
}

export function parseKycPoaTypes(raw: string | undefined): KycPoaTypeList | null {
  if (raw === undefined || raw.trim() === '') return null;
  const setting = 'IDENTITY_KYC_POA_TYPES_BY_COUNTRY';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${setting} must be JSON: {"<country>": {"accepted": [...], "rejected": [...]}}`, { cause });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${setting} must be a JSON object`);
  const rows = (country: string, list: unknown, which: string, seen: Set<string>): Listed[] => {
    if (!Array.isArray(list)) throw new Error(`${setting}: ${country}.${which} must be a list`);
    return list.map((row: unknown) => parseListedRow(setting, country, row, seen));
  };
  const out = new Map<string, { accepted: Listed[]; rejected: Listed[] }>();
  for (const [country, value] of Object.entries(parsed)) {
    if (!/^[A-Z]{2}$/.test(country)) throw new Error(`${setting}: ${country} is not a two-letter country code`);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`${setting}: ${country} must be {"accepted": [...], "rejected": [...]}`);
    const v = value as { accepted?: unknown; rejected?: unknown };
    const seen = new Set<string>();
    const accepted = rows(country, v.accepted, 'accepted', seen);
    if (accepted.length === 0) throw new Error(`${setting}: ${country} needs at least one accepted document`);
    out.set(country, { accepted, rejected: rows(country, v.rejected ?? [], 'rejected', seen) });
  }
  return out;
}

type Row = {
  id: string;
  type: string;
  country: string;
  issued_on: string;
  status: 'submitted' | 'accepted' | 'rejected';
  country_mismatch: boolean;
  created_at: Date;
};

const toView = (row: Row, label: string | null): KycPoaSubmission => ({
  id: row.id,
  type: row.type,
  label,
  country: row.country,
  issuedOn: row.issued_on,
  status: row.status,
  countryMismatch: row.country_mismatch,
  createdAt: row.created_at.toISOString(),
});

export class KycPoaDesk {
  constructor(
    private readonly sql: Sql,
    private readonly settings: {
      readonly maxAgeDays: number | null;
      readonly types: KycPoaTypeList | null;
      readonly uploadCaps: KycProfileUploadCaps | null;
      readonly vault: KycDocumentVault | undefined;
    },
  ) {}

  private view(row: Row): KycPoaSubmission {
    const list = this.settings.types?.get(row.country);
    const found = list && [...list.accepted, ...list.rejected].find((r) => r.type === row.type);
    return toView(row, found ? found.label : null);
  }

  private async approval(userId: string): Promise<{ approved: boolean; residence: string | null }> {
    const [row] = await this.sql<Array<{ jurisdiction: string | null }>>`
      SELECT jurisdiction FROM kyc_records WHERE user_id = ${userId} AND status = 'approved'
        AND reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER}
        AND (expires_at IS NULL OR expires_at > now())
      ORDER BY array_position(ARRAY['basic','full','institutional']::text[], tier::text) DESC, reviewed_at DESC NULLS LAST LIMIT 1`;
    if (!row) return { approved: false, residence: null };
    const residence = (row.jurisdiction ?? '').trim().toUpperCase();
    return { approved: true, residence: /^[A-Z]{2}$/.test(residence) ? residence : null };
  }

  private lists(country: string | null) {
    const list = country ? this.settings.types?.get(country) : undefined;
    return list
      ? { country, published: true, accepted: [...list.accepted], rejected: [...list.rejected] }
      : { country, published: false, accepted: [], rejected: [] };
  }

  async read(userId: string, country?: string): Promise<KycPoaRead> {
    const [{ approved, residence }, [latest]] = await Promise.all([
      this.approval(userId),
      this.sql<Row[]>`
        SELECT id, type, country, issued_on::text AS issued_on, status, country_mismatch, created_at
        FROM kyc_poa_submissions WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1`,
    ]);
    return {
      requested: approved,
      residence,
      maxAgeDays: this.settings.maxAgeDays,
      documents: this.lists(country ?? residence),
      latest: latest ? this.view(latest) : null,
      uploadCaps: this.settings.uploadCaps,
    };
  }

  async submit(
    userId: string,
    input: { type: string; country: string; issuedOn: string; contentType: string; bytes: Buffer },
    now = new Date(),
  ): Promise<KycPoaSubmission> {
    const maxAgeDays = this.settings.maxAgeDays;
    if (!maxAgeDays) throw new KycPoaError('No recency rule is published for proof of address', 'kyc.poa_rule_unset');
    const list = this.settings.types?.get(input.country);
    if (!list)
      throw new KycPoaError(`No proof-of-address list is published for ${input.country}`, 'kyc.poa_types_unset', {
        country: input.country,
      });
    if (list.rejected.some((r) => r.type === input.type))
      throw new KycPoaError('That kind of document is not accepted as proof of address', 'kyc.poa_type_refused', { type: input.type });
    if (!list.accepted.some((r) => r.type === input.type))
      throw new KycPoaError(`That document is not listed for ${input.country}`, 'kyc.poa_type_unlisted', { country: input.country });
    const issued = new Date(`${input.issuedOn}T00:00:00Z`);
    if (
      Number.isNaN(issued.getTime()) ||
      issued.toISOString().slice(0, 10) !== input.issuedOn ||
      issued.getTime() > now.getTime() + 14 * 3_600_000
    )
      throw new KycPoaError('The date issued is not a real date in the past', 'kyc.poa_date_invalid');
    const ageDays = Math.max(0, Math.floor((now.getTime() - 12 * HOUR - issued.getTime()) / DAY));
    if (ageDays > maxAgeDays) throw new KycPoaError(`The document is older than ${maxAgeDays} days`, 'kyc.poa_too_old', { maxAgeDays });
    const contentType = assertWithinUploadCaps(this.settings.uploadCaps, input.contentType, input.bytes);
    const vault = this.settings.vault;
    if (!vault) throw new KycPoaError('The document vault is not configured', 'kyc.poa_unconfigured');
    const { approved, residence } = await this.approval(userId);
    if (!approved) throw new KycPoaError('Proof of address is asked for after level Basic is approved', 'kyc.poa_not_requested');
    const sha256 = createHash('sha256').update(input.bytes).digest('hex');
    const first = await this.waiting(this.sql, userId, input, sha256);
    if (first) return this.view(first);
    try {
      await this.assertNoneWaiting(this.sql, userId);
    } catch (err) {
      const landed = await this.waiting(this.sql, userId, input, sha256);
      if (landed) return this.view(landed);
      throw err;
    }
    const stored = await vault.put({ userId, contentType, bytes: input.bytes, storedBy: userId });
    const owner = { kind: 'owner' as const, userId };
    let answer: { row: Row; mine: boolean };
    try {
      answer = await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext('kyc-poa'), hashtext(${userId}::text))`;
          const same = await this.waiting(tx, userId, input, sha256);
          if (same) return { row: same, mine: false };
          await this.assertNoneWaiting(tx, userId);
          const [row] = await tx<Row[]>`
            INSERT INTO kyc_poa_submissions (user_id, document_id, type, country, issued_on, country_mismatch, file_sha256)
            VALUES (${userId}, ${stored.id}, ${input.type}, ${input.country}, ${input.issuedOn}::date, ${input.country !== residence}, ${sha256})
            RETURNING id, type, country, issued_on::text AS issued_on, status, country_mismatch, created_at`;
          return { row: row!, mine: true };
        },
        { isolation: 'read committed' },
      );
    } catch (err) {
      await vault.deleteFor(stored.id, owner).catch(() => undefined);
      throw err;
    }
    if (!answer.mine) await vault.deleteFor(stored.id, owner).catch(() => undefined);
    return this.view(answer.row);
  }

  private async waiting(
    sql: Queryable,
    userId: string,
    input: { type: string; country: string; issuedOn: string },
    sha256: string,
  ): Promise<Row | undefined> {
    const [row] = await sql<Row[]>`
      SELECT id, type, country, issued_on::text AS issued_on, status, country_mismatch, created_at FROM kyc_poa_submissions
      WHERE user_id = ${userId} AND status = 'submitted' AND type = ${input.type} AND country = ${input.country}
        AND issued_on = ${input.issuedOn}::date AND file_sha256 = ${sha256}`;
    return row;
  }

  private async assertNoneWaiting(sql: Queryable, userId: string): Promise<void> {
    const [other] = await sql<Array<{ id: string }>>`
      SELECT id FROM kyc_poa_submissions WHERE user_id = ${userId} AND status = 'submitted' LIMIT 1`;
    if (other) throw new KycPoaError('A proof of address is already waiting for review', 'kyc.poa_pending');
  }

  async listFor(userId: string, limit: number): Promise<KycPoaSubmission[]> {
    const rows = await this.sql<Row[]>`
      SELECT id, type, country, issued_on::text AS issued_on, status, country_mismatch, created_at
      FROM kyc_poa_submissions WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}`;
    return rows.map((row) => this.view(row));
  }
}
