/**
 * The money pages as one file, for a test that opens them anew in every case: each time with nothing left of the one before, as after a reload. Put
 * together once, a page opens in about a millisecond. Loaded by the test runner, its files are fetched and compiled one by one every time.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction, constants } from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
/** What a test can ask a page for. Written as imports, so that whoever looks for the tests of one of these files finds this one. */
const PARTS = {
  './index': () => import('./index'),
  './copied': () => import('./copied'),
  './lists': () => import('./lists'),
  './rooms': () => import('./rooms'),
  './settled': () => import('./settled'),
  './stands': () => import('./stands'),
  './then': () => import('./then'),
  '../account': () => import('../account'),
  '../copy/words': () => import('../copy/words'),
  '../moves/sending': () => import('../moves/sending'),
  '../rest': () => import('../rest'),
  '../say/whole': () => import('../say/whole'),
  '../../base/aside': () => import('../../base/aside'),
  '../../base/bare-trades': () => import('../../base/bare-trades'),
  '../../base/total': () => import('../../base/total'),
  '../../../shared/account-stands': () => import('../../../shared/account-stands'),
};
type Parts = typeof PARTS;
/** One page. Whatever it is asked for belongs together, and is loaded when it is asked for. */
export type Page = <P extends keyof Parts>(part: P) => ReturnType<Parts[P]>;

/** Of esbuild, only what is used here. */
interface Found {
  readonly path: string;
  readonly importer: string;
  readonly namespace: string;
  readonly resolveDir: string;
}
interface Plugged {
  onResolve(which: { filter: RegExp }, find: (one: Found) => { path: string; namespace?: string; external?: true } | undefined): void;
  onLoad(which: { filter: RegExp; namespace: string }, load: (one: { path: string }) => { contents: string; resolveDir: string }): void;
}
interface Built {
  readonly outputFiles: readonly { readonly text: string }[];
  readonly metafile: { readonly outputs: Readonly<Record<string, { readonly imports: readonly { path: string; external?: boolean }[] }>> };
}
/** As Node loads a package from where the pages stand, past the test runner. */
const load = compileFunction('return import(path)', ['path'], {
  filename: resolve(HERE, 'index.ts'),
  importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
}) as (path: string) => Promise<Readonly<Record<string, unknown>>>;

/**
 * Our own files, translated and put together from the sources as they are now, by the esbuild that `tsx` translates with. Packages hold nothing of a
 * page, so the pages share them, as every module that vitest leaves to Node. Both name files of ours as this folder does. `instead`: what a page gets in
 * place of a whole file, which then isn't loaded at all. `over`: what it gets in place of some of a file's exports, with the rest as it is.
 */
export async function moneyPages(instead: Readonly<Record<string, object>>, over: Readonly<Record<string, object>>): Promise<() => Page> {
  const t0 = performance.now();
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild = createRequire(tsx)('esbuild') as { build(options: Record<string, unknown>): Promise<Built> };
  const given = new Map(Object.entries({ ...instead, ...over }).map(([path, one]) => [resolve(HERE, path), one]));
  const partly = new Set(Object.keys(over).map((path) => resolve(HERE, path)));
  const asked = new Set<string>();
  const standIns = {
    name: 'stand-ins',
    setup(build: Plugged) {
      build.onResolve({ filter: /^stand-in:/ }, ({ path }) => ({ path, external: true }));
      build.onResolve({ filter: /^\.{1,2}\// }, ({ path, namespace, resolveDir }) => {
        const file = resolve(resolveDir, path);
        if (!given.has(file) || namespace === 'partly') return undefined;
        asked.add(file);
        return partly.has(file) ? { path: file, namespace: 'partly' } : { path: `stand-in:${file}`, external: true };
      });
      // what a file exports itself comes before what it hands on from another
      build.onLoad({ filter: /./, namespace: 'partly' }, ({ path }) => ({
        contents: [
          `import * as given from ${JSON.stringify(`stand-in:${path}`)};`,
          `export * from ${JSON.stringify(`./${path.split('/').at(-1)}`)};`,
          ...Object.keys(given.get(path)!).map((name) => `export const ${name} = given.${name};`),
        ].join('\n'),
        resolveDir: dirname(path),
      }));
    },
  };
  const { outputFiles, metafile } = await esbuild.build({
    stdin: {
      contents: `export const parts = { ${Object.keys(PARTS)
        .map((path) => `${JSON.stringify(path)}: () => import(${JSON.stringify(path)})`)
        .join(', ')} };`,
      resolveDir: HERE,
    },
    bundle: true,
    write: false,
    metafile: true,
    absWorkingDir: HERE,
    outdir: HERE,
    platform: 'node',
    format: 'cjs',
    target: `node${process.versions.node}`,
    packages: 'external',
    plugins: [standIns],
    supported: { 'dynamic-import': false },
    define: { 'import.meta.env': JSON.stringify(import.meta.env) },
    logLevel: 'error',
  });
  const t1 = performance.now();
  // one that nothing asks for any more would leave the real one in, and the test would talk to it
  for (const path of given.keys()) if (!asked.has(path)) throw new Error(`the money pages no longer import ${path}`);
  const outside = Object.values(metafile.outputs).flatMap(({ imports }) =>
    imports.filter(({ external }) => external).map(({ path }) => path),
  );
  const packages = new Map(
    await Promise.all(
      [...new Set(outside)]
        .filter((path) => !path.startsWith('stand-in:'))
        .map(async (path) => {
          const all = await load(path);
          return [path, all['module.exports'] ?? all] as const;
        }),
    ),
  );
  const run = compileFunction(outputFiles[0]!.text, ['require', 'module', 'exports'], { filename: resolve(HERE, 'pages.js') });
  console.log(`TRY built ${(t1 - t0).toFixed(0)} packages ${(performance.now() - t1).toFixed(0)} files ${(outputFiles[0]!.text.length / 1000).toFixed(0)} kB, ${packages.size} packages`);
  const find = (path: string) => {
    usedM.add(path);
    const one = path.startsWith('stand-in:') ? given.get(path.slice('stand-in:'.length)) : packages.get(path);
    if (one === undefined) throw new Error(`the money pages ask for ${path}, and nobody loaded it`);
    return one;
  };
  return () => {
    const module = { exports: {} as { readonly parts: Parts } };
    run(find, module, module.exports);
    const { parts } = module.exports;
    return (part) => parts[part]() as never;
  };
}

const usedM = new Set<string>();
import { afterAll } from 'vitest';
afterAll(() => console.log(`TRY used ${usedM.size}: ${[...usedM].map((one) => one.split('/').slice(-2).join('/')).sort().join(' ')}`));
