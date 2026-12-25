import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from '../scripts/is-entry.mjs';
import { localJobs } from '../scripts/local-jobs.mjs';

const DEFAULT_CHILD_CONCURRENCY = 2;
const DEFAULT_NETWORK_CONCURRENCY = 4;
const COMPONENT_BINARIES = { rustfmt: 'rustfmt', clippy: 'cargo-clippy' };

const TEMPLATE_DIR_NAME = 'intafaced-nm-template';
const TEMPLATE_FORMAT_VERSION = 1;
const MANIFEST_FILE = 'manifest.json';
const MAX_TEMPLATES = 2;
const STALE_TEMP_MAX_AGE_MS = 15 * 60_000;
const WORKSPACE_CP_CONCURRENCY = 4;
const EXCLUDED_NM_ENTRIES = new Set(['.t3-setup', '.vite', '.vite-temp', '.cache', '.tmp']);
const WORKSPACE_STATE_REL = 'node_modules/.pnpm-workspace-state-v1.json';
const MUTABLE_NM_FILES = ['node_modules/.modules.yaml', 'node_modules/.pnpm/lock.yaml', WORKSPACE_STATE_REL];
const DEFAULT_WORKSPACE_PATTERNS = ['apps/*', 'services/*', 'packages/*', 'tooling/*'];
const ROOT_HASH_FILES = ['pnpm-lock.yaml', 'package.json', 'pnpm-workspace.yaml', '.npmrc', '.pnpmfile.cjs', 'pnpmfile.cjs'];

const compareAscii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripTrailingSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
const sortByLengthDesc = (list) =>
  [...new Set(list.map(stripTrailingSlash).filter(Boolean))].sort((a, b) => b.length - a.length || compareAscii(a, b));

function readDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function gitConfigGet(cwd, key, runSync) {
  const r = runSync('git', ['config', '--get', key], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? (r.stdout ?? '').trim() : null;
}

export function pnpmInstallArgs(env = process.env) {
  const childConcurrency = localJobs(env) ?? DEFAULT_CHILD_CONCURRENCY;
  return [
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
    '--ignore-scripts',
    `--child-concurrency=${childConcurrency}`,
    `--network-concurrency=${DEFAULT_NETWORK_CONCURRENCY}`,
  ];
}

/** Caps pnpm's internal worker-thread pool (which ignores --child-concurrency) while preserving an explicit PNPM_MAX_WORKERS override. */
export function pnpmInstallEnv(env = process.env) {
  return {
    ...env,
    CI: '1',
    PNPM_MAX_WORKERS: env.PNPM_MAX_WORKERS || String(localJobs(env) ?? DEFAULT_CHILD_CONCURRENCY),
  };
}

export function parseRustToolchain(toml) {
  const stripped = toml.replace(/#[^\n]*/g, '');
  const channel = /^\s*channel\s*=\s*["']([^"']+)["']/m.exec(stripped)?.[1] ?? null;
  if (!channel) return null;
  const rawComponents = /^\s*components\s*=\s*\[([^\]]*)\]/m.exec(stripped)?.[1] ?? '';
  const components = [...rawComponents.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  return { channel, components };
}

/** True when rustup already holds the channel and components pinned in rust-toolchain.toml, so setup can skip spawning rustup. */
export function pinnedRustToolchainInstalled(worktree, env = process.env) {
  const toolchainFile = join(worktree, 'rust-toolchain.toml');
  if (!existsSync(toolchainFile)) return false;
  const pinned = parseRustToolchain(readFileSync(toolchainFile, 'utf8'));
  if (!pinned) return false;
  const requiredBins = ['rustc'];
  for (const component of pinned.components) {
    const bin = COMPONENT_BINARIES[component];
    if (!bin) return false;
    requiredBins.push(bin);
  }
  const toolchainsDir = join(env.RUSTUP_HOME || join(homedir(), '.rustup'), 'toolchains');
  const ext = process.platform === 'win32' ? '.exe' : '';
  return readDirs(toolchainsDir).some(
    (entry) =>
      (entry.name === pinned.channel || entry.name.startsWith(`${pinned.channel}-`)) &&
      requiredBins.every((bin) => existsSync(join(toolchainsDir, entry.name, 'bin', `${bin}${ext}`))),
  );
}

/** Sets core.hooksPath only when not already `.githooks`, avoiding `.git/config.lock` contention across concurrent worktrees. */
export function ensureHooksPath(cwd, runSync = spawnSync) {
  if (gitConfigGet(cwd, 'core.hooksPath', runSync) === '.githooks') return false;
  runSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd, stdio: 'ignore' });
  return true;
}

/** Enables core.untrackedCache once when unset, avoiding `.git/config.lock` contention while respecting an explicit false. */
export function ensureUntrackedCache(cwd, runSync = spawnSync) {
  const value = (gitConfigGet(cwd, 'core.untrackedCache', runSync) ?? '').toLowerCase();
  if (value === 'true' || value === 'false') return false;
  runSync('git', ['config', 'core.untrackedCache', 'true'], { cwd, stdio: 'ignore' });
  return true;
}

/** Resolves the absolute shared `.git` directory across the main checkout and all linked worktrees. */
export function gitCommonDir(cwd, runSync = spawnSync) {
  const r = runSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const raw = r.status === 0 ? (r.stdout ?? '').trim() : '';
  return raw ? resolve(cwd, raw) : null;
}

/** Parses the `packages:` list from `pnpm-workspace.yaml` without external YAML dependencies. */
export function parseWorkspacePatterns(yamlText) {
  let inPackages = false;
  let packagesIndent = 0;
  const patterns = [];
  for (const rawLine of String(yamlText).split(/\r?\n/)) {
    if (/^\s*(?:#.*)?$/.test(rawLine)) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();
    if (!inPackages) {
      if (/^packages\s*:\s*(?:#.*)?$/.test(trimmed)) {
        inPackages = true;
        packagesIndent = indent;
      }
      continue;
    }
    if (indent <= packagesIndent && !trimmed.startsWith('-')) break;
    const match = /^-\s+(.*)$/.exec(trimmed);
    if (!match) return null;
    const raw = match[1].trim();
    const quoted = /^(['"])([^'"]+)\1/.exec(raw);
    const value = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '').trim();
    if (!value) return null;
    patterns.push(value);
  }
  return patterns.length > 0 ? patterns : null;
}

/** Lists workspace directories containing a `package.json`; returns null if `pnpm-workspace.yaml` uses unsupported globs. */
export function discoverWorkspaceDirs(worktree) {
  const wsFile = join(worktree, 'pnpm-workspace.yaml');
  const patterns = existsSync(wsFile) ? parseWorkspacePatterns(readFileSync(wsFile, 'utf8')) : DEFAULT_WORKSPACE_PATTERNS;
  if (!patterns) return null;
  const found = new Set();
  for (const rawPattern of patterns) {
    const pattern = rawPattern.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!pattern || pattern.startsWith('!')) return null;
    if (/^[^*?[\]{}!]+(?:\/\*)$/.test(pattern)) {
      const prefix = pattern.slice(0, -2);
      for (const entry of readDirs(join(worktree, prefix))) {
        if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.git') continue;
        const rel = `${prefix}/${entry.name}`;
        if (existsSync(join(worktree, rel, 'package.json'))) found.add(rel);
      }
    } else if (/^[^*?[\]{}!]+$/.test(pattern)) {
      if (existsSync(join(worktree, pattern, 'package.json'))) found.add(pattern);
    } else {
      return null;
    }
  }
  return [...found].sort(compareAscii);
}

function collectFilesRecursive(dir, relPrefix) {
  const out = [];
  for (const entry of readDirs(dir)) {
    const rel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...collectFilesRecursive(join(dir, entry.name), rel));
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(rel);
  }
  return out;
}

/** Computes a strict content hash for the `node_modules` template cache, or null when inputs are missing or unsupported. */
export function templateKey(
  worktree,
  { platform = process.platform, arch = process.arch, nodeVersion = process.version, env = process.env } = {},
) {
  try {
    const lockFile = join(worktree, 'pnpm-lock.yaml');
    const rootPkgFile = join(worktree, 'package.json');
    if (!existsSync(lockFile) || !existsSync(rootPkgFile)) return null;
    const workspaceDirs = discoverWorkspaceDirs(worktree);
    if (!workspaceDirs) return null;

    const rootPkg = JSON.parse(readFileSync(rootPkgFile, 'utf8'));
    const packageManager = typeof rootPkg?.packageManager === 'string' ? rootPkg.packageManager.trim() : '';

    const files = ROOT_HASH_FILES.filter((rel) => existsSync(join(worktree, rel)));
    if (existsSync(join(worktree, 'patches'))) files.push(...collectFilesRecursive(join(worktree, 'patches'), 'patches'));
    for (const ws of workspaceDirs) {
      files.push(`${ws}/package.json`);
      if (existsSync(join(worktree, ws, '.npmrc'))) files.push(`${ws}/.npmrc`);
    }
    files.sort(compareAscii);

    const hash = createHash('sha256');
    for (const part of [
      `format:${TEMPLATE_FORMAT_VERSION}`,
      `platform:${platform}`,
      `arch:${arch}`,
      `nodeMajor:${String(nodeVersion).split('.')[0]}`,
      `packageManager:${packageManager}`,
      `storeDirEnv:${env.npm_config_store_dir ?? ''}`,
      `pnpmStoreDirEnv:${env.pnpm_config_store_dir ?? ''}`,
      `xdgDataHome:${env.XDG_DATA_HOME ?? ''}`,
    ]) {
      hash.update(part).update('\0');
    }
    for (const rel of files) {
      hash
        .update(`file:${rel}\0`)
        .update(readFileSync(join(worktree, rel)))
        .update('\0');
    }
    return hash.digest('hex').slice(0, 32);
  } catch {
    return null;
  }
}

/** Returns `cp` flags for the given platform and clone mode (`reflink` or `hardlink`), or null if unsupported. */
export function cloneArgsFor(platform, mode) {
  if (platform === 'darwin' && mode === 'reflink') return ['-cRPp'];
  if (platform === 'linux' && mode === 'reflink') return ['--reflink=always', '-a'];
  if (platform === 'linux' && mode === 'hardlink') return ['-al'];
  return null;
}

/** Probes the fastest zero-copy clone mode supported between `probeSrc` and `probeDst` on the same filesystem. */
export function detectCloneMode({ platform = process.platform, probeSrc, probeDst, runSync = spawnSync }) {
  if (platform !== 'darwin' && platform !== 'linux') return null;
  try {
    if (statSync(dirname(probeSrc)).dev !== statSync(dirname(probeDst)).dev) return null;
  } catch {
    return null;
  }
  const tryProbe = (args) => {
    rmSync(probeDst, { force: true });
    const res = runSync('cp', [...args, probeSrc, probeDst], { stdio: 'ignore' });
    rmSync(probeDst, { force: true });
    return res.status === 0;
  };
  if (platform === 'darwin') return tryProbe(['-c']) ? 'reflink' : null;
  if (tryProbe(['--reflink=always'])) return 'reflink';
  if (tryProbe(['-al'])) return 'hardlink';
  return null;
}

function isSafeRelPath(rel, baseDir) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\') || rel.startsWith('/')) return false;
  if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  const baseAbs = resolve(baseDir);
  return resolve(baseAbs, rel).startsWith(`${baseAbs}${sep}`);
}

/** Finds every regular file inside pnpm `.bin` directories across root `node_modules`, `.pnpm`, and workspaces. */
export function findBinFiles(worktree, workspaceDirs) {
  const out = [];
  const addBins = (relDir) => {
    for (const e of readDirs(join(worktree, relDir))) {
      if (e.isFile()) out.push(`${relDir}/${e.name}`);
    }
  };
  addBins('node_modules/.bin');
  addBins('node_modules/.pnpm/node_modules/.bin');
  for (const ws of workspaceDirs) addBins(`${ws}/node_modules/.bin`);
  for (const entry of readDirs(join(worktree, 'node_modules', '.pnpm'))) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue;
    const nmRel = `node_modules/.pnpm/${entry.name}/node_modules`;
    addBins(`${nmRel}/.bin`);
    for (const pkg of readDirs(join(worktree, nmRel))) {
      if (!pkg.isDirectory() || pkg.name === '.bin') continue;
      if (pkg.name.startsWith('@')) {
        for (const sub of readDirs(join(worktree, nmRel, pkg.name))) {
          if (sub.isDirectory()) addBins(`${nmRel}/${pkg.name}/${sub.name}/node_modules/.bin`);
        }
      } else {
        addBins(`${nmRel}/${pkg.name}/node_modules/.bin`);
      }
    }
  }
  return out.sort(compareAscii);
}

/** Rewrites hardcoded absolute worktree prefixes in pnpm `.bin` shims without matching sibling directory names. */
export function rewriteBinContent(text, sourcePaths, targetRoot) {
  const target = stripTrailingSlash(targetRoot);
  const sources = sortByLengthDesc(sourcePaths);
  if (sources.length === 0) return { changed: false, text };
  const re = new RegExp(`(^|["':=\\s])(?:${sources.map(escapeRegExp).join('|')})/`, 'gm');
  const next = text.replace(re, (_, lead) => `${lead}${target}/`);
  return { changed: next !== text, text: next };
}

function relocatePathStr(value, sources, target) {
  for (const src of sources) {
    if (value === src) return target;
    if (value.startsWith(`${src}/`)) return `${target}${value.slice(src.length)}`;
  }
  return value;
}

function relocateJson(value, sources, target) {
  if (typeof value === 'string') return relocatePathStr(value, sources, target);
  if (Array.isArray(value)) return value.map((item) => relocateJson(item, sources, target));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[relocatePathStr(k, sources, target)] = relocateJson(v, sources, target);
    }
    return out;
  }
  return value;
}

/** Rewrites absolute worktree paths in pnpm's `.pnpm-workspace-state-v1.json` (projects, pnpmfiles, validation.files) to `targetRoot`. */
export function rewriteWorkspaceState(rawText, sourcePaths, targetRoot) {
  const data = JSON.parse(rawText);
  if (!data || typeof data !== 'object') throw new Error('invalid workspace state JSON');
  return `${JSON.stringify(relocateJson(data, sortByLengthDesc(sourcePaths), stripTrailingSlash(targetRoot)), null, 2)}\n`;
}

function safeRealpath(p) {
  try {
    return stripTrailingSlash(realpathSync(p));
  } catch {
    return stripTrailingSlash(resolve(p));
  }
}

function detectSourcePaths(worktree) {
  const candidates = [safeRealpath(worktree), stripTrailingSlash(resolve(worktree))];
  const statePath = join(worktree, WORKSPACE_STATE_REL);
  if (existsSync(statePath)) {
    try {
      const keys = Object.keys(JSON.parse(readFileSync(statePath, 'utf8'))?.projects ?? {})
        .map(stripTrailingSlash)
        .sort((a, b) => a.length - b.length);
      if (keys.length > 0 && keys.every((k) => k === keys[0] || k.startsWith(`${keys[0]}/`))) candidates.push(keys[0]);
    } catch {}
  }
  return sortByLengthDesc(candidates);
}

/** Atomically replaces `filePath` with a brand-new inode (breaking any hardlink to the template). */
function writeFreshFile(filePath, content, mode) {
  const tmp = `${filePath}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, content);
    if (mode !== undefined) chmodSync(tmp, mode);
    renameSync(tmp, filePath);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function unlinkAndCopyFile(filePath) {
  if (!existsSync(filePath)) return;
  const st = lstatSync(filePath);
  if (st.isFile()) writeFreshFile(filePath, readFileSync(filePath), st.mode & 0o777);
}

function spawnCopy(cmd, args, { activeChildren } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    activeChildren?.add(child);
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    const finish = (status, errMsg) => {
      activeChildren?.delete(child);
      resolvePromise({ status, stderr: errMsg || stderr.trim() });
    };
    child.on('error', (err) => finish(1, err.message));
    child.on('close', (code, signal) => finish(code ?? (signal ? 1 : 0)));
  });
}

async function copyChecked(cpFlags, args, label, { runCopy, activeChildren, isCancelled }) {
  const res = await runCopy('cp', [...cpFlags, ...args], { activeChildren });
  if (isCancelled() || res.status !== 0) {
    throw new Error(isCancelled() ? 'cancelled' : `${label} cp exited ${res.status}: ${res.stderr}`);
  }
}

async function runPool(items, concurrency, fn, isCancelled = () => false) {
  let index = 0;
  let firstError = null;
  const worker = async () => {
    while (!firstError && !isCancelled()) {
      const i = index++;
      if (i >= items.length) break;
      try {
        await fn(items[i]);
      } catch (err) {
        firstError ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  if (firstError) throw firstError;
}

function cleanWorktreeNodeModules(worktree, workspaceDirs) {
  const rootNm = join(worktree, 'node_modules');
  for (const entry of readDirs(rootNm)) {
    if (entry.name !== '.t3-setup') rmSync(join(rootNm, entry.name), { recursive: true, force: true });
  }
  const allWorkspaces = new Set([...(workspaceDirs ?? []), ...(discoverWorkspaceDirs(worktree) ?? [])]);
  for (const ws of allWorkspaces) {
    if (isSafeRelPath(ws, worktree)) rmSync(join(worktree, ws, 'node_modules'), { recursive: true, force: true });
  }
}

function evictTemplate(templatesDir, key) {
  const target = join(templatesDir, key);
  if (!existsSync(target)) return false;
  const trash = join(templatesDir, `.trash-${key}-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    renameSync(target, trash);
    rmSync(trash, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function templatePathForRel(templateDir, rel) {
  return rel.startsWith('node_modules/')
    ? join(templateDir, 'root', rel.slice('node_modules/'.length))
    : join(templateDir, 'workspaces', rel);
}

/**
 * Hydrates `worktree` from a cached template under `<templatesDir>/<key>`.
 * Falls back cleanly (cleaning partial `node_modules` while preserving `.t3-setup`) on any error.
 */
export async function hydrateFromTemplate(
  worktree,
  templatesDir,
  key,
  {
    platform = process.platform,
    runSync = spawnSync,
    runCopy = spawnCopy,
    activeChildren,
    isCancelled = () => false,
    now = () => new Date(),
  } = {},
) {
  const templateDir = join(templatesDir, key);
  if (!existsSync(templateDir)) return { ok: false, reason: 'miss' };

  let manifest = null;
  let startedCopy = false;
  try {
    const corrupt = (reason) => {
      evictTemplate(templatesDir, key);
      return { ok: false, reason };
    };
    const manifestFile = join(templateDir, MANIFEST_FILE);
    const templateRoot = join(templateDir, 'root');
    if (!existsSync(manifestFile) || !existsSync(join(templateRoot, '.modules.yaml'))) return corrupt('corrupt-template');

    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    } catch {
      return corrupt('corrupt-manifest');
    }

    if (
      !manifest ||
      typeof manifest !== 'object' ||
      manifest.version !== TEMPLATE_FORMAT_VERSION ||
      manifest.key !== key ||
      !Array.isArray(manifest.workspaceDirs) ||
      !Array.isArray(manifest.binFiles) ||
      !Array.isArray(manifest.sourcePaths)
    )
      return corrupt('invalid-manifest');

    if ([...manifest.workspaceDirs, ...manifest.binFiles].some((rel) => !isSafeRelPath(rel, worktree))) {
      return corrupt('unsafe-manifest-path');
    }
    for (const ws of manifest.workspaceDirs) {
      if (!existsSync(join(templateDir, 'workspaces', ws, 'node_modules'))) return corrupt('missing-workspace-in-template');
      if (!existsSync(join(worktree, ws))) return { ok: false, reason: 'workspace-mismatch' };
    }

    const rootEntries = readdirSync(templateRoot).filter((name) => !EXCLUDED_NM_ENTRIES.has(name));
    if (rootEntries.length === 0) return corrupt('empty-template-root');

    const setupDir = join(worktree, 'node_modules', '.t3-setup');
    mkdirSync(setupDir, { recursive: true });
    const cloneMode = detectCloneMode({
      platform,
      probeSrc: manifestFile,
      probeDst: join(setupDir, `.clone-probe-${process.pid}`),
      runSync,
    });
    const cpFlags = cloneMode ? cloneArgsFor(platform, cloneMode) : null;
    if (!cloneMode || !cpFlags) return { ok: false, reason: 'unsupported-clone-mode' };

    try {
      const stamp = now();
      utimesSync(manifestFile, stamp, stamp);
    } catch {}

    startedCopy = true;
    cleanWorktreeNodeModules(worktree, manifest.workspaceDirs);
    const rootNm = join(worktree, 'node_modules');
    mkdirSync(rootNm, { recursive: true });

    const copyCtx = { runCopy, activeChildren, isCancelled };
    await copyChecked(cpFlags, [...rootEntries.map((entry) => join(templateRoot, entry)), rootNm], 'root', copyCtx);

    await runPool(
      manifest.workspaceDirs,
      WORKSPACE_CP_CONCURRENCY,
      (ws) =>
        copyChecked(
          cpFlags,
          [join(templateDir, 'workspaces', ws, 'node_modules'), join(worktree, ws, 'node_modules')],
          `workspace (${ws})`,
          copyCtx,
        ),
      isCancelled,
    );
    if (isCancelled()) throw new Error('cancelled');

    const targetReal = safeRealpath(worktree);

    const wsStateDest = join(worktree, WORKSPACE_STATE_REL);
    if (existsSync(wsStateDest)) {
      const st = lstatSync(wsStateDest);
      if (st.isFile()) {
        const rewritten = rewriteWorkspaceState(readFileSync(wsStateDest, 'utf8'), manifest.sourcePaths, targetReal);
        writeFreshFile(wsStateDest, rewritten, st.mode & 0o777);
      }
    }

    let relocatedBins = 0;
    for (const rel of manifest.binFiles) {
      const dest = join(worktree, rel);
      if (!existsSync(dest)) continue;
      const st = lstatSync(dest);
      if (!st.isFile()) continue;
      const buf = readFileSync(dest);
      const isText = !buf.includes(0);
      const { changed, text } = isText ? rewriteBinContent(buf.toString('utf8'), manifest.sourcePaths, targetReal) : { changed: false };
      if (changed) relocatedBins++;
      if (changed || cloneMode === 'hardlink') writeFreshFile(dest, changed ? text : buf, st.mode & 0o777);
    }

    if (cloneMode === 'hardlink') {
      // Never leave mutable pnpm metadata hardlinked to the template.
      for (const rel of MUTABLE_NM_FILES) {
        if (rel !== WORKSPACE_STATE_REL) unlinkAndCopyFile(join(worktree, rel));
      }
    }

    if (!existsSync(join(worktree, 'node_modules', '.modules.yaml'))) {
      throw new Error('hydrated node_modules missing .modules.yaml');
    }

    return { ok: true, mode: cloneMode, workspaces: manifest.workspaceDirs.length, relocatedBins };
  } catch (err) {
    if (startedCopy) {
      try {
        cleanWorktreeNodeModules(worktree, manifest?.workspaceDirs);
      } catch {}
    }
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Atomically captures a freshly installed worktree's `node_modules` into `<templatesDir>/<key>` and prunes older keys.
 */
export async function populateTemplate(
  worktree,
  templatesDir,
  key,
  {
    platform = process.platform,
    arch = process.arch,
    nodeVersion = process.version,
    maxTemplates = MAX_TEMPLATES,
    runSync = spawnSync,
    runCopy = spawnCopy,
    activeChildren,
    isCancelled = () => false,
    now = () => Date.now(),
  } = {},
) {
  let tmpDir = null;
  try {
    mkdirSync(templatesDir, { recursive: true });
    const finalDir = join(templatesDir, key);
    if (existsSync(join(finalDir, MANIFEST_FILE))) {
      pruneTemplates(templatesDir, { keep: maxTemplates, protectedKey: key, now: now() });
      return { ok: true, skipped: 'exists' };
    }
    if (existsSync(finalDir)) evictTemplate(templatesDir, key);

    const modulesYaml = join(worktree, 'node_modules', '.modules.yaml');
    if (!existsSync(modulesYaml)) return { ok: false, reason: 'missing-modules-yaml' };

    const wsStateFile = join(worktree, WORKSPACE_STATE_REL);
    if (existsSync(wsStateFile)) {
      try {
        if (JSON.parse(readFileSync(wsStateFile, 'utf8'))?.filteredInstall === true) return { ok: false, reason: 'filtered-install' };
      } catch {
        return { ok: false, reason: 'corrupt-workspace-state' };
      }
    }

    const discovered = discoverWorkspaceDirs(worktree);
    if (!discovered) return { ok: false, reason: 'unsupported-workspaces' };

    tmpDir = join(templatesDir, `.tmp-${key}-${process.pid}-${randomBytes(4).toString('hex')}`);
    const tmpRoot = join(tmpDir, 'root');
    mkdirSync(tmpRoot, { recursive: true });

    const cloneMode = detectCloneMode({
      platform,
      probeSrc: modulesYaml,
      probeDst: join(tmpDir, '.clone-probe'),
      runSync,
    });
    const cpFlags = cloneMode ? cloneArgsFor(platform, cloneMode) : null;
    if (!cloneMode || !cpFlags) {
      rmSync(tmpDir, { recursive: true, force: true });
      return { ok: false, reason: 'unsupported-clone-mode' };
    }

    const rootNm = join(worktree, 'node_modules');
    const rootEntries = readdirSync(rootNm).filter((name) => !EXCLUDED_NM_ENTRIES.has(name));
    if (rootEntries.length === 0) throw new Error('empty root node_modules');

    const copyCtx = { runCopy, activeChildren, isCancelled };
    await copyChecked(cpFlags, [...rootEntries.map((entry) => join(rootNm, entry)), tmpRoot], 'root capture', copyCtx);

    const workspaceJobs = [];
    for (const ws of discovered) {
      const wsNm = join(worktree, ws, 'node_modules');
      const entries = readDirs(wsNm)
        .map((e) => e.name)
        .filter((name) => !EXCLUDED_NM_ENTRIES.has(name));
      if (entries.length > 0) workspaceJobs.push({ ws, wsNm, entries });
    }

    await runPool(
      workspaceJobs,
      WORKSPACE_CP_CONCURRENCY,
      ({ ws, wsNm, entries }) => {
        const dst = join(tmpDir, 'workspaces', ws, 'node_modules');
        mkdirSync(dst, { recursive: true });
        return copyChecked(cpFlags, [...entries.map((entry) => join(wsNm, entry)), dst], `workspace capture (${ws})`, copyCtx);
      },
      isCancelled,
    );
    if (isCancelled()) throw new Error('cancelled');

    const workspaceDirs = workspaceJobs.map((j) => j.ws);
    const sourcePaths = detectSourcePaths(worktree);
    const binFiles = findBinFiles(worktree, workspaceDirs);

    if (cloneMode === 'hardlink') {
      // Decouple mutable pnpm metadata and bin shims in the template from the populating worktree's inodes.
      for (const rel of new Set([...MUTABLE_NM_FILES, ...binFiles])) {
        unlinkAndCopyFile(templatePathForRel(tmpDir, rel));
      }
    }

    const manifest = {
      version: TEMPLATE_FORMAT_VERSION,
      key,
      createdAt: new Date(now()).toISOString(),
      platform,
      arch,
      nodeMajor: String(nodeVersion).split('.')[0],
      sourcePaths,
      workspaceDirs,
      binFiles,
    };
    // Write manifest.json last so atomic rename guarantees a complete template.
    writeFileSync(join(tmpDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);

    const tryRename = () => {
      try {
        renameSync(tmpDir, finalDir);
        tmpDir = null;
        return true;
      } catch (err) {
        if (!err || (err.code !== 'EEXIST' && err.code !== 'ENOTEMPTY')) throw err;
        return false;
      }
    };

    let published = tryRename();
    if (!published && !existsSync(join(finalDir, MANIFEST_FILE))) {
      evictTemplate(templatesDir, key);
      published = tryRename();
    }
    if (!published) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
      if (!existsSync(join(finalDir, MANIFEST_FILE))) return { ok: false, reason: 'publish-blocked' };
      pruneTemplates(templatesDir, { keep: maxTemplates, protectedKey: key, now: now() });
      return { ok: true, skipped: 'race-won-by-peer' };
    }

    pruneTemplates(templatesDir, { keep: maxTemplates, protectedKey: key, now: now() });
    return { ok: true, mode: cloneMode, workspaces: workspaceDirs.length, binFiles: binFiles.length };
  } catch (err) {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** Keeps at most `keep` most recently used/created templates and reaps abandoned temp/trash folders. */
export function pruneTemplates(
  templatesDir,
  { keep = MAX_TEMPLATES, protectedKey = null, now = Date.now(), staleTempMaxAgeMs = STALE_TEMP_MAX_AGE_MS } = {},
) {
  const templates = [];
  for (const entry of readDirs(templatesDir)) {
    const full = join(templatesDir, entry.name);
    if (entry.name.startsWith('.tmp-') || entry.name.startsWith('.trash-')) {
      try {
        if (now - lstatSync(full).mtimeMs > staleTempMaxAgeMs) rmSync(full, { recursive: true, force: true });
      } catch {}
      continue;
    }
    if (!entry.isDirectory()) continue;
    const manifestFile = join(full, MANIFEST_FILE);
    const hasManifest = existsSync(manifestFile);
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(hasManifest ? manifestFile : full).mtimeMs;
    } catch {}
    templates.push({ name: entry.name, hasManifest, mtimeMs });
  }

  templates.sort((a, b) => {
    if (a.name === protectedKey && b.name !== protectedKey) return -1;
    if (b.name === protectedKey && a.name !== protectedKey) return 1;
    if (a.hasManifest !== b.hasManifest) return a.hasManifest ? -1 : 1;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return compareAscii(b.name, a.name);
  });

  const kept = [];
  const removed = [];
  for (const [i, item] of templates.entries()) {
    if (i < keep) kept.push(item.name);
    else if (evictTemplate(templatesDir, item.name)) removed.push(item.name);
  }
  return { removed, kept };
}

async function main() {
  const worktree = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = join(worktree, 'node_modules', '.t3-setup');
  const running = join(dir, 'setup-running');
  const done = join(dir, 'setup-done');
  const failed = join(dir, 'setup-failed');
  rmSync(done, { force: true });
  rmSync(failed, { force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(running, `${process.pid}\n`);

  let detail = '';
  process.on('uncaughtExceptionMonitor', (e) => {
    detail = e.stack ?? String(e);
  });
  process.on('exit', (code) => {
    mkdirSync(dir, { recursive: true });
    if (code === 0) writeFileSync(done, '');
    else writeFileSync(failed, `Setup exited with code ${code}.\n${detail}\n`);
    rmSync(running, { force: true });
  });

  const activeChildren = new Set();
  let cancelled;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      cancelled = sig;
      if (activeChildren.size > 0) {
        for (const child of activeChildren) child.kill(sig);
      } else {
        process.exit(1);
      }
    });
  }

  const useTemplate = process.env.INTAFACED_NM_TEMPLATE !== '0';
  const commonDir = useTemplate ? gitCommonDir(worktree) : null;
  const templatesDir = commonDir ? join(commonDir, TEMPLATE_DIR_NAME) : null;
  const key = templatesDir ? templateKey(worktree) : null;

  let hydrated = false;
  if (templatesDir && key) {
    const startMs = Date.now();
    const res = await hydrateFromTemplate(worktree, templatesDir, key, {
      activeChildren,
      isCancelled: () => Boolean(cancelled),
    });
    if (cancelled) {
      detail = `Cancelled by ${cancelled}.`;
      process.exit(1);
    }
    if (res.ok) {
      hydrated = true;
      console.log(
        `setup-worktree: hydrated node_modules from template ${key.slice(0, 12)} (${res.mode}, ${res.workspaces} workspaces, ${res.relocatedBins} bins) in ${Date.now() - startMs}ms`,
      );
    } else if (res.reason !== 'miss') {
      console.warn(`setup-worktree: template hydration fell back to pnpm install (${res.reason})`);
    }
  }

  if (!hydrated) {
    const child = spawn('nice', ['-n', '10', 'pnpm', ...pnpmInstallArgs()], {
      cwd: worktree,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: pnpmInstallEnv(),
    });
    activeChildren.add(child);
    let tail = '';
    for (const [from, to] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      from.setEncoding('utf8');
      from.on('data', (s) => {
        to.write(s);
        tail = (tail + s).slice(-8000);
      });
    }
    const status = await new Promise((resolvePromise) => {
      child.on('error', (e) => {
        tail += String(e);
        resolvePromise(1);
      });
      child.on('close', resolvePromise);
    });
    activeChildren.delete(child);
    if (status !== 0 || cancelled) {
      detail = cancelled ? `Cancelled by ${cancelled}.` : tail.trimEnd().split('\n').slice(-30).join('\n');
      process.exit(status || 1);
    }

    if (templatesDir && key) {
      const captureStartMs = Date.now();
      const cap = await populateTemplate(worktree, templatesDir, key, {
        activeChildren,
        isCancelled: () => Boolean(cancelled),
      });
      if (cancelled) {
        detail = `Cancelled by ${cancelled}.`;
        process.exit(1);
      }
      if (cap.ok && !cap.skipped) {
        console.log(
          `setup-worktree: cached node_modules template ${key.slice(0, 12)} (${cap.mode}, ${cap.workspaces} workspaces) in ${Date.now() - captureStartMs}ms`,
        );
      } else if (!cap.ok) {
        console.warn(`setup-worktree: skipped caching template (${cap.reason})`);
      }
    }
  }

  // Because pnpm runs with --ignore-scripts (or hydration skips pnpm), apply git config once if unset.
  ensureHooksPath(worktree);
  ensureUntrackedCache(worktree);

  if (!pinnedRustToolchainInstalled(worktree)) {
    const rustup = spawnSync('rustup', ['toolchain', 'install'], { cwd: worktree, stdio: ['ignore', 'inherit', 'inherit'] });
    if (rustup.error)
      console.warn(
        "rustup is missing, so the Rust toolchain is not installed. Run: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none && rustup toolchain install",
      );
    else if (rustup.status !== 0)
      console.warn(`rustup toolchain install exited ${rustup.status}; pnpm rust:check installs it on first use.`);
  }
}

if (isEntry(import.meta.url)) await main();
