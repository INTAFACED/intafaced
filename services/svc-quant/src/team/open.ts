import postgres from 'postgres';
import type { TestAgeSubject } from '@intafaced/service-kit';
import { noopQuantClose, QUANT_PG_IDLE_TIMEOUT_SECONDS, refuseQuantRepository, resolveQuantDb, type QuantDbEnv } from '../db-open.js';
import type { QuotaGate } from '../quota/quota.js';
import { createPostgresTeamRepository } from './postgres-repository.js';
import type { TeamRepository } from './repository.js';
import { ageEditLock } from './test-age-door.js';

export function openTeamRepository(
  env: QuantDbEnv,
  gate?: QuotaGate,
): { repository: TeamRepository; close: () => Promise<void>; testAge: Readonly<Record<string, TestAgeSubject>> } {
  const db = resolveQuantDb(env);
  if (!db.ok) {
    return { repository: refuseQuantRepository<TeamRepository>(db.code, db.detail), close: noopQuantClose, testAge: {} };
  }
  const sql = env.sharedSql ?? postgres(db.url, { max: db.pool, idle_timeout: QUANT_PG_IDLE_TIMEOUT_SECONDS, onnotice: () => undefined });
  return {
    repository: createPostgresTeamRepository(sql, gate),
    close: env.sharedSql ? noopQuantClose : () => sql.end({ timeout: 5 }),
    testAge: { edit_lock: ageEditLock(sql) },
  };
}
