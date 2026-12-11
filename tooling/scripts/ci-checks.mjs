#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const ACTION = '.github/actions/test-infra/action.yml';
const TEST_ENV = 'tooling/ci/test-env.sh';
const BOOTSTRAP = 'tooling/infra/postgres-init/02-intafaced-test-db.sh';

export const WALKS = /\breaddirSync\b|\bopendirSync\b|\bglobSync\b|\bls-files\b|\bdeclaredRoutes\b/;
export const READS_SOURCE = /\\?\.tsx?(?:\?|\$|['"`)\]|])|\bts\|tsx\b/;
export const IS_VITEST_FILE = /\.test\.tsx?$/;
export const ruleTest = (path, text) => IS_VITEST_FILE.test(path) && WALKS.test(text) && READS_SOURCE.test(text);

export const LOCAL_KEYS = /^(REQUIRE_POSTGRES|TEST_DATABASE_URL(_[A-Z0-9_]+)?)$/;

export function ciTestEnv(step) {
  const env = {};
  for (const m of step.matchAll(/echo '([A-Z0-9_]+)=([^']*)'/g)) env[m[1]] = m[2];
  const loop = step.match(/for pair in ([^;]+);\s*do\s+echo "TEST_DATABASE_URL_\$\{pair%%:\*\}=([^"]+)"/);
  if (!loop) throw new Error(`${TEST_ENV}: the per-service TEST_DATABASE_URL loop changed shape`);
  for (const pair of loop[1].replace(/\\\n/g, ' ').trim().split(/\s+/)) {
    const [key, role] = pair.split(':');
    env[`TEST_DATABASE_URL_${key}`] = loop[2].replaceAll('${pair##*:}', role);
  }
  if (!env.TEST_DATABASE_URL || env.REQUIRE_POSTGRES !== '1') throw new Error(`${TEST_ENV}: no TEST_DATABASE_URL or REQUIRE_POSTGRES`);
  const local = {};
  const skipped = [];
  for (const [k, v] of Object.entries(env))
    if (LOCAL_KEYS.test(k)) local[k] = v;
    else skipped.push(k);
  return { env: local, skipped };
}

export function ciSchemaProof(actionText) {
  const expected = actionText.match(/expected=(\d+)/);
  const list = actionText.match(/nspname IN \(([^)]+)\)/);
  if (!expected || !list) throw new Error(`${ACTION}: the schema proof changed shape`);
  return { expected: Number(expected[1]), inList: list[1] };
}

export function touchedPackages(tested, files) {
  return tested.map((p) => ({ ...p, own: files.filter((f) => f.startsWith(`${p.directory}/`)) })).filter((p) => p.own.length > 0);
}

const listDir = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

export function ciNode(
  nodeVersionText,
  current = process.versions.node,
  exists = existsSync,
  { env = process.env, home = env.HOME || homedir(), list = listDir } = {},
) {
  const want = String(nodeVersionText).trim().split('.')[0];
  if (!/^\d+$/.test(want)) return { error: `.node-version reads "${String(nodeVersionText).trim()}"` };
  if (current.split('.')[0] === want) return { bin: null, want };
  const nvm = join(home, '.nvm', 'versions', 'node');
  const nvmBins = list(nvm)
    .filter((name) => name.startsWith(`v${want}.`))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => join(nvm, name, 'bin'));
  const bin = [env.CI_NODE_BIN, `/opt/homebrew/opt/node@${want}/bin`, ...nvmBins].filter(Boolean).find((dir) => exists(`${dir}/node`));
  return bin
    ? { bin, want }
    : {
        error: `CI runs Node ${want} and this machine has ${current}: brew install node@${want} (macOS), nvm install ${want} (Linux), or set CI_NODE_BIN`,
      };
}

const git = (args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

function changedFiles(mergeBase) {
  const tracked = git(['diff', '--name-only', '--no-renames', mergeBase]);
  const untracked = git(['ls-files', '--others', '--exclude-standard']);
  return [...new Set((tracked + '\n' + untracked).split('\n').filter(Boolean))].sort();
}

export const runDatabase = (pid = process.pid, now = Date.now()) => `intafaced_run_${pid}_${now.toString(36)}_test`;

export function withLock(dir, fn, { waitMs = 20 * 60_000, staleMs = 15 * 60_000 } = {}) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(dir);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(dir).mtimeMs > staleMs) rmSync(dir, { recursive: true, force: true });
      } catch {
      }
      if (Date.now() > until) throw new Error(`waited ${Math.round(waitMs / 60_000)} minutes for ${dir}`);
      Atomics.wait(pause, 0, 0, 250);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * External: CI's Postgres (postgres:16-alpine, musl) sorts text byte by byte, as collation C does; a Mac's en_US.UTF-8 doesn't
 * ('default' before 'Rig-A'), so a test's ORDER BY reads differently here (svc-mining-pool reads.db.test, #8211's
 * replay, 13 Nov). This run's own database is made collating C (bootstrapScript). The suites' own databases
 * (packages/db createTestDatabase) are made from template1, which this can't reach: a template1 that isn't C is a
 * warning, never a refused push (a machine setting is not a fault in the push). Null when it is C.
 */
export function collationWarning(datcollate) {
  return String(datcollate).trim() === 'C'
    ? null
    : `this Postgres's template1 collates ${String(datcollate).trim() || '(unknown)'}, CI's C: a test that sorts text may read differently here than in CI. ` +
        `To match CI (template1 holds nothing of its own): psql -d postgres -c "ALTER DATABASE template1 IS_TEMPLATE false" -c "DROP DATABASE template1" -c "CREATE DATABASE template1 TEMPLATE template0 LOCALE 'C' IS_TEMPLATE true"`;
}

export function bootstrapScript(text, db) {
  const create = "'CREATE DATABASE intafaced_test OWNER intafaced'";
  if (!text.includes(create)) throw new Error(`${BOOTSTRAP}: its CREATE DATABASE line changed shape`);
  return text
    .replace(create, "'CREATE DATABASE intafaced_test OWNER intafaced TEMPLATE template0 LC_COLLATE ''C'' LC_CTYPE ''C'''")
    .replaceAll('intafaced_test', db);
}

export const NEEDS_CHAIN = /\b(REQUIRE_EVM_CHAIN|PROTOCOL_RPC_URL|INDEXER_RPC_URL|INDEXER_REORG_RPC_URL)\b|127\.0\.0\.1:854[56]/;

const RUN_ALL_CONFIG = /config\.[cm]?[jt]s$/;

export function packageTestCommand(script, targets, exclude = []) {
  const q = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
  const narrowed = `vitest related --run --passWithNoTests --maxWorkers=2 ${exclude.map((f) => `--exclude ${q(f)}`).join(' ')} ${targets.map(q).join(' ')}`;
  const runAll = (part) => /^node\s+\S*tooling\/vitest\/run-all\.mjs\s/.test(part);
  if (!/(^|&&\s*)vitest run\b/.test(script) && !script.split(/\s*&&\s*/).some(runAll)) return script;
  return script
    .split(/\s*&&\s*/)
    .map((part) => {
      if (/^vitest run\b/.test(part)) return `${narrowed} ${part.slice('vitest run'.length).trim()}`.trim();
      if (!runAll(part)) return part;
      const args = part.split(/\s+/).slice(2);
      const rest = args.filter((a) => !RUN_ALL_CONFIG.test(a)).join(' ');
      return args
        .filter((a) => RUN_ALL_CONFIG.test(a))
        .map((c) => `${narrowed} --config ${c} ${rest}`.trim())
        .join(' && ');
    })
    .join(' && ');
}

export function gatesVerdict(status, output) {
  if (status === 0) return { ok: true };
  const red = [...output.matchAll(/^ {2}✖ (\S+) +\d+ms/gm)].map((m) => m[1]);
  const block = /TOOLING TESTS FAILED — \d+ of \d+ files: 0 failed, 0 cancelled, [^\n]*\n((?: {2}✖ [^\n]*\n?)+)/.exec(output);
  const timedOut =
    !!block &&
    block[1]
      .trim()
      .split('\n')
      .every((l) => /^✖ \S+: (stopped after \d+ s, its limit|not run: the whole run reached its limit)/.test(l.trim()));
  if (red.length === 1 && red[0] === 'tooling-tests' && timedOut && !/^\s*not ok \d+/m.test(output))
    return { ok: true, notChecked: 'the tooling tests ran past their 300 s limit on this machine: not checked here, CI will' };
  return { ok: false };
}

export function runGates(cmd, args, opts, write = (t) => process.stdout.write(t)) {
  const r = spawnSync(cmd, args, { ...opts, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  write(output);
  return gatesVerdict(r.status, output);
}

export const runBorn = (name) => {
  const m = /^intafaced_run_\d+_([0-9a-z]+)_test$/.exec(name);
  return m ? parseInt(m[1], 36) : NaN;
};

export function isolate(env, db) {
  const out = {};
  for (const [k, v] of Object.entries(env)) out[k] = k.startsWith('TEST_DATABASE_URL') ? v.replace(/\/intafaced_test$/, `/${db}`) : v;
  return out;
}

function prepareDatabase(env, actionText, run, cleanEnv, log) {
  const url = new URL(env.TEST_DATABASE_URL);
  const db = url.pathname.slice(1);
  const pg = {
    ...cleanEnv,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGCONNECT_TIMEOUT: '30',
  };
  const psql = (sql, dbname = 'postgres') =>
    spawnSync('psql', ['-d', dbname, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { env: pg, encoding: 'utf8' });
  const drop = () => psql(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
  const collate = psql("SELECT datcollate FROM pg_database WHERE datname = 'template1'");
  const warning = collate.status === 0 ? collationWarning(collate.stdout) : null;
  if (warning) log(`  ⚠ ${warning}`);
  let script;
  try {
    script = bootstrapScript(readFileSync(join(ROOT, BOOTSTRAP), 'utf8'), db);
  } catch (e) {
    return { error: e.message };
  }
  const boot = withLock(join(realpathSync(tmpdir()), 'intafaced-ci-checks-db.lock'), () => {
    const old = psql("SELECT datname FROM pg_database WHERE datname LIKE 'intafaced\\_run\\_%\\_test'");
    for (const name of String(old.stdout).split('\n').filter(Boolean)) {
      const born = runBorn(name);
      if (Number.isFinite(born) && Date.now() - born > 24 * 3600_000) psql(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
    return run('bash', ['-c', script], {
      env: { ...pg, POSTGRES_USER: pg.PGUSER, POSTGRES_DB: 'postgres' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
  });
  if (boot.status !== 0) {
    drop();
    return {
      error:
        `the test database at ${url.host} is not reachable or could not be made (${String(boot.stderr ?? '')
          .trim()
          .slice(0, 200)}). ` +
        `CI's tests need Postgres 16 there with the role ${pg.PGUSER} (CI's test credentials, in ${TEST_ENV}); on the Mac: brew services start postgresql@16`,
    };
  }
  log(`  test database: ${db} (this run's own, made by ${BOOTSTRAP}; dropped at the end)`);
  const { expected, inList } = ciSchemaProof(actionText);
  const count = psql(`SELECT count(*) FROM pg_namespace WHERE nspname IN (${inList});`, db);
  if (Number(String(count.stdout).trim()) !== expected) {
    drop();
    return { error: `${db} has ${String(count.stdout).trim() || 'no'} of ${expected} service schemas after the bootstrap` };
  }
  const probe = run('node', ['tooling/ci/assert-test-db-env.mjs'], { env: { ...pg, ...env } });
  if (probe.status !== 0) {
    drop();
    return { error: 'tooling/ci/assert-test-db-env.mjs refused the test database URLs (above)' };
  }
  return { drop };
}

function turboPackages(task, filters, env) {
  const dry = spawnSync('pnpm', ['turbo', 'run', task, ...filters, '--dry=json'], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    maxBuffer: 64 << 20,
  });
  if (dry.status !== 0) return null;
  const { tasks } = JSON.parse(dry.stdout);
  return tasks.filter((t) => t.task === task && t.package !== '//').map((t) => ({ name: t.package, directory: t.directory }));
}

export async function runCiChecks({ base = 'origin/main', list = false, log = console.log } = {}) {
  if (process.env.CI) return { ok: true, summary: 'in CI: its own jobs are the run' };
  const { affectedFilters, buildFilters, classify, readEdges } = await import(new URL('../ci/ci-affected.mjs', import.meta.url));
  let mergeBase;
  try {
    mergeBase = git(['merge-base', 'HEAD', base]).trim();
  } catch {
    return { ok: false, summary: `no merge-base with ${base}: fetch it (git fetch origin main) and run again` };
  }
  const files = changedFiles(mergeBase);
  const flags = classify(files);
  if (!flags.full && !flags.affected && !files.length) return { ok: true, summary: 'nothing changed' };

  const node = ciNode(readFileSync(join(ROOT, '.node-version'), 'utf8'));
  if (node.error) return { ok: false, summary: node.error };
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const baseEnv = node.bin ? { ...clean, PATH: `${node.bin}:${clean.PATH}` } : clean;
  const run = (cmd, args, opts = {}) =>
    spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts, env: opts.env ? { ...opts.env, PATH: baseEnv.PATH } : baseEnv });

  if (!existsSync(join(ROOT, 'node_modules', '.bin', 'turbo'))) {
    log('  no node_modules here: pnpm install --frozen-lockfile --prefer-offline (as CI does first)');
    if (run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline']).status !== 0)
      return { ok: false, summary: 'pnpm install --frozen-lockfile failed (above); CI installs the same way' };
  }
  const edges = readEdges();
  const filters = affectedFilters(files, edges, mergeBase).map((f) => `--filter=${f}`);
  const buildArgs = buildFilters(files, edges, mergeBase).map((f) => `--filter=${f}`);
  const actionText = readFileSync(join(ROOT, ACTION), 'utf8');
  const { env, skipped } = ciTestEnv(readFileSync(join(ROOT, TEST_ENV), 'utf8'));
  log(`  CI's checks on Node ${node.want}: ${filters.join(' ')}`);
  log(
    `  left to CI: ${skipped.join(', ')}; the tests of the packages that hold no changed file (built and typechecked here); the test files no change reaches; the guards that read the pull request (test-diff, journey baseline, journey list, reach map); the deployment tests and the tooling tests that need a full build`,
  );

  const tested = flags.full || flags.affected ? turboPackages('test', filters, baseEnv) : [];
  if (tested === null) return { ok: false, summary: 'turbo could not list the packages CI would test' };
  const chain = spawnSync(
    'curl',
    [
      '-s',
      '--max-time',
      '2',
      '-H',
      'content-type: application/json',
      '-d',
      '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}',
      'http://127.0.0.1:8545',
    ],
    { encoding: 'utf8' },
  );
  const hasChain = chain.status === 0 && /"result"/.test(chain.stdout);
  const leftToCi = [];
  const touched = touchedPackages(tested, files);
  const plan = touched.map(({ name, directory, own: ownFiles }) => {
    const own = git(['ls-files', directory]).split('\n').filter(Boolean);
    const tests = own.filter((f) => IS_VITEST_FILE.test(f)).map((f) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
    const rules = tests.filter(({ f, text }) => ruleTest(f, text)).map(({ f }) => join(ROOT, f));
    const exclude = hasChain ? [] : tests.filter(({ text }) => NEEDS_CHAIN.test(text)).map(({ f }) => f.slice(directory.length + 1));
    leftToCi.push(...exclude.map((f) => `${directory}/${f}`));
    const script = JSON.parse(readFileSync(join(ROOT, directory, 'package.json'), 'utf8')).scripts?.test ?? 'vitest run';
    const changed = ownFiles.map((f) => join(ROOT, f));
    return {
      name,
      directory,
      changed,
      targets: [...changed, ...rules],
      command: packageTestCommand(script, [...changed, ...rules], exclude),
    };
  });
  if (leftToCi.length) log(`  left to CI (they need its EVM chain; none answers on 127.0.0.1:8545 here): ${leftToCi.join(', ')}`);
  if (tested.length > plan.length)
    log(`  tests here: ${plan.length} of the ${tested.length} packages CI tests (those holding a changed file); the rest are CI's`);
  if (list) {
    for (const p of plan)
      log(`  ${p.name}: related to ${p.changed.length} changed files, plus ${p.targets.length - p.changed.length} rule tests`);
    return { ok: true, summary: `${plan.length} packages` };
  }

  const results = [];
  const step = (name, ok, why) => {
    results.push({ name, ok });
    log(`  ${ok ? '✓' : '✖'} ${name}${ok ? '' : `: ${why}`}`);
  };

  const notChecked = [];
  const gates = runGates('node', ['tooling/ci/gates.mjs', '--changed', '--base', base], { cwd: ROOT, env: baseEnv });
  if (gates.notChecked) {
    notChecked.push(gates.notChecked);
    log(`  ~ gates: ${gates.notChecked}`);
  } else step('gates', gates.ok, 'a doctrine gate (above)');
  let drift = null;
  try {
    drift = git(['show', 'origin/main:tooling/ci/look-drift.mjs']);
  } catch {
  }
  const driftScript = drift
    ? join(realpathSync(mkdtempSync(join(tmpdir(), 'look-drift-'))), 'look-drift.mjs')
    : join(ROOT, 'tooling/ci/look-drift.mjs');
  if (drift) writeFileSync(driftScript, drift);
  const look = existsSync(driftScript) ? run('node', [driftScript], { env: { ...baseEnv, GUARD_BASE: mergeBase } }) : { status: 0 };
  step('look drift', look.status === 0, 'a raw look value or physical side on a changed line (above)');

  const pattern = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts['format:check']?.match(/\{([^}]+)\}/);
  if (!pattern) step('format', false, "package.json's format:check changed shape: run `pnpm format:check`");
  else {
    const exts = pattern[1].split(',');
    const toCheck = files.filter((f) => exts.some((e) => f.endsWith(`.${e}`)) && existsSync(join(ROOT, f)));
    const fmt = toCheck.length ? run('pnpm', ['exec', 'prettier', '--check', ...toCheck]) : { status: 0 };
    step('format', fmt.status === 0, 'prettier (above): `pnpm exec prettier --write <file>`');
  }

  if (!flags.full && !flags.affected) {
    step('build, typecheck, tests', true);
  } else {
    const dirty = () => new Set(git(['diff', '--name-only']).split('\n').filter(Boolean));
    const before = dirty();
    const build = run('pnpm', ['turbo', 'run', 'build', '--output-logs=errors-only', ...buildArgs]);
    const touched = [...dirty()].filter((f) => !before.has(f));
    if (touched.length) git(['checkout', '--', ...touched]);
    step('build', build.status === 0, 'the build failed (above)');
    const types = run('pnpm', ['turbo', 'run', 'typecheck', '--continue', '--output-logs=errors-only', ...filters]);
    step('typecheck', types.status === 0, 'type errors (above)');

    const runEnv = isolate(env, runDatabase());
    const db = prepareDatabase(runEnv, actionText, run, baseEnv, log);
    if (db.error) step('tests', false, db.error);
    else if (
      build.status !== 0 &&
      run('pnpm', ['turbo', 'run', 'build', '--output-logs=errors-only', ...filters, '--filter=!./apps/*']).status !== 0
    ) {
      db.drop();
      step('tests', false, 'not run: they need the build of the packages they test, which failed');
    } else {
      const red = [];
      try {
        for (const { name, directory, command } of plan) {
          const t = run('pnpm', ['exec', 'sh', '-c', command], {
            cwd: join(ROOT, directory),
            env: { ...baseEnv, ...runEnv, TZ: 'UTC', FORCE_COLOR: process.env.FORCE_COLOR ?? '0' },
          });
          if (t.status !== 0) red.push(name);
        }
      } finally {
        db.drop();
      }
      step('tests', red.length === 0, `red in ${red.join(', ')} (above)`);
    }
  }

  const red = results.filter((r) => !r.ok).map((r) => r.name);
  return red.length
    ? { ok: false, summary: `red on CI's own ${red.join(', ')}: CI fails the same way, so fix it before you push` }
    : {
        ok: true,
        summary: `CI's gates, format, build, typecheck and tests passed here${notChecked.length ? `; ${notChecked.join('; ')}` : ''}`,
      };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const at = process.argv.indexOf('--base');
  const res = await runCiChecks({ base: at > 0 ? process.argv[at + 1] : 'origin/main', list: process.argv.includes('--list') });
  console.log(`${res.ok ? '✓' : '✖'} CI's checks: ${res.summary}`);
  process.exit(res.ok ? 0 : 1);
}
