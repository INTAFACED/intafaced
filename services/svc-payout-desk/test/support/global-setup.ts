import { sleep } from '@intafaced/contracts/sleep';
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { startPostgres } from '@intafaced/feature-test-kit';
import { giveTables, neverWaitForTheDisk } from './database.js';
import { needAnvil } from './local-chain.js';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string;
    /** A database that has our tables and nothing else, to be copied. Not there when a run has no set-up. */
    ready: string | undefined;
  }
}

export function buildService(): void {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const build = spawnSync(process.execPath, ['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json'], { cwd, encoding: 'utf8' });
  if (build.status !== 0) throw new Error(`the service does not build:\n${build.stdout}${build.stderr}`);
}

/** A run that was killed could not tidy up. Folders of ours that nobody has touched for two hours belong to nobody any more. */
async function removeLeftovers(): Promise<void> {
  for (const name of readdirSync(tmpdir()).filter((f) => /^payout-desk-(pg|keys|list|browser)-/.test(f))) {
    const path = join(tmpdir(), name);
    try {
      if (Date.now() - statSync(path).mtimeMs < 2 * 3_600_000) continue;
      // `rmSync` once hung for ten minutes on a file that somebody still held. The next run tries again.
      await Promise.race([rm(path, { recursive: true, force: true }), sleep(20_000)]);
    } catch {
      // Still in use after all.
    }
  }
}

/** Builds the service, because the tests run the built server, and starts one Postgres for the whole run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  if (process.env.PAYOUT_DESK_TEST_CHAIN !== 'pretend') needAnvil();
  await removeLeftovers();
  buildService();
  const postgres = await startPostgres('payout-desk', { reports: true });
  const ready = await postgres.database('payout_desk_ready');
  await neverWaitForTheDisk(ready);
  giveTables(ready);
  project.provide('ready', ready);
  project.provide('postgres', await postgres.database('payout_desk_test'));
  return postgres.stop;
}
