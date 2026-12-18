import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresDisclosureRepository } from './postgres-repository.js';
import type { DisclosureRepository } from './repository.js';

export function openDisclosureRepository(env: QuantDbEnv): { repository: DisclosureRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresDisclosureRepository);
}
