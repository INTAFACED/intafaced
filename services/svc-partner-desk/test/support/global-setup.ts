import { spawnSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';
import { SERVICE_DIR, startPostgres } from './processes.js';

/** The service is built once and our own Postgres started once for the whole run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const built = spawnSync(process.execPath, ['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json'], {
    cwd: SERVICE_DIR,
    encoding: 'utf8',
  });
  if (built.status !== 0) throw new Error(`the service does not build:\n${built.stdout}${built.stderr}`);
  const postgres = await startPostgres();
  project.provide('postgresUrl', postgres.url('postgres'));
  return () => postgres.stop();
}

declare module 'vitest' {
  export interface ProvidedContext {
    postgresUrl: string;
  }
}
