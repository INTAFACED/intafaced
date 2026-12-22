import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { claimRow, transaction, type Queryable } from '@intafaced/db';
import {
  PROVIDER_RESERVE_BASES,
  PROVIDER_ROUNDINGS,
  providerTermsSchema,
  type ProviderFeeLine,
  type ProviderReserveTerms,
  type ProviderTermsEvent,
  type ProviderTermsView,
} from '@intafaced/contracts/pay-provider-terms-procedures';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { ProviderTermsError } from './errors.js';
import { decideSave, normalizeTerms, percentText, termsOfView, type ProviderTermsChange } from './terms.js';

export interface ProviderTermsStore {
  list(): Promise<ProviderTermsView[]>;
  get(providerId: string): Promise<ProviderTermsView | null>;
  history(providerId: string | undefined, limit: number): Promise<ProviderTermsEvent[]>;
  save(change: ProviderTermsChange): Promise<ProviderTermsView>;
}

const TermsRow = z.object({
  provider_id: z.string(),
  rounding: z.enum(PROVIDER_ROUNDINGS).nullable(),
  reserve_kind: z.enum(['none', 'rolling']).nullable(),
  reserve_percent: z.string().nullable(),
  reserve_hold_days: z.number().int().nullable(),
  reserve_basis: z.enum(PROVIDER_RESERVE_BASES).nullable(),
  version: z.number().int(),
  updated_at: z.date(),
  updated_by: z.string(),
});
type TermsRow = z.infer<typeof TermsRow>;

const LineRow = z.object({
  provider_id: z.string(),
  asset_code: z.string(),
  decimals: z.number().int(),
  percent: z.string(),
  fixed: z.string(),
});
type LineRow = z.infer<typeof LineRow>;

const EventRow = z.object({
  seq: z.string(),
  provider_id: z.string(),
  version: z.number().int(),
  actor_id: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  reason: z.string(),
  created_at: z.date(),
});

const TERMS_COLUMNS = `provider_id, rounding, reserve_kind, reserve_percent::text AS reserve_percent, reserve_hold_days, reserve_basis,
  version, updated_at, updated_by`;

function reserveOf(row: TermsRow): ProviderReserveTerms | null {
  if (row.reserve_kind === null) return null;
  if (row.reserve_kind === 'none') return { kind: 'none' };
  if (row.reserve_percent === null || row.reserve_hold_days === null || row.reserve_basis === null) {
    throw new Error(`pay.provider_terms ${row.provider_id}: a rolling reserve row is missing a part`);
  }
  return { kind: 'rolling', percent: percentText(row.reserve_percent), holdDays: row.reserve_hold_days, basis: row.reserve_basis };
}

function lineOf(row: LineRow): ProviderFeeLine {
  return {
    assetCode: row.asset_code,
    decimals: row.decimals,
    percent: percentText(row.percent),
    fixed: formatAmount(parseAmount(row.fixed)),
  };
}

function viewOf(row: TermsRow, lines: readonly LineRow[]): ProviderTermsView {
  const mine = lines.filter((l) => l.provider_id === row.provider_id).map(lineOf);
  return {
    providerId: row.provider_id,
    fees: mine.length === 0 ? null : mine,
    rounding: row.rounding,
    reserve: reserveOf(row),
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by,
  };
}

async function linesAt(sql: Queryable, rows: readonly TermsRow[]): Promise<LineRow[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.provider_id);
  const versions = rows.map((r) => r.version);
  return LineRow.array().parse(
    await sql`
      SELECT l.provider_id, l.asset_code, l.decimals, l.percent::text AS percent, l.fixed::text AS fixed
        FROM pay.provider_fee_lines l
        JOIN unnest(${sql.array(ids)}::text[], ${sql.array(versions)}::int[]) AS cur(provider_id, version)
          ON cur.provider_id = l.provider_id AND cur.version = l.version
       ORDER BY l.provider_id, l.asset_code
    `,
  );
}

interface LinesAtVersion {
  readonly providerId: string;
  readonly version: number;
  readonly lines: readonly ProviderFeeLine[];
}

async function insertLines(tx: TransactionSql, at: LinesAtVersion): Promise<void> {
  for (const line of at.lines) {
    await tx`
      INSERT INTO pay.provider_fee_lines (provider_id, version, asset_code, decimals, percent, fixed)
      VALUES (${at.providerId}, ${at.version}, ${line.assetCode}, ${line.decimals}, ${line.percent}::numeric, ${line.fixed}::numeric)
    `;
  }
}

export class PostgresProviderTermsStore implements ProviderTermsStore {
  constructor(private readonly sql: Sql) {}

  async list(): Promise<ProviderTermsView[]> {
    return transaction(
      this.sql,
      async (tx) => {
        const rows = TermsRow.array().parse(await tx.unsafe(`SELECT ${TERMS_COLUMNS} FROM pay.provider_terms ORDER BY provider_id`));
        const lines = await linesAt(tx, rows);
        return rows.map((r) => viewOf(r, lines));
      },
      { isolation: 'repeatable read', maxAttempts: 3 },
    );
  }

  async get(providerId: string): Promise<ProviderTermsView | null> {
    return transaction(
      this.sql,
      async (tx) => {
        const rows = TermsRow.array().parse(
          await tx.unsafe(`SELECT ${TERMS_COLUMNS} FROM pay.provider_terms WHERE provider_id = $1`, [providerId]),
        );
        const [row] = rows;
        return row ? viewOf(row, await linesAt(tx, rows)) : null;
      },
      { isolation: 'repeatable read', maxAttempts: 3 },
    );
  }

  async history(providerId: string | undefined, limit: number): Promise<ProviderTermsEvent[]> {
    const rows = EventRow.array().parse(
      await this.sql`
        SELECT seq::text AS seq, provider_id, version, actor_id, before, after, reason, created_at
          FROM pay.provider_terms_events
         WHERE ${providerId === undefined ? this.sql`true` : this.sql`provider_id = ${providerId}`}
         ORDER BY seq DESC
         LIMIT ${limit}
      `,
    );
    return rows.map((r) => ({
      seq: Number(r.seq),
      providerId: r.provider_id,
      version: r.version,
      actorId: r.actor_id,
      before: r.before === null ? null : providerTermsSchema.parse(r.before),
      after: providerTermsSchema.parse(r.after),
      reason: r.reason,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async save(change: ProviderTermsChange): Promise<ProviderTermsView> {
    const terms = normalizeTerms(change.terms);
    const id = terms.providerId;
    return claimRow(this.sql, {
      lock: (tx) => tx`
        SELECT provider_id, rounding, reserve_kind, reserve_percent::text AS reserve_percent, reserve_hold_days, reserve_basis,
               version, updated_at, updated_by
          FROM pay.provider_terms
         WHERE provider_id = ${id}
           FOR UPDATE
      `,
      decide: async (locked, tx) => {
        const rows = TermsRow.array().parse(locked);
        const [row] = rows;
        const before = row ? viewOf(row, await linesAt(tx, rows)) : null;
        decideSave(before, change);
        const reserve = terms.reserve;
        const rolling = reserve?.kind === 'rolling' ? reserve : null;
        const values = [
          id,
          terms.rounding,
          reserve?.kind ?? null,
          rolling?.percent ?? null,
          rolling?.holdDays ?? null,
          rolling?.basis ?? null,
          change.actorId,
        ];
        const written = TermsRow.array().parse(
          before === null
            ? await tx.unsafe(
                `INSERT INTO pay.provider_terms (provider_id, rounding, reserve_kind, reserve_percent, reserve_hold_days, reserve_basis, version, updated_by)
                 VALUES ($1, $2, $3, $4::numeric, $5, $6, 1, $7)
                 ON CONFLICT (provider_id) DO NOTHING
                 RETURNING ${TERMS_COLUMNS}`,
                values,
              )
            : await tx.unsafe(
                `UPDATE pay.provider_terms
                    SET rounding = $2, reserve_kind = $3, reserve_percent = $4::numeric, reserve_hold_days = $5, reserve_basis = $6,
                        version = version + 1, updated_at = now(), updated_by = $7
                  WHERE provider_id = $1 AND version = $8
                 RETURNING ${TERMS_COLUMNS}`,
                [...values, before.version],
              ),
        );
        const [saved] = written;
        if (!saved) {
          throw new ProviderTermsError(
            before === null ? 'pay.provider_terms_exists' : 'pay.provider_terms_version_conflict',
            `The terms for ${id} were written by someone else meanwhile; reload and retry`,
          );
        }
        await insertLines(tx, { providerId: id, version: saved.version, lines: terms.fees ?? [] });
        await tx`
          INSERT INTO pay.provider_terms_events (provider_id, version, actor_id, before, after, reason)
          VALUES (${id}, ${saved.version}, ${change.actorId}, ${before ? tx.json(termsOfView(before)) : null}, ${tx.json(terms)}, ${change.reason})
        `;
        return viewOf(saved, await linesAt(tx, written));
      },
    });
  }
}
