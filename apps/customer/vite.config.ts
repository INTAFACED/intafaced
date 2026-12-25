import { existsSync, readFileSync } from 'node:fs';
import { builtinModules, isBuiltin } from 'node:module';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, defineConfig, loadEnv, minifySync, type Plugin, type PluginOption } from 'vite';
import { appChunks, pageBoot } from './src/app/boot';
import { testBanner } from './deployment/test-banner.mjs';
import { copyLanguages } from './scripts/copy-languages.mjs';
import { copyCoins } from '../../packages/ui/vite-coins.mjs';
import { stripContracts } from './scripts/strip-contracts.mjs';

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

/** A page with browser rules of its own is built apart from the app, so it shares no file with it. */
function buildOwnPage(dir: string | undefined, input: string, plugins: PluginOption[], fastFront: boolean) {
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

function ownPage(name: string, input: string, plugins: () => PluginOption[], fastFront: boolean): Plugin {
  return {
    name,
    apply: 'build',
    async writeBundle({ dir }) {
      await buildOwnPage(dir, input, plugins(), fastFront);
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

export function walkAwayPage(env: Record<string, string | undefined>): Plugin {
  return ownPage(
    'intafaced-walk-away-page',
    'walk-away.html',
    () => [noNodeBuiltins(), testBanner(env)],
    env.LOCAL_STACK_FAST_FRONT === '1',
  );
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ['VITE_', 'INTAFACED_']), ...process.env };
  assertLocalTestBuildAllowed(mode, env);
  const fastFront = env.LOCAL_STACK_FAST_FRONT === '1';
  return {
    plugins: [
      copyLanguages(),
      copyCoins(),
      stripContracts(env),
      noNodeBuiltins(),
      noAccountReader(),
      noDuplicateModules(),
      {
        name: 'public-module-weights',
        apply: 'build',
        generateBundle(_,bundle){
          const nameOf = (id:string) => {
            if (id.includes('/node_modules/')) return 'lib/' + id.split('/node_modules/').at(-1)?.split('/').slice(0,2).join('/');
            if (id.includes('/apps/customer/src/')) return id.split('/apps/customer/src/').at(-1);
            if (id.includes('/packages/')) return 'pkg/' + id.split('/packages/').at(-1)?.split('/')[0];
            return 'other';
          };
          for (const f of Object.values(bundle)) {
            if (f.type !== 'chunk') continue;
            const table = new Map<string,number>();
            for (const [id,mod] of Object.entries(f.modules)){
              const name=nameOf(id)?.split('?')[0] ?? 'other';
              if(!/^[a-zA-Z0-9@._/-]+$/.test(name)) continue;
              table.set(name,(table.get(name)??0) + mod.renderedLength);
            }
            console.log('CHUNK_PROBE '+JSON.stringify([f.fileName,f.code.length,Array.from(table).sort((a,b)=>b[1]-a[1]).slice(0,55)]));
          }
        }
      },

      pageBoot((script) => minifySync('boot.js', script).code),
      testBanner(env),
      hostDispatchReceipt(),
      walkAwayPage(env),
    ],
    worker: { plugins: () => [noNodeBuiltins(), noAccountReader()] },
    server: {
      // the page asks for it one step later than an entry, so the server has it ready
      warmup: { clientFiles: ['./src/next/boot.tsx'] },
      proxy: {
        '/api': { target: process.env.CUSTOMER_EDGE_URL ?? 'http://127.0.0.1:4000', changeOrigin: false },
        '/ws': { target: process.env.CUSTOMER_WS_URL ?? 'ws://127.0.0.1:4014', ws: true, rewrite: (path) => path.replace(/^\/ws/, '') },
      },
    },
    build: {
      target: 'es2022',
      reportCompressedSize: false,
      ...(fastFront ? { minify: false, cssMinify: false } : {}),
      assetsInlineLimit,
      rolldownOptions: {
        input: 'index.html',
        output: {
          codeSplitting: {
            groups: appChunks(),
          },
        },
      },
    },
  };
});
