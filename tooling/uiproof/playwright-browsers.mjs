import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CACHE_RELATIVE = [join('Library', 'Caches', 'ms-playwright'), join('.cache', 'ms-playwright')];

const SHELL_RELATIVE = [
  join('chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
  join('chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
  join('chrome-headless-shell-linux64', 'chrome-headless-shell'),
  join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
];

const CFT_RELATIVE = [
  join('chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
  join('chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
  join('chrome-linux64', 'chrome'),
  join('chrome-linux', 'chrome'),
  join('chrome-win64', 'chrome.exe'),
  join('chrome-win', 'chrome.exe'),
];

function defaultListDir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function defaultIsFile(path) {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

function hasChromiumDir(dir, listDir) {
  return listDir(dir).some((name) => name.startsWith('chromium'));
}

function revisions(names, prefix) {
  return names
    .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
}

const chromiumRevisions = (names) => revisions(names, 'chromium-');

function playwrightCaches({ env = process.env, home = env.HOME || homedir() } = {}) {
  const forced = typeof env.PLAYWRIGHT_BROWSERS_PATH === 'string' ? env.PLAYWRIGHT_BROWSERS_PATH.trim() : '';
  return [...(forced ? [forced] : []), ...CACHE_RELATIVE.map((relative) => join(home, relative))];
}

export function findChromiumExecutable({
  env = process.env,
  home = env.HOME || homedir(),
  listDir = defaultListDir,
  isFile = defaultIsFile,
  full = false,
} = {}) {
  const groups = [...(full ? [] : [['chromium_headless_shell-', SHELL_RELATIVE]]), ['chromium-', CFT_RELATIVE]];
  for (const root of playwrightCaches({ env, home })) {
    const names = listDir(root);
    for (const [prefix, relatives] of groups) {
      for (const revision of revisions(names, prefix)) {
        for (const relative of relatives) {
          const candidate = join(root, revision, relative);
          if (isFile(candidate)) return candidate;
        }
      }
    }
  }
  return undefined;
}

export function resolvePlaywrightBrowsersPath({
  env = process.env,
  repoRoot,
  home = env.HOME || homedir(),
  listDir = defaultListDir,
} = {}) {
  const forced = env.PLAYWRIGHT_BROWSERS_PATH;
  if (typeof forced === 'string' && forced.trim() !== '') return forced;

  const worktree = join(repoRoot, '.tools', 'ms-playwright');
  if (hasChromiumDir(worktree, listDir)) return worktree;

  return CACHE_RELATIVE.map((relative) => join(home, relative)).find((system) => hasChromiumDir(system, listDir));
}

function resolveChromiumExecutablePath(browsersPath, { listDir = defaultListDir, isFile = defaultIsFile } = {}) {
  if (!browsersPath) return undefined;
  const names = listDir(browsersPath);
  if (names.some((name) => name.startsWith('chromium_headless_shell'))) return undefined;

  for (const revision of chromiumRevisions(names)) {
    for (const relative of CFT_RELATIVE) {
      const candidate = join(browsersPath, revision, relative);
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

export function applyPlaywrightBrowsersEnv({ env = process.env, repoRoot, home, listDir = defaultListDir, isFile = defaultIsFile } = {}) {
  const browsersPath = resolvePlaywrightBrowsersPath({ env, repoRoot, home, listDir });
  if (browsersPath) env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
  return {
    browsersPath,
    executablePath: resolveChromiumExecutablePath(browsersPath, { listDir, isFile }),
  };
}

export function headlessBrowserGate({ env = process.env, platform = process.platform, headed = false } = {}) {
  const agent = env.CLAUDECODE === '1' || Boolean(env.T3CODE_THREAD_ID);
  if (!agent || env.CI === 'true' || headed || env.INTAFACED_ALLOW_MAC_BROWSER === '1') return null;
  if (platform === 'darwin') {
    return 'refusing: an agent launches no headless browser on the Mac (owner decision A, project-state#4160: heavy work never runs on the screen machine). Run it on linux-box or let CI prove it (explicit override: INTAFACED_ALLOW_MAC_BROWSER=1)';
  }
  return null;
}

export function assertHeadlessBrowserAllowed(opts) {
  const why = headlessBrowserGate(opts);
  if (why) throw new Error(why);
}

const LINUX_VULKAN_GPU_ARGS = Object.freeze([
  '--use-angle=vulkan',
  '--enable-features=Vulkan',
  '--ignore-gpu-blocklist',
  '--num-raster-threads=1',
  '--disable-gpu-rasterization', // raster on the Radeon 680M scrambles text in screenshots; drawing without it costs the same processor time
]);

/**
 * Chromium launch args for headless tooling scripts (project-state#5643):
 * uses Vulkan hardware rendering on GPU-equipped Linux hosts instead of SwiftShader CPU rendering,
 * keeping `--disable-gpu` on CI, opt-out (`BOX_CHROME_GPU=0`), non-Linux, or hosts without `/dev/dri/renderD128`.
 */
export function headlessChromiumArgs({
  platform = process.platform,
  env = process.env,
  hasDri = () => existsSync('/dev/dri/renderD128'),
} = {}) {
  const isCi = env.CI === 'true' || env.CI === '1';
  const useVulkan = platform === 'linux' && !isCi && env.BOX_CHROME_GPU !== '0' && hasDri();
  return [...(useVulkan ? LINUX_VULKAN_GPU_ARGS : ['--disable-gpu']), '--disable-dev-shm-usage', ...(isCi ? ['--no-sandbox'] : [])];
}
