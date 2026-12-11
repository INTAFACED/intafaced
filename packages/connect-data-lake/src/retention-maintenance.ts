import type { PersistenceSqlClient } from './postgres-persistence-sink.js';
import { retentionPersistenceGate } from './retention-policy.js';
import { purgeExpiredLakeTicks, type LakeRetentionPurgeResult } from './retention-purge.js';

export type RetentionMaintenanceSummary = {
  readonly canRun: boolean;
  readonly captureLogOnly: boolean;
  readonly retentionDays: number | null;
};

export function describeRetentionMaintenance(env: NodeJS.ProcessEnv = process.env): RetentionMaintenanceSummary {
  const gate = retentionPersistenceGate(env);
  return {
    canRun: gate.ok,
    captureLogOnly: !gate.ok,
    retentionDays: gate.ok ? gate.retentionDays : null,
  };
}

export async function runConnectDataLakeRetentionMaintenance(
  client: PersistenceSqlClient,
  env: NodeJS.ProcessEnv = process.env,
  nowMs: number = Date.now(),
): Promise<LakeRetentionPurgeResult> {
  return purgeExpiredLakeTicks(client, env, nowMs);
}
