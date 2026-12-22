#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { plan as runAllPlan } from '../vitest/run-all.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

const ROOT = process.cwd();
const REPORTER = fileURLToPath(new URL('./bug-test-base-reporter.mjs', import.meta.url));

export const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const JOURNEY = /\.pw\.[cm]?[jt]s$/;
const JAVA_TEST = /(?:^|\/)src\/test\/java\/.+\.java$/;
const TEST_HELPER = /\.(?:test-util|testkit)\.[cm]?[jt]sx?$/;
const TEST_DIRS = new Set(['__tests__', '__fixtures__', '__snapshots__', 'fixtures', 'tests', 'test', 'render-record']);
export const OWN_CHECK = /^(?:AssertionError|TestingLibraryElementError)\b/;
// External: Vitest re-stacks a failed `rejects`/`resolves` matcher on the Error its getter made, so the first line says `Error:`
// and the first frame is that getter (#11484). A promise that rejected where the test awaited a value is the code
// throwing, judged as a thrown error is.
const ASYNC_MATCHER = /^\s*at \S*__VITEST_(?:REJECTS|RESOLVES)__\b/;
const REJECTED_NOT_RESOLVED = /^Error: promise rejected .* instead of resolving$/;
const PROPERTY_FAILED = /^Error: Property failed after \d+ tests?$/;
export const IMPORT_CODES = new Set([2305, 2307, 2459, 2460, 2614, 2724, 2792]);

export function isTestPath(path) {
  if (TEST_NAME.test(path) || TEST_HELPER.test(path) || JOURNEY.test(path) || path.endsWith('.snap')) return true;
  if (path === 'tooling/ci/test-catches.json') return true;
  if (/^crates\/[^/]+\/tests\//.test(path)) return true;
  return path
    .split('/')
    .slice(0, -1)
    .some((d) => TEST_DIRS.has(d));
}

export const GENERATED_LISTS = [
  {
    paths: ['docs/roadmap/journeys.json'],
    check:
      '`node tooling/scripts/roadmap.mjs --check` against the journey words, run by the Journey words workflow (.github/workflows/journey-words.yml) on main after this merges; it keeps the drift issue open until the list follows the words',
  },
  {
    paths: ['docs/roadmap/slices.json'],
    check:
      '`node tooling/ci/journey-list-guard.mjs` on this pull request: every slice a step names is in the list once, and touches code that exists',
  },
];

export function generatedProof(changedStatus) {
  if (!changedStatus.length) return null;
  const checks = new Set();
  for (const c of changedStatus) {
    const list = GENERATED_LISTS.find((l) => l.paths.includes(c.path));
    if (!list || c.status !== 'M') return null;
    checks.add(list.check);
  }
  return [...checks];
}

export function bugCandidates({ body = '', headRef = '' } = {}) {
  const found = [];
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:INTAFACED\/intafaced)?#(\d+)\b/gi;
  for (const m of String(body ?? '').matchAll(re)) found.push(Number(m[1]));
  const branch = /^fix\/(\d+)(?:[-/].+)?$/.exec(String(headRef ?? ''));
  if (branch) found.push(Number(branch[1]));
  return [...new Set(found)];
}

export function linkedCandidates(data, named = []) {
  const closing = (node) => (node?.closingIssuesReferences?.nodes ?? []).map((i) => Number(i.number));
  const repo = data?.repository ?? {};
  return [...new Set([...closing(repo.self), ...named.flatMap((n) => closing(repo[`n${n}`]))])];
}

export function linkQuery(repo, number, named = []) {
  const [owner, name] = String(repo).split('/');
  const refs = 'closingIssuesReferences(first: 20) { nodes { number } }';
  const self = Number.isInteger(number) ? `self: pullRequest(number: ${number}) { ${refs} }` : '';
  const each = named.map((n) => `n${n}: issueOrPullRequest(number: ${Number(n)}) { ... on PullRequest { ${refs} } }`);
  return `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${[self, ...each].join(' ')} } }`;
}

export function kindOf(path, text, pkg) {
  if (JOURNEY.test(path))
    return { gap: 'a real-app journey test: it needs the whole stack, and the Real-app journeys run proves it on the head' };
  if (path.endsWith('.rs')) return { gap: 'a Rust test, not run on the base here' };
  if (path.endsWith('.t.sol')) return { gap: "a forge test, not run on the base here: CI's forge job runs it on the head" };
  if (JAVA_TEST.test(path))
    return { gap: "a Java test, not run on the base here: its package's test script runs it with Maven on the head" };
  if (!TEST_NAME.test(path)) return null;
  if (/from\s+['"]node:test['"]|require\(\s*['"]node:test['"]\s*\)/.test(text)) return 'node';
  const script = String(pkg?.scripts?.test ?? '');
  if (/\bvitest\b|run-all\.mjs/.test(script)) return 'vitest';
  return { gap: `its package's test script (${script || 'none'}) runs neither vitest nor node:test` };
}

export function vitestConfigs(script) {
  const words = String(script ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const at = words.findIndex((w) => w.endsWith('run-all.mjs'));
  if (at >= 0) return runAllPlan(words.slice(at + 1)).map((args) => args[2]);
  const config = words.findIndex((w) => w === '--config' || w === '-c');
  return config >= 0 && words[config + 1] ? [words[config + 1]] : [null];
}

const firstLine = (s) =>
  String(s ?? '')
    .split('\n')
    .find((l) => l.trim() !== '')
    ?.trim() ?? '';

export function ownVitestCheck(message) {
  const lines = String(message ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  const first = lines[0]?.trim() ?? '';
  if (OWN_CHECK.test(first)) return true;
  if (PROPERTY_FAILED.test(first)) return lines.some((l) => /^Got (?:AssertionError|TestingLibraryElementError)\b/.test(l.trim()));
  const frame = lines.find((l) => /^\s*at /.test(l));
  return first.startsWith('Error: ') && !REJECTED_NOT_RESOLVED.test(first) && ASYNC_MATCHER.test(frame ?? '');
}

export function judgeVitest(absFile, reports) {
  const entries = reports.flatMap((r) => r?.testResults ?? []).filter((t) => t.name === absFile);
  if (!entries.length) return { state: 'no-tests', why: 'no vitest config of its package ran it' };
  const tests = entries.flatMap((e) => e.assertionResults ?? []);
  const failed = tests.filter((t) => t.status === 'failed');
  const caught = failed.find((t) => (t.failureMessages ?? []).some(ownVitestCheck));
  if (caught)
    return { state: 'caught', test: caught.fullName, why: `${caught.fullName}: ${firstLine(caught.failureMessages.find(ownVitestCheck))}` };
  const fileError = entries.map((e) => firstLine(e.message)).find(Boolean);
  if (fileError && !tests.length) return { state: 'not-loaded', why: fileError };
  if (failed.length) {
    const message = String(failed[0].failureMessages?.[0] ?? '');
    const hint =
      PROPERTY_FAILED.test(firstLine(message)) && !/^\s*Got /m.test(message)
        ? '; run its fc.assert with { includeErrorInReport: true } so the failure names its assertion'
        : '';
    return { state: 'other-error', why: `${failed[0].fullName}: ${firstLine(message) || 'failed'}${hint}` };
  }
  if (fileError) return { state: 'other-error', why: fileError };
  if (!tests.some((t) => t.status === 'passed')) return { state: 'no-tests', why: 'every test in it was skipped' };
  const passed = tests.filter((t) => t.status === 'passed').map((t) => t.fullName);
  return { state: 'passes', passed, why: `${passed.length} test(s) passed` };
}

export function judgeNode(absFile, lines) {
  const events = lines.filter((e) => !e.file || e.file === absFile);
  const assertion = (error) => Boolean(error) && (error.code === 'ERR_ASSERTION' || OWN_CHECK.test(error.name));
  const property = (error) => PROPERTY_FAILED.test(`${error.name}: ${error.message}`) && assertion(error.cause);
  const own = (e) => e.error && (assertion(e.error) || property(e.error));
  const caught = events.find((e) => !e.passed && !e.skipped && own(e));
  if (caught) return { state: 'caught', test: caught.name, why: `${caught.name}: ${caught.error.name}: ${caught.error.message}` };
  const failed = events.filter((e) => !e.passed && !e.skipped);
  const fileLevel = failed.find((e) => absFile.endsWith(`/${e.name}`) || e.name === absFile);
  if (fileLevel && !events.some((e) => e !== fileLevel && !e.skipped))
    return { state: 'not-loaded', why: 'the file failed before any test ran (a module or export it imports is missing)' };
  const real = failed.filter((e) => !/^\d+ subtests? failed$/.test(e.error?.message ?? ''));
  if (real.length)
    return {
      state: 'other-error',
      why: `${real[0].name}: ${real[0].error ? `${real[0].error.name}: ${real[0].error.message}` : 'failed'}`,
    };
  if (!events.some((e) => e.passed && !e.skipped)) return { state: 'no-tests', why: 'every test in it was skipped' };
  const passed = events.filter((e) => e.passed && !e.skipped).map((e) => e.name);
  return { state: 'passes', passed, why: `${passed.length} test(s) passed` };
}

export function agreed(result, statuses) {
  if (result.state !== 'caught' || statuses.some((s) => Number.isInteger(s) && s !== 0)) return result;
  return { state: 'other-error', why: `its report says ${result.why}, but its test run passed, so the report is not the run's own` };
}

export function judgeVitestRuns(absFile, runs) {
  const caught = runs.map((r) => agreed(judgeVitest(absFile, [r.report]), [r.status])).find((r) => r.state === 'caught');
  if (caught) return caught;
  return agreed(
    judgeVitest(
      absFile,
      runs.map((r) => r.report),
    ),
    [],
  );
}

export function importProblems(output, relFile, text = '') {
  const source = String(text).split('\n');
  const out = [];
  for (const line of String(output).split('\n')) {
    const m = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line.trim());
    if (!m || m[1].replaceAll('\\', '/') !== relFile || !IMPORT_CODES.has(Number(m[4]))) continue;
    const row = Number(m[2]) - 1;
    const at = source[row] ?? '';
    let start = row;
    while (start > 0 && !/^\s*(?:import|export)\b/.test(source[start] ?? '')) start -= 1;
    if (/^\s*(?:import|export)\s+type\b/.test(source[start] ?? '') || /\btype\s+$/.test(at.slice(0, Number(m[3]) - 1))) continue;
    out.push(`TS${m[4]}: ${m[5]}`);
  }
  return out;
}

export function verdict({ issue, results, testOnly = false, generated = null, onFix = false }) {
  const lines = [];
  const say = (level, text) => lines.push({ level, text });
  const ran = results.filter((r) => r.state !== 'gap');
  if (generated?.files?.length && generated.checks?.length) {
    say(
      'notice',
      `every file this fix for #${issue} changes is a generated list (${generated.files.map((f) => `\`${f}\``).join(', ')}), written by code from sources outside this repository, so there is no code before the fix and no test to add. Its own staleness check is the proof: ${generated.checks.join('; ')}.`,
    );
    return { ok: true, lines };
  }
  if (!results.length) {
    say(
      'error',
      `this fix for #${issue} adds or changes no test file, so nothing shows it catches the bug. Add a test that fails on the code before the fix.`,
    );
    return { ok: false, lines };
  }
  if (testOnly) {
    say(
      'notice',
      `every file this fix for #${issue} changes is a test (${results.map((r) => `\`${r.file}\``).join(', ')}), so the fix is in the tests themselves: there is no code before the fix, and the base would run the head's own code. Their head run, the package's own CI tests, is the proof.`,
    );
    return { ok: true, lines };
  }
  for (const r of results) {
    if (r.state === 'caught' && onFix && r.onFix !== 'passes')
      say(
        'error',
        `\`${r.file}\` fails on the code before this fix by its own check (${r.why}), but it does not pass on the fix either (${r.onFix ?? 'not run'}), so it does not show the fix.`,
      );
    else if (r.state === 'caught' && onFix)
      say('notice', `\`${r.file}\` fails on the code before this fix and passes on the fix, by its own check (${r.why}).`);
    else if (r.state === 'caught') say('notice', `\`${r.file}\` fails on the code before this fix, by its own check (${r.why}).`);
    else if (r.state === 'passes')
      say('error', `\`${r.file}\` passes on the code before this fix, so it does not catch #${issue}. Make it fail on the base.`);
    else if (r.state === 'not-loaded')
      say(
        'error',
        `\`${r.file}\` does not load on the code before this fix (${r.why}), so it is not shown failing: it must fail by its own expect or assert, not by importing something only the fix adds.`,
      );
    else if (r.state === 'other-error')
      say(
        'error',
        `\`${r.file}\` fails on the code before this fix only with ${r.why}, not by its own expect or assert, so it is not shown failing.`,
      );
    else if (r.state === 'no-tests')
      say('error', `\`${r.file}\` ran no test on the code before this fix (${r.why}), so it is not shown failing.`);
    else say('warning', `\`${r.file}\` is not run on the base here: ${r.why}. This job does not show it catches #${issue}.`);
  }
  if (!ran.length) return { ok: true, lines };
  const ok = ran.some((r) => r.state === 'caught' && (!onFix || r.onFix === 'passes'));
  if (ok) for (const l of lines) if (l.level === 'error') l.level = 'warning';
  return { ok, lines };
}

function git(args, opts = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

export function fenced(output, token = randomBytes(16).toString('hex')) {
  if (!output) return '';
  return `::stop-commands::${token}\n${output}${output.endsWith('\n') ? '' : '\n'}::${token}::\n`;
}

function run(cmd, args, cwd) {
  console.log(`::group::${relative(ROOT, cwd) || '.'}$ ${cmd} ${args.join(' ')}`);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const name of ['GITHUB_ENV', 'GITHUB_PATH', 'GITHUB_OUTPUT', 'GITHUB_STATE', 'GITHUB_STEP_SUMMARY']) delete env[name];
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: 15 * 60_000 });
  process.stdout.write(fenced(`${r.stdout ?? ''}${r.stderr ?? ''}`));
  console.log('::endgroup::');
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function packageOf(path) {
  let dir = dirname(join(ROOT, path));
  while (dir.startsWith(ROOT)) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) return { dir, json: JSON.parse(readFileSync(file, 'utf8')) };
    if (dir === ROOT) break;
    dir = dirname(dir);
  }
  return { dir: ROOT, json: {} };
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

export function buildFilter(name, isApp) {
  return `${name}${isApp ? '^' : ''}...`;
}

function runVitestPackage(pkg, files, out, { verifyCleanPass = false } = {}) {
  const isApp = relative(ROOT, pkg.dir).startsWith('apps/');
  const name = pkg.json.name;
  if (name && pkg.dir !== ROOT) {
    const build = run('pnpm', ['turbo', 'run', 'build', `--filter=${buildFilter(name, isApp)}`], ROOT);
    if (build.status !== 0) return files.map((file) => ({ file, state: 'not-loaded', why: 'the base does not build' }));
  }
  const tsconfig = ['tsconfig.test.json', 'tsconfig.json'].find((c) => existsSync(join(pkg.dir, c)));
  const configs = vitestConfigs(pkg.json.scripts?.test);
  const byFile = new Map();
  const relOf = (file) => relative(pkg.dir, join(ROOT, file));
  const tsFiles = tsconfig ? files.filter((file) => /\.[cm]?tsx?$/.test(file)) : [];
  if (tsFiles.length) {
    const probe = join(pkg.dir, 'tsconfig.bug-test-base.json');
    writeFileSync(
      probe,
      JSON.stringify({ extends: `./${tsconfig}`, compilerOptions: { noEmit: true }, include: [], files: tsFiles.map(relOf) }),
    );
    try {
      const tsc = run(
        'node',
        [join(ROOT, 'tooling/scripts/tsc.mjs'), '-p', 'tsconfig.bug-test-base.json', '--noEmit', '--pretty', 'false'],
        pkg.dir,
      );
      for (const file of tsFiles) {
        const problems = importProblems(tsc.output, relOf(file), readFileSync(join(ROOT, file), 'utf8'));
        if (problems.length) byFile.set(file, { file, state: 'not-loaded', why: problems.join('; ') });
      }
    } finally {
      rmSync(probe, { force: true });
    }
  }
  const runnable = files.filter((file) => !byFile.has(file));
  if (runnable.length) {
    const runnableRels = runnable.map(relOf);
    const pkgKey = (relative(ROOT, pkg.dir) || 'root').replaceAll('/', '_');
    const batchKey = runnable.length === 1 ? runnable[0].replaceAll('/', '_') : `${pkgKey}_batch_${runnable.length}`;
    const runs = configs.map((config, i) => {
      const report = join(out, `${batchKey}.${i}.json`);
      const r = run(
        'pnpm',
        [
          'exec',
          'vitest',
          'run',
          ...(config ? ['--config', config] : []),
          '--passWithNoTests',
          '--reporter=json',
          `--outputFile=${report}`,
          ...runnableRels,
        ],
        pkg.dir,
      );
      return { report: readJson(report), status: r.status };
    });
    for (const file of runnable) {
      const abs = join(ROOT, file);
      let fileRuns = runs;
      const initial = judgeVitestRuns(abs, runs);
      if (verifyCleanPass && runnable.length > 1 && initial.state === 'passes' && runs.some((x) => x.status !== 0)) {
        fileRuns = configs.map((config, i) => {
          if (runs[i].status === 0) return runs[i];
          const report = join(out, `${file.replaceAll('/', '_')}.solo.${i}.json`);
          const r = run(
            'pnpm',
            [
              'exec',
              'vitest',
              'run',
              ...(config ? ['--config', config] : []),
              '--passWithNoTests',
              '--reporter=json',
              `--outputFile=${report}`,
              relOf(file),
            ],
            pkg.dir,
          );
          return { report: readJson(report), status: r.status };
        });
      }
      byFile.set(file, { file, ...judgeVitestRuns(abs, fileRuns), statuses: fileRuns.map((x) => x.status) });
    }
  }
  return files.map((file) => byFile.get(file));
}

function runNode(file, out) {
  const reporter = join(out, 'reporter.mjs');
  const report = join(out, `${file.replaceAll('/', '_')}.node.jsonl`);
  const r = run(
    'node',
    [
      '--test',
      `--test-reporter=${pathToFileURL(reporter).href}`,
      `--test-reporter-destination=${report}`,
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      file,
    ],
    ROOT,
  );
  const lines = existsSync(report)
    ? readFileSync(report, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
  return { file, ...agreed(judgeNode(join(ROOT, file), lines), [r.status]), statuses: [r.status] };
}

export async function bugsOf(candidates, read, warn = (line) => console.log(`::warning::${line}`)) {
  const bugs = [];
  for (const n of candidates) {
    let issue;
    try {
      const res = await read(n);
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      issue = await res.json();
    } catch (e) {
      warn(`could not read #${n} (${e.message}); the bug test runs for it`);
      bugs.push(String(n));
      continue;
    }
    if (!issue.pull_request && (issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) bugs.push(String(n));
  }
  return bugs;
}

export async function bugOf(candidates, read, warn) {
  return (await bugsOf(candidates, read, warn))[0] ?? '';
}

const NO_EVM_OR_JAVA = /^(?:apps\/|packages\/(?:ui|i18n|design-tokens|contracts|types|utils|shared)\/|docs\/)/;

export function infraNeeds(changedFiles) {
  const files = (changedFiles ?? []).filter(Boolean);
  if (!files.length) return { evm: true, java: true };
  if (files.every((f) => NO_EVM_OR_JAVA.test(f))) return { evm: false, java: false };
  return { evm: true, java: true };
}

export const BUG_SLOTS = 5;

export function whichOutputs(bugs, infra = null) {
  if (bugs.length > BUG_SLOTS)
    return {
      refusal: `this pull request fixes ${bugs.length} bugs (${bugs.map((b) => `#${b}`).join(', ')}), and the Bug test on the base judges at most ${BUG_SLOTS} in one pull request: split it, or add a judging step to ci.yml's bug-test job and raise BUG_SLOTS in tooling/ci/bug-test-base.mjs`,
    };
  const lines = [`issue=${bugs[0] ?? ''}`];
  for (let k = 2; k <= BUG_SLOTS; k++) lines.push(`issue_${k}=${bugs[k - 1] ?? ''}`);
  if (infra) {
    lines.push(`evm=${Boolean(infra.evm)}`);
    lines.push(`java=${Boolean(infra.java)}`);
  }
  return { lines };
}

async function which() {
  const event = readJson(process.env.GITHUB_EVENT_PATH ?? '') ?? {};
  const pr = event.pull_request ?? {};
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const named = bugCandidates({ body: pr.body, headRef: pr.head?.ref });
  let linked = [];
  try {
    const res = await githubFetch('/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: linkQuery(repo, pr.number, named) }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const answer = await res.json();
    if (!answer?.data) throw new Error(answer?.errors?.[0]?.message ?? 'no data');
    linked = linkedCandidates(answer.data, named);
  } catch (e) {
    console.log(`::warning::could not read the issues GitHub links to this pull request (${e.message}); its body and branch decide`);
  }
  const bugs = await bugsOf([...new Set([...named, ...linked])], (n) => githubFetch(`/repos/${repo}/issues/${n}`, { headers }));
  let infra = { evm: true, java: true };
  if (bugs.length) {
    try {
      const files = git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']).split('\n').filter(Boolean);
      infra = infraNeeds(files);
    } catch {
      infra = { evm: true, java: true };
    }
  }
  const out = whichOutputs(bugs, infra);
  if (out.refusal) {
    console.log(`::error::${out.refusal}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    bugs.length
      ? `this pull request fixes ${bugs.length === 1 ? 'bug' : 'bugs'} ${bugs.map((b) => `#${b}`).join(', ')}`
      : 'this pull request closes no `bug` issue: nothing to check',
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${out.lines.join('\n')}\n`);
}

export function mergedFix({ pr, issue, files = [], closer = {}, main = 'main', repo = 'INTAFACED/intafaced' }) {
  const n = pr?.number;
  if (!pr?.merged_at || !pr.merge_commit_sha) return { refusal: `#${n} is not merged` };
  if (pr.base?.ref !== main) return { refusal: `#${n} merged into ${pr.base?.ref}, not ${main}` };
  if (!issue || issue.pull_request) return { refusal: `#${issue?.number} is not an issue` };
  if (!(issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) return { refusal: `#${issue.number} is not a \`bug\` issue` };
  if (issue.state !== 'closed') return { refusal: `#${issue.number} is open: only its close ties a fix to it` };
  const here = closer.repo === repo;
  const byCommit = here && Boolean(closer.commit) && closer.commit === pr.merge_commit_sha;
  const byPr = here && closer.pr != null && Number(closer.pr) === n;
  if (!byCommit && !byPr) {
    const named = closer.commit
      ? `commit ${String(closer.commit).slice(0, 12)}`
      : closer.pr != null
        ? `#${closer.pr}`
        : 'no commit or pull request';
    if (closer.repo !== repo && (closer.commit || closer.pr != null))
      return { refusal: `#${issue.number}'s last close names ${named} of ${closer.repo ?? 'no named repository'}, not of ${repo}` };
    return { refusal: `#${issue.number}'s last close names ${named}, not #${n} or its merge commit, so #${n} is not shown to be its fix` };
  }
  if (files.length !== Number(pr.changed_files))
    return { refusal: `GitHub listed ${files.length} of #${n}'s ${pr.changed_files} changed files, so its change is not read whole` };
  const paths = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const deps = paths.filter(isDependencyFile);
  if (deps.length)
    return {
      refusal: `#${n} changes ${deps.map((f) => `\`${f}\``).join(', ')}: its tests would run the code before it on the dependencies it brought, so it is not replayed`,
    };
  const ci = paths.filter((f) => f.startsWith('.github/'));
  if (ci.length)
    return { refusal: `#${n} changes ${ci.map((f) => `\`${f}\``).join(', ')}: a fix that changes CI is not judged by a run of it` };
  return { sha: pr.merge_commit_sha };
}

const DEPENDENCY_FILES = /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.cjs)$/;
export const isDependencyFile = (path) => DEPENDENCY_FILES.test(path);

export function closerQuery(repo, number) {
  const [owner, name] = String(repo).split('/');
  return `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issue(number: ${Number(number)}) { timelineItems(itemTypes: [CLOSED_EVENT], last: 1) { nodes { ... on ClosedEvent { closer { __typename ... on PullRequest { number repository { nameWithOwner } } ... on Commit { oid repository { nameWithOwner } } } } } } } } }`;
}

export function closerOf(data) {
  const c = data?.repository?.issue?.timelineItems?.nodes?.at(-1)?.closer;
  const repo = c?.repository?.nameWithOwner;
  if (c?.__typename === 'PullRequest') return { pr: Number(c.number), repo };
  if (c?.__typename === 'Commit') return { commit: c.oid, repo };
  return {};
}

async function merged(prNumber, issueNumber) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const main = process.env.DEFAULT_BRANCH || 'main';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (path) => {
    const res = await githubFetch(`/repos/${repo}/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return res.json();
  };
  const all = async (path) => {
    const out = [];
    for (let page = 1; ; page += 1) {
      const got = await get(`${path}?per_page=100&page=${page}`);
      out.push(...got);
      if (got.length < 100) return out;
    }
  };
  const pr = await get(`pulls/${prNumber}`);
  const issue = await get(`issues/${issueNumber}`);
  const files = (await all(`pulls/${prNumber}/files`)).map((f) => ({ filename: f.filename, previous_filename: f.previous_filename }));
  const closed = (await all(`issues/${issueNumber}/events`)).filter((e) => e.event === 'closed').at(-1);
  let link = {};
  try {
    const res = await githubFetch('/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: closerQuery(repo, issueNumber) }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const answer = await res.json();
    if (!answer?.data) throw new Error(answer?.errors?.[0]?.message ?? 'no data');
    link = closerOf(answer.data);
  } catch (e) {
    console.log(
      `::warning::could not read what GitHub recorded as closing #${issueNumber} (${e.message}); only its closed event's commit can tie it`,
    );
  }
  const commitRepo = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/commits\//.exec(closed?.commit_url ?? '')?.[1];
  const closer = closed?.commit_id ? { commit: closed.commit_id, repo: commitRepo } : link;
  const fix = mergedFix({ pr, issue, files, closer, main, repo });
  if (fix.refusal) throw new Error(fix.refusal);
  const onMain = await get(`compare/${main}...${fix.sha}`);
  if (!['behind', 'identical'].includes(onMain.status))
    throw new Error(`#${prNumber}'s merge commit ${fix.sha.slice(0, 12)} is not on ${main}'s history (${onMain.status})`);
  console.log(
    `#${prNumber} merged as ${fix.sha.slice(0, 12)} on ${main}, and #${issueNumber}'s last close names it: its tests are judged there`,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${fix.sha}\n`);
}

export function foundFix({ pr, issue, files = [], message = '', found = {}, main = 'main' }) {
  const n = pr?.number;
  if (!pr?.merged_at || !pr.merge_commit_sha) return { refusal: `#${n} is not merged` };
  if (pr.base?.ref !== main) return { refusal: `#${n} merged into ${pr.base?.ref}, not ${main}` };
  if (!issue || issue.pull_request) return { refusal: `#${issue?.number} is not an issue` };
  if (!(issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) return { refusal: `#${issue.number} is not a \`bug\` issue` };
  if (issue.state !== 'closed') return { refusal: `#${issue.number} is open: a check counts for a fixed bug only` };
  if (!bugCandidates({ body: message }).includes(Number(issue.number)))
    return { refusal: `#${n}'s merge commit does not say it fixes or closes #${issue.number}, so its check is not shown to be that bug's` };
  if (files.length !== Number(pr.changed_files))
    return { refusal: `GitHub listed ${files.length} of #${n}'s ${pr.changed_files} changed files, so its change is not read whole` };
  const ci = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)).filter((f) => f.startsWith('.github/'));
  if (ci.length)
    return { refusal: `#${n} changes ${ci.map((f) => `\`${f}\``).join(', ')}: a check that changes CI is not judged by a run of it` };
  const checks = files.filter((f) => f.status !== 'removed' && TEST_NAME.test(f.filename)).map((f) => f.filename);
  if (!checks.length) return { refusal: `#${n} adds or changes no test file that runs here` };
  if (!/^[0-9a-f]{40}$/.test(found.sha ?? '')) return { refusal: 'the commit the bug was found on is not a commit of this repository' };
  if (!found.onMain) return { refusal: `the found commit ${found.sha.slice(0, 12)} is not on ${main}'s history` };
  if (!found.beforeMerge)
    return { refusal: `the found commit ${found.sha.slice(0, 12)} is not before #${n}'s merge, so the check was already there` };
  return { sha: found.sha, files: checks };
}

async function foundSetup(prNumber, issueNumber, named) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const main = process.env.DEFAULT_BRANCH || 'main';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (path) => {
    const res = await githubFetch(`/repos/${repo}/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return res.json();
  };
  const all = async (path) => {
    const out = [];
    for (let page = 1; ; page += 1) {
      const got = await get(`${path}?per_page=100&page=${page}`);
      out.push(...got);
      if (got.length < 100) return out;
    }
  };
  if (!/^[0-9a-f]{10,40}$/.test(named ?? '')) throw new Error('--found takes the commit the bug was found on, 10 to 40 hex digits');
  const pr = await get(`pulls/${prNumber}`);
  const issue = await get(`issues/${issueNumber}`);
  const files = (await all(`pulls/${prNumber}/files`)).map((f) => ({
    filename: f.filename,
    status: f.status,
    previous_filename: f.previous_filename,
  }));
  const message = pr.merge_commit_sha ? ((await get(`commits/${pr.merge_commit_sha}`)).commit?.message ?? '') : '';
  const sha = (await get(`commits/${named}`)).sha;
  const onMain = ['behind', 'identical'].includes((await get(`compare/${main}...${sha}`)).status);
  const beforeMerge = pr.merge_commit_sha ? (await get(`compare/${sha}...${pr.merge_commit_sha}`)).status === 'ahead' : false;
  const fix = foundFix({ pr, issue, files, message, found: { sha, onMain, beforeMerge }, main });
  if (fix.refusal) throw new Error(fix.refusal);
  console.log(
    `#${prNumber}'s merge commit fixes #${issueNumber}; its checks ${fix.files.join(', ')} are judged on ${sha.slice(0, 12)} and on ${main}`,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\nfiles=${fix.files.join(' ')}\n`);
}

export function commandData(text) {
  return String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

const TOOL_COMMENT =
  /@(?:ts-|vite|jsx|license|preserve)|[#@]__[A-Z]|[#@] source(?:Mapping)?URL|webpack|^\/\s*<|\w-(?:allow|disable|ignore|keep|ok|skip)\b/i;

export function commentOnly(base, changedStatus) {
  const source = (c) => c.status === 'M' && /\.[cm]?[jt]sx?$/.test(c.path) && !isTestPath(c.path);
  if (!changedStatus.length || !changedStatus.every(source)) return false;
  if (git(['diff', '--summary', '--no-renames', base, 'HEAD']).trim()) return false;
  let parseSync;
  try {
    const require = createRequire(import.meta.url);
    ({ parseSync } = require(require.resolve('oxc-parser', { paths: [ROOT, dirname(fileURLToPath(import.meta.url))] })));
  } catch {
    return false;
  }
  const codeOf = (rev, path) => {
    const text = git(['show', `${rev}:${path}`]);
    const { program, comments, errors } = parseSync(path, text);
    if (errors.length) return null;
    let rest = text;
    for (const c of comments.toReversed()) if (!TOOL_COMMENT.test(c.value)) rest = rest.slice(0, c.start) + rest.slice(c.end);
    const place = (k, v) => (k === 'start' || k === 'end' ? undefined : typeof v === 'bigint' ? String(v) : v);
    return JSON.stringify(program, place) + rest.replace(/\s+/g, '');
  };
  return changedStatus.every(({ path }) => {
    const before = codeOf(base, path);
    return before !== null && before === codeOf('HEAD', path);
  });
}

function check(issue, base, { onFix = false } = {}) {
  if (git(['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('the checkout has changes of its own; run this on a clean checkout of the change');
  const changed = git(['diff', '--name-status', '--no-renames', base, 'HEAD'])
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .map(([status, path]) => ({ status: status[0], path }));
  if (commentOnly(base, changed)) {
    const text = `this fix for #${issue} changes only comments or blank space: the code is the same with and without it, so no test can show it and none is needed.`;
    console.log(`::notice::${text}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- notice: ${text}\n`);
    return true;
  }
  const proof = generatedProof(changed);
  const code = proof ? [] : changed.filter((c) => !isTestPath(c.path));
  const tests = proof ? [] : changed.filter((c) => c.status !== 'D' && isTestPath(c.path));
  const back = proof ? [] : changed.filter((c) => !isTestPath(c.path) || c.status === 'D');
  const out = mkdtempSync(join(tmpdir(), 'bug-test-base-'));
  copyFileSync(REPORTER, join(out, 'reporter.mjs'));
  const results = [];
  console.log(
    `base ${git(['rev-parse', '--short', base]).trim()}: ${code.length} changed file(s) go back to it; ${tests.length} test path(s) stay`,
  );
  const testOnly = !proof && code.length === 0;
  try {
    for (const c of back) {
      if (c.status === 'A') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', base, '--', c.path]);
    }
    const vitest = new Map();
    for (const t of tests) {
      const text = readFileSync(join(ROOT, t.path), 'utf8');
      const pkg = packageOf(t.path);
      const kind = kindOf(t.path, text, pkg.json);
      if (kind === null) continue;
      if (testOnly) results.push({ file: t.path });
      else if (kind === 'node') results.push(runNode(t.path, out));
      else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), t.path] });
      else results.push({ file: t.path, state: 'gap', why: kind.gap });
    }
    for (const { pkg, files } of vitest.values()) results.push(...runVitestPackage(pkg, files, out));
  } finally {
    for (const c of back) {
      if (c.status === 'D') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', 'HEAD', '--', c.path]);
    }
    git(['reset', '--quiet']);
  }
  try {
    if (onFix) runOnFix(results, out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const v = verdict({ issue, results, testOnly, onFix, generated: proof && { files: changed.map((c) => c.path), checks: proof } });
  const summary = [`### A test for #${issue}, run on the code before the fix`, ''];
  for (const l of v.lines) {
    console.log(`::${l.level}::${commandData(l.text)}`);
    summary.push(`- ${l.level === 'notice' && !testOnly && !proof ? 'shown failing' : l.level}: ${l.text}`);
  }
  summary.push(
    '',
    proof && v.ok
      ? 'Not run on the base: the fix is a generated list, proven by its own check.'
      : testOnly && v.ok
        ? 'Not run on the base: the fix is in the tests.'
        : v.ok
          ? 'Shown failing on the base.'
          : 'Not shown failing on the base.',
  );
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  process.stdout.write(fenced(summary.join('\n')));
  return v.ok;
}

function runOnFix(results, out) {
  const caught = results.filter((r) => r.state === 'caught');
  for (const f of readdirSync(out)) if (f !== 'reporter.mjs') rmSync(join(out, f), { force: true });
  const again = [];
  const vitest = new Map();
  for (const r of caught) {
    const pkg = packageOf(r.file);
    const kind = kindOf(r.file, readFileSync(join(ROOT, r.file), 'utf8'), pkg.json);
    if (kind === 'node') again.push(runNode(r.file, out));
    else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), r.file] });
  }
  for (const { pkg, files } of vitest.values()) again.push(...runVitestPackage(pkg, files, out));
  for (const r of caught) {
    const h = again.find((a) => a.file === r.file);
    r.onFix = h?.state === 'passes' ? 'passes' : h ? `${h.state}: ${h.why}` : 'not run';
  }
}

export function foundVerdict({ issue, sha, before, after }) {
  const lines = [];
  const say = (level, text) => lines.push({ level, text });
  for (const b of before) {
    const a = after.find((x) => x.file === b.file);
    const same = a?.state === 'passes' && (a.passed ?? []).includes(b.test) && (a.statuses ?? []).every((x) => x === 0);
    if (b.state === 'caught' && same)
      say('notice', `\`${b.file}\` fails on the code #${issue} was found on (${sha}) and passes on main, by its own check (${b.why}).`);
    else if (b.state === 'caught' && a?.state === 'passes')
      say(
        'error',
        `\`${b.file}\` fails on the code #${issue} was found on by its own check (${b.why}), but on main that test ("${b.test}") did not pass in a run that exited cleanly, so it does not show the fix.`,
      );
    else if (b.state === 'caught')
      say(
        'error',
        `\`${b.file}\` fails on the code #${issue} was found on by its own check (${b.why}), but it does not pass on main (${a ? `${a.state}: ${a.why}` : 'not run'}), so it does not show the fix.`,
      );
    else if (b.state === 'passes') say('error', `\`${b.file}\` passes on the code #${issue} was found on, so it does not catch #${issue}.`);
    else if (b.state === 'gap' || !b.state) say('warning', `\`${b.file}\` is not run here: ${b.why ?? 'not a test this job runs'}.`);
    else
      say(
        'error',
        `\`${b.file}\` is not shown failing on the code #${issue} was found on (${b.state}: ${b.why}): it must fail by its own expect or assert.`,
      );
  }
  return { ok: lines.some((l) => l.level === 'notice'), lines };
}

const TEST_LIBS = ['fast-check'];
const version = (d) => (/@(\d+)\.(\d+)\.(\d+)/.exec(d) ?? []).slice(1).map(Number);
const newer = (a, b) => {
  const [x, y] = [version(a), version(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

export function linkTestLibs(files, root = ROOT, pkgDir = (f) => packageOf(f).dir) {
  const store = join(root, 'node_modules', '.pnpm');
  const made = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    const dir = pkgDir(file);
    for (const lib of TEST_LIBS) {
      if (!new RegExp(`(?:from\\s+|import\\s*\\(\\s*|require\\(\\s*)['"]${lib}['"]`).test(text)) continue;
      const at = join(dir, 'node_modules', lib);
      if (existsSync(at)) continue;
      const copy = (existsSync(store) ? readdirSync(store) : [])
        .filter((d) => d.startsWith(`${lib}@`))
        .sort(newer)
        .at(-1);
      if (!copy) continue;
      mkdirSync(dirname(at), { recursive: true });
      symlinkSync(join(store, copy, 'node_modules', lib), at, 'dir');
      made.push(`${relative(root, dir) || '.'}/node_modules/${lib} -> ${copy}`);
    }
  }
  return made;
}

function runChecks(files, out, opts) {
  const results = [];
  const vitest = new Map();
  for (const file of files) {
    const pkg = packageOf(file);
    const kind = kindOf(file, readFileSync(join(ROOT, file), 'utf8'), pkg.json);
    if (kind === 'node') results.push(runNode(file, out));
    else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), file] });
    else results.push({ file, state: 'gap', why: kind?.gap ?? 'not a test this job runs' });
  }
  for (const { pkg, files: f } of vitest.values()) results.push(...runVitestPackage(pkg, f, out, opts));
  return results;
}

function foundCheck(issue, found, files) {
  if (git(['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('the checkout has changes of its own; run this on a clean checkout of main');
  const head = git(['rev-parse', 'HEAD']).trim();
  const sha = git(['rev-parse', `${found}^{commit}`]).trim();
  const texts = new Map(files.map((f) => [f, git(['show', `${head}:${f}`])]));
  const reporter = readFileSync(REPORTER);
  const dirs = [];
  const fresh = () => {
    const out = mkdtempSync(join(tmpdir(), 'bug-test-found-'));
    writeFileSync(join(out, 'reporter.mjs'), reporter);
    dirs.push(out);
    return out;
  };
  const clean = () => git(['clean', '-ffdxq']);
  const installs = () => run('pnpm', ['install', '--frozen-lockfile'], ROOT).status === 0;
  let before;
  let after;
  let links = [];
  try {
    git(['checkout', '-q', '--detach', sha]);
    clean();
    const there = new Set(files.filter((f) => spawnSync('git', ['cat-file', '-e', `${sha}:${f}`], { cwd: ROOT }).status === 0));
    try {
      for (const [f, text] of texts) {
        mkdirSync(dirname(join(ROOT, f)), { recursive: true });
        writeFileSync(join(ROOT, f), text);
      }
      before = installs()
        ? ((links = linkTestLibs(files)), runChecks(files, fresh()))
        : files.map((file) => ({ file, state: 'not-loaded', why: `the code #${issue} was found on does not install` }));
    } finally {
      for (const f of files) {
        if (there.has(f)) git(['checkout', sha, '--', f]);
        else rmSync(join(ROOT, f), { force: true });
      }
      git(['reset', '--quiet']);
    }
    git(['checkout', '-q', '--detach', head]);
    clean();
    after = installs()
      ? runChecks(files, fresh(), { verifyCleanPass: true })
      : files.map((file) => ({ file, state: 'not-loaded', why: 'main does not install' }));
  } finally {
    if (git(['rev-parse', 'HEAD']).trim() !== head) git(['checkout', '-q', '--force', '--detach', head]);
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
  const v = foundVerdict({ issue, sha, before, after });
  const summary = [`### A check for #${issue}, run on the code it was found on (${sha}) and on main`, ''];
  if (links.length)
    summary.push(`Linked into the found code for the check (a test-only library its package had not declared): ${links.join(', ')}`, '');
  for (const l of v.lines) {
    console.log(`::${l.level}::${commandData(l.text)}`);
    summary.push(`- ${l.level}: ${l.text}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  process.stdout.write(fenced(summary.join('\n')));
  return v.ok;
}

async function main(argv) {
  if (argv.includes('--which')) return which();
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const issue = arg('--issue');
  if (!/^\d+$/.test(issue ?? ''))
    throw new Error(
      'usage: node tooling/ci/bug-test-base.mjs --issue <n> [--base <rev>] [--install] | --which | --merged <pr> --issue <n> | --found-fix <pr> --issue <n> --found <sha> | --issue <n> --found-code <sha> --files <paths>',
    );
  if (argv.includes('--found-fix')) {
    const pr = arg('--found-fix');
    if (!/^\d+$/.test(pr ?? '')) throw new Error("--found-fix takes the merged pull request's number");
    return foundSetup(Number(pr), Number(issue), arg('--found'));
  }
  if (argv.includes('--found-code')) {
    const files = String(arg('--files') ?? '')
      .split(/\s+/)
      .filter(Boolean);
    if (!files.length || !files.every((f) => TEST_NAME.test(f))) throw new Error('--files takes the check files to replay');
    if (!foundCheck(Number(issue), arg('--found-code'), files)) process.exitCode = 1;
    return;
  }
  if (argv.includes('--merged')) {
    const pr = arg('--merged');
    if (!/^\d+$/.test(pr ?? '')) throw new Error("--merged takes the merged pull request's number");
    return merged(Number(pr), Number(issue));
  }
  if (argv.includes('--install')) {
    const deps = git(['diff', '--name-only', '--no-renames', arg('--base') ?? 'HEAD^1', 'HEAD'])
      .split('\n')
      .filter(isDependencyFile);
    if (deps.length) throw new Error(`the fix changes ${deps.join(', ')}: the code before it would run on the fix's dependencies`);
    if (run('pnpm', ['install', '--frozen-lockfile'], ROOT).status !== 0) throw new Error("the fix's merge commit does not install");
  }
  if (!check(Number(issue), arg('--base') ?? 'HEAD^1', { onFix: argv.includes('--install') })) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.log(`::error::bug-test-base: ${commandData(e.message)}`);
    process.exitCode = 1;
  });
}
