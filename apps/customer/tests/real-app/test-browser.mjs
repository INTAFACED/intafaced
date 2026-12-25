// One Chromium for the unit tests that read planted pages in a real browser (step-picture, agent-builder): Playwright's
// own, or the machine's Chrome; with neither, `why` says so and the tests skip. A cold launch on a CI runner has taken
// over vitest’s default 10 s hook timeout, so the hook that launches it gets its own budget.
export const BROWSER_HOOK_TIMEOUT = 60_000;
// A test's first page on a loaded runner (the browser's first context, page and paint) has taken over vitest's default
// 5 s test timeout, though it passes on a re-run (the step-picture flaky issues): each test that drives the browser gets
// this budget. A test that hangs still fails at it.
export const BROWSER_TEST_TIMEOUT = 30_000;

/** Launches the browser; resolves to `{ browser, why }`, `browser` null and `why` the first line of the error when none starts. */
import { existsSync } from 'node:fs';

export function testBrowserArgs(platform = process.platform, env = process.env, hasDri = () => existsSync('/dev/dri/renderD128')) {
  return platform === 'linux' && !env.CI && env.BOX_CHROME_GPU !== '0' && hasDri()
    ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--num-raster-threads=1']
    : [];
}

export async function launchTestBrowser() {
  try {
    const { chromium } = await import('@playwright/test');
    const args = testBrowserArgs();
    const opts = args.length ? { args } : {};
    const browser = await chromium.launch(opts).catch(() => chromium.launch({ ...opts, channel: 'chrome' }));
    return { browser, why: '' };
  } catch (error) {
    return { browser: null, why: String(error?.message ?? error).split('\n')[0] };
  }
}
