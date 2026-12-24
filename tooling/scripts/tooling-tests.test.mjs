import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildFilters, classify, readEdges } from '../ci/ci-affected.mjs';
import { forChange, NEEDS_BUILD, RUN_CONTEXT, runFiles, runsAlways, shardFiles, testFiles } from './tooling-tests.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'tooling/scripts/tooling-tests.mjs');

const plant = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'tooling-tests-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), `import test from 'node:test';\n${body}\n`);
  return dir;
};
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT'));
const logged = (name, ms) =>
  `import { appendFileSync } from 'node:fs';\ntest('${name}', async () => { appendFileSync('log', 'start ${name}\\n'); await new Promise((r) => setTimeout(r, ${ms})); appendFileSync('log', 'end ${name}\\n'); });`;

test("past the whole run's limit, the files not started are not run, and say so", async () => {
  const dir = plant({ 'slow.test.mjs': logged('slow', 3000), 'later.test.mjs': "test('later', () => {});" });
  try {
    const [slow, later] = await runFiles(['slow.test.mjs', 'later.test.mjs'], { cwd: dir, env, alone: [], atOnce: 1, timeoutMs: 1000 });
    assert.equal(slow.timedOut, true, 'the running file is stopped at the run limit');
    assert.equal(slow.runLimit, true, "it is named as stopped by the whole run's limit, not its own (#14528)");
    assert.equal(later.notRun, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('until the launch a change to product files alone runs only the files marked for it; anything else, or nobody knowing, runs all', () => {
  const text = { 'a.test.mjs': '// tooling-tests: always. The book.\n', 'b.test.mjs': "import test from 'node:test';\n" };
  const run = (changed, early = true) => forChange(Object.keys(text), changed, (f) => text[f], early);
  const all = Object.keys(text);
  assert.deepEqual(run(['services/svc-bank/src/a.ts', 'crates/svc-ledger/src/lib.rs', 'docs/a.md', 'AGENTS.md']), ['a.test.mjs']);
  for (const other of [
    'tooling/ci/gates.mjs',
    '.github/workflows/ci.yml',
    'docker-compose.apps.yml',
    'apps/customer/tests/real-app/J-a-01.pw.mjs',
  ])
    assert.deepEqual(run(['services/svc-bank/src/a.ts', other]), all, other);
  assert.deepEqual(run(null), all, 'a diff that could not be read');
  assert.deepEqual(run([]), all);
  assert.deepEqual(run(['services/svc-bank/src/a.ts'], false), all, 'at the launch');
  const marked = testFiles().filter((f) => runsAlways(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(marked, [
    'tooling/ci/svc-ledger-source-scans.test.mjs',
    'tooling/infra/compose-guards.test.mjs',
    'tooling/scripts/beta-stack.test.mjs',
  ]);
});

test("end to end: no test file sees the run's branch or event, so a beta/ pull request's run judges like main's", () => {
  const run = {
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_EVENT_PATH: '/home/runner/work/_temp/_github_workflow/event.json',
    GITHUB_HEAD_REF: 'beta/simple-rim',
    GITHUB_BASE_REF: 'main',
    GITHUB_REF: 'refs/pull/10927/merge',
    GITHUB_REF_NAME: '10927/merge',
    GITHUB_REF_TYPE: 'branch',
    GITHUB_REF_PROTECTED: 'false',
    GITHUB_SHA: '968c3554fb6d82be7ec25b85e3ea72db9e0794fb',
    JOURNEYS_TARGET: 'J-a-01.pw.mjs',
  };
  assert.deepEqual(Object.keys(run).sort(), [...RUN_CONTEXT].sort(), 'the replay sets every key the runner withholds');
  const dir = mkdtempSync(join(tmpdir(), 'tooling-tests-'));
  try {
    mkdirSync(join(dir, 'tooling', 'scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'tooling', 'scripts', 'context.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\n" +
        `test('no run context', () => { for (const k of ${JSON.stringify(RUN_CONTEXT)}) assert.equal(process.env[k], undefined, k); });\n` +
        "test('the rest of the env', () => assert.equal(process.env.KEPT_BY_THE_RUNNER, 'yes'));\n",
    );
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8', env: { ...env, ...run, KEPT_BY_THE_RUNNER: 'yes' } });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /tooling tests: 2 passed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const localImports = (file, seen = new Set()) => {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, spec] of readFileSync(join(ROOT, file), 'utf8').matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+\.m?js)'/g))
    localImports(
      relative(ROOT, join(ROOT, dirname(file), spec))
        .split('\\')
        .join('/'),
      seen,
    );
  return seen;
};

test('each NEEDS_BUILD file names a built output, and a change to it or what it reads builds that output', () => {
  const files = Object.keys(NEEDS_BUILD);
  assert.ok(files.length > 0);
  assert.ok(
    files.every((f) => !testFiles().includes(f)),
    'a NEEDS_BUILD file also runs unbuilt in the Doctrine gates',
  );
  const read = { 'tooling/lint/deep-entries.test.mjs': ['tooling/lint/oxlint-plugin-garden/deep-entries.json'] };
  for (const [file, out] of Object.entries(NEEDS_BUILD)) {
    const ws = /^((?:apps|packages|services)\/[^/]+)\/dist\/[^/]/.exec(out)?.[1];
    assert.ok(ws, `${file}: ${out} is not inside a workspace's dist/`);
    assert.ok(JSON.parse(readFileSync(join(ROOT, ws, 'package.json'), 'utf8')).scripts?.build, `${ws} has no build script`);
    const inputs = [...localImports(file), ...(read[file] ?? [])];
    assert.ok(inputs.length > 1, `${file} imports none of its own tooling`);
    for (const changed of inputs) {
      const flags = classify([changed]);
      const builds = flags.full || (flags.affected && buildFilters([changed], readEdges([changed]), 'BASE').includes(`./${ws}`));
      assert.ok(builds, `a change to ${changed} does not build ${ws}, so CI never runs ${file} on it`);
    }
  }
});

test('every test file is in exactly one of the parts a run is split into', () => {
  const all = testFiles();
  const parts = [1, 2, 3, 4].map((i) => shardFiles(all, i, 4, { first: all.slice(0, 3), alone: all.slice(3, 5) }));
  assert.deepEqual(parts.flat().sort(), [...all].sort());
  assert.throws(() => shardFiles(all, 0, 4));
});
