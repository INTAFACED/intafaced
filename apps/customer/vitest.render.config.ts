import { defineConfig, mergeConfig } from 'vitest/config';
import app from './vite.config';

// One time zone and one default language, set before the workers start (they inherit them), so no recording depends on
// the machine's: a date the app formats with the runtime's defaults reads the same on every machine.
process.env.TZ = 'UTC';
process.env.LC_ALL = 'en_US.UTF-8';

/**
 * The rendered-output recording (src/app/render-record): every Customer room drawn as the look gate draws it, compared
 * part by part with what main recorded.
 */
export default defineConfig((env) =>
  mergeConfig(app(env), {
    test: {
      include: ['src/app/render-record/**/*.compare.tsx'],
      environment: 'happy-dom',
      testTimeout: 120_000,
      // The harness collects each closed part's garbage itself (render-record/harness.tsx renderPart).
      execArgv: ['--expose-gc'],
      // The trade chart's engine draws on a canvas, which happy-dom gives no context or colours; it throws after the
      // room's markup is drawn. Only that engine's own throw is let through: every other error still fails the run.
      onUnhandledError: (error) => !String((error as Error)?.stack ?? '').includes('vendor/lightweight-charts.standalone'),
    },
  }),
);
