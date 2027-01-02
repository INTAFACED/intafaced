#!/usr/bin/env node
// `pnpm check`: formats what you changed since main, then lints, typechecks and tests exactly that, side by side. It prints only what is wrong.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENSURE_BUILT_DONE_ENV, builtPackagesOf, isBuildMissing, localTurboOptions, withBuildCache } from './scripts/ensure-built.mjs';
import { localJobs } from './scripts/local-jobs.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_TESTS = 8;
const LIMIT_MS = 110_000; // an agent's shell gives up after 120 s, and an answer has to come on a busy machine too; CI runs everything again
const DEFAULT_PACKAGE_CONCURRENCY = 2;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

export const PROVE_ON_MAIN_FLAG = '--prove-on-main';
export const PROVE_ON_MAIN_HINT = '(pass --prove-on-main to also run changed tests against main)';
/** What Bombadil (tooling/bombadil) plays on: how orders, trades, stops and money are sent and shown. Tests, words for the record and looks are not. */
const PLAYED =
  /^apps\/customer\/src\/(?:next\/(?:live\/(?:orders|money|protected|moves|risk)\/|ui\/(?:desk|phone)\/|base\/(?:dec|cents|held|trail|use-hold))|features\/trade\/)/;
/** One line for whoever changed that, with the command for the part they changed. It stops nobody. */
export function bombadilHint(files) {
  const played = files.filter((f) => PLAYED.test(f) && /\.tsx?$/.test(f) && !/\.(?:test|testkit|feature|fixtures)\./.test(f));
  if (!played.length) return null;
  const all = (part) => played.every((f) => f.includes(part));
  const where = all('/live/money/') ? ' --room /money --mood money' : all('/ui/phone/') ? ' --phone' : '';
  return `(you changed how orders or money are sent or shown: once it is pushed, let Bombadil try what you wouldn't, about 9 minutes: node tooling/bombadil/bombadil.mjs --branch <branch>${where})`;
}
export const TYPECHECK_ARGS = Object.freeze(['--run', 'typecheck']);

const ROOT_BUILD_CONFIG_FILES = new Set([
  'tsconfig.base.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'package.json',
  'turbo.json',
  '.env',
  'tooling/scripts/tsc.mjs',
]);
const DIRECT_TYPECHECK_SCRIPTS = new Set(['tooling/scripts/tsc.mjs', 'tooling/ci/test-typecheck.mjs']);
const SAFE_TYPECHECK_ARG = /^[\w./:@=+,-]+$/;

const lines = (text) => text.split('\n').filter(Boolean);
const tail = (text, n) => lines(text).slice(-n).join('\n');
const bin = (name) => join(ROOT, 'node_modules', '.bin', name);
export const packageOf = (f) => /^(?:apps|packages|services)\/[^/]+(?=\/)/.exec(f)?.[0];
export const isRootBuildConfig = (file) => ROOT_BUILD_CONFIG_FILES.has(file) || file.startsWith('patches/');

/**
 * Return only the workspace dependency package names that actually need `turbo run build`:
 * skip dependencies whose built `dist/` output already exists when neither the dependency,
 * any of its transitive workspace build dependencies, nor any root build config is in `touched`.
 */
export function neededBuilds({ packages, touched, root = ROOT }) {
  if (!packages.length) return [];
  const realRoot = existsSync(root) ? realpathSync(root) : root;
  const relDir = (absDir) => {
    const resolved = existsSync(absDir) ? realpathSync(absDir) : absDir;
    return relative(realRoot, resolved).split('\\').join('/');
  };
  const rootConfigTouched = touched.some(isRootBuildConfig);
  const touchedPackages = new Set(touched.map(packageOf).filter(Boolean));
  const buildDepsCache = new Map();
  const buildDepsOf = (absDir) => {
    if (!buildDepsCache.has(absDir)) {
      buildDepsCache.set(absDir, existsSync(join(absDir, 'package.json')) ? builtPackagesOf(absDir, ['build'], root) : new Map());
    }
    return buildDepsCache.get(absDir);
  };
  const needsRebuildCache = new Map();
  const depNeedsRebuild = (absDir) => {
    if (needsRebuildCache.has(absDir)) return needsRebuildCache.get(absDir);
    const queue = [absDir];
    const seen = new Set([absDir]);
    let dirty = false;
    while (queue.length) {
      const cur = queue.shift();
      if (isBuildMissing(cur) || touchedPackages.has(relDir(cur))) {
        dirty = true;
        break;
      }
      for (const childDir of buildDepsOf(cur).values()) {
        if (!seen.has(childDir)) {
          seen.add(childDir);
          queue.push(childDir);
        }
      }
    }
    needsRebuildCache.set(absDir, dirty);
    return dirty;
  };

  const needed = new Set();
  for (const dir of packages) {
    const deps = builtPackagesOf(join(root, dir), ['test', 'typecheck'], root);
    for (const [name, depDir] of deps) {
      if (rootConfigTouched || depNeedsRebuild(depDir)) needed.add(name);
    }
  }
  return [...needed];
}

/**
 * Parse a package's `scripts.typecheck` into direct `node` argv arrays when every `&&`-chained
 * command invokes `tooling/scripts/tsc.mjs` or `tooling/ci/test-typecheck.mjs` with plain args.
 * Returns null for any non-standard script so the caller falls back to `node --run typecheck`.
 */
export function typecheckCommands(script, dir, root = ROOT) {
  if (typeof script !== 'string' || !script.trim()) return null;
  if (/[|;<>`$"'\\()*\n\r]/.test(script)) return null;
  const segments = script.split('&&').map((s) => s.trim());
  if (!segments.length || segments.some((s) => !s || s.includes('&'))) return null;
  const cwd = join(root, dir);
  const commands = [];
  for (const segment of segments) {
    const parts = segment.split(/\s+/);
    if (parts.length < 2 || parts[0] !== 'node') return null;
    const [, scriptArg, ...rest] = parts;
    if (!SAFE_TYPECHECK_ARG.test(scriptArg) || rest.some((arg) => !SAFE_TYPECHECK_ARG.test(arg))) return null;
    const resolved = resolve(cwd, scriptArg);
    const rel = relative(root, resolved).split('\\').join('/');
    if (!DIRECT_TYPECHECK_SCRIPTS.has(rel)) return null;
    commands.push([resolved, ...rest]);
  }
  return commands;
}

/**
 * Run a package's `scripts.typecheck` directly via `process.execPath` when `typecheckCommands`
 * recognizes it, short-circuiting chained `&&` commands on failure, and falling back to
 * `node --run typecheck` for any non-standard script.
 */
export async function executeTypecheck({ script, dir, root = ROOT, extraEnv = {}, run }) {
  const cwd = join(root, dir);
  const direct = typecheckCommands(script, dir, root);
  if (!direct) return run(process.execPath, TYPECHECK_ARGS, cwd, extraEnv);
  let out = '';
  for (const args of direct) {
    const res = await run(process.execPath, args, cwd, extraEnv);
    out += res.out;
    if (res.code) return { code: res.code, out };
  }
  return { code: 0, out };
}

/** The changed tests, and the ones that import a changed file: those nearest to it first. */
export function testsFor(files, git) {
  const own = files.filter((f) => TEST.test(f));
  const sources = files.filter((f) => !TEST.test(f) && /\.[cm]?[jt]sx?$/.test(f));
  const stemOf = (f) => basename(f).replace(/\.[cm]?[jt]sx?$/, '');
  const scope = (f) => packageOf(f) ?? 'tooling';
  const escapeStem = (stem) => stem.replace(/[.+$]/g, '\\$&');
  const pattern = (name) => `(from|import|mock|importActual)[( ]*['"]([^'"]*/)?${name}(\\.[cm]?[jt]sx?)?['"]`;

  // A superset of TEST, including files directly in the package. Avoid scanning assets and production code.
  const testPaths = (where) =>
    process.env.GIT_LITERAL_PATHSPECS || !/^[\w./@-]+$/.test(where)
      ? [where]
      : [`:(glob)${where}/**/*.test.*`, `:(glob)${where}/**/*.spec.*`];

  // One working-tree scan per package. Only combine literal stems whose Git and JS regexes agree.
  function batch(where, stems) {
    if (stems.length < 2 || stems.length > 64 || !stems.every((s) => /^[\w.+$-]+$/.test(s))) return;
    const combined = pattern(`(${stems.map(escapeStem).join('|')})`);
    if (combined.length > 4096) return;
    try {
      const output = git([
        'grep',
        '-zE',
        '--threads=1',
        '--no-color',
        '--no-line-number',
        '--no-column',
        combined,
        '--',
        ...testPaths(where),
      ]);
      if (output.length > 4 * 1024 * 1024 || output.includes('\ufffd')) return;
      const hits = new Map(stems.map((s) => [s, new Set()]));
      const matchers = stems.map((s) => [new RegExp(pattern(escapeStem(s))), hits.get(s)]);
      for (const line of lines(output)) {
        const [path, text, extra] = line.split('\0');
        // Fall back if -l might quote the path, or Git printed a binary match or another unexpected record.
        if (!/^[\w./ @+-]+$/.test(path) || text === undefined || extra !== undefined) return;
        if (!TEST.test(path)) continue;
        for (const [re, paths] of matchers) if (re.test(text)) paths.add(path);
      }
      return hits;
    } catch (error) {
      if (error.status === 1 && error.stdout === '') return new Map(); // grep found no matches
    }
  }

  function single(where, stem) {
    try {
      return lines(git(['grep', '-lE', '--threads=1', pattern(escapeStem(stem)), '--', ...testPaths(where)])).filter((t) => TEST.test(t));
    } catch {
      return [];
    }
  }

  const byPackage = new Map();
  for (const [where, group] of Map.groupBy(sources, scope)) {
    const stems = [...new Set(group.map(stemOf))];
    byPackage.set(where, batch(where, stems) ?? new Map(stems.map((s) => [s, single(where, s)])));
  }

  const near = [];
  for (const f of sources) {
    const stem = stemOf(f);
    const found = [...(byPackage.get(scope(f)).get(stem) ?? [])];
    const shared = (t) => t.split('/').findIndex((part, i) => part !== f.split('/')[i]);
    near.push(
      ...found.sort((a, b) => Number(basename(b).startsWith(stem)) - Number(basename(a).startsWith(stem)) || shared(b) - shared(a)),
    );
  }
  const all = [...new Set([...own, ...near])];
  return { chosen: all.slice(0, Math.max(MAX_TESTS, own.length)), left: Math.max(0, all.length - Math.max(MAX_TESTS, own.length)) };
}

export function parseCheckArgs(argv = process.argv.slice(2)) {
  return { proveOnMain: argv.includes(PROVE_ON_MAIN_FLAG) };
}

const PARTS = ['lint', 'typecheck', 'test'];
/** `--only test`: one part of the check, for `pnpm test`, `pnpm typecheck` and `pnpm lint` (scripts/whole-repo.mjs). It formats nothing. */
export function onlyPart(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--only');
  if (at < 0) return null;
  if (!PARTS.includes(argv[at + 1])) throw new Error(`--only takes one of ${PARTS.join(', ')}`);
  return argv[at + 1];
}

export function packageConcurrency(env = process.env) {
  return localJobs(env) ?? DEFAULT_PACKAGE_CONCURRENCY;
}

export function oldCodeTargets(dir, tests, touched) {
  const changed = tests.filter((t) => touched.includes(t));
  if (!changed.length) return [];
  const hasSourceChange = touched.some((f) => (packageOf(f) ?? 'tooling') === dir && !TEST.test(f) && /\.[cm]?[jt]sx?$/.test(f));
  return hasSourceChange ? changed : [];
}

export function scheduleOldCode({ dir, tests, touched, proveOnMain, onSkip, onRun }) {
  const changed = oldCodeTargets(dir, tests, touched);
  if (!changed.length) return null;
  if (!proveOnMain) {
    onSkip();
    return null;
  }
  return () => onRun(changed);
}

export async function runBounded(tasks, limit) {
  const concurrency = Math.max(1, limit);
  const results = Array.from({ length: tasks.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        results[i] = await tasks[i]();
      }
    }),
  );
  return results;
}

class OutOfTime extends Error {}

// Each step reports a failure by returning its diagnostic. An empty diagnostic would count as a pass.
export function commandResult(code, signal, out) {
  if (code !== 0 && !out.trim()) out = signal ? `Stopped by ${signal} before producing output` : `Exited with code ${code} without output`;
  return { code: code ?? 1, out };
}

async function main(argv = process.argv.slice(2)) {
  const { proveOnMain } = parseCheckArgs(argv);
  const only = onlyPart(argv);
  const wants = (part) => !only || only === part;
  const started = Date.now();
  const git = (args, env = {}) =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...env },
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'ignore'],
    });

  const base = git(['merge-base', 'HEAD', 'origin/main']).trim();
  const untracked = lines(git(['ls-files', '--others', '--exclude-standard']));
  const touched = [...new Set([...lines(git(['diff', '--name-only', base])), ...untracked])];
  const files = touched.filter((f) => existsSync(join(ROOT, f)));
  if (!touched.length) {
    console.log('✔ nothing changed since main');
    return;
  }

  const concurrency = packageConcurrency();
  const running = new Set();
  const stopAll = () => {
    for (const { pid } of running)
      try {
        process.kill(-pid, 'SIGKILL'); // the group, so nothing it started stays behind
      } catch {} // it just ended by itself
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => (stopAll(), process.exit(1)));
  let over = false;
  setTimeout(() => ((over = true), stopAll()), LIMIT_MS).unref();

  function run(cmd, args, cwd = ROOT, extraEnv = {}) {
    return new Promise((done, stop) => {
      if (over) return stop(new OutOfTime());
      const env = { ...process.env, ...extraEnv, FORCE_COLOR: '0', NO_COLOR: '1' };
      const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      running.add(child);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('error', (e) => done({ code: 1, out: String(e) }));
      child.on('close', (code, signal) => {
        running.delete(child);
        if (over) stop(new OutOfTime());
        else done(commandResult(code, signal, out));
      });
    });
  }

  /** The working tree as a commit nobody sees, because the lint ratchet judges commits. */
  function snapshot() {
    const dir = mkdtempSync(join(tmpdir(), 'check-'));
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    try {
      copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim(), env.GIT_INDEX_FILE); // its file times save reading the whole tree
      git(['add', '-A'], env);
      return git(['commit-tree', git(['write-tree'], env).trim(), '-p', 'HEAD', '-m', 'check']).trim();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const manifest = (dir) => JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
  const packages = [...new Set(touched.map(packageOf))].filter((d) => d && existsSync(join(ROOT, d, 'package.json')));

  const failures = [];
  const fail = (name, problem) => {
    failures.push(name);
    console.log(`✖ ${name}\n${problem}\n`); // at once, so nobody waits for the rest to read it
  };
  const passed = [];
  const notRun = [];
  const late = [];
  async function step(name, work) {
    const at = Date.now();
    try {
      const problem = await work();
      if (problem) fail(name, problem);
      else passed.push(`${name} ${((Date.now() - at) / 1000).toFixed(0)}s`);
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e;
      late.push(name);
    }
  }

  const pretty = files.filter((f) => /\.(?:tsx?|mjs|js|md|json|ya?ml)$/.test(f));
  // A server that left the code keeps its folder for its migrations alone (project-state decision PR #5314): cargo has no such package.
  const crates = [...new Set(touched.map((f) => /^crates\/(?!vendor)([^/]+)\//.exec(f)?.[1]).filter(Boolean))]
    .filter((c) => existsSync(join(ROOT, 'crates', c, 'Cargo.toml')))
    .flatMap((c) => ['-p', c]);
  if (!only && (pretty.length || crates.length))
    await step('format', async () => {
      // A second check revisits every file since main. The commit hook has its own cache.
      const cache = '--cache-location=node_modules/.cache/prettier-write';
      const all = await Promise.all([
        pretty.length ? run(bin('prettier'), ['--write', '--cache', cache, '--log-level', 'warn', ...pretty]) : { out: '' },
        crates.length ? run('cargo', ['fmt', ...crates]) : { out: '' },
      ]);
      return all
        .filter((r) => r.code)
        .map((r) => tail(r.out, 20))
        .join('\n');
    });

  const { chosen, left } = wants('test') ? testsFor(files, git) : { chosen: [], left: 0 };
  const usesVitest = (dir) => /\bvitest\b/.test(manifest(dir).scripts?.test ?? '');
  const isNodeTest = (f) => !packageOf(f) || !usesVitest(packageOf(f)) || /from 'node:test'/.test(readFileSync(join(ROOT, f), 'utf8'));
  const nodeTests = chosen.filter(isNodeTest);
  const vitests = Map.groupBy(
    chosen.filter((f) => !isNodeTest(f)),
    packageOf,
  );

  const needs = only === 'lint' ? [] : neededBuilds({ packages: only === 'test' ? [...vitests.keys()] : packages, touched, root: ROOT });

  const oldCode = [];
  let skippedOldCode = false;
  /** Runs the changed tests on the code as it was on main. One that passes there too doesn't show the fault. */
  async function onOldCode(dir, changed, isVitest, extraEnv = {}) {
    if (over) {
      oldCode.push('no answer in time');
      return;
    }
    const old = mkdtempSync(join(tmpdir(), 'check-old-'));
    try {
      const parts = [dir, 'tooling', 'package.json', 'turbo.json', 'tsconfig.base.json', '.oxlintrc.json'];
      await run('sh', ['-c', `git archive ${base} -- ${[...new Set(parts)].join(' ')} | tar -x -C '${old}'`]);
      for (const at of ['node_modules', `${dir}/node_modules`, `${dir}/dist`])
        if (existsSync(join(ROOT, at)) && !existsSync(join(old, at))) symlinkSync(join(ROOT, at), join(old, at));
      for (const t of changed) {
        mkdirSync(dirname(join(old, t)), { recursive: true });
        copyFileSync(join(ROOT, t), join(old, t));
      }
      if (isVitest) {
        const report = join(old, 'report.json');
        await run(
          bin('vitest'),
          ['run', '--reporter=json', `--outputFile=${report}`, ...changed.map((t) => t.slice(dir.length + 1))],
          join(old, dir),
          extraEnv,
        );
        const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
        const notes = [];
        const failed = testResults.flatMap((f) => f.assertionResults.filter((a) => a.status === 'failed'));
        for (const f of failed.slice(0, 5)) notes.push(`✖ ${f.fullName}\n    ${lines(f.failureMessages[0] ?? '')[0]?.slice(0, 300)}`);
        for (const f of testResults)
          if (!f.assertionResults.length)
            notes.push(`✖ ${basename(f.name)} didn't load there: ${lines(f.message ?? '')[0]?.slice(0, 300)}`);
        const ran = testResults.flatMap((f) => f.assertionResults).filter((a) => a.status === 'passed').length;
        if (!notes.length)
          notes.push(
            `${changed.map((t) => basename(t)).join(' ')}: ${ran ? `all ${ran} tests that run here pass there too, so none of them shows the fault` : 'no test ran here'}`,
          );
        oldCode.push(...notes);
      } else {
        const { out } = await run(process.execPath, ['--test', '--test-reporter=tap', ...changed], old);
        const failed = lines(out).flatMap((l) => /^\s*not ok \d+ - (.*)/.exec(l)?.[1] ?? []);
        oldCode.push(
          ...(failed.length
            ? failed.slice(0, 5).map((f) => `✖ ${f}`)
            : [`${changed.map((t) => basename(t)).join(' ')} passes there too, so it doesn't show the fault`]),
        );
      }
    } catch (e) {
      oldCode.push(e instanceof OutOfTime ? 'no answer in time' : `couldn't run there: ${String(e.message).slice(0, 200)}`);
    } finally {
      rmSync(old, { recursive: true, force: true });
    }
  }

  const toolingOldCodeTask = scheduleOldCode({
    dir: 'tooling',
    tests: nodeTests.filter((t) => !packageOf(t)),
    touched,
    proveOnMain,
    onSkip: () => {
      skippedOldCode = true;
    },
    onRun: (changed) => onOldCode('tooling', changed, false),
  });

  let pages = '';
  await Promise.all([
    // Every time, because a test that moves or a panel anywhere in the app can leave a record behind.
    wants('lint') &&
      step('feature records', async () => {
        // Every sentence of a screen has its Spanish, so a new one there is a new one for people.
        const words = files.filter((f) => f.includes('/speech/app/spanish/'));
        const adds = words.length > 0 && /^\+\s+(['"`]).+\1:/m.test(git(['diff', '-U0', base, '--', ...words]));
        const { code, out } = await run(process.execPath, ['tooling/features/feature.mjs', '--check', ...(adds ? files : [])]);
        pages = code ? '' : (lines(out).find((line) => line.startsWith('(')) ?? '');
        return code && out.trim();
      }),
    wants('lint') &&
      step('lint', async () => {
        const { code, out } = await run(process.execPath, [
          'tooling/ci/lint-ratchet.mjs',
          '--rules-ref',
          'origin/main',
          '--head',
          snapshot(),
        ]);
        return (
          code &&
          lines(out.slice(Math.max(0, out.indexOf('✖'))))
            .slice(0, 40)
            .join('\n')
        );
      }),
    (async () => {
      if (needs.length) {
        await step('build of what it depends on', async () => {
          const filters = needs.map((n) => `--filter=${n}`);
          const local = localTurboOptions({ cwd: ROOT });
          const build = () => run(bin('turbo'), ['run', 'build', '--output-logs=errors-only', ...local.args, ...filters], ROOT, local.env);
          const remaining = LIMIT_MS - (Date.now() - started);
          const { code, out } = await withBuildCache(ROOT, needs, { ...process.env, ...local.env }, build, Math.min(15_000, remaining));
          const errors = lines(out).filter((l) => /error TS\d+/.test(l));
          return code && (errors.slice(0, 25).join('\n') || tail(out, 25));
        });
        if (!passed.some((p) => p.startsWith('build'))) return late.push('types and tests, which need that build');
      }
      const builtEnv = { [ENSURE_BUILT_DONE_ENV]: '1' };
      const typecheckTasks = packages
        .filter((dir) => wants('typecheck') && manifest(dir).scripts?.typecheck)
        .map(
          (dir) => () =>
            step(`types ${dir.split('/')[1]}`, async () => {
              const { code, out } = await executeTypecheck({
                script: manifest(dir).scripts?.typecheck,
                dir,
                root: ROOT,
                extraEnv: builtEnv,
                run,
              });
              const errors = [...new Set(lines(out).filter((l) => /error TS\d+|NEW type error|^\s+src\//.test(l)))];
              return code && (errors.slice(0, 25).join('\n') || tail(out, 25));
            }),
        );
      const vitestTasks = [...vitests].map(
        ([dir, tests]) =>
          () =>
            step(`tests ${tests.map((t) => basename(t)).join(' ')}`, async () => {
              const { code, out } = await run(
                bin('vitest'),
                ['run', ...tests.map((t) => t.slice(dir.length + 1))],
                join(ROOT, dir),
                builtEnv,
              );
              const skipped = /^\s*Tests .*?(\d+) skipped/m.exec(out)?.[1];
              if (skipped) notRun.push(`${skipped} in ${dir}`);
              return (
                code &&
                lines(out.slice(Math.max(0, out.search(/ FAIL |Error/))))
                  .slice(0, 70)
                  .join('\n')
              );
            }),
      );
      // The list of what each screen tells renews itself for the files that changed, and never by a line that breaks its law.
      const screens = only ? [] : screensIn(touched);
      if (screens.length)
        vitestTasks.unshift(() =>
          step('figures under their words', async () => {
            const law = 'src/next/laws-source.test.ts',
              at = join(ROOT, 'apps/customer', law),
              was = readFileSync(at, 'utf8');
            const { code, out } = await run(bin('vitest'), ['run', law], join(ROOT, 'apps/customer'), {
              ...builtEnv,
              TOLD: 'renew',
              TOLD_FILES: screens.join(' '),
            });
            if (readFileSync(at, 'utf8') !== was) console.log(`Renewed for the files you changed, commit it too: apps/customer/${law}\n`);
            return (
              code &&
              lines(out.slice(Math.max(0, out.search(/ FAIL |Error/))))
                .slice(0, 40)
                .join('\n')
            );
          }),
        );
      const oldCodeTasks = [...vitests]
        .map(([dir, tests]) =>
          scheduleOldCode({
            dir,
            tests,
            touched,
            proveOnMain,
            onSkip: () => {
              skippedOldCode = true;
            },
            onRun: (changed) => onOldCode(dir, changed, true, builtEnv),
          }),
        )
        .filter(Boolean);
      await runBounded([...typecheckTasks, ...vitestTasks, ...oldCodeTasks], concurrency);
    })(),
    toolingOldCodeTask?.(),
    nodeTests.length &&
      step(`tests ${nodeTests.map((t) => basename(t)).join(' ')}`, async () => {
        const { code, out } = await run(process.execPath, ['--test', '--test-reporter=dot', ...nodeTests]);
        return code && tail(out, 60);
      }),
    !only &&
      crates.length &&
      step(`rust ${crates.filter((c) => c !== '-p').join(' ')}`, async () => {
        const { code, out } = await run('cargo', ['clippy', ...crates, '--all-targets', '--locked', '--quiet', '--', '-D', 'warnings']);
        return code && tail(out, 50);
      }),
  ]);

  if (oldCode.length) console.log(`On the code as it is on main, the changed tests say:\n  ${oldCode.join('\n  ')}\n`);
  if (skippedOldCode) console.log(PROVE_ON_MAIN_HINT);
  if (notRun.length) console.log(`(tests skipped in this run: ${notRun.join(', ')})`);
  const played = bombadilHint(files);
  if (played) console.log(played);
  if (pages) console.log(pages);
  if (left) console.log(`(${left} more test files import what you changed; CI runs them)`);
  if (late.length) console.log(`(not finished in ${LIMIT_MS / 1000} s on this machine, so not checked: ${late.join(' · ')}; CI runs it)`);
  console.log(
    `${failures.length ? '✖' : late.length ? '…' : '✔'} ${files.length} file(s) · passed: ${passed.join(' · ') || 'nothing'} · ${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  process.exitCode = failures.length ? 1 : 0;
}

/** The screens' own files that changed, by the names `laws-source.test.ts` knows them by. */
const NEXT = 'apps/customer/src/next/';
export const screensIn = (files) =>
  files
    .filter((f) => f.startsWith(NEXT) && /\.tsx?$/.test(f) && !/\.(?:test|testkit|fixtures)\.|\/recorded\//.test(f))
    .map((f) => f.slice(NEXT.length))
    .filter((f) => /^(?:ui|live)\//.test(f));

const isDirectRun =
  Boolean(process.argv[1]) && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isDirectRun) await main();
