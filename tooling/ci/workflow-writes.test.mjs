import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grantsOf, judge, runsBranchCopy, triggersOf } from './workflow-writes.mjs';

const SCRIPT = fileURLToPath(new URL('./workflow-writes.mjs', import.meta.url));
const WORKFLOWS = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));

// The shape to stop: a branch's own workflow that may write statuses and posts one on a head.
const POSTER = `name: Poster
on:
  pull_request:
permissions:
  statuses: write
jobs:
  post:
    runs-on: ubuntu-24.04
    steps:
      - env:
          GH_TOKEN: \${{ github.token }}
        run: gh api -X POST "repos/$GITHUB_REPOSITORY/statuses/$SHA" -f state=success -f context="A required check"
`;

// A good change: a pull request workflow that reads, with a run script that only mentions the words.
const READER = `name: Reader
on: [pull_request, push]
permissions:
  contents: read
  checks: read
  statuses: none # never write
jobs:
  read:
    runs-on: ubuntu-24.04
    permissions: { contents: read, statuses: read }
    steps:
      - run: |
          echo "statuses: write" "checks: write" "write-all"
          printf '%s' "{ \\"statuses\\": \\"write\\" }"
`;

test('the shape to stop is refused, and a workflow that only reads passes', () => {
  assert.equal(judge('.github/workflows/poster.yml', POSTER, '').length, 1);
  assert.match(
    judge('.github/workflows/poster.yml', POSTER, '')[0],
    /poster\.yml:5: `statuses: write` in the workflow: a workflow a branch can run/,
  );
  assert.deepEqual(judge('.github/workflows/reader.yml', READER, ''), []);
});

test('every way to write the grant in a workflow a branch can run is refused', () => {
  const head = (perm, on = 'pull_request') => `on: ${on}\njobs:\n  j:\n    runs-on: x\n${perm}\n    steps: []\n`;
  for (const [perm, on] of [
    ['    permissions: write-all'],
    ['    permissions:\n      checks: write'],
    ['    permissions: { contents: read, checks: write }'],
    ['    permissions: {statuses: write}'],
    ['    permissions:\n      "statuses": "write"'],
    ["    permissions:\n      'checks':   'write'"],
    ['    permissions:\n      statuses:\n        write'],
    ['    permissions:\n      statuses: *grant'],
    ['    permissions:\n      ? statuses\n      : write'],
    ['    permissions:\n      "st\\x61tuses": write'],
    ['    permissions:\n      checks: write', 'push'],
    ['    permissions:\n      checks: write', 'workflow_dispatch'],
    ['    permissions:\n      checks: write', 'workflow_call'],
    ['    permissions:\n      checks: write', 'merge_group'],
    ['    permissions:\n      checks: write', '[pull_request_target, push]'],
    ['    permissions:\n      checks: write', '*triggers'],
  ]) {
    assert.ok(judge('w.yml', head(perm, on), '').length > 0, `${on}: ${perm}`);
  }
});

test("a workflow that runs main's copy alone keeps main's grants and gains none", () => {
  const ci = readFileSync(join(WORKFLOWS, 'ci-review.yml'), 'utf8');
  assert.equal(runsBranchCopy(ci), false);
  assert.ok(
    grantsOf(ci).some((g) => g.what === 'statuses'),
    "ci-review.yml's proof read posts a status",
  );
  assert.deepEqual(judge('ci-review.yml', ci, ci), []);
  // A new grant there, a grant main's copy lacks, and the same file run by a branch are each refused.
  const more = ci.replace(/^permissions:.*$/m, 'permissions: write-all');
  assert.notEqual(more, ci);
  assert.equal(judge('ci-review.yml', more, ci).length, 1);
  assert.equal(judge('ci-review.yml', ci, '').length, 1);
  const branch = ci.replace(/^  pull_request_target:$/m, '  push:\n  pull_request_target:');
  assert.notEqual(branch, ci);
  assert.equal(judge('ci-review.yml', branch, ci).length, 1);
  assert.deepEqual(triggersOf('on:\n  schedule:\n    - cron: "0 * * * *"\n  workflow_run:\n    workflows: [CI]\n'), [
    'schedule',
    'workflow_run',
  ]);
});

test("every workflow on this branch passes against main's copy of itself", () => {
  for (const f of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    const text = readFileSync(join(WORKFLOWS, f), 'utf8');
    assert.notEqual(triggersOf(text), null, `${f}: its triggers are read`);
    assert.deepEqual(judge(f, text, text), [], f);
  }
});

test('--pushed refuses a pushed tip that brings the shape to stop, and passes one that reads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-writes-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    mkdirSync(join(dir, '.github/workflows'), { recursive: true });
    writeFileSync(join(dir, '.github/workflows/reader.yml'), READER);
    git('add', '.');
    git('commit', '-qm', 'reader');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const good = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, '.github/workflows/poster.yml'), POSTER);
    git('add', '.');
    git('commit', '-qm', 'poster');
    const bad = git('rev-parse', 'HEAD');
    const run = (...shas) => spawnSync('node', [SCRIPT, '--pushed', ...shas], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(run(good).status, 0);
    const r = run(good, bad);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /workflows may not write commit statuses or checks/);
    assert.match(r.stderr, /poster\.yml:5/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
