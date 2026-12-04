/**
 * The Security page's check readings: each result a live check reported for a protection the page may list.
 * Append-only. A reading is keyed by (check, instant): a replay is one row, and a different result or source at the same
 * instant is refused. A reading from the future is refused: a check cannot report a handshake it has not made.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import {
  SECURITY_PAGE_REFUSALS,
  securityProtectionIdSchema,
  type SecurityProtectionId,
} from '@intafaced/contracts/notify-security-page-procedures';

/** Readings ahead of the service clock by more than this are refused. */
export const SECURITY_READING_SKEW_MS = 60_000;

export type SecurityRefusalCode = (typeof SECURITY_PAGE_REFUSALS)[keyof typeof SECURITY_PAGE_REFUSALS];

export class SecurityPageError extends Error {
  constructor(readonly code: SecurityRefusalCode) {
    super(code);
    this.name = 'SecurityPageError';
  }
}

export type SecurityReading = {
  readonly check: SecurityProtectionId;
  readonly observedAt: Date;
  readonly result: 'pass' | 'fail';
  readonly source: string;
};

export interface SecurityCheckBook {
  /** Throws SecurityPageError for a future instant or a conflicting replay. */
  record(reading: SecurityReading, by: string, at: Date): Promise<SecurityReading>;
  /** The newest reading of each check, whatever its age. */
  latest(): Promise<readonly SecurityReading[]>;
}

function checkInstant(reading: SecurityReading, at: Date): void {
  if (reading.observedAt.getTime() > at.getTime() + SECURITY_READING_SKEW_MS) throw new SecurityPageError(SECURITY_PAGE_REFUSALS.future);
}

const sameReading = (a: SecurityReading, b: SecurityReading) => a.result === b.result && a.source === b.source;
const keyOf = (r: SecurityReading) => `${r.check}@${r.observedAt.toISOString()}`;

export class MemorySecurityCheckBook implements SecurityCheckBook {
  private readonly rows = new Map<string, SecurityReading>();

  async record(reading: SecurityReading, _by: string, at: Date): Promise<SecurityReading> {
    checkInstant(reading, at);
    const existing = this.rows.get(keyOf(reading));
    if (existing) {
      if (!sameReading(existing, reading)) throw new SecurityPageError(SECURITY_PAGE_REFUSALS.conflict);
      return existing;
    }
    this.rows.set(keyOf(reading), reading);
    return reading;
  }

  async latest(): Promise<readonly SecurityReading[]> {
    const newest = new Map<string, SecurityReading>();
    for (const row of this.rows.values()) {
      const prior = newest.get(row.check);
      if (!prior || row.observedAt > prior.observedAt) newest.set(row.check, row);
    }
    return [...newest.values()];
  }
}

const ReadingRow = z.object({
  check_id: securityProtectionIdSchema,
  observed_at: z.coerce.date(),
  result: z.enum(['pass', 'fail']),
  source: z.string(),
});
const readingRows = (rows: unknown): SecurityReading[] =>
  ReadingRow.array()
    .parse(rows)
    .map((row) => ({ check: row.check_id, observedAt: row.observed_at, result: row.result, source: row.source }));

export class SqlSecurityCheckBook implements SecurityCheckBook {
  constructor(private readonly sql: Sql) {}

  async record(reading: SecurityReading, by: string, at: Date): Promise<SecurityReading> {
    checkInstant(reading, at);
    const inserted = await this.sql`
      INSERT INTO notify.security_check_readings (check_id, observed_at, result, source, recorded_by, recorded_at)
      VALUES (${reading.check}, ${reading.observedAt}, ${reading.result}, ${reading.source}, ${by}, ${at})
      ON CONFLICT (check_id, observed_at) DO NOTHING
      RETURNING check_id, observed_at, result, source
    `;
    const [stored] = readingRows(inserted);
    if (stored) return stored;
    const [existing] = readingRows(
      await this.sql`
      SELECT check_id, observed_at, result, source FROM notify.security_check_readings
      WHERE check_id = ${reading.check} AND observed_at = ${reading.observedAt}
    `,
    );
    if (!existing || !sameReading(existing, reading)) throw new SecurityPageError(SECURITY_PAGE_REFUSALS.conflict);
    return existing;
  }

  async latest(): Promise<readonly SecurityReading[]> {
    return readingRows(
      await this.sql`
        SELECT DISTINCT ON (check_id) check_id, observed_at, result, source
        FROM notify.security_check_readings ORDER BY check_id, observed_at DESC
      `,
    );
  }
}
