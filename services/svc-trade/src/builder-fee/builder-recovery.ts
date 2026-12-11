import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';

/**
 * External: HOW OUR BUILDER ADDRESS IS RECOVERED (J-ops-console-28 #4). The builder address receives our builder fees and is
 * approved with the founder's passkey, so a lost passkey with no tested recovery loses the fees. The console keeps the
 * founder's own record of the recovery and when it was last tested; with none in force it says so as a warning, never
 * "ok". Append-only: a change is a new row keyed by its business key, the newest row is the one in force.
 */

export interface BuilderRecoveryRecord {
  readonly id: string;
  readonly method: string;
  readonly lastTestedAt: Date;
  readonly recordedBy: string;
  readonly recordedAt: Date;
}

export interface BuilderRecoveryView {
  readonly asOf: Date;
  readonly builder: string;
  readonly record: BuilderRecoveryRecord | null;
}

export class BuilderRecoveryError extends Error {
  constructor(
    readonly code: 'trade.builder_address_unset' | 'trade.builder_recovery_tested_in_future' | 'trade.builder_recovery_changed',
    message: string,
  ) {
    super(message);
    this.name = 'BuilderRecoveryError';
  }
}

export interface BuilderRecoveryStore {
  /** The newest row for `builder`, or null when it has none. */
  latest(builder: string): Promise<{ id: string; kind: 'recorded' | 'withdrawn'; record: BuilderRecoveryRecord | null } | null>;
  /** Adds a row unless `requestKey` is already taken (a retry): either way nothing else changes. */
  append(row: {
    builder: string;
    kind: 'recorded' | 'withdrawn';
    method: string | null;
    lastTestedAt: Date | null;
    recordedBy: string;
    requestKey: string;
  }): Promise<void>;
}

const digest = (...parts: string[]) => createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32);

export class BuilderRecovery {
  constructor(private readonly deps: { builder: string | null; store: BuilderRecoveryStore; now: () => Date }) {}

  private address(): string {
    if (this.deps.builder === null) throw new BuilderRecoveryError('trade.builder_address_unset', 'our builder address is not set');
    return this.deps.builder;
  }

  async read(): Promise<BuilderRecoveryView> {
    const builder = this.address();
    const latest = await this.deps.store.latest(builder);
    return { asOf: this.deps.now(), builder, record: latest?.kind === 'recorded' ? latest.record : null };
  }

  async record(by: string, input: { method: string; lastTestedAt: Date }): Promise<BuilderRecoveryView> {
    const builder = this.address();
    if (input.lastTestedAt.getTime() > this.deps.now().getTime() + 60_000) {
      throw new BuilderRecoveryError('trade.builder_recovery_tested_in_future', 'A recovery cannot have been tested in the future');
    }
    const at = input.lastTestedAt.toISOString();
    await this.deps.store.append({
      builder,
      kind: 'recorded',
      method: input.method,
      lastTestedAt: input.lastTestedAt,
      recordedBy: by,
      requestKey: `builder-recovery:${builder}:recorded:${at}:${digest(input.method)}`,
    });
    return this.read();
  }

  async withdraw(by: string, recordId: string): Promise<BuilderRecoveryView> {
    const builder = this.address();
    const latest = await this.deps.store.latest(builder);
    if (latest?.kind === 'withdrawn' && latest.id !== recordId) return this.read();
    if (!latest || (latest.kind === 'recorded' && latest.id !== recordId)) {
      throw new BuilderRecoveryError(
        'trade.builder_recovery_changed',
        'The recovery record changed since it was read: read it again before withdrawing it',
      );
    }
    if (latest.kind === 'recorded') {
      await this.deps.store.append({
        builder,
        kind: 'withdrawn',
        method: null,
        lastTestedAt: null,
        recordedBy: by,
        requestKey: `builder-recovery:${builder}:withdrawn:${recordId}`,
      });
    }
    return this.read();
  }
}

const Row = z.object({
  id: z.string(),
  kind: z.enum(['recorded', 'withdrawn']),
  method: z.string().nullable(),
  last_tested_at: z.date().nullable(),
  recorded_by: z.string(),
  recorded_at: z.date(),
});

export class SqlBuilderRecoveryStore implements BuilderRecoveryStore {
  constructor(private readonly sql: Sql) {}

  async latest(builder: string) {
    const rows = await this.sql`
      SELECT id::text, kind, method, last_tested_at, recorded_by, recorded_at
        FROM trade.builder_recovery_records
       WHERE builder = ${builder}
       ORDER BY id DESC
       LIMIT 1`;
    const [row] = Row.array().parse(rows);
    if (!row) return null;
    const record =
      row.kind === 'recorded' && row.method !== null && row.last_tested_at !== null
        ? { id: row.id, method: row.method, lastTestedAt: row.last_tested_at, recordedBy: row.recorded_by, recordedAt: row.recorded_at }
        : null;
    return { id: row.id, kind: row.kind, record };
  }

  async append(row: Parameters<BuilderRecoveryStore['append']>[0]): Promise<void> {
    await this.sql`
      INSERT INTO trade.builder_recovery_records (builder, kind, method, last_tested_at, recorded_by, request_key)
      VALUES (${row.builder}, ${row.kind}, ${row.method}, ${row.lastTestedAt}, ${row.recordedBy}, ${row.requestKey})
      ON CONFLICT (request_key) DO NOTHING`;
  }
}
