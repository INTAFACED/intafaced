import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** The page signs with the two small libraries of viem, which are no dependency of ours: found from viem's own folder, as in `page/make.mjs`. */
const viem = createRequire(createRequire(import.meta.url).resolve('viem'));

/**
 * What a change would break first, in some ten minutes: the rules alone, the whole way, what a leader is told, what is refused, a lost order, a day that is
 * closed, a kill, and two copies side by side. `PARTNER_DESK_SHORT= pnpm test` stops the service at every point where it can stop.
 */
export default defineConfig({
  plugins: [
    { name: 'signing as viem does', resolveId: (id) => (id.startsWith('@noble/') ? viem.resolve(id) : null) },
    // The coins and the logo come from the app when the page is made. No test depends on them.
    {
      name: 'without the look',
      resolveId: (id) => (id === 'made:look' ? '\0made:look' : null),
      load: (id) => (id === '\0made:look' ? `export const COINS = {}; export const LOGO_PATH = '';` : null),
    },
  ],
  test: {
    ...TEST_BUDGET,
    include: [
      'src/**/*.test.ts',
      'page/**/*.test.ts',
      'test/e2e/{between,break,break-orders,close-today,crash,door,early,elsewhere,fair,fewer,flow,held-lines,hundred-trades,in-app,leader,meanwhile,old-answers,own-service,page,practice,production,proof,refusals,two-copies,two-copies-share}.test.ts',
    ],
    globalSetup: ['test/support/global-setup.ts'],
    // Each file starts servers and a venue of its own, one after the other.
    fileParallelism: false,
    // Only so that nothing hangs for ever. Ten times what the slowest one needs on a quiet computer.
    testTimeout: 300_000,
    hookTimeout: 240_000,
    // Of the kills only two, see `crash.test.ts`, and a quarter of the made-up days.
    env: { PARTNER_DESK_SHORT: process.env.PARTNER_DESK_SHORT ?? '1', JUDGE_STORIES: process.env.JUDGE_STORIES ?? '500' },
  },
});
