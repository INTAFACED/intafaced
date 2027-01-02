import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fastEmitProjects, listWorkspacePackageDirs, resolveEsbuild } from '../scripts/fast-emit-ts.mjs';
import { partsOf } from './beta-rooms-parts.mjs';

/**
 * Where the rooms stand: a folder for each version of the app, with all they run on. It is made out of git while the version before still
 * serves, appears whole or not at all, and is never written to again. So no room meets files of two versions, whatever the beta does to its own
 * checkout meanwhile, and a service that reads a page or a table step only when somebody asks finds the one it was started with.
 *
 * The libraries are the beta's own, each in a folder that carries its version in its name.
 */
/** What no room and no tool of theirs reads, and it is much. */
const LEAVES = ['docs', 'crates', '.github', '.agents', 'apps/customer/tests', 'apps/mobile', 'apps/admin', 'tooling/walk'];
const ABOUT = 'stand.json';
const MADE_WITHIN_MS = 180_000;

const gitIn =
  (repo) =>
  (...args) =>
    spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 20_000, maxBuffer: 1 << 28 });
export const headOf = (repo) => gitIn(repo)('rev-parse', 'HEAD').stdout.trim();

/** What a stand says about itself, or null where none is. */
export function standAt(dir) {
  try {
    return { ...JSON.parse(fs.readFileSync(path.join(dir, ABOUT), 'utf8')), dir };
  } catch {
    return null;
  }
}

function program(command, args, { input = 'ignore', withinMs = MADE_WITHIN_MS, ...more } = {}) {
  const child = spawn(command, args, { stdio: [input, 'pipe', 'pipe'], timeout: withinMs, killSignal: 'SIGKILL', ...more });
  // The rooms that serve meanwhile come first.
  if (child.pid !== undefined) os.setPriority(child.pid, 10);
  let why = '';
  child.stderr.setEncoding('utf8').on('data', (text) => (why = (why + text).slice(-4_000)));
  const ended = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(why.trim() || `${path.basename(command)} ended (${signal ?? code})`)),
    );
  });
  return { child, ended };
}

/** The files of one commit, as git keeps them. What lies in the checkout just now doesn't count. */
async function unpack({ repo, sha, dir }) {
  const from = program('git', ['-C', repo, 'archive', sha, '--', '.', ...LEAVES.map((name) => `:(exclude)${name}`)]);
  const to = program('tar', ['-xf', '-', '-C', dir], { input: 'pipe' });
  to.child.stdin.on('error', () => undefined);
  from.child.stdout.pipe(to.child.stdin);
  await Promise.all([from.ended, to.ended]);
}

/** The links by which a package finds its libraries, as the installation made them. Those between our own packages lead to the ones in this stand. */
function link(repo, dir) {
  const copy = (from, to) => {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
      if (entry.isSymbolicLink()) {
        fs.mkdirSync(to, { recursive: true });
        fs.symlinkSync(fs.readlinkSync(source), target);
      } else if (entry.isDirectory() && entry.name.startsWith('@')) copy(source, target);
    }
  };
  for (const group of ['packages', 'services', 'apps']) {
    if (!fs.existsSync(path.join(repo, group))) continue;
    for (const name of fs.readdirSync(path.join(repo, group))) {
      const from = path.join(repo, group, name, 'node_modules');
      if (fs.existsSync(from)) copy(from, path.join(dir, group, name, 'node_modules'));
    }
  }
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
}

/** How a service with a page of its own makes it, after its own code: the second half of its package's `build`, without `node`. Null: it has none. */
export function pageOf(service, repo) {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repo, 'services', service, 'package.json'), 'utf8'));
  const [, page = null] = scripts.build.split(' && node ');
  return page === null ? null : page.split(' ');
}

const hash = (...parts) => crypto.createHash('sha256').update(parts.join('\0')).digest('hex');

/** Every library behind these, with its version, as the installation's folders name them (`zod@4.6.7`). */
function librariesBehind(names, from) {
  const seen = new Set();
  const visit = (link) => {
    // Made for another system: the installation leaves the link, which leads nowhere here.
    if (!fs.existsSync(link)) return void seen.add(path.resolve(path.dirname(link), fs.readlinkSync(link)));
    const real = fs.realpathSync(link);
    if (seen.has(real)) return;
    seen.add(real);
    const beside = real.slice(0, real.lastIndexOf(`${path.sep}node_modules${path.sep}`) + '/node_modules'.length);
    if (!beside.includes(`${path.sep}.pnpm${path.sep}`)) return;
    for (const entry of fs.readdirSync(beside, { withFileTypes: true })) {
      const at = path.join(beside, entry.name);
      if (entry.isSymbolicLink()) visit(at);
      else if (entry.name.startsWith('@')) for (const name of fs.readdirSync(at)) visit(path.join(at, name));
    }
  };
  for (const name of names) {
    const own = name.split('/', name.startsWith('@') ? 2 : 1).join('/');
    for (const dir of from) {
      const at = path.join(dir, 'node_modules', own);
      if (fs.existsSync(at)) visit(at);
    }
  }
  return [...seen].map((real) => real.split(`${path.sep}.pnpm${path.sep}`).at(-1)).sort();
}

/**
 * What a room's practice network comes to: the code of ours that it can reach, the files it reads beside that, its libraries, and what it is
 * told. The same answer for two versions means the same program, so the network goes on and only the service beside it starts again.
 */
export async function networkOf(room, { dir, anvil }) {
  // No program of its own: it stands on the app's exchange, which the stack keeps.
  if (room.practice.withTheApp) return `the app's exchange at ${room.practice.settings.HL_API_URL}`;
  const { run, port, told } = room.practice;
  const cwd = path.join(dir, 'services', room.service);
  const libraries = new Set();
  const built = await resolveEsbuild(dir).build({
    entryPoints: [run.at(-1)],
    absWorkingDir: cwd,
    bundle: true,
    write: false,
    metafile: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    logLevel: 'silent',
    plugins: [
      {
        name: 'ours and not ours',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, ({ path: name, kind, resolveDir, pluginData }) => {
            if (kind === 'entry-point' || pluginData === 'asked') return undefined;
            // Of a package of ours only what is used counts: most of what changes in them has nothing to do with this program.
            if (name.startsWith('@intafaced/'))
              return b
                .resolve(name, { kind, resolveDir, pluginData: 'asked' })
                .then((found) => (found.errors.length > 0 ? found : { path: found.path, sideEffects: false }));
            if (!name.startsWith('node:')) libraries.add(name);
            return { path: name, external: true };
          });
        },
      },
    ],
  });
  const files = Object.keys(built.metafile.inputs).map((file) => path.resolve(cwd, file));
  const ours = new Set(files.map((file) => path.join(dir, ...path.relative(dir, file).split(path.sep).slice(0, 2))));
  // A file it reads by its address. Where part of the name is known only later, every file that begins like that.
  const reads = files.flatMap((file) =>
    [...fs.readFileSync(file, 'utf8').matchAll(/new URL\(\s*["'`](\.\.?\/[^"'`$]*)/g)].flatMap(([, name]) => {
      const begins = path.resolve(path.dirname(file), name) + (name.endsWith('/') ? path.sep : '');
      const folder = path.dirname(`${begins}x`);
      if (!fs.existsSync(folder)) return [];
      const there = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile());
      return there.map((entry) => path.join(folder, entry.name)).filter((at) => at.startsWith(begins));
    }),
  );
  return hash(
    ...built.outputFiles.map(({ text }) => text),
    ...[...new Set(reads)].sort().map((file) => `${path.relative(dir, file)} ${hash(fs.readFileSync(file, 'latin1'))}`),
    ...librariesBehind(libraries, ours),
    JSON.stringify([run, told({ port, keep: '', anvil })]),
  );
}

/**
 * Everything in a stand that isn't in git, and what it says about each room: `version` is what its service runs on, `tables` the steps of its
 * tables, `network` its practice network. One that can't be built says `why`, and the others go on. It runs in a program of its own, and the
 * version that is being made does it, with its own list of rooms.
 */
export async function build({ dir, repo, sha, rooms, anvil }) {
  const emit = async (dirs) => {
    if (!(await fastEmitProjects(dir, dirs))) throw new Error('nothing here can build it');
  };
  await emit(listWorkspacePackageDirs(dir));
  const git = gitIn(repo);
  const tree = (...names) => {
    const seen = git('ls-tree', sha, ...names);
    if (seen.status !== 0) throw new Error(seen.stderr.trim());
    return hash(seen.stdout);
  };
  const make = async (service) => {
    await emit([`services/${service}`]);
    const page = pageOf(service, dir);
    if (page !== null)
      await program(process.execPath, page, { cwd: path.join(dir, 'services', service), withinMs: 60_000 }).ended.catch((err) => {
        throw new Error(`its page can't be made: ${err.message.split('\n').find((line) => line.includes('Error')) ?? err.message}`);
      });
  };
  // Once for each service: two rooms on one would write the same files at the same time.
  const made = new Map();
  const about = async (room) => {
    try {
      if (!made.has(room.service)) made.set(room.service, make(room.service));
      await made.get(room.service);
      return {
        version: tree(...partsOf(room.service, dir), 'pnpm-lock.yaml'),
        tables: tree(`services/${room.service}/drizzle`, 'packages/db'),
        network: room.practice ? await networkOf(room, { dir, anvil }) : null,
      };
    } catch (err) {
      return { why: String(err?.message ?? err).slice(0, 300) };
    }
  };
  const all = await Promise.all(rooms.map(async (room) => [room.name, await about(room)]));
  fs.writeFileSync(path.join(dir, ABOUT), JSON.stringify({ sha, anvil, rooms: Object.fromEntries(all) }));
}

/** Whether the libraries that lie in the checkout are still those of this commit. The beta goes on to its next version whenever it likes. */
function sameLibraries(repo, sha) {
  const of = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'patches', ':(glob)**/package.json'];
  return headOf(repo) === sha || gitIn(repo)('diff', '--quiet', sha, 'HEAD', '--', ...of).status === 0;
}

/** The stand of one commit, made the first time it is asked for. */
export async function makeStand({ repo, sha, stands }) {
  const dir = path.join(stands, sha);
  const there = standAt(dir);
  if (there !== null) return there;
  const beginning = path.join(stands, `.${sha}.${process.pid}`);
  fs.rmSync(beginning, { recursive: true, force: true });
  fs.mkdirSync(beginning, { recursive: true, mode: 0o700 });
  try {
    // The one thing that comes from the checkout as it is now, so it comes first and is over in a moment.
    const before = sameLibraries(repo, sha);
    link(repo, beginning);
    if (!before || !sameLibraries(repo, sha)) throw new Error(`the checkout has gone on from ${sha.slice(0, 9)} to other libraries`);
    await unpack({ repo, sha, dir: beginning });
    // By the code of that version itself, in a program of its own: it holds the newest list of rooms, and this one may be older.
    const { child, ended } = program(process.execPath, ['--no-warnings', path.join(beginning, 'tooling/beta/beta-rooms.mjs'), 'step'], {
      input: 'pipe',
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(JSON.stringify({ step: 'build', dir: beginning, repo, sha }));
    await ended;
    fs.renameSync(beginning, dir);
    return standAt(dir);
  } finally {
    fs.rmSync(beginning, { recursive: true, force: true });
  }
}

/** The newest one that is there, for a start while the beta itself is between two versions. */
export function newestStand(stands) {
  if (!fs.existsSync(stands)) return null;
  const all = fs.readdirSync(stands).flatMap((name) => standAt(path.join(stands, name)) ?? []);
  return all.sort((a, b) => fs.statSync(b.dir).mtimeMs - fs.statSync(a.dir).mtimeMs)[0] ?? null;
}

/** Removes every stand that nobody is on, and what is left of one that was cut off. */
export function clearStands(stands, used) {
  if (!fs.existsSync(stands)) return;
  for (const name of fs.readdirSync(stands)) {
    const dir = path.join(stands, name);
    if (used.includes(dir)) continue;
    // Under another name first, so that nobody ever takes half of one for a whole one.
    const gone = name.startsWith('.gone-') ? dir : path.join(stands, `.gone-${name}`);
    if (gone !== dir) fs.renameSync(dir, gone);
    fs.rm(gone, { recursive: true, force: true }, () => undefined);
  }
}

export const modulesOf = (stand) => import(pathToFileURL(path.join(stand.dir, 'tooling/beta/beta-rooms.mjs')).href);
