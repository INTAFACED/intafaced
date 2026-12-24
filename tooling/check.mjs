#!/usr/bin/env node
// `pnpm check`: formats what you changed since main, then lints, typechecks and tests exactly that, side by side. It prints only what is wrong.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtPackagesOf } from './scripts/ensure-built.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_TESTS = 8;
const LIMIT_MS = 110_000; // an agent's shell gives up after 120 s, and an answer has to come on a busy machine too; CI runs everything again
const started = Date.now();
const lines = (text) => text.split('\n').filter(Boolean);
const git = (args, env = {}) =>
  execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
const bin = (name) => join(ROOT, 'node_modules', '.bin', name);

class OutOfTime extends Error {}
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

function run(cmd, args, cwd = ROOT) {
  return new Promise((done, stop) => {
    if (over) return stop(new OutOfTime());
    const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' };
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    running.add(child);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (e) => done({ code: 1, out: String(e) }));
    child.on('close', (code) => {
      running.delete(child);
      if (over) stop(new OutOfTime());
      else done({ code: code ?? 1, out });
    });
  });
}

const base = git(['merge-base', 'HEAD', 'origin/main']).trim();
const untracked = lines(git(['ls-files', '--others', '--exclude-standard']));
const touched = [...new Set([...lines(git(['diff', '--name-only', base])), ...untracked])];
const files = touched.filter((f) => existsSync(join(ROOT, f)));
if (!touched.length) {
  console.log('✔ nothing changed since main');
  process.exit(0);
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

const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const packageOf = (f) => /^(?:apps|packages|services)\/[^/]+(?=\/)/.exec(f)?.[0];
const manifest = (dir) => JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
const packages = [...new Set(touched.map(packageOf))].filter((d) => d && existsSync(join(ROOT, d, 'package.json')));

/** The changed tests, and the ones that import a changed file: those nearest to it first. */
function testsFor() {
  const own = files.filter((f) => TEST.test(f));
  const near = [];
  for (const f of files) {
    if (TEST.test(f) || !/\.[cm]?[jt]sx?$/.test(f)) continue;
    const stem = basename(f).replace(/\.[cm]?[jt]sx?$/, '');
    const where = packageOf(f) ?? 'tooling';
    let found = [];
    try {
      found = lines(
        git([
          'grep',
          '-lE',
          `(from|import|mock|importActual)[( ]*['"]([^'"]*/)?${stem.replace(/[.+$]/g, '\\$&')}(\\.[cm]?[jt]sx?)?['"]`,
          '--',
          where,
        ]),
      ).filter((t) => TEST.test(t));
    } catch {} // none names it
    const shared = (t) => t.split('/').findIndex((part, i) => part !== f.split('/')[i]);
    near.push(
      ...found.sort((a, b) => Number(basename(b).startsWith(stem)) - Number(basename(a).startsWith(stem)) || shared(b) - shared(a)),
    );
  }
  const all = [...new Set([...own, ...near])];
  return { chosen: all.slice(0, Math.max(MAX_TESTS, own.length)), left: Math.max(0, all.length - Math.max(MAX_TESTS, own.length)) };
}

const tail = (text, n) => lines(text).slice(-n).join('\n');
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
const crates = [...new Set(touched.map((f) => /^crates\/(?!vendor)([^/]+)\//.exec(f)?.[1]).filter(Boolean))].flatMap((c) => ['-p', c]);
if (pretty.length || crates.length)
  await step('format', async () => {
    const all = await Promise.all([
      pretty.length ? run(bin('prettier'), ['--write', '--log-level', 'warn', ...pretty]) : { out: '' },
      crates.length ? run('cargo', ['fmt', ...crates]) : { out: '' },
    ]);
    return all
      .filter((r) => r.code)
      .map((r) => tail(r.out, 20))
      .join('\n');
  });

const { chosen, left } = testsFor();
const usesVitest = (dir) => /\bvitest\b/.test(manifest(dir).scripts?.test ?? '');
const isNodeTest = (f) => !packageOf(f) || !usesVitest(packageOf(f)) || /from 'node:test'/.test(readFileSync(join(ROOT, f), 'utf8'));
const nodeTests = chosen.filter(isNodeTest);
const vitests = Map.groupBy(
  chosen.filter((f) => !isNodeTest(f)),
  packageOf,
);

const needs = packages.flatMap((dir) => [...builtPackagesOf(join(ROOT, dir)).keys()]);

const oldCode = [];
/** Runs the changed tests on the code as it was on main. One that passes there too doesn't show the fault. */
async function onOldCode(dir, tests, isVitest) {
  const changed = tests.filter((t) => touched.includes(t));
  if (!changed.length || !touched.some((f) => (packageOf(f) ?? 'tooling') === dir && !TEST.test(f) && /\.[cm]?[jt]sx?$/.test(f))) return;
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
      );
      const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
      const failed = testResults.flatMap((f) => f.assertionResults.filter((a) => a.status === 'failed'));
      for (const f of failed.slice(0, 5)) oldCode.push(`✖ ${f.fullName}\n    ${lines(f.failureMessages[0] ?? '')[0]?.slice(0, 300)}`);
      for (const f of testResults)
        if (!f.assertionResults.length)
          oldCode.push(`✖ ${basename(f.name)} didn't load there: ${lines(f.message ?? '')[0]?.slice(0, 300)}`);
      const ran = testResults.flatMap((f) => f.assertionResults).filter((a) => a.status === 'passed').length;
      if (!oldCode.length)
        oldCode.push(
          `${changed.map((t) => basename(t)).join(' ')}: ${ran ? `all ${ran} tests that run here pass there too, so none of them shows the fault` : 'no test ran here'}`,
        );
    } else {
      const { out } = await run('node', ['--test', '--test-reporter=tap', ...changed], old);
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

/** What the issue of this branch asks, in its own words: by now they are far behind whoever wrote the change. */
async function asked() {
  const number =
    /(?:^|[/-])(\d{3,6})(?=$|[-/])/.exec(git(['branch', '--show-current']).trim())?.[1] ??
    /#(\d{3,6})\b/.exec(git(['log', '--format=%B', `${base}..HEAD`]))?.[1];
  if (!number) return '';
  const { code, out } = await run('gh', ['api', `repos/INTAFACED/intafaced/issues/${number}`, '--jq', '.title, .body']).catch(() => ({
    code: 1,
  }));
  if (code) return '';
  const [title, ...body] = out.replace(/^>.*$/gm, '').trim().split('\n');
  const heading = /^(?:#+ |\*\*)/;
  const parts = body.join('\n').split(/\n\s*\n/);
  let inside = false;
  const wanted = parts.filter((part) => {
    if (heading.test(part.trim())) inside = /should|expected|done when|fix(?:ed)? when/i.test(part.trim().split('\n')[0].slice(0, 60));
    return inside || /^done when/i.test(part.trim());
  });
  return `#${number} ${title}\n${(wanted.length ? wanted : parts).join('\n').trim().slice(0, 1800)}`;
}

const [issue] = await Promise.all([
  asked(),
  step('lint', async () => {
    const { code, out } = await run('node', ['tooling/ci/lint-ratchet.mjs', '--rules-ref', 'origin/main', '--head', snapshot()]);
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
        const filters = [...new Set(needs)].map((n) => `--filter=${n}`);
        const { code, out } = await run(bin('turbo'), ['run', 'build', '--output-logs=errors-only', ...filters]);
        const errors = lines(out).filter((l) => /error TS\d+/.test(l));
        return code && (errors.slice(0, 25).join('\n') || tail(out, 25));
      });
      if (!passed.some((p) => p.startsWith('build'))) return late.push('types and tests, which need that build');
    }
    await Promise.all([
      ...packages
        .filter((dir) => manifest(dir).scripts?.typecheck)
        .map((dir) =>
          step(`types ${dir.split('/')[1]}`, async () => {
            const { code, out } = await run('pnpm', ['run', '--silent', 'typecheck'], join(ROOT, dir));
            const errors = [...new Set(lines(out).filter((l) => /error TS\d+|NEW type error|^\s+src\//.test(l)))];
            return code && (errors.slice(0, 25).join('\n') || tail(out, 25));
          }),
        ),
      ...[...vitests].map(([dir, tests]) => onOldCode(dir, tests, true)),
      ...[...vitests].map(([dir, tests]) =>
        step(`tests ${tests.map((t) => basename(t)).join(' ')}`, async () => {
          const { code, out } = await run(bin('vitest'), ['run', ...tests.map((t) => t.slice(dir.length + 1))], join(ROOT, dir));
          const skipped = /^\s*Tests .*?(\d+) skipped/m.exec(out)?.[1];
          if (skipped) notRun.push(`${skipped} in ${dir}`);
          return (
            code &&
            lines(out.slice(Math.max(0, out.search(/ FAIL |Error/))))
              .slice(0, 70)
              .join('\n')
          );
        }),
      ),
    ]);
  })(),
  onOldCode(
    'tooling',
    nodeTests.filter((t) => !packageOf(t)),
    false,
  ),
  nodeTests.length &&
    step(`tests ${nodeTests.map((t) => basename(t)).join(' ')}`, async () => {
      const { code, out } = await run('node', ['--test', '--test-reporter=dot', ...nodeTests]);
      return code && tail(out, 60);
    }),
  crates.length &&
    step(`rust ${crates.filter((c) => c !== '-p').join(' ')}`, async () => {
      const { code, out } = await run('cargo', ['clippy', ...crates, '--all-targets', '--locked', '--quiet', '--', '-D', 'warnings']);
      return code && tail(out, 50);
    }),
]);

if (oldCode.length) console.log(`On the code as it is on main, the changed tests say:\n  ${oldCode.join('\n  ')}\n`);
if (notRun.length)
  console.log(`(tests that skipped themselves here, mostly for want of a test database: ${notRun.join(', ')}; CI runs them)`);
if (left) console.log(`(${left} more test files import what you changed; CI runs them)`);
if (late.length) console.log(`(not finished in ${LIMIT_MS / 1000} s on this machine, so not checked: ${late.join(' · ')}; CI runs it)`);
console.log(
  `${failures.length ? '✖' : late.length ? '…' : '✔'} ${files.length} file(s) · passed: ${passed.join(' · ') || 'nothing'} · ${((Date.now() - started) / 1000).toFixed(0)} s`,
);
if (issue && !failures.length)
  console.log(`\nWhat was asked, once more. Which case named here, or next to it, does the change still miss?\n${issue}`);
process.exitCode = failures.length ? 1 : 0;
