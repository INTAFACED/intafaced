/** The front's own data as one file, for a test that opens the front more than once: each time as a page of its own, as each tab has it. */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction, constants } from 'node:vm';

const LIVE = dirname(dirname(fileURLToPath(import.meta.url)));
const FRONT = resolve(LIVE, 'index.ts');
/** Of esbuild, only what is used here. */
interface Built {
  readonly outputFiles: readonly { readonly text: string }[];
  readonly metafile: { readonly outputs: Readonly<Record<string, { readonly imports: readonly { path: string; external?: boolean }[] }>> };
}
type Load = () => Promise<unknown>;
type Loaded = Readonly<Record<string, unknown>>;
/** The largest packages of the front. They load while its own files are put together, and one that is missing here only loads later. */
const LARGE = ['zod', 'viem', 'viem/accounts', '@intafaced/contracts/trade-venue-door'];
/** As Node loads a package from where the front stands, past the test runner. */
const load = compileFunction('return import(path)', ['path'], {
  filename: FRONT,
  importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
}) as (path: string) => Promise<Loaded>;

/**
 * Our own files, translated and put together once from the sources as they are now, by the esbuild that `tsx` translates with. Packages hold
 * nothing of a page, so the pages share them, as every module that vitest leaves to Node. `standIns`: files of ours, named from `live/`, that
 * each page gets from the test.
 */
export async function frontPages(standIns: Readonly<Record<string, Load>>): Promise<() => Promise<typeof import('../index')>> {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild = createRequire(tsx)('esbuild') as { build(options: Record<string, unknown>): Promise<Built> };
  const loads = new Map(Object.entries(standIns).map(([path, get]) => [resolve(LIVE, path), get]));
  const [{ outputFiles, metafile }] = await Promise.all([
    esbuild.build({
      entryPoints: [FRONT],
      bundle: true,
      write: false,
      metafile: true,
      absWorkingDir: LIVE,
      outdir: LIVE,
      platform: 'node',
      format: 'cjs',
      target: `node${process.versions.node}`,
      packages: 'external',
      // a file taken as text (`?raw`) is Vite's own way, and only a page that opens its room asks for it
      external: [...loads.keys(), '*?raw'],
      supported: { 'dynamic-import': false },
      define: { 'import.meta.env': JSON.stringify(import.meta.env) },
      logLevel: 'error',
    }),
    ...LARGE.map(load),
  ]);
  const asked = new Set(
    Object.values(metafile.outputs).flatMap(({ imports }) => imports.filter(({ external }) => external).map(({ path }) => path)),
  );
  // one that nothing asks for any more would leave the real one in, and the test would talk to it
  const ours = new Set([...asked].filter((path) => path.startsWith('.')).map((path) => resolve(LIVE, path)));
  for (const path of loads.keys()) if (!ours.has(path)) throw new Error(`the front no longer imports ${path}`);
  const packages = new Map(
    await Promise.all(
      [...asked]
        .filter((path) => !path.startsWith('.'))
        .map(async (path) => {
          const all = await load(path);
          return [path, all['module.exports'] ?? all] as const;
        }),
    ),
  );
  const run = compileFunction(outputFiles[0]!.text, ['require', 'module', 'exports'], { filename: FRONT });
  return async () => {
    const own = new Map(await Promise.all([...loads].map(async ([path, get]) => [path, await get()] as const)));
    const module = { exports: {} as typeof import('../index') };
    const given = (path: string) => {
      const one = own.get(resolve(LIVE, path)) ?? packages.get(path);
      if (one === undefined) throw new Error(`the front asks for ${path}, and nobody loaded it`);
      return one;
    };
    run(given, module, module.exports);
    return module.exports;
  };
}
