import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Not as an argument: the stack's tools know a service by the exact command it runs.
const WARM_OPTIONS = `--import ${new URL('./warm-start.mjs', import.meta.url).href}`;

const isCode = (name) => !/\.(map|d\.ts|tsbuildinfo)$/.test(name) && !/\.test\.m?js$/.test(name);

const MARK_CACHE_VERSION = 1;
const RACY_WINDOW_MS = 50;

function loadMarkCache(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && parsed.version === MARK_CACHE_VERSION && parsed.entries && typeof parsed.entries === 'object') {
      return parsed.entries;
    }
  } catch {}
  return {};
}

function saveMarkCache(file, entries) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: MARK_CACHE_VERSION, entries }));
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
  }
}

const byCodeUnit = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * What a part of the stack runs on, as one mark: a part restarts only when its own mark moves. A TypeScript service runs on its
 * built files, those of the workspace packages under it, the lockfile and its start settings; a Rust one on its own sources. The
 * names of its database steps count too: a step runs only when its service goes along, so a version may add one and nothing else.
 */
export function buildMarks(repo, { now = Date.now } = {}) {
  const kept = new Map();
  const once = (key, make) => {
    if (!kept.has(key)) kept.set(key, make());
    return kept.get(key);
  };
  const cacheFile = path.join(repo, 'node_modules', '.cache', 'intafaced-build-marks.json');
  const cacheEntries = loadMarkCache(cacheFile);
  let dirty = false;
  const flush = () => {
    if (!dirty) return;
    dirty = false;
    saveMarkCache(cacheFile, cacheEntries);
  };
  const walkCodeFiles = (at, out) => {
    const full = path.join(repo, at);
    let entries;
    try {
      entries = fs.readdirSync(full, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort(byCodeUnit);
    for (const entry of entries) {
      const rel = path.join(at, entry.name);
      if (entry.isDirectory()) {
        walkCodeFiles(rel, out);
      } else if (entry.isSymbolicLink()) {
        let st;
        try {
          st = fs.statSync(path.join(repo, rel), { bigint: true });
        } catch {
          continue;
        }
        if (st.isDirectory()) walkCodeFiles(rel, out);
        else if (isCode(rel)) out.push({ rel, st });
      } else if (isCode(rel)) {
        let st;
        try {
          st = fs.statSync(path.join(repo, rel), { bigint: true });
        } catch {
          continue;
        }
        out.push({ rel, st });
      }
    }
  };
  const codeFiles = (at) => {
    const full = path.join(repo, at);
    let st;
    try {
      st = fs.statSync(full, { bigint: true });
    } catch {
      return [];
    }
    if (!st.isDirectory()) return isCode(at) ? [{ rel: at, st }] : [];
    const out = [];
    walkCodeFiles(at, out);
    return out;
  };
  const hashOf = (at) =>
    once(at, () => {
      const startedAtMs = now();
      const list = codeFiles(at);
      if (list.length === 0) return crypto.createHash('sha256').digest('hex');
      const metaHash = crypto.createHash('sha256');
      let maxTimeMs = 0;
      for (const { rel, st } of list) {
        metaHash.update(rel).update('\0').update(`${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}`).update('\0');
        const mMs = Math.ceil(Number(st.mtimeNs) / 1e6);
        const cMs = Math.ceil(Number(st.ctimeNs) / 1e6);
        if (mMs > maxTimeMs) maxTimeMs = mMs;
        if (cMs > maxTimeMs) maxTimeMs = cMs;
      }
      const meta = metaHash.digest('hex');
      const stable = maxTimeMs <= startedAtMs - RACY_WINDOW_MS;
      const cached = cacheEntries[at];
      if (stable && cached && cached.meta === meta && typeof cached.hash === 'string') {
        return cached.hash;
      }
      const hash = crypto.createHash('sha256');
      for (const { rel } of list)
        hash
          .update(rel)
          .update('\0')
          .update(fs.readFileSync(path.join(repo, rel)))
          .update('\0');
      const digest = hash.digest('hex');
      if (stable) {
        cacheEntries[at] = { meta, hash: digest };
        dirty = true;
      } else if (Object.hasOwn(cacheEntries, at)) {
        delete cacheEntries[at];
        dirty = true;
      }
      return digest;
    });
  const packages = () =>
    once('names', () => {
      const under = path.join(repo, 'packages');
      const dirs = fs.readdirSync(under).filter((d) => fs.existsSync(path.join(under, d, 'package.json')));
      return new Map(dirs.map((d) => [JSON.parse(fs.readFileSync(path.join(under, d, 'package.json'), 'utf8')).name, `packages/${d}`]));
    });
  const withPackages = (dir, seen = new Set()) => {
    if (seen.has(dir)) return seen;
    seen.add(dir);
    const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(repo, dir, 'package.json'), 'utf8'));
    for (const name of Object.keys(dependencies)) if (packages().has(name)) withPackages(packages().get(name), seen);
    return seen;
  };
  const built = (dir) => [...withPackages(dir)].map((at) => hashOf(`${at}/dist`) + hashOf(`${at}/package.json`));
  const mark = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24);
  const settings = (name) => hashOf(`tooling/scripts/local-stack-services/${name}.mjs`);
  const tables = (at) => sqlFiles(path.join(repo, at)).sort().join('\n');
  return {
    service: (name) => {
      const value = once(`service ${name}`, () =>
        mark(settings(name), tables(`services/svc-${name}/drizzle`), hashOf('pnpm-lock.yaml'), ...built(`services/svc-${name}`)),
      );
      flush();
      return value;
    },
    rust: (name) => {
      const value = once(`rust ${name}`, () =>
        mark(settings(name), tables(`crates/svc-${name}/migrations`), hashOf(`crates/svc-${name}/dist/stack-bin-inputs.sha256`)),
      );
      flush();
      return value;
    },
    /** The built files of these packages, and of those under them. */
    built: (dirs) => {
      const value = once(`built ${dirs}`, () => mark(hashOf('pnpm-lock.yaml'), ...dirs.flatMap(built)));
      flush();
      return value;
    },
    /**
     * The process that several services share: its own script and the packages they load once between them. A service's own files
     * aren't in it, the host loads those again; nor is a package none of them loads, or a version of the TEST venue alone took
     * the sign-in down with it.
     */
    host: (services, runsOn = []) => {
      const value = once(`host ${services} ${runsOn}`, () => {
        const own = services.map((name) => `services/svc-${name}`);
        const loaded = new Set([...own, ...runsOn].flatMap((dir) => [...withPackages(dir)]));
        for (const dir of own) loaded.delete(dir);
        return mark(
          hashOf('tooling/scripts'),
          hashOf('apps/customer/deployment'),
          hashOf('pnpm-lock.yaml'),
          ...[...loaded].sort().map((at) => hashOf(`${at}/dist`) + hashOf(`${at}/package.json`)),
        );
      });
      flush();
      return value;
    },
    /**
     * The stack's own servers: the Customer and invitation sites, the TEST venue and its neighbours. `runsOn`: the packages whose built
     * files one of them loads. The TEST venue answers from its adapter, and kept the old one after a version that changed it (#16826).
     */
    script: (runsOn = []) => {
      const value = once(`script ${runsOn}`, () =>
        mark(
          hashOf('tooling/scripts'),
          hashOf('apps/customer/deployment'),
          ...(runsOn.length ? [hashOf('pnpm-lock.yaml'), ...runsOn.flatMap(built)] : []),
        ),
      );
      flush();
      return value;
    },
  };
}

/**
 * What goes in a switch, in the start order: every part that moved, edge always, and svc-trade with the TEST venue. It reads what the
 * venue is and pays out on once, when it connects, and hid money that had arrived while it kept the old answer (#16523).
 */
export const partsToSwitch = (all, moved) => {
  const goes = new Set(['edge', ...moved.map((p) => p.name)]);
  if (goes.has('test-venue')) goes.add('trade');
  return all.filter((p) => goes.has(p.name));
};

const poll = async (what, ms, done) => {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 50))) if (await done()) return;
  throw new Error(`${what} took longer than ${Math.round(ms / 1000)} s`);
};

/**
 * Moves `parts` (in their start order) from the version that runs to the one that lies beside it. The new processes load first,
 * while the old ones serve. Then `pause` shuts the door, the first part of `drain` stops and so finishes what it was asked,
 * every other old process stops, the `steps` (processes that change the tables and end) run, and the new ones are let in. No old
 * part ever runs next to a new one. `host`: the process that several parts share, where that one is new too. It loads them beside
 * the old one as well (`load`), takes its place once that one is gone (`enter`), and ends if the switch doesn't get that far
 * (`drop`). A part in it has its own `letIn`. `loads`: a module a part asks for only once it runs; it is loaded beside the old one too.
 */
export async function switchParts(
  parts,
  { dir, spawn, alive, stop, keep, pause, gone = [], steps = [], migrated, healthy, drain, host = null, loadMs = 240_000 },
) {
  // A switch that was cut off leaves its files here. An old `.go` lets a new part in at once, beside the one that still serves.
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = (part) => path.join(dir, part.name);
  const loading = [...steps, ...parts].filter((part) => !part.rust && !part.letIn);
  const started = new Map();
  let shut = false;
  let entered = false;
  const hostLoads = host?.load();
  hostLoads?.catch(() => {});
  try {
    for (const part of loading)
      started.set(
        part,
        spawn(part, part.argv, {
          ...part.env,
          NODE_OPTIONS: [part.env?.NODE_OPTIONS, WARM_OPTIONS].filter(Boolean).join(' '),
          STACK_WARM_AT: at(part),
          ...(part.loads && { STACK_WARM_ALSO: part.loads }),
        }),
      );
    for (const part of loading)
      await poll(`${part.name}: loading the new version`, loadMs, () => {
        if (!alive(started.get(part))) throw new Error(`${part.name}: the new version ended while it loaded`);
        return fs.existsSync(`${at(part)}.ready`);
      });
    await hostLoads;
    shut = true;
    const t0 = Date.now();
    await pause();
    for (const part of parts.filter((p) => p.name === drain)) await stop(part);
    await Promise.all([...parts.filter((p) => p.name !== drain), ...gone].map(stop));
    await host?.enter();
    entered = true;
    const run = (part) => (part.rust ? started.set(part, spawn(part, part.argv, part.env)) : fs.writeFileSync(`${at(part)}.go`, ''));
    steps.forEach(run);
    for (const step of steps) await poll(`${step.name}: changing the tables`, loadMs, () => !alive(started.get(step)));
    await migrated();
    const letIn = async (part) => {
      if (part.letIn) return healthy(part, await part.letIn());
      run(part);
      keep(part, started.get(part));
      await healthy(part, started.get(part));
    };
    const up = new Map();
    for (const part of parts) {
      const before = (part.after ?? []).map((name) => up.get(name)).filter(Boolean);
      const mine = Promise.all(before).then(() => letIn(part));
      mine.catch(() => {});
      up.set(part.name, mine);
    }
    await Promise.all(up.values());
    return Date.now() - t0;
  } catch (err) {
    for (const [part, rec] of started) if (!fs.existsSync(`${at(part)}.go`) && alive(rec)) process.kill(rec.pid, 'SIGKILL');
    if (!entered) host?.drop();
    err.shut = shut;
    throw err;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Shuts the beta's door for as long as this process lives: beta-front.mjs takes a file nobody touched for a minute as left by a crash. */
export function shutDoor(file) {
  fs.writeFileSync(file, `${new Date().toISOString()}\n`, { mode: 0o600 });
  setInterval(() => fs.existsSync(file) && fs.utimesSync(file, new Date(), new Date()), 10_000).unref();
}

const stem = (name) => name.replace(/\.sql$/, '');

/** The schemas whose tables the new version still has to change, read from the same record its migration step keeps. */
export function schemasBehind(schemas, { filesOf, recorded }) {
  return schemas.filter((schema) => {
    const done = new Set(recorded(schema).map(stem));
    return filesOf(schema).some((file) => !done.has(stem(file)));
  });
}

export const sqlFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')) : []);
