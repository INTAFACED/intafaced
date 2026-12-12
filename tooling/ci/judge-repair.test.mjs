import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { REPAIR_STEP, judge } from './judge-repair.mjs';

const SHA = 'a'.repeat(40);
const run = (id, path, conclusion = 'success', extra = {}) => ({
  id,
  path: `.github/workflows/${path}`,
  event: path === 'ci-review.yml' || path === 'merge-seal.yml' ? 'pull_request_target' : 'pull_request',
  head_sha: SHA,
  pull_requests: [{ number: 5, base: { ref: 'main' } }],
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  ...extra,
});
const green = () => [
  run(1, 'ci.yml'),
  run(2, 'pr-checks.yml'),
  run(3, 'real-app-journeys.yml'),
  run(4, 'ci-review.yml'),
  run(5, 'merge-seal.yml', null),
];
const reviewJob = (verdict, { test = 'skipped', conclusion = 'success', status = 'completed', down = 'skipped' } = {}) => ({
  id: 77,
  name: 'CI review',
  status,
  conclusion: status === 'completed' ? conclusion : null,
  steps: [
    { name: 'Review', conclusion: 'success' },
    { name: 'Verdict', conclusion: verdict },
    { name: 'Test verdict', conclusion: test },
    { name: 'Judge down', conclusion: down },
  ],
});
const DOWN = reviewJob('skipped', { test: 'skipped', down: 'success' });
const CANCELLED = reviewJob(null, { test: null, conclusion: 'cancelled' });
const BROKE = reviewJob('skipped', { conclusion: 'failure' });

test('refuses: no PASS, as the judge down, a cancelled review or one failing before it judged (#10746 reviews)', () => {
  for (const j of [DOWN, CANCELLED, BROKE, reviewJob('success', { conclusion: 'failure' })]) {
    const v = judge({ sha: SHA, runs: green(), reviewJob: j, factory: 'run' });
    assert.equal(v.act, 'refuse', JSON.stringify(j));
    assert.match(v.why, /needs the CI review's PASS/);
  }
});

test('merge-seal.yml runs it first in the seal job, never failing the job, and every later step but the workflow-writes rule is skipped on its pass', () => {
  const text = readFileSync('.github/workflows/merge-seal.yml', 'utf8');
  const seal = text.slice(text.indexOf('\n  seal:\n'));
  const all = seal.slice(0, seal.indexOf('\n  publish:\n')).split('\n      - ').slice(1);
  const app = all.filter((s) => /^name: (?:Mint the seal App's token|Open the App's|Post the App's)/.test(s));
  assert.equal(app.length, 2);
  for (const s of app) assert.match(s, /\n {8}continue-on-error: true\n/);
  const steps = all.filter((s) => !app.includes(s));
  assert.match(steps[0], /^uses: actions\/checkout@/);
  assert.ok(steps[0].includes('ref: ${{ github.event.repository.default_branch }}'));
  assert.ok(steps[1].startsWith(`name: '${REPAIR_STEP}'`), steps[1].slice(0, 80));
  assert.match(steps[1], /\n {8}id: repair\n {8}continue-on-error: true\n/);
  assert.match(steps[1], /run: node tooling\/ci\/judge-repair\.mjs\n/);
  const writes = steps.at(-1);
  assert.match(writes, /\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/);
  assert.match(writes, /\n {8}run: node tooling\/ci\/workflow-writes\.mjs --seal(?:\n|$)/);
  for (const s of steps.slice(2, -1)) assert.match(s, /\n {8}if: .*steps\.repair\.outputs\.pass != 'true'/, s.slice(0, 80));
});
