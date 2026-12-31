import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPostgres } from '@intafaced/feature-test-kit';
import type { TestProject } from 'vitest/node';
import { allStopped, clearLeftovers } from './leftovers.js';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string;
  }
}

export function buildService(): void {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const build = spawnSync(process.execPath, ['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json'], { cwd, encoding: 'utf8' });
  if (build.status !== 0) throw new Error(`the service does not build:\n${build.stdout}${build.stderr}`);
}

/** Builds the service, because the tests run the built server, and starts one Postgres for the whole run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  clearLeftovers();
  buildService();
  const postgres = await startPostgres('onchain-desk');
  project.provide('postgres', await postgres.database('onchain_desk_test'));
  return async () => {
    await postgres.stop();
    allStopped();
  };
}
