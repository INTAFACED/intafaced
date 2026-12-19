import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresRiskRepository } from './postgres-repository.js';
import type { RiskRepository } from './repository.js';

export function openRiskRepository(env: QuantDbEnv): { repository: RiskRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresRiskRepository);
}
