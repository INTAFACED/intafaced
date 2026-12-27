/** The front's own data as one file, for a test that opens the front more than once: each time as a page of its own, as each tab has it. */
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

const LIVE = dirname(dirname(fileURLToPath(import.meta.url)));
/** Of esbuild, only what is used here. */
interface Resolving {
  readonly path: string;
  readonly importer: string;
  readonly resolveDir: string;
  readonly kind: string;
  readonly pluginData?: unknown;
}
interface Building {
  onResolve(which: { filter: RegExp }, how: (one: Resolving) => Promise<{ path: string; external?: boolean } | null>): void;
  resolve(path: string, how: Omit<Resolving, 'path'>): Promise<{ path: string }>;
}
interface Built {
  readonly outputFiles: readonly { readonly text: string }[];
}
/** Packages the front asks for only when somebody signs or reads a wallet. They are half of all files, so they are loaded when that happens. */
const LATER = ['viem', 'viem/*', '@intafaced/venue-hyperliquid/*', '@noble/post-quantum/*'];
type Load = () => Promise<unknown>;

/** These modules stay outside of the one file, whatever name each importer has for them. */
const outside = (paths: readonly string[], found: Set<string>) => ({
  name: 'outside',
  setup(build: Building) {
    const filter = new RegExp(`/(${paths.map((path) => basename(path, '.ts')).join('|')})$`);
    const asked = Symbol('asked');
    build.onResolve({ filter }, async ({ path, importer, resolveDir, kind, pluginData }) => {
      if (pluginData === asked) return null;
      const file = (await build.resolve(path, { importer, resolveDir, kind, pluginData: asked })).path;
      if (!paths.includes(file)) return null;
      found.add(file);
      return { path: file, external: true };
    });
  },
});

/**
 * Hundreds of files, translated and put together once from the sources as they are now, by the esbuild that `tsx` translates with. `standIns`:
 * files of ours, named from `live/`, that each page gets from the test.
 */
export async function frontPages(standIns: Readonly<Record<string, Load>>): Promise<() => Promise<typeof import('../index')>> {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild = createRequire(tsx)('esbuild') as { build(options: Record<string, unknown>): Promise<Built> };
  const loads = new Map(Object.entries(standIns).map(([path, load]) => [resolve(LIVE, path), load]));
  const found = new Set<string>();
  const { outputFiles } = await esbuild.build({
    entryPoints: [resolve(LIVE, 'index.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: `node${process.versions.node}`,
    conditions: ['import'],
    mainFields: ['module', 'main'],
    external: LATER,
    supported: { 'dynamic-import': false },
    define: { 'import.meta.env': JSON.stringify(import.meta.env) },
    logLevel: 'error',
    plugins: [outside([...loads.keys()], found)],
  });
  // one that nothing asks for any more would leave the real one in, and the test would talk to it
  for (const path of loads.keys()) if (!found.has(path)) throw new Error(`the front no longer imports ${path}`);
  const run = compileFunction(outputFiles[0]!.text, ['require', 'module', 'exports'], { filename: resolve(LIVE, 'index.ts') });
  const node = createRequire(import.meta.url);
  return async () => {
    const own = new Map(await Promise.all([...loads].map(async ([path, load]) => [path, await load()] as const)));
    const module = { exports: {} as typeof import('../index') };
    run((path: string) => own.get(path) ?? node(path), module, module.exports);
    return module.exports;
  };
}
