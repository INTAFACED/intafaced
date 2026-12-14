import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresNotifyRepository } from './postgres-repository.js';
import type { NotifyRepository } from './repository.js';

export function openNotifyRepository(env: QuantDbEnv): { repository: NotifyRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresNotifyRepository);
}
