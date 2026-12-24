import { acquireQuantPool, noopQuantClose, refuseQuantRepository, resolveQuantDb, type QuantDbEnv } from '../db-open.js';
import type { QuotaGate } from '../quota/quota.js';
import { assertRunResultCap, RUN_RESULT_MAX_BYTES } from './limit.js';
import { openRunHolds } from './holds.js';
import { createPostgresRunRepository } from './postgres-repository.js';
import type { RunRepository } from './repository.js';

export function openRunRepository(env: QuantDbEnv, quota?: QuotaGate): { repository: RunRepository; close: () => Promise<void> } {
  const db = resolveQuantDb(env);
  if (!db.ok) return { repository: refuseQuantRepository<RunRepository>(db.code, db.detail), close: noopQuantClose };
  assertRunResultCap(RUN_RESULT_MAX_BYTES);
  const { sql, close } = acquireQuantPool(env, db);
  const holds = openRunHolds(db.url);
  return {
    repository: createPostgresRunRepository(sql, 'quant', RUN_RESULT_MAX_BYTES, quota, holds),
    close: async () => {
      await close();
      await holds.close();
    },
  };
}
