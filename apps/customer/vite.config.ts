import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, defineConfig, loadEnv, minifySync, runnerImport, type Plugin, type PluginOption } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { frontChunks, homeBoot } from './src/app/boot';
import { testBanner } from './deployment/test-banner.mjs';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';
import { copyLanguages } from './scripts/copy-languages.mjs';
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

export function noNodeBuiltins(): Plugin {
  return {
    name: 'intafaced-no-node-builtins',
    apply: 'build',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!isBuiltin(source) || this.environment?.config.consumer === 'server') return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved && !resolved.external && isAbsolute(resolved.id) && existsSync(resolved.id)) return null;
      this.error(
        `"${source}" is a Node built-in, imported by "${importer ?? '(entry)'}"; the browser has none, so the app would fail at load. ` +
          'Keep Node-only code out of what the customer app imports (a separate export path), or use a browser API (crypto.subtle, @noble/hashes).',
      );
    },
  };
}

const DEVELOPER_FILES = fileURLToPath(new URL('./src/features/developers/developers-files.ts', import.meta.url));
const DEVELOPER_FILE = /^\/developers\/([a-z0-9-]+\.(?:md|txt|json))$/;
const DEVELOPER_TYPE: Record<string, string> = { md: 'text/markdown', txt: 'text/plain', json: 'application/json' };

type DeveloperFilesModule = typeof import('./src/features/developers/developers-files');

const RUNNER_NO_STYLE = '\0runner-no-style';
const runnerNoStyles: Plugin = {
  name: 'intafaced-runner-no-styles',
  enforce: 'pre',
  resolveId: (source) => (/\.css(?:\?|$)/u.test(source) ? RUNNER_NO_STYLE : null),
  load: (id) => (id === RUNNER_NO_STYLE ? 'export {};' : null),
};

export function developerDocs(): Plugin {
  return {
    name: 'intafaced-developer-docs',
    async generateBundle() {
      const { module } = await runnerImport<DeveloperFilesModule>(DEVELOPER_FILES, {
        configFile: false,
        plugins: [runnerNoStyles],
        root: fileURLToPath(new URL('.', import.meta.url)),
        logLevel: 'error',
      });
      for (const [name, source] of Object.entries(module.developerFiles())) {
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
function ownPage(name: string, input: string, plugins: () => PluginOption[]): Plugin {
  return {
    name,
    apply: 'build',
    async writeBundle({ dir }) {
      await build({
        configFile: false,
        root: fileURLToPath(new URL('.', import.meta.url)),
        publicDir: false,
        logLevel: 'error',
        esbuild: { jsx: 'automatic' },
        plugins: plugins(),
        build: { target: 'es2022', outDir: dir, emptyOutDir: false, assetsInlineLimit, rolldownOptions: { input } },
      });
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

export function signingPage(env: Record<string, string | undefined>): Plugin {
  return ownPage('intafaced-signing-page', 'sign.html', () => [
    copyLanguages(),
    stripContracts(env),
    noNodeBuiltins(),
    noAccountReader(),
    tailwindcss(),
    testBanner(env),
  ]);
}

export function walkAwayPage(env: Record<string, string | undefined>): Plugin {
  return ownPage('intafaced-walk-away-page', 'walk-away.html', () => [noNodeBuiltins(), testBanner(env)]);
}

const BETA_SCREENS = fileURLToPath(new URL('./src/app/beta-screens.json', import.meta.url));
const BETA_VOLT = fileURLToPath(new URL('./src/app/beta-volt.ts', import.meta.url));
const NAVIGATION = fileURLToPath(new URL('./src/app/navigation.ts', import.meta.url));

export function betaVolt(env: Record<string, string | undefined> = process.env): Plugin {
  const on = env.INTAFACED_BETA_VOLT_ONLY === '1';
  return {
    name: 'intafaced-beta-volt',
    enforce: 'pre',
    config: async () => ({ define: await betaVoltDefine(env) }),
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
export async function betaVoltDefine(env: Record<string, string | undefined> = process.env): Promise<Record<string, string>> {
  if (env.INTAFACED_BETA_VOLT_ONLY !== '1') return {};
  const load = <T>(file: string) =>
    runnerImport<T>(file, {
      configFile: false,
      plugins: [runnerNoStyles],
      root: fileURLToPath(new URL('.', import.meta.url)),
      logLevel: 'error',
    });
  const { module: beta } = await load<typeof import('./src/app/beta-volt')>(BETA_VOLT);
  const { module: navigation } = await load<typeof import('./src/app/navigation')>(NAVIGATION);
  return { __BETA_VOLT_ROOMS__: JSON.stringify(beta.betaRoomList(JSON.parse(readFileSync(BETA_SCREENS, 'utf8')).rooms, navigation.rooms)) };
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
  return {
    esbuild: { jsx: 'automatic' },
    plugins: [
      copyLanguages(),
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
      developerDocs(),
      betaVolt(),
      signingPage(env),
      walkAwayPage(env),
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
      assetsInlineLimit,
      rolldownOptions: {
        // The present front is named here, so that its sheets keep the order it imports them in. As a mere `import()` it
        // would come after rooms that load later and share some of its sheets, and the look would change.
        input: { index: 'index.html', 'old-front': 'src/app/old-front.tsx' },
        treeshake: {
          moduleSideEffects: (id: string) =>
            FEATURE_ENTRY.test(id) || DATA_INDEX.test(id) || UI_DIST.test(id) || EXCHANGE_CONTRACT.test(id) ? false : undefined,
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
