import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import type { QuotaGate } from '../quota/quota.js';
import { createPostgresStrategyRepository } from './postgres-repository.js';
import type { StrategyRepository } from './repository.js';

export function openStrategyRepository(env: QuantDbEnv, quota?: QuotaGate): { repository: StrategyRepository; close: () => Promise<void> } {
  return openQuantRepository(env, (sql) => createPostgresStrategyRepository(sql, 'quant', quota));
}
