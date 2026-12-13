import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresLifecycleRepository } from './postgres-repository.js';
import type { LifecycleRepository } from './repository.js';

export function openLifecycleRepository(env: QuantDbEnv): { repository: LifecycleRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresLifecycleRepository);
}
