import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresShareRepository } from './postgres-repository.js';
import type { ShareRepository } from './repository.js';

export function openShareRepository(env: QuantDbEnv): { repository: ShareRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresShareRepository);
}
