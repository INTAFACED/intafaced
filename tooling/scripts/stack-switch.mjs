import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Not as an argument: the stack's tools know a service by the exact command it runs.
const WARM_OPTIONS = `--import ${new URL('./warm-start.mjs', import.meta.url).href}`;

const isCode = (name) => !/\.(map|d\.ts|tsbuildinfo)$/.test(name) && !/\.test\.m?js$/.test(name);

/**
 * What a part of the stack runs on, as one mark: a part restarts only when its own mark moves. A TypeScript service runs on its
 * built files, those of the workspace packages under it, the lockfile and its start settings; a Rust one on its own sources. The
 * names of its database steps count too: a step runs only when its service goes along, so a version may add one and nothing else.
 */
export function buildMarks(repo) {
  const kept = new Map();
  const once = (key, make) => {
    if (!kept.has(key)) kept.set(key, make());
    return kept.get(key);
  };
  const files = (at) => {
    const full = path.join(repo, at);
    if (!fs.existsSync(full)) return [];
    if (!fs.statSync(full).isDirectory()) return [at];
    return fs
      .readdirSync(full)
      .sort()
      .flatMap((name) => files(path.join(at, name)));
  };
  const hashOf = (at) =>
    once(at, () => {
      const hash = crypto.createHash('sha256');
      for (const f of files(at).filter(isCode))
        hash
          .update(f)
          .update('\0')
          .update(fs.readFileSync(path.join(repo, f)))
          .update('\0');
      return hash.digest('hex');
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
    service: (name) =>
      once(`service ${name}`, () =>
        mark(settings(name), tables(`services/svc-${name}/drizzle`), hashOf('pnpm-lock.yaml'), ...built(`services/svc-${name}`)),
      ),
    rust: (name) =>
      once(`rust ${name}`, () =>
        mark(settings(name), tables(`crates/svc-${name}/migrations`), hashOf(`crates/svc-${name}/dist/stack-bin-inputs.sha256`)),
      ),
    /**
     * The stack's own servers: the Customer and invitation sites, the TEST venue and its neighbours. `runsOn`: the packages whose built
     * files one of them loads. The TEST venue answers from its adapter, and kept the old one after a version that changed it (#16826).
     */
    script: (runsOn = []) =>
      once(`script ${runsOn}`, () =>
        mark(
          hashOf('tooling/scripts'),
          hashOf('apps/customer/deployment'),
          ...(runsOn.length ? [hashOf('pnpm-lock.yaml'), ...runsOn.flatMap(built)] : []),
        ),
      ),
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
 * part ever runs next to a new one.
 */
export async function switchParts(
  parts,
  { dir, spawn, alive, stop, keep, pause, gone = [], steps = [], migrated, healthy, drain, loadMs = 240_000 },
) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = (part) => path.join(dir, part.name);
  const loading = [...steps, ...parts].filter((part) => !part.rust);
  const started = new Map();
  let shut = false;
  try {
    for (const part of loading)
      started.set(part, spawn(part, part.argv, { ...part.env, NODE_OPTIONS: WARM_OPTIONS, STACK_WARM_AT: at(part) }));
    for (const part of loading)
      await poll(`${part.name}: loading the new version`, loadMs, () => {
        if (!alive(started.get(part))) throw new Error(`${part.name}: the new version ended while it loaded`);
        return fs.existsSync(`${at(part)}.ready`);
      });
    shut = true;
    const t0 = Date.now();
    await pause();
    for (const part of parts.filter((p) => p.name === drain)) await stop(part);
    await Promise.all([...parts.filter((p) => p.name !== drain), ...gone].map(stop));
    const run = (part) => (part.rust ? started.set(part, spawn(part, part.argv, part.env)) : fs.writeFileSync(`${at(part)}.go`, ''));
    steps.forEach(run);
    for (const step of steps) await poll(`${step.name}: changing the tables`, loadMs, () => !alive(started.get(step)));
    await migrated();
    const letIn = async (part) => {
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
    err.shut = shut;
    throw err;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
