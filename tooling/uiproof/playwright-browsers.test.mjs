import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  assertHeadlessBrowserAllowed,
  findChromiumExecutable,
  headlessBrowserGate,
  headlessChromiumArgs,
  resolvePlaywrightBrowsersPath,
} from './playwright-browsers.mjs';

const REPO = '/wt/intafaced';

function listFrom(map) {
  return (dir) => map[dir] ?? [];
}

const LINUX_HOME = '/home/builder';
const LINUX_CACHE = join(LINUX_HOME, '.cache', 'ms-playwright');
const LINUX_SHELL = join(LINUX_CACHE, 'chromium_headless_shell-1254', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
const LINUX_CFT = join(LINUX_CACHE, 'chromium-1254', 'chrome-linux64', 'chrome');

test("a Linux home's ~/.cache/ms-playwright is Playwright's browsers path", () => {
  const path = resolvePlaywrightBrowsersPath({
    env: {},
    repoRoot: REPO,
    home: LINUX_HOME,
    listDir: listFrom({ [LINUX_CACHE]: ['chromium-1254', 'chromium_headless_shell-1254'] }),
  });
  assert.equal(path, LINUX_CACHE);
});

test('the one finder takes the newest headless shell of any platform, and full Chrome for Testing when asked', () => {
  const files = new Set([
    LINUX_SHELL,
    LINUX_CFT,
    join(LINUX_CACHE, 'chromium_headless_shell-1200', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
  ]);
  const opts = {
    env: {},
    home: LINUX_HOME,
    listDir: listFrom({ [LINUX_CACHE]: ['chromium-1254', 'chromium_headless_shell-1200', 'chromium_headless_shell-1254', 'ffmpeg-1013'] }),
    isFile: (p) => files.has(p),
  };
  assert.equal(findChromiumExecutable(opts), LINUX_SHELL);
  assert.equal(findChromiumExecutable({ ...opts, full: true }), LINUX_CFT);
  assert.equal(findChromiumExecutable({ ...opts, env: { PLAYWRIGHT_BROWSERS_PATH: '/empty' }, home: '/nohome' }), undefined);
});

test('no harness finds a browser on its own: a Mac cache path or build name lives only in this finder', () => {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  let out = '';
  try {
    out = execFileSync(
      'git',
      [
        'grep',
        '-nE',
        "Library/Caches/ms-playwright|'Library', 'Caches'|chrome-headless-shell-mac|chrome-mac",
        '--',
        '*.mjs',
        '*.js',
        '*.cjs',
        '*.ts',
        '*.tsx',
      ],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const own = new Set(['tooling/uiproof/playwright-browsers.mjs', 'tooling/uiproof/playwright-browsers.test.mjs']);
  const strays = out
    .split('\n')
    .filter(Boolean)
    .filter((line) => !own.has(line.split(':')[0]));
  assert.deepEqual(strays, [], 'import findChromiumExecutable from tooling/uiproof/playwright-browsers.mjs instead');
});

// Catches: a darwin agent launching headless Chromium from tooling scripts (project-state#4160) or accidentally blocking CI/linux/headed/human runs; types, lint, and startGate tests miss browser-script entry points that bypass local-test-stack.
test('headless browser gate refuses agent headless launches on darwin (#4160) and allows linux, CI, headed, human, or explicit override', () => {
  const agent = { T3CODE_THREAD_ID: 't' };
  assert.match(
    headlessBrowserGate({ env: agent, platform: 'darwin' }),
    /^refusing: an agent launches no headless browser on the Mac.*project-state#4160/,
  );
  assert.match(
    headlessBrowserGate({ env: { CLAUDECODE: '1' }, platform: 'darwin' }),
    /^refusing: an agent launches no headless browser on the Mac/,
  );
  assert.throws(() => assertHeadlessBrowserAllowed({ env: agent, platform: 'darwin' }), /project-state#4160/);
  assert.equal(headlessBrowserGate({ env: {}, platform: 'darwin' }), null, 'human local run');
  assert.equal(headlessBrowserGate({ env: { ...agent, CI: 'true' }, platform: 'darwin' }), null, 'CI');
  assert.equal(headlessBrowserGate({ env: agent, platform: 'darwin', headed: true }), null, 'headed browser');
  assert.equal(headlessBrowserGate({ env: { ...agent, INTAFACED_ALLOW_MAC_BROWSER: '1' }, platform: 'darwin' }), null, 'explicit override');
  assert.equal(headlessBrowserGate({ env: agent, platform: 'linux' }), null, 'linux-box');
  if (process.platform === 'darwin') {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../verify/control-intafaced.mjs', import.meta.url)), 'launch'], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, T3CODE_THREAD_ID: 't' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.notEqual(r.status, 0, 'control-intafaced.mjs launch refuses fast on darwin for agents');
    assert.match(`${r.stdout}${r.stderr}`, /project-state#4160/);
  }
});

// Catches: headless tooling launchers falling back to SwiftShader CPU burn on GPU-equipped Linux hosts or dropping CI/headless fallbacks (project-state#5643).
test('headlessChromiumArgs enables Vulkan on Linux with /dev/dri/renderD128 off CI and falls back to --disable-gpu otherwise', () => {
  assert.deepEqual(headlessChromiumArgs({ platform: 'linux', env: {}, hasDri: () => true }), [
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--ignore-gpu-blocklist',
    '--num-raster-threads=1',
    '--disable-gpu-rasterization',
    '--disable-dev-shm-usage',
  ]);
  assert.deepEqual(headlessChromiumArgs({ platform: 'linux', env: { BOX_CHROME_GPU: '0' }, hasDri: () => true }), [
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ]);
  assert.deepEqual(headlessChromiumArgs({ platform: 'linux', env: {}, hasDri: () => false }), ['--disable-gpu', '--disable-dev-shm-usage']);
  assert.deepEqual(headlessChromiumArgs({ platform: 'linux', env: { CI: 'true' }, hasDri: () => true }), [
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-sandbox',
  ]);
  assert.deepEqual(headlessChromiumArgs({ platform: 'linux', env: { CI: '1' }, hasDri: () => true }), [
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-sandbox',
  ]);
  assert.deepEqual(headlessChromiumArgs({ platform: 'darwin', env: {}, hasDri: () => true }), ['--disable-gpu', '--disable-dev-shm-usage']);
});
