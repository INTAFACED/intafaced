import postgres from 'postgres';
import { noopQuantClose, QUANT_PG_IDLE_TIMEOUT_SECONDS, refuseQuantRepository, resolveQuantDb, type QuantDbEnv } from '../db-open.js';
import { createPostgresQuota } from './postgres.js';
import type { QuotaGate, QuotaRepository, QuotaSeed } from './quota.js';

export function openQuota(
  env: QuantDbEnv,
  options: { defaultProfile: string | null; seed: QuotaSeed | null },
): { repository: QuotaRepository; gate: QuotaGate | undefined; close: () => Promise<void> } {
  const db = resolveQuantDb(env);
  if (!db.ok) {
    return { repository: refuseQuantRepository<QuotaRepository>(db.code, db.detail), gate: undefined, close: noopQuantClose };
  }
  const sql = env.sharedSql ?? postgres(db.url, { max: db.pool, idle_timeout: QUANT_PG_IDLE_TIMEOUT_SECONDS, onnotice: () => undefined });
  const quota = createPostgresQuota(sql, { defaultProfile: options.defaultProfile, seed: options.seed });
  return { repository: quota.repository, gate: quota.gate, close: env.sharedSql ? noopQuantClose : () => sql.end({ timeout: 5 }) };
}
