import { defineConfig, mergeConfig } from 'vitest/config';
import app from './vite.config';
import { aheadFiles, clockAhead } from './scripts/clock-readers.mjs';

// One time zone and one default language, set before the workers start (they inherit them), so no recording depends on
// the machine's: a date the app formats with the runtime's defaults reads the same on every machine.
process.env.TZ = 'UTC';
process.env.LC_ALL = 'en_US.UTF-8';

/**
 * The rendered-output recording (src/app/render-record): every Customer room drawn as the look gate draws it, compared
 * part by part with what main recorded.
 */
export default defineConfig((env) => {
  const config = mergeConfig(app(env), {
    test: {
      include: ['src/app/render-record/**/*.compare.tsx'],
      // CI runs the Customer tests in pieces (tooling/ci/test-shards.mjs SPLIT, vitest's --shard): a piece may draw none of
      // the recordings. Only a sharded run passes with no file; a whole run with none still fails.
      passWithNoTests: process.argv.some((arg) => arg.startsWith('--shard')),
      environment: 'happy-dom',
      testTimeout: 120_000,
      // The harness collects each closed part's garbage itself (render-record/harness.tsx renderPart).
      // Processes, not the app's worker threads: a thread takes no --expose-gc, which the recording's collection needs.
      pool: 'forks',
      execArgv: ['--expose-gc'],
      // The trade chart's engine draws on a canvas, which happy-dom gives no context or colours; it throws after the
      // room's markup is drawn. Only that engine's own throw is let through: every other error still fails the run.
      onUnhandledError: (error) => !String((error as Error)?.stack ?? '').includes('vendor/lightweight-charts.standalone'),
    },
  });
  // The app config's split into shared and isolated projects (tooling/vitest/shared-modules.mjs) is the app files':
  // the recordings run as one project, each file isolated.
  delete config.test?.projects;
  // The year-ahead run takes only the recordings that read the real clock (scripts/clock-readers.mjs); mergeConfig
  // would add the app config's own list to this one, so the list is set here, after the merge.
  if (clockAhead()) config.test = { ...config.test, include: aheadFiles('render') };
  return config;
});
