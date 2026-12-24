import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules, isBuiltin } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  build,
  createRunnableDevEnvironment,
  defineConfig,
  loadEnv,
  minifySync,
  parseSync,
  resolveConfig,
  type Plugin,
  type PluginOption,
} from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { frontChunks, homeBoot } from './src/app/boot';
import { testBanner } from './deployment/test-banner.mjs';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';
import { copyLanguages, type CopySplitsCache } from './scripts/copy-languages.mjs';
import { copyCoins } from '../../packages/ui/vite-coins.mjs';
import { copyArt } from '../../packages/ui/vite-art.mjs';
import { stripContracts, stripRoomNotes } from './scripts/strip-contracts.mjs';

export function assertLocalTestBuildAllowed(mode: string, env: Record<string, string | undefined>): void {
  if (mode !== 'production') return;
  if (!env.VITE_LOCAL_TEST) return;
  if (env.INTAFACED_LOCAL_STACK_BUILD === '1') return;
  throw new Error(
    'VITE_LOCAL_TEST is set in a production build. It switches on dev-only screens. ' +
      'Unset it, or set INTAFACED_LOCAL_STACK_BUILD=1 if this is the local test stack build.',
  );
}

const FONT_FILE = /\.(woff2?|ttf|otf)$/i;

/** External: The Docker image's nginx CSP sets `font-src 'self'`, which blocks data: font URIs. */
export function assetsInlineLimit(filePath: string): boolean | undefined {
  return FONT_FILE.test(filePath) ? false : undefined;
}

function isLocalTestReceipt(source: string): boolean {
  try {
    return (JSON.parse(source) as { test?: unknown } | null)?.test === true;
  } catch {
    return false;
  }
}

export function hostDispatchReceipt(file = new URL('./deployment/host-dispatch.json', import.meta.url)): Plugin {
  return {
    name: 'intafaced-host-dispatch-receipt',
    apply: 'build',
    generateBundle() {
      if (!existsSync(file)) return;
      const source = readFileSync(file, 'utf8');
      if (isLocalTestReceipt(source)) this.error('deployment/host-dispatch.json is a LOCAL TEST receipt; a build never publishes one');
      this.emitFile({ type: 'asset', fileName: 'host-dispatch.json', source });
    },
  };
}

const NODE_BUILTIN_FILTER = new RegExp(
  `^(?:node:|(?:${builtinModules
    .filter((m) => !m.startsWith('node:') && !m.includes('/'))
    .map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})(?:/|$))`,
);

export function noNodeBuiltins(): Plugin {
  return {
    name: 'intafaced-no-node-builtins',
    apply: 'build',
    enforce: 'pre',
    resolveId: {
      filter: { id: NODE_BUILTIN_FILTER },
      async handler(source, importer, options) {
        if (!isBuiltin(source) || this.environment?.config.consumer === 'server') return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resolved && !resolved.external && isAbsolute(resolved.id) && existsSync(resolved.id)) return null;
        this.error(
          `"${source}" is a Node built-in, imported by "${importer ?? '(entry)'}"; the browser has none, so the app would fail at load. ` +
            'Keep Node-only code out of what the customer app imports (a separate export path), or use a browser API (crypto.subtle, @noble/hashes).',
        );
      },
    },
  };
}

const CUSTOMER_ROOT = fileURLToPath(new URL('.', import.meta.url));
const CUSTOMER_SRC = fileURLToPath(new URL('./src/', import.meta.url)).replace(/\\/g, '/');
const DEVELOPER_FILES = fileURLToPath(new URL('./src/features/developers/developers-files.ts', import.meta.url));
const DEVELOPER_FILE = /^\/developers\/([a-z0-9-]+\.(?:md|txt|json))$/;
const DEVELOPER_TYPE: Record<string, string> = { md: 'text/markdown', txt: 'text/plain', json: 'application/json' };

type DeveloperFilesModule = typeof import('./src/features/developers/developers-files');

function resolveTsFile(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const barrelExportCache = new Map<string, Map<string, { target: string; imported: string }>>();

function barrelExports(barrelFile: string): Map<string, { target: string; imported: string }> {
  const cached = barrelExportCache.get(barrelFile);
  if (cached) return cached;
  const code = readFileSync(barrelFile, 'utf8');
  const { program, errors } = parseSync(barrelFile, code);
  const map = new Map<string, { target: string; imported: string }>();
  if (!errors.length) {
    const dir = dirname(barrelFile);
    for (const stmt of program.body) {
      if (stmt.type !== 'ExportNamedDeclaration' || !stmt.source || stmt.exportKind === 'type') continue;
      const target = resolveTsFile(resolve(dir, stmt.source.value));
      if (!target) continue;
      for (const spec of stmt.specifiers) {
        if (spec.exportKind === 'type') continue;
        const exported = spec.exported.type === 'Identifier' ? spec.exported.name : spec.exported.value;
        const local = spec.local.type === 'Identifier' ? spec.local.name : spec.local.value;
        map.set(exported, { target, imported: local });
      }
    }
  }
  barrelExportCache.set(barrelFile, map);
  return map;
}

const RUNNER_NO_STYLE = '\0runner-no-style';
/**
 * Used only by Vite's unbundled server module runner during build-time metadata loading (`developerDocs`, `betaVoltDefine`).
 * Stubs CSS and follows pure named re-exports through `FEATURE_ENTRY` / `DATA_INDEX` barrels so loading a copy table from
 * `../trade` does not evaluate the entire trade UI tree.
 */
const runnerNoStyles: Plugin = {
  name: 'intafaced-runner-no-styles',
  enforce: 'pre',
  resolveId: (source) => (/\.css(?:\?|$)/u.test(source) ? RUNNER_NO_STYLE : null),
  load: (id) => (id === RUNNER_NO_STYLE ? 'export {};' : null),
  transform(code, id) {
    const cleanId = id.split('?')[0]!.replace(/\\/g, '/');
    if (!/\.tsx?$/.test(cleanId) || !cleanId.startsWith(CUSTOMER_SRC) || FEATURE_ENTRY.test(cleanId) || DATA_INDEX.test(cleanId)) {
      return null;
    }
    if (!code.includes('import')) return null;
    const { program, errors } = parseSync(cleanId, code);
    if (errors.length) return null;
    const dir = dirname(cleanId);
    const edits: [start: number, end: number, text: string][] = [];
    for (const stmt of program.body) {
      if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type' || !stmt.specifiers.length) continue;
      const source = stmt.source.value;
      if (!source.startsWith('.')) continue;
      const targetFile = resolveTsFile(resolve(dir, source));
      if (!targetFile) continue;
      const normalizedTarget = targetFile.replace(/\\/g, '/');
      if (!FEATURE_ENTRY.test(normalizedTarget) && !DATA_INDEX.test(normalizedTarget)) continue;
      if (stmt.specifiers.some((s) => s.type !== 'ImportSpecifier')) continue;
      const valueSpecs = stmt.specifiers.filter((s) => s.type === 'ImportSpecifier' && s.importKind !== 'type');
      if (!valueSpecs.length) {
        edits.push([stmt.start, stmt.end, '']);
        continue;
      }
      const exportsMap = barrelExports(targetFile);
      const grouped = new Map<string, string[]>();
      let ok = true;
      for (const spec of valueSpecs) {
        if (spec.type !== 'ImportSpecifier') continue;
        const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value;
        const local = spec.local.name;
        const entry = exportsMap.get(imported);
        if (!entry) {
          ok = false;
          break;
        }
        const list = grouped.get(entry.target) ?? [];
        list.push(entry.imported === local ? local : `${entry.imported} as ${local}`);
        grouped.set(entry.target, list);
      }
      if (!ok) continue;
      const replacement = [...grouped.entries()]
        .map(([t, names]) => `import { ${names.join(', ')} } from ${JSON.stringify(t)};`)
        .join('\n');
      edits.push([stmt.start, stmt.end, replacement]);
    }
    if (!edits.length) return null;
    let out = code;
    for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
    return { code: out, map: null };
  },
};

const VITE_CONFIG_FILE = fileURLToPath(import.meta.url);
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WORKSPACE_PACKAGES_DIR = join(REPO_ROOT, 'packages');
const PNPM_LOCK_FILE = join(REPO_ROOT, 'pnpm-lock.yaml');
const BUILD_SCRIPT_DEPS = [
  VITE_CONFIG_FILE,
  PNPM_LOCK_FILE,
  join(CUSTOMER_ROOT, 'scripts', 'copy-languages.mjs'),
  join(CUSTOMER_ROOT, 'scripts', 'strip-contracts.mjs'),
  join(CUSTOMER_ROOT, 'deployment', 'test-banner.mjs'),
];
const RUNNER_CACHE_FILE = join(CUSTOMER_ROOT, 'node_modules', '.cache', 'intafaced-vite-runner-v1.json');
const OWN_PAGES_CACHE_DIR = join(CUSTOMER_ROOT, 'node_modules', '.cache', 'intafaced-own-pages-v1');
const UI_THEME_DIR = fileURLToPath(new URL('../../packages/ui/theme', import.meta.url));
const RACY_STAT_MS = 50;

function walkJsFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkJsFiles(full, out);
    else if (entry.isFile() && /\.(?:m?js|cjs|json)$/.test(entry.name)) out.push(full);
  }
}

let cachedWorkspaceDistFiles: string[] | null = null;
function listWorkspaceDistFiles(): string[] {
  if (cachedWorkspaceDistFiles) return cachedWorkspaceDistFiles;
  const out: string[] = [];
  if (existsSync(WORKSPACE_PACKAGES_DIR)) {
    for (const pkg of readdirSync(WORKSPACE_PACKAGES_DIR, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      const pkgDir = join(WORKSPACE_PACKAGES_DIR, pkg.name);
      const pkgJson = join(pkgDir, 'package.json');
      if (existsSync(pkgJson)) out.push(pkgJson);
      walkJsFiles(join(pkgDir, 'dist'), out);
    }
  }
  cachedWorkspaceDistFiles = out;
  return out;
}

function fileStatSig(file: string): string | null {
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

function allStatsMatch(recorded: Record<string, string>): boolean {
  const entries = Object.entries(recorded);
  if (entries.length === 0) return false;
  for (const [file, sig] of entries) {
    if (fileStatSig(file) !== sig) return false;
  }
  return true;
}

function collectStatSigs(files: Iterable<string>): Record<string, string> | null {
  const now = Date.now();
  const out: Record<string, string> = {};
  for (const raw of files) {
    const file = raw.split('?')[0]!;
    if (!isAbsolute(file) || file.startsWith('\0')) continue;
    try {
      const st = statSync(file);
      if (!st.isFile() || now - st.mtimeMs < RACY_STAT_MS) return null;
      out[file] = `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function atomicWriteJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, JSON.stringify(value));
    renameSync(tmp, file);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {}
  }
}

type RunnerCacheEntry = { deps: Record<string, string>; value: unknown };

function readRunnerCache(key: string): unknown | undefined {
  try {
    const parsed = JSON.parse(readFileSync(RUNNER_CACHE_FILE, 'utf8')) as Record<string, RunnerCacheEntry>;
    const entry = parsed?.[key];
    if (entry && entry.deps && allStatsMatch(entry.deps)) return entry.value;
  } catch {}
  return undefined;
}

function writeRunnerCache(key: string, deps: Record<string, string> | null, value: unknown): void {
  if (!deps || Object.keys(deps).length === 0) return;
  let current: Record<string, RunnerCacheEntry> = {};
  try {
    const parsed = JSON.parse(readFileSync(RUNNER_CACHE_FILE, 'utf8')) as Record<string, RunnerCacheEntry>;
    if (parsed && typeof parsed === 'object') current = parsed;
  } catch {}
  current[key] = { deps, value };
  atomicWriteJson(RUNNER_CACHE_FILE, current);
}

async function withRunner<R>(run: (load: <M>(id: string) => Promise<M>) => Promise<R>): Promise<{ value: R; files: string[] }> {
  const config = await resolveConfig(
    {
      configFile: false,
      envDir: false,
      cacheDir: process.cwd(),
      plugins: [runnerNoStyles],
      root: CUSTOMER_ROOT,
      logLevel: 'error',
      environments: {
        inline: {
          consumer: 'server',
          dev: { moduleRunnerTransform: true },
          resolve: { external: true, mainFields: [], conditions: ['node', 'module-sync'] },
        },
      },
    },
    'serve',
  );
  const environment = createRunnableDevEnvironment('inline', config, {
    runnerOptions: { hmr: { logger: false } },
    hot: false,
  });
  await environment.init();
  try {
    const value = await run(<M>(id: string) => environment.runner.import<M>(id));
    const files: string[] = [...BUILD_SCRIPT_DEPS, ...listWorkspaceDistFiles()];
    for (const mod of environment.moduleGraph.idToModuleMap.values()) {
      if (mod.file && isAbsolute(mod.file)) files.push(mod.file);
    }
    return { value, files };
  } finally {
    await environment.close();
  }
}

type SharedRunnerDocs = { files?: Record<string, string> };

async function loadDeveloperFilesCached(): Promise<Record<string, string>> {
  const cached = readRunnerCache('developerDocs') as Record<string, string> | undefined;
  if (cached) return cached;
  const { value, files } = await withRunner((imp) => imp<DeveloperFilesModule>(DEVELOPER_FILES).then((m) => m.developerFiles()));
  writeRunnerCache('developerDocs', collectStatSigs(files), value);
  return value;
}

export function developerDocs(shared?: SharedRunnerDocs): Plugin {
  let isBuild = false;
  let pending: Promise<Record<string, string>> | undefined;
  return {
    name: 'intafaced-developer-docs',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    buildStart() {
      if (!isBuild || shared?.files) return;
      pending = loadDeveloperFilesCached();
      // Keep Node from flagging an unhandled rejection if the main build fails before generateBundle awaits `pending`.
      pending.catch(() => {});
    },
    async generateBundle() {
      const files = shared?.files ?? (await (pending ?? loadDeveloperFilesCached()));
      pending = undefined;
      for (const [name, source] of Object.entries(files)) {
        this.emitFile({ type: 'asset', fileName: `developers/${name}`, source });
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const name = DEVELOPER_FILE.exec((req.url ?? '').split('?')[0]!)?.[1];
        if (!name) return next();
        try {
          const { developerFiles } = (await server.ssrLoadModule(DEVELOPER_FILES)) as DeveloperFilesModule;
          const body = developerFiles()[name];
          if (body === undefined) return next();
          res.setHeader('content-type', `${DEVELOPER_TYPE[name.split('.').pop()!]}; charset=utf-8`);
          res.end(body);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

/** A page with browser rules of its own is built apart from the app, so it shares no file with it. */
function buildOwnPage(dir: string | undefined, input: string, plugins: PluginOption[], fastFront = false) {
  return build({
    configFile: false,
    root: CUSTOMER_ROOT,
    publicDir: false,
    logLevel: 'error',
    plugins,
    build: {
      target: 'es2022',
      reportCompressedSize: false,
      ...(fastFront ? { minify: false, cssMinify: false } : {}),
      outDir: dir,
      emptyOutDir: false,
      assetsInlineLimit,
      rolldownOptions: { input },
    },
  });
}

function ownPage(name: string, input: string, plugins: () => PluginOption[]): Plugin {
  return {
    name,
    apply: 'build',
    async writeBundle({ dir }) {
      await buildOwnPage(dir, input, plugins());
    },
  };
}

/**
 * The reader of public accounts holds a line to the real exchange, so it stays with the page without an account. The scan in
 * `tooling/ci/boundary-scan.mjs` looks for the words that would load it elsewhere. This asks the build itself which files it took.
 */
export function readerIn(moduleIds: readonly string[]): string | undefined {
  return moduleIds.find((id) => /\/packages\/account-reader\/|\/src\/next\/public\//.test(id));
}
function noAccountReader(): Plugin {
  return {
    name: 'intafaced-no-account-reader',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        const found = file.type === 'chunk' ? readerIn(file.moduleIds) : undefined;
        if (found !== undefined) this.error(`${file.fileName} holds ${found}. Only walk-away.html may load the reader of public accounts.`);
      }
    },
  };
}

/** Ensures chunk grouping never emits the same real module into two bundles (which would duplicate module state). */
function noDuplicateModules(): Plugin {
  return {
    name: 'intafaced-no-duplicate-modules',
    apply: 'build',
    generateBundle(_, bundle) {
      const seen = new Map<string, string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        for (const id of file.moduleIds) {
          if (id.startsWith('\0')) continue;
          const prior = seen.get(id);
          if (prior !== undefined) {
            this.error(`Module "${id}" was emitted into both ${prior} and ${file.fileName}; shared modules must never be duplicated.`);
          }
          seen.set(id, file.fileName);
        }
      }
    },
  };
}

function signingPagePlugins(env: Record<string, string | undefined>, copyCache?: CopySplitsCache): PluginOption[] {
  return [copyLanguages({ cache: copyCache }), stripContracts(env), noNodeBuiltins(), noAccountReader(), tailwindcss(), testBanner(env)];
}

function walkAwayPagePlugins(env: Record<string, string | undefined>): PluginOption[] {
  return [noNodeBuiltins(), testBanner(env)];
}

export function signingPage(env: Record<string, string | undefined>, copyCache?: CopySplitsCache): Plugin {
  return ownPage('intafaced-signing-page', 'sign.html', () => signingPagePlugins(env, copyCache));
}

export function walkAwayPage(env: Record<string, string | undefined>): Plugin {
  return ownPage('intafaced-walk-away-page', 'walk-away.html', () => walkAwayPagePlugins(env));
}

function ownPageEnvKey(env: Record<string, string | undefined>): string {
  const relevant: Record<string, string> = {};
  for (const key of Object.keys(env).sort()) {
    if (key.startsWith('VITE_') || key.startsWith('INTAFACED_') || key.startsWith('LOCAL_STACK_')) {
      relevant[key] = env[key] ?? '';
    }
  }
  return JSON.stringify(relevant);
}

function listFilesFlat(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(dir, e.name));
  } catch {
    return [];
  }
}

function ownPageCacheHit(tag: string, envKey: string): string | null {
  const manifestPath = join(OWN_PAGES_CACHE_DIR, tag, 'manifest.json');
  const outDir = join(OWN_PAGES_CACHE_DIR, tag, 'out');
  if (!existsSync(manifestPath) || !existsSync(outDir)) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { envKey?: string; deps?: Record<string, string> };
    if (manifest?.envKey !== envKey || !manifest.deps) return null;
    if (!allStatsMatch(manifest.deps)) return null;
    return outDir;
  } catch {
    return null;
  }
}

function collectRollupModuleIds(result: unknown): string[] {
  const ids: string[] = [];
  const list = Array.isArray(result) ? result : [result];
  for (const item of list) {
    const outputs = (item as { output?: unknown[] } | null)?.output;
    if (!Array.isArray(outputs)) continue;
    for (const chunk of outputs) {
      const mIds = (chunk as { moduleIds?: string[] } | null)?.moduleIds;
      if (Array.isArray(mIds)) ids.push(...mIds);
    }
  }
  return ids;
}

function saveOwnPageCache(tag: string, envKey: string, builtDir: string, depFiles: string[]): void {
  const deps = collectStatSigs(depFiles);
  if (!deps) return;
  const base = join(OWN_PAGES_CACHE_DIR, tag);
  const tmpOut = join(base, `out.${process.pid}.${Date.now()}`);
  const finalOut = join(base, 'out');
  try {
    mkdirSync(base, { recursive: true });
    cpSync(builtDir, tmpOut, { recursive: true });
    rmSync(finalOut, { recursive: true, force: true });
    renameSync(tmpOut, finalOut);
    atomicWriteJson(join(base, 'manifest.json'), { envKey, deps });
  } catch {
    try {
      rmSync(tmpOut, { recursive: true, force: true });
    } catch {}
  }
}

function ownPages(env: Record<string, string | undefined>, copyCache: CopySplitsCache): Plugin {
  const envKey = ownPageEnvKey(env);
  const fastFront = env.LOCAL_STACK_FAST_FRONT === '1';
  let isBuild = false;
  let baseOutDir = '';
  let signDir = '';
  let walkDir = '';
  let signCachedDir: string | null = null;
  let walkCachedDir: string | null = null;
  let pending: Promise<void> | undefined;
  const cleanup = () => {
    if (signDir) rmSync(signDir, { recursive: true, force: true });
    if (walkDir) rmSync(walkDir, { recursive: true, force: true });
    signDir = '';
    walkDir = '';
  };
  return {
    name: 'intafaced-own-pages',
    apply: 'build',
    configResolved(config) {
      isBuild = config.command === 'build';
      baseOutDir = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      if (!isBuild || !baseOutDir) return;
      signCachedDir = ownPageCacheHit('sign', envKey);
      walkCachedDir = ownPageCacheHit('walk-away', envKey);
      const tasks: Promise<void>[] = [];
      const suffix = `${process.pid}-${Date.now()}`;
      if (!signCachedDir) {
        signDir = `${baseOutDir}.own-sign-${suffix}`;
        mkdirSync(signDir, { recursive: true });
        tasks.push(
          buildOwnPage(signDir, 'sign.html', signingPagePlugins(env, copyCache), fastFront).then((res) => {
            const deps = [
              ...BUILD_SCRIPT_DEPS,
              join(CUSTOMER_ROOT, 'sign.html'),
              join(CUSTOMER_ROOT, 'src', 'shared', 'styles.css'),
              join(CUSTOMER_ROOT, 'src', 'app', 'redesign.css'),
              ...listFilesFlat(UI_THEME_DIR),
              ...collectRollupModuleIds(res),
            ];
            saveOwnPageCache('sign', envKey, signDir, deps);
          }),
        );
      }
      if (!walkCachedDir) {
        walkDir = `${baseOutDir}.own-walk-${suffix}`;
        mkdirSync(walkDir, { recursive: true });
        tasks.push(
          buildOwnPage(walkDir, 'walk-away.html', walkAwayPagePlugins(env), fastFront).then((res) => {
            const deps = [
              ...BUILD_SCRIPT_DEPS,
              join(CUSTOMER_ROOT, 'walk-away.html'),
              join(CUSTOMER_ROOT, 'src', 'next', 'public', 'ground.css'),
              join(CUSTOMER_ROOT, 'src', 'next', 'base', 'fonts.css'),
              ...collectRollupModuleIds(res),
            ];
            saveOwnPageCache('walk-away', envKey, walkDir, deps);
          }),
        );
      }
      pending = tasks.length ? Promise.all(tasks).then(() => undefined) : Promise.resolve();
      pending.catch(() => {});
    },
    async writeBundle({ dir }) {
      try {
        if (pending) {
          await pending;
          pending = undefined;
          if (dir) {
            cpSync(signCachedDir ?? signDir, dir, { recursive: true });
            cpSync(walkCachedDir ?? walkDir, dir, { recursive: true });
          }
        } else {
          await Promise.all([
            buildOwnPage(dir, 'sign.html', signingPagePlugins(env, copyCache), fastFront),
            buildOwnPage(dir, 'walk-away.html', walkAwayPagePlugins(env), fastFront),
          ]);
        }
      } finally {
        cleanup();
      }
    },
    closeBundle() {
      cleanup();
    },
  };
}

const BETA_SCREENS = fileURLToPath(new URL('./src/app/beta-screens.json', import.meta.url));
const BETA_VOLT = fileURLToPath(new URL('./src/app/beta-volt.ts', import.meta.url));
const NAVIGATION = fileURLToPath(new URL('./src/app/navigation.ts', import.meta.url));

export function betaVolt(env: Record<string, string | undefined> = process.env, shared?: SharedRunnerDocs): Plugin {
  const on = env.INTAFACED_BETA_VOLT_ONLY === '1';
  return {
    name: 'intafaced-beta-volt',
    enforce: 'pre',
    config: async (_cfg, cfgEnv) => ({
      define: await betaVoltDefine(env, cfgEnv?.command === 'build' ? shared : undefined),
    }),
    resolveId: (source, importer) => (on && JSX_RUNTIMES.includes(source) && !importer?.startsWith(BETA_JSX) ? BETA_JSX + source : null),
    load: (id) => (id.startsWith(BETA_JSX) ? betaJsxSource(id.slice(BETA_JSX.length)) : null),
  };
}
const JSX_RUNTIMES = ['react/jsx-runtime', 'react/jsx-dev-runtime'];
const BETA_JSX = '\0intafaced-beta:';
const BETA_LINKS = fileURLToPath(new URL('./src/app/beta-links.ts', import.meta.url));
export function betaJsxSource(runtime: string): string {
  const names = runtime === 'react/jsx-dev-runtime' ? ['jsxDEV'] : ['jsx', 'jsxs'];
  return [
    `import * as real from ${JSON.stringify(runtime)};`,
    `import { betaRuntime } from ${JSON.stringify(BETA_LINKS)};`,
    `const runtime = betaRuntime({ ${names.map((name) => `${name}: real.${name}`).join(', ')}, Fragment: real.Fragment });`,
    ...names.map((name) => `export const ${name} = runtime.${name};`),
    'export const Fragment = runtime.Fragment;',
  ].join('\n');
}
export async function betaVoltDefine(
  env: Record<string, string | undefined> = process.env,
  shared?: SharedRunnerDocs,
): Promise<Record<string, string>> {
  if (env.INTAFACED_BETA_VOLT_ONLY !== '1') return {};
  const cachedBeta = readRunnerCache('betaVoltDefine') as Record<string, string> | undefined;
  const cachedDocs = shared ? (readRunnerCache('developerDocs') as Record<string, string> | undefined) : undefined;
  if (cachedBeta && (!shared || cachedDocs)) {
    if (shared && cachedDocs) shared.files = cachedDocs;
    return cachedBeta;
  }
  const {
    value: [beta, navigation, devDocs],
    files,
  } = await withRunner(async (imp) =>
    Promise.all([
      imp<typeof import('./src/app/beta-volt')>(BETA_VOLT),
      imp<typeof import('./src/app/navigation')>(NAVIGATION),
      shared && !cachedDocs ? imp<DeveloperFilesModule>(DEVELOPER_FILES) : Promise.resolve(undefined),
    ]),
  );
  const define = {
    __BETA_VOLT_ROOMS__: JSON.stringify(beta.betaRoomList(JSON.parse(readFileSync(BETA_SCREENS, 'utf8')).rooms, navigation.rooms)),
  };
  const sigs = collectStatSigs([...files, BETA_SCREENS]);
  writeRunnerCache('betaVoltDefine', sigs, define);
  if (shared) {
    if (cachedDocs) {
      shared.files = cachedDocs;
    } else if (devDocs) {
      const docs = devDocs.developerFiles();
      shared.files = docs;
      writeRunnerCache('developerDocs', sigs, docs);
    }
  }
  return define;
}

export const FEATURE_ENTRY = /\/src\/features\/[^/]+\/index\.ts$/;
const DATA_INDEX = /\/src\/data\/index\.ts$/;
const UI_DIST = /\/packages\/ui\/dist\/.+\.js$/;
const EXCHANGE_CONTRACT = /\/packages\/exchange-contract\/dist\/.+\.js$/;

const SETTLE_IMPORTS = fileURLToPath(new URL('./scripts/settle-imports-setup.mjs', import.meta.url));
const NO_OUTSIDE_SOCKETS = fileURLToPath(new URL('./scripts/no-outside-sockets-setup.mjs', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ['VITE_', 'INTAFACED_']), ...process.env };
  assertLocalTestBuildAllowed(mode, env);
  const copyCache: CopySplitsCache = new Map();
  const sharedDocs: SharedRunnerDocs = {};
  const fastFront = env.LOCAL_STACK_FAST_FRONT === '1';
  const betaVoltOnly = env.INTAFACED_BETA_VOLT_ONLY === '1';
  return {
    plugins: [
      copyLanguages({ cache: copyCache }),
      copyCoins(),
      copyArt(),
      stripContracts(env),
      stripRoomNotes(env),
      noNodeBuiltins(),
      noAccountReader(),
      noDuplicateModules(),
      tailwindcss(),
      homeBoot((script) => minifySync('boot.js', script).code),
      testBanner(env),
      hostDispatchReceipt(),
      developerDocs(sharedDocs),
      ...(betaVoltOnly ? [betaVolt(env, sharedDocs)] : []),
      ownPages(env, copyCache),
    ],
    worker: { plugins: () => [noNodeBuiltins(), noAccountReader()] },
    server: {
      // the page asks for it one step later than an entry, so the server has it ready
      warmup: { clientFiles: ['./src/app/old-front.tsx'] },
      proxy: {
        '/api': { target: process.env.CUSTOMER_EDGE_URL ?? 'http://127.0.0.1:4000', changeOrigin: false },
        '/ws': { target: process.env.CUSTOMER_WS_URL ?? 'ws://127.0.0.1:4014', ws: true, rewrite: (path) => path.replace(/^\/ws/, '') },
      },
    },
    build: {
      target: 'es2022',
      reportCompressedSize: false,
      ...(fastFront ? { minify: false, cssMinify: false, modulePreload: false } : {}),
      assetsInlineLimit,
      rolldownOptions: {
        // The present front is named here, so that its sheets keep the order it imports them in. As a mere `import()` it
        // would come after rooms that load later and share some of its sheets, and the look would change.
        input: { index: 'index.html', 'old-front': 'src/app/old-front.tsx' },
        treeshake: {
          moduleSideEffects: [
            { test: FEATURE_ENTRY, sideEffects: false },
            { test: DATA_INDEX, sideEffects: false },
            { test: UI_DIST, sideEffects: false },
            { test: EXCHANGE_CONTRACT, sideEffects: false },
          ],
        },
        output: {
          codeSplitting: {
            groups: frontChunks(),
          },
        },
      },
    },
    test: {
      ...TEST_BUDGET,
      setupFiles: [SETTLE_IMPORTS, NO_OUTSIDE_SOCKETS],
      pool: workerPool(),
    },
  };
});
