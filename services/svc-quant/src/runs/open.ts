import postgres from 'postgres';
import { noopQuantClose, QUANT_PG_IDLE_TIMEOUT_SECONDS, refuseQuantRepository, resolveQuantDb, type QuantDbEnv } from '../db-open.js';
import type { QuotaGate } from '../quota/quota.js';
import { assertRunResultCap, RUN_RESULT_MAX_BYTES } from './limit.js';
import { openRunHolds } from './holds.js';
import { createPostgresRunRepository } from './postgres-repository.js';
import type { RunRepository } from './repository.js';

export function openRunRepository(env: QuantDbEnv, quota?: QuotaGate): { repository: RunRepository; close: () => Promise<void> } {
  const db = resolveQuantDb(env);
  if (!db.ok) return { repository: refuseQuantRepository<RunRepository>(db.code, db.detail), close: noopQuantClose };
  assertRunResultCap(RUN_RESULT_MAX_BYTES);
  const sql = env.sharedSql ?? postgres(db.url, { max: db.pool, idle_timeout: QUANT_PG_IDLE_TIMEOUT_SECONDS, onnotice: () => undefined });
  const holds = openRunHolds(db.url);
  return {
    repository: createPostgresRunRepository(sql, 'quant', RUN_RESULT_MAX_BYTES, quota, holds),
    close: async () => {
      if (!env.sharedSql) await sql.end({ timeout: 5 });
      await holds.close();
    },
  };
}
