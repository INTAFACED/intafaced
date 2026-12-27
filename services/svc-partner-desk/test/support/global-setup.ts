import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import type { TestProject } from 'vitest/node';
import { FAKE_VENUE, SERVICE_DIR, migrate, startPostgres, startService } from './processes.js';

const MIGRATED = 'partner_desk_migrated';

/** What every world needs is made once for the whole run: the built service, our own Postgres, a database with all tables, and the venue in one file. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  // What the package's `build` runs: the service, and its page.
  for (const args of [
    ['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json'],
    ['page/make.mjs', '../../apps/customer', '../../packages/ui'],
  ]) {
    const built = spawnSync(process.execPath, args, { cwd: SERVICE_DIR, encoding: 'utf8' });
    if (built.status !== 0) throw new Error(`${args[0]} does not build:\n${built.stdout}${built.stderr}`);
  }
  const folder = mkdtempSync(join(tmpdir(), 'partner-desk-run-'));
  const remove = (): void => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  // However this ends, also when the set-up fails or somebody presses Ctrl+C.
  process.once('exit', remove);
  const [fakeVenue, compiled] = [join(folder, 'fake-venue.mjs'), join(folder, 'compiled')];
  const postgres = await startPostgres();
  try {
    await Promise.all([
      postgres.createDatabase(MIGRATED).then(() => migrate(postgres.url(MIGRATED))),
      build({
        entryPoints: [join(SERVICE_DIR, FAKE_VENUE)],
        outfile: fakeVenue,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        logLevel: 'error',
        // Some of what it uses is CommonJS, and asks for Node's own modules with `require`.
        banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
      }),
      keepCompiled(compiled),
    ]);
  } catch (error) {
    await postgres.stop();
    throw error;
  }
  project.provide('postgresUrl', postgres.url('postgres'));
  project.provide('migratedDatabase', MIGRATED);
  project.provide('fakeVenue', fakeVenue);
  project.provide('compiled', compiled);
  return async () => {
    await postgres.stop();
    remove();
  };
}

/**
 * Node writes down what it compiled only when a process ends by itself, and a world kills its service. Without its settings the service has
 * loaded everything, refuses to start and ends. Should that ever change, the worlds only start slower.
 */
async function keepCompiled(folder: string): Promise<void> {
  const service = startService({ NODE_COMPILE_CACHE: folder });
  await service.finish().catch(() => undefined);
}

declare module 'vitest' {
  export interface ProvidedContext {
    postgresUrl: string;
    /** The database that every world's own one is a copy of. */
    migratedDatabase: string;
    /** The pretend exchange in one file. */
    fakeVenue: string;
    /** What Node compiled of the service, kept for the next start. */
    compiled: string;
  }
}
