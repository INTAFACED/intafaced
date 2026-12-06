import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, loadYaml, readWorkflow, runsBranchCopy } from './workflow-writes.mjs';

const YAML = await loadYaml();
const SCRIPT = fileURLToPath(new URL('./workflow-writes.mjs', import.meta.url));
const WORKFLOWS = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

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

// A good change: a pull request workflow that reads, with names and scripts that only mention the words.
const READER = `name: Reader
on: [pull_request, push]
permissions:
  contents: read
  checks: read
  statuses: none # never write
jobs:
  checks:
    name: "CI checks: no write-all grant"
    runs-on: ubuntu-24.04
    permissions: { contents: read, statuses: read }
    steps:
      - run: 'echo "statuses: write" "checks: write" "write-all"'
      - run: |
          printf '%s' "{ \\"statuses\\": \\"write\\" }"
`;

const judged = (text, kept = []) => judge('w.yml', text, kept, YAML);

test('the shape to stop is refused, and a workflow that only reads passes', () => {
  assert.deepEqual(judged(POSTER).length, 1);
  assert.match(judged(POSTER)[0], /`statuses: write` in the workflow: a workflow a branch can run/);
  assert.deepEqual(judged(READER), []);
});

test('every way to write the grant, its key or its trigger in valid YAML is refused', () => {
  const job = (perm, on = 'pull_request') => `on: ${on}\njobs:\n  j:\n    runs-on: x\n${perm}\n    steps: []\n`;
  const cases = [
    job('    permissions: write-all'),
    job('    permissions:\n      checks: write'),
    job('    permissions: { contents: read, checks: write }'),
    job('    permissions: {"statuses":"write"}'),
    job("    permissions: {'checks':'write'}"),
    job('    permissions:\n      "statuses": "write"'),
    job('    permissions:\n      statuses:\n        write'),
    job('    permissions: |-\n      write-all'),
    job('    permissions: "write\\x2dall"'),
    job('    permissions:\n      ? statuses\n      : write'),
    job('    permissions:\n      ? |-\n        statuses\n      : write'),
    job('    permissions:\n      "st\\x61tuses": write'),
    job('    permissions:\n      Statuses: write'),
    job('    permissions:\n      checks: [write]'),
    job('    permissions:\n      checks: write', 'push'),
    job('    permissions:\n      checks: write', 'workflow_dispatch'),
    job('    permissions:\n      checks: write', 'workflow_call'),
    // There is no merge queue (project-state#4480); its trigger stays refused like any other a branch's copy runs on.
    job('    permissions:\n      checks: write', 'merge_group'),
    job('    permissions:\n      checks: write', '[pull_request_target, push]'),
    job('    permissions:\n      checks: write', '{}'),
    // An alias for the key, for the whole mapping, and a merge key.
    'on: pull_request\nenv:\n  K: &k statuses\npermissions:\n  *k : write\njobs: {}\n',
    'x: &p\n  statuses: write\non: pull_request\njobs:\n  j:\n    runs-on: x\n    permissions: *p\n',
    'x: &p\n  permissions:\n    statuses: write\non: pull_request\njobs:\n  j:\n    <<: *p\n    runs-on: x\n',
    // A quoted scalar that spans lines, hiding text that looks like keys.
    'on: pull_request\njobs:\n  j:\n    runs-on: x\n    name: "x\n  y: |\n   "\n    permissions:\n      statuses: write\n',
    // Flow-style jobs, and duplicate keys.
    'on: pull_request\njobs: { j: { runs-on: x, permissions: { statuses: write }, steps: [] } }\n',
    'on: pull_request_target\non: push\njobs:\n  j:\n    permissions:\n      statuses: write\n',
    'on: pull_request\npermissions: {}\npermissions:\n  statuses: write\njobs: {}\n',
    // Keys the parser's duplicate check can't see: an alias as a key, `true` beside "true", a key in another case.
    'on: pull_request\npermissions:\n  &k statuses: write\n  *k : read\njobs: {}\n',
    'on: pull_request\nenv:\n  P: &p permissions\npermissions:\n  statuses: write\n*p : {}\njobs: {}\n',
    'on: pull_request\njobs:\n  true:\n    permissions:\n      statuses: write\n  "true":\n    permissions:\n      statuses: read\n',
    'on: pull_request\nPermissions: write-all\njobs: {}\n',
    'on: pull_request\njobs:\n  j:\n    Permissions:\n      statuses: write\n',
    // Another YAML version, an empty trigger list, and an ordered map.
    '%YAML 1.1\n---\non: push\n"on": pull_request_target\njobs:\n  j:\n    permissions:\n      statuses: write\n',
    'on: {}\njobs:\n  j:\n    permissions:\n      statuses: write\n',
    'on: []\njobs:\n  j:\n    permissions:\n      statuses: write\n',
    'on: pull_request\npermissions: !!omap\n  - statuses: write\njobs: {}\n',
    // Not YAML GitHub could read either way: refused, never passed.
    'on: pull_request\npermissions:\n  statuses: write\n  - x\n',
  ];
  for (const text of cases) assert.ok(judged(text).length > 0, text);
});

test("a workflow that runs main's copy alone keeps main's or the merge base's grants and gains none", () => {
  const ci = readFileSync(join(WORKFLOWS, 'ci-review.yml'), 'utf8');
  const read = readWorkflow(ci, YAML);
  assert.equal(runsBranchCopy(read.triggers), false);
  assert.ok(
    read.grants.some((g) => g.what === 'statuses'),
    "ci-review.yml's proof read posts a status",
  );
  assert.deepEqual(judge('ci-review.yml', ci, [ci], YAML), []);
  assert.deepEqual(judge('ci-review.yml', ci, ['', ci], YAML), [], "the merge base's copy counts when main's dropped it");
  assert.equal(judge('ci-review.yml', ci, [''], YAML).length, 1);
  // A new grant there, the same grant moved to another job by an alias, and the same file run by a branch: each refused.
  const more = ci.replace(/^permissions:.*$/m, 'permissions: write-all');
  assert.notEqual(more, ci);
  assert.equal(judge('ci-review.yml', more, [ci], YAML).length, 1);
  const copied = 'on:\n  pull_request_target:\njobs:\n  read:\n    permissions: &p\n      statuses: write\n  other:\n    permissions: *p\n';
  assert.deepEqual(judge('w.yml', copied, [copied.replace(/  other:[^]*$/, '')], YAML).length, 1);
  // A job named `workflow` keeps its own grant, never the whole workflow's.
  const job = 'on: pull_request_target\njobs:\n  workflow:\n    permissions:\n      statuses: write\n';
  assert.equal(judge('w.yml', 'on: pull_request_target\npermissions:\n  statuses: write\njobs: {}\n', [job], YAML).length, 1);
  // An empty trigger list keeps nothing, even against a copy that holds the grant.
  const empty = ci.replace(/^on:\n(?: {2}.*\n|\n)*/m, 'on: {}\n');
  assert.notEqual(empty, ci);
  assert.equal(judge('ci-review.yml', empty, [ci], YAML).length, 1);
  const branch = ci.replace(/^ {2}pull_request_target:$/m, '  push:\n  pull_request_target:');
  assert.notEqual(branch, ci);
  assert.equal(judge('ci-review.yml', branch, [ci], YAML).length, 1);
  assert.deepEqual(readWorkflow('on:\n  schedule:\n    - cron: "0 * * * *"\n  workflow_run:\n    workflows: [CI]\n', YAML).triggers, [
    'schedule',
    'workflow_run',
  ]);
  assert.deepEqual(readWorkflow('on: "pull_request_target"\n', YAML).triggers, ['pull_request_target']);
});

test('every workflow on this branch reads, and passes against itself', () => {
  for (const f of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    const text = readFileSync(join(WORKFLOWS, f), 'utf8');
    const read = readWorkflow(text, YAML);
    assert.equal(read.problem, undefined, `${f}: ${read.problem}`);
    assert.notEqual(read.triggers, null, `${f}: its triggers are read`);
    assert.deepEqual(judge(f, text, [text], YAML), [], f);
  }
});

test("the seal installs the workspace's own yaml version", () => {
  const lock = JSON.parse(readFileSync(join(WORKFLOWS, 'merge-seal', 'package-lock.json'), 'utf8'));
  const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/yaml'].version, root.devDependencies.yaml);
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/yaml'], 'the parser alone, with no dependency');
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
    // The parser comes from this checkout's install, as the seal's comes from its own.
    const run = (...shas) =>
      spawnSync('node', [SCRIPT, '--pushed', ...shas], {
        cwd: dir,
        env: { ...env, WORKFLOW_YAML_DIR: ROOT },
        encoding: 'utf8',
      });
    assert.equal(run(good).status, 0, run(good).stderr);
    const r = run(good, bad);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /workflows may not write commit statuses or checks/);
    assert.match(r.stderr, /poster\.yml: `statuses: write`/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
