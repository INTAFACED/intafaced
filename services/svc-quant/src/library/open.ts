import { openQuantRepository, type QuantDbEnv } from '../db-open.js';
import { createPostgresLibraryRepository } from './postgres-repository.js';
import type { LibraryRepository } from './repository.js';

export function openLibraryRepository(env: QuantDbEnv): { repository: LibraryRepository; close: () => Promise<void> } {
  return openQuantRepository(env, createPostgresLibraryRepository);
}
