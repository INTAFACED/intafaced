import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresTemplateRepository } from './postgres-repository.js';
import type { TemplateRepository } from './repository.js';

export function openTemplateRepository(env: QuantDbEnv): { repository: TemplateRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresTemplateRepository);
}
