/**
 * One file for each of our servers. Built, a server is two thousand files that Node finds, reads and compiles again at every start;
 * put together it is one, with what several servers use in files they share. The code is the same and runs in the same order, so
 * the built files stay what everything else reads, and a server starts from them whenever there is no one-file version of exactly them.
 *
 * Where it lies: `node_modules/.cache/intafaced-one-file/<key>/services/svc-<name>/dist/index.mjs`, the same way down as the built
 * file, so a process still tells by its command which server it is. The shared files lie beside the keys under their own content's
 * name: two versions that share them load them once.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveEsbuild } from './fast-emit-ts.mjs';

const homeOf = (repo) => path.join(repo, 'node_modules', '.cache', 'intafaced-one-file');
const SHARED = 'shared';
const MADE = 'made.json';
/** Packages with a part compiled for this machine. They stay where they are and are loaded from there. */
const COMPILED = /^@node-rs\/argon2$/;
/** Node's own conditions, so that a package gives the same build as when Node loads it. */
const CONDITIONS = ['node-addons', 'module-sync'];
const BANNER = "import { createRequire as intafacedRequire } from 'node:module'; const require = intafacedRequire(import.meta.url);";

/** `marks`: what tells one version of the built files from another (stack-switch.mjs). Their place counts too: it is written into the files. */
export const oneFileKey = (repo, marks) =>
  crypto
    .createHash('sha256')
    .update([repo, process.versions.node, fs.readFileSync(fileURLToPath(import.meta.url)), ...marks].join('\n'))
    .digest('hex')
    .slice(0, 16);

/** The one file made of a built one, or the built one itself where there is none. */
export function oneFileOf(repo, key, built) {
  if (!key) return built;
  const one = path.join(homeOf(repo), key, path.relative(repo, built).replace(/\.js$/, '.mjs'));
  return fs.existsSync(one) ? one : built;
}

/** The built file that a one-file version stands for. Anything else comes back as it is. */
export function builtFileOf(repo, file) {
  const inside = path.relative(homeOf(repo), file);
  if (!path.isAbsolute(file) || inside.startsWith('..')) return file;
  return path.join(repo, ...inside.split(path.sep).slice(1)).replace(/\.mjs$/, '.js');
}

/** The key whose files a process or a hosted server was started from, if any. */
const keyIn = (repo, file) => {
  const inside = path.relative(homeOf(repo), file ?? '');
  return inside.startsWith('..') ? null : inside.split(path.sep)[0];
};

const madeOf = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MADE), 'utf8'));
  } catch {
    return null;
  }
};

/** The addresses that hold a server's own code. Whoever runs several servers in one process loads these again for each start. */
export function ownAddresses(entry) {
  const dir = path.resolve(entry, '../../../..');
  const made = madeOf(dir);
  if (!made) return null;
  return new Set([entry, ...made.own.map((name) => path.join(path.dirname(dir), SHARED, name))].map((file) => pathToFileURL(file).href));
}

/** Only what a file says at its start, so that its own first line can wait until everything it uses is ready. */
const importsOf = (text) =>
  [...text.matchAll(/^import\s*(?:[^'";]*?\sfrom\s*)?(["'][^"'\n]+["'])/gm)].map((m) => `import ${m[1]};\n`).join('');

/** The modules inside a file that was put together, each with its text. esbuild writes a module's path over it. */
function modulesIn(text, inputs) {
  const starts = [...text.matchAll(/^\/\/ (\S[^\n]*)$/gm)].filter(([, file]) => inputs[file]);
  return starts.map((start, i) => ({ file: start[1], from: start.index, to: starts[i + 1]?.index ?? text.length }));
}

/**
 * In one file two classes of one name can't both keep it, and one that speaks of itself is renamed as well. What a class is called ends
 * up in logs and in some libraries' answers, so it gets its own name back. `sourceOf`: the text a module was made from.
 */
export function keepClassNames(text, inputs, sourceOf) {
  const modules = modulesIn(text, inputs);
  let at = 0;
  const wasCalled = (names, where) => {
    while (modules[at] && modules[at].to <= where) at += 1;
    if (!modules[at]) return null;
    const source = sourceOf(modules[at].file);
    const isThere = (name) => new RegExp(`\\bclass ${name}\\b|\\b${name} = class\\b`).test(source);
    for (const name of names.filter(Boolean))
      for (let end = name.length; end > 0; end--) {
        if (isThere(name.slice(0, end))) return name.slice(0, end);
        if (!/\d/.test(name[end - 1])) break;
      }
    return null;
  };
  return text.replace(
    /(?:\b(\w+) = class(?: (\w+))?|\bclass (\w+))( extends [^\n{]+?)? \{$/gm,
    (all, held, inner, alone, of = '', where) => {
      const now = inner ?? held ?? alone;
      if (!/^_|\d$/.test(now) || of.split('(').length !== of.split(')').length) return all;
      const was = wasCalled([inner, held ?? alone], where);
      if (was === null || was === now) return all;
      const [from, to] = [now, was].map((name) => JSON.stringify(name));
      return `${all} static { if (this.name === ${from}) Object.defineProperty(this, "name", { value: ${to}, configurable: true }); }`;
    },
  );
}

const ASKS_WHERE = /\bimport\.meta\.(?:url|dirname|filename)\b|\b__(?:dir|file)name\b/;
/** Files that ask where they are, and get the answer they had on their own. One that isn't named here is found, and costs a second try. */
const ASKING = [
  'packages/telemetry/dist/start.js',
  'packages/venue-sim/dist/instruments.js',
  'services/svc-identity/dist/index.js',
  'services/svc-ops/dist/db/migrate.js',
  'services/svc-ops/dist/outreach/restore-privacy.js',
  'services/svc-protocol/dist/networks/registry.js',
  'services/svc-trade/dist/venue/signer-recovery.js',
  'node_modules/pino/lib/transport.js',
  'node_modules/thread-stream/index.js',
];

/** Puts `built` (absolute paths) together under `key`. `inUse`: files that something still runs from. Says whether it is there. */
export async function makeOneFiles({ repo, key, built, inUse = [], esbuild = resolveEsbuild(repo) }) {
  const home = homeOf(repo);
  const at = path.join(home, key);
  if (madeOf(at)) return true;
  if (!esbuild) return false;
  const asking = [...ASKING];
  const answered = (file) => asking.some((one) => file === one || file.endsWith(`/${one}`));
  const plugin = {
    name: 'as-node-loads-it',
    setup(build) {
      build.onResolve({ filter: /^ahead:/ }, ({ path: id }) => ({ path: id.slice('ahead:'.length), namespace: 'ahead' }));
      build.onLoad({ filter: /.*/, namespace: 'ahead' }, ({ path: file }) => ({
        contents: importsOf(fs.readFileSync(file, 'utf8')),
        resolveDir: path.dirname(file),
      }));
      build.onResolve({ filter: COMPILED }, async ({ path: id, resolveDir, kind, pluginData }) => {
        if (pluginData === 'asked') return null;
        const found = await build.resolve(id, { resolveDir, kind, pluginData: 'asked' });
        return found.errors.length ? found : { path: found.path, external: true };
      });
      const names = asking.map((file) => file.replace(/[^\w/-]/g, '\\$&'));
      build.onLoad({ filter: new RegExp(`/(?:${names.join('|')})$`), namespace: 'file' }, ({ path: file }) => {
        const text = fs.readFileSync(file, 'utf8');
        const [dir, name] = [path.dirname(file), file].map((v) => JSON.stringify(v));
        const contents = text
          .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(file).href))
          .replaceAll('import.meta.dirname', dir)
          .replaceAll('import.meta.filename', name);
        const common = /\b__(?:dir|file)name\b/.test(text) && !/^(?:import|export)\b/m.test(text);
        return { contents: common ? `var __dirname = ${dir}, __filename = ${name}; ${contents}` : contents };
      });
    },
  };
  const names = built.map((file) => path.relative(repo, file).replace(/\.js$/, ''));
  const build = () =>
    esbuild.build({
      absWorkingDir: repo,
      entryPoints: Object.fromEntries([
        ...names.map((name, i) => [`${key}/${name}`, built[i]]),
        ...names.map((name, i) => [`${key}/ahead/${name}`, `ahead:${built[i]}`]),
      ]),
      outdir: home,
      outExtension: { '.js': '.mjs' },
      chunkNames: `${SHARED}/[hash]`,
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      target: `node${process.versions.node}`,
      conditions: CONDITIONS,
      // `ws` asks for these two and does without.
      external: ['bufferutil', 'utf-8-validate', 'pg-native'],
      banner: { js: BANNER },
      metafile: true,
      write: false,
      logLevel: 'silent',
      plugins: [plugin],
    });
  /** What asks where it is and didn't get its answer. */
  const missed = ({ metafile, outputFiles }) =>
    outputFiles.flatMap(({ text }) => {
      if (!ASKS_WHERE.test(text.slice(BANNER.length))) return [];
      return modulesIn(text, metafile.inputs).filter(({ file, from, to }) => !answered(file) && ASKS_WHERE.test(text.slice(from, to)));
    });
  let made = await build();
  for (let found = missed(made); found.length > 0; found = missed(made)) {
    asking.push(...new Set(found.map(({ file }) => file)));
    made = await build();
  }
  const { metafile } = made;
  const outputFiles = made.outputFiles.map(({ path: file, text }) => ({ name: path.relative(home, file), file, text }));

  const sources = new Map();
  const sourceOf = (file) => {
    if (!sources.has(file)) sources.set(file, fs.readFileSync(path.join(repo, file), 'utf8'));
    return sources.get(file);
  };
  const outputs = Object.entries(metafile.outputs).map(([file, out]) => ({ ...out, file: path.relative(home, path.join(repo, file)) }));
  const shared = outputs.filter(({ file }) => file.startsWith(`${SHARED}${path.sep}`));
  const own = shared.filter(({ inputs }) => Object.keys(inputs).some((file) => file.startsWith('services/')));
  const temp = path.join(home, `${key}.${process.pid}`);
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  for (const { name, file, text } of outputFiles) {
    if (name.startsWith(path.join(key, 'ahead')) || (name.startsWith(SHARED) && fs.existsSync(file))) continue;
    const contents = keepClassNames(text, metafile.inputs, sourceOf);
    if (name.startsWith(key)) put(path.join(temp, path.relative(key, name)), contents);
    else {
      put(`${file}.${process.pid}`, contents);
      fs.renameSync(`${file}.${process.pid}`, file);
    }
  }
  const nameOf = ({ file }) => path.basename(file);
  put(path.join(temp, MADE), JSON.stringify({ own: own.map(nameOf), shared: shared.map(nameOf) }));
  fs.rmSync(at, { recursive: true, force: true });
  fs.renameSync(temp, at);
  forgetOthers(repo, new Set([key, ...inUse.map((file) => keyIn(repo, file)).filter(Boolean)]));
  return true;
}

/** A running server can still ask for a file it hasn't loaded yet, so the versions in use stay. */
function forgetOthers(repo, keep) {
  const home = homeOf(repo);
  const kept = new Set([...keep].flatMap((key) => madeOf(path.join(home, key))?.shared ?? []));
  for (const name of fs.readdirSync(home)) if (name !== SHARED && !keep.has(name)) fs.rmSync(path.join(home, name), { recursive: true });
  for (const name of fs.readdirSync(path.join(home, SHARED))) if (!kept.has(name)) fs.rmSync(path.join(home, SHARED, name));
}
