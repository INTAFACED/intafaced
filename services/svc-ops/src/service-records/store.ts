import type { Sql } from 'postgres';
import type { ServiceRecord, ServiceRecordValues } from '@intafaced/contracts';
import { SERVICE_RECORD_STALE, unsetServiceRecord } from '@intafaced/contracts/ops-console-services';
import { isModuleId, type ModuleId } from '@intafaced/config';
import { OpsError } from '../codes.js';

export interface ServiceRecordStore {
  list(): Promise<ServiceRecord[]>;
  get(module: ModuleId): Promise<ServiceRecord>;
  set(module: ModuleId, expectedRevision: number, values: ServiceRecordValues, actorId: string, at: string): Promise<ServiceRecord>;
}

const valuesOf = (r: ServiceRecord): ServiceRecordValues => ({ ownerTeam: r.ownerTeam, dependencies: r.dependencies, runbook: r.runbook });

const stale = (module: ModuleId, found: number, expected: number) =>
  new OpsError(SERVICE_RECORD_STALE, `the ${module} record is at revision ${found}, not ${expected}: read it again before saving`);

type Row = {
  module: string;
  owner_team: string | null;
  dependencies: string[];
  runbook: string | null;
  revision: number;
  updated_by: string;
  updated_at: Date | string;
};

const fromRow = (r: Row): ServiceRecord => ({
  module: r.module as ModuleId,
  ownerTeam: r.owner_team,
  dependencies: r.dependencies.filter(isModuleId),
  runbook: r.runbook,
  revision: r.revision,
  updatedBy: r.updated_by,
  updatedAt: new Date(r.updated_at).toISOString(),
});

export class SqlServiceRecordStore implements ServiceRecordStore {
  constructor(private readonly sql: Sql) {}

  async list(): Promise<ServiceRecord[]> {
    const rows = await this.sql<Row[]>`
      SELECT module, owner_team, dependencies, runbook, revision, updated_by, updated_at FROM ops.service_records ORDER BY module
    `;
    return rows.filter((r) => isModuleId(r.module)).map(fromRow);
  }

  async get(module: ModuleId): Promise<ServiceRecord> {
    const rows = await this.sql<Row[]>`
      SELECT module, owner_team, dependencies, runbook, revision, updated_by, updated_at FROM ops.service_records WHERE module = ${module}
    `;
    return rows[0] ? fromRow(rows[0]) : unsetServiceRecord(module);
  }

  async set(module: ModuleId, expectedRevision: number, values: ServiceRecordValues, actorId: string, at: string): Promise<ServiceRecord> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`ops.service_records:${module}`}))`;
      const found = await tx<Row[]>`
        SELECT module, owner_team, dependencies, runbook, revision, updated_by, updated_at FROM ops.service_records WHERE module = ${module}
      `;
      const prior = found[0] ? fromRow(found[0]) : unsetServiceRecord(module);
      if (prior.revision !== expectedRevision) throw stale(module, prior.revision, expectedRevision);
      const rows = await tx<Row[]>`
        INSERT INTO ops.service_records (module, owner_team, dependencies, runbook, revision, updated_by, updated_at)
        VALUES (${module}, ${values.ownerTeam}, ${tx.array(values.dependencies)}, ${values.runbook}, ${prior.revision + 1}, ${actorId}, ${at})
        ON CONFLICT (module) DO UPDATE SET owner_team = EXCLUDED.owner_team, dependencies = EXCLUDED.dependencies,
          runbook = EXCLUDED.runbook, revision = EXCLUDED.revision, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
        RETURNING module, owner_team, dependencies, runbook, revision, updated_by, updated_at
      `;
      await tx`
        INSERT INTO ops.service_record_log (module, before, after, actor_id, logged_at)
        VALUES (${module}, ${tx.json(valuesOf(prior))}, ${tx.json(values)}, ${actorId}, ${at})
      `;
      return fromRow(rows[0]!);
    }) as Promise<ServiceRecord>;
  }
}
