import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { startPostgres } from '../support/stack.js';

declare module 'vitest' {
  interface ProvidedContext {
    postgres: string;
  }
}

/** The tests drive the built service, so it is built first: one built from older source once made a test green that was not. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const built = spawnSync(process.execPath, ['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json'], { cwd, encoding: 'utf8' });
  if (built.status !== 0) throw new Error(`the build failed:\n${built.stdout}${built.stderr}`);
  const pg = await startPostgres();
  project.provide('postgres', pg.url);
  return pg.stop;
}
