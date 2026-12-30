// One Chromium for the unit tests that read planted pages in a real browser (step-picture): Playwright's
// own, or the machine's Chrome; with neither, `why` says so and the tests skip. A cold launch on a CI runner has taken
// over vitest’s default 10 s hook timeout, so the hook that launches it gets its own budget.
export const BROWSER_HOOK_TIMEOUT = 60_000;
// A test's first page on a loaded runner (the browser's first context, page and paint) has taken over vitest's default
// 5 s test timeout, though it passes on a re-run (the step-picture flaky issues): each test that drives the browser gets
// this budget. A test that hangs still fails at it.
export const BROWSER_TEST_TIMEOUT = 30_000;

// Use the software path for Linux pictures even when a session still asks for Vulkan.
export function testBrowserArgs(platform = process.platform) {
  return platform === 'linux' ? ['--disable-gpu'] : [];
}

// Chrome's launch takes 2 to 12 s on CI, and once it did not come within the hook's 60 s (issue 20510): Playwright alone
// waits three minutes for it. So each launch gets this long, and a stuck one is stopped and launched once more. Both
// tries fit in BROWSER_HOOK_TIMEOUT.
const LAUNCH_TIMEOUT = 25_000;
const stuck = (error) => error?.name === 'TimeoutError';

/**
 * Launches the browser; resolves to `{ browser, why }`. With none to launch `browser` is null and `why` the first line of
 * the error, and the tests skip. One that is there and gets stuck twice throws: that is a failure, never a skip.
 */
export async function launchTestBrowser({ type, timeout = LAUNCH_TIMEOUT } = {}) {
  try {
    const chromium = type ?? (await import('@playwright/test')).chromium;
    const args = testBrowserArgs();
    const opts = { timeout, ...(args.length ? { args } : {}) };
    const launch = (more) =>
      chromium.launch({ ...opts, ...more }).catch((error) => {
        if (!stuck(error)) throw error;
        console.warn(`the browser did not launch in ${timeout} ms: launching it again`);
        return chromium.launch({ ...opts, ...more });
      });
    const browser = await launch().catch((error) => {
      if (stuck(error)) throw error;
      return launch({ channel: 'chrome' });
    });
    return { browser, why: '' };
  } catch (error) {
    if (stuck(error)) throw error;
    return { browser: null, why: String(error?.message ?? error).split('\n')[0] };
  }
}
