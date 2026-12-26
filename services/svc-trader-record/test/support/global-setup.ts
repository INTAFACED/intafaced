import { startPostgres } from '@intafaced/feature-test-kit';
import type { TestProject } from 'vitest/node';
import { buildService, migrate } from './service.js';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string;
  }
}

/** Builds the service, because the tests run the built server, and starts one Postgres for the whole run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  buildService();
  const postgres = await startPostgres('trader-record');
  try {
    const url = await postgres.database('trader_record_test');
    migrate(url);
    project.provide('postgres', url);
  } catch (err) {
    await postgres.stop();
    throw err;
  }
  return postgres.stop;
}
