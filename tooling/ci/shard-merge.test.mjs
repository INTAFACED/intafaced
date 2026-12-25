import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { parse } from 'yaml';
import { judgeMain, readReport } from './journey-verdict.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The command of the workflow's own "Merge the shards" step, so the test runs what the run runs. */
function stepCommand() {
  const yml = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8').split('\n');
  const at = yml.findIndex((l) => l.trim() === '- name: Merge the shards');
  assert.ok(at >= 0, 'real-app-journeys.yml has the "Merge the shards" step');
  return yml
    .slice(at)
    .find((l) => l.trim().startsWith('run: '))
    .trim()
    .slice('run: '.length);
}

const START = Date.parse('2026-12-24T00:00:00Z');
const TRIES = { expected: ['passed'], unexpected: ['failed'], flaky: ['failed', 'passed'] };
const walk = (file, results) => ({
  title: file,
  file,
  specs: results.map(([title, status]) => ({ title, file, tests: [{ status, results: TRIES[status].map((said) => ({ status: said })) }] })),
});
const report = (shard, suites, stats = {}, errors = []) => ({
  config: { version: '1.66.1' },
  suites,
  errors,
  stats: {
    startTime: new Date(START + shard * 1_000).toISOString(),
    duration: 10_000,
    expected: 1,
    skipped: 0,
    unexpected: 0,
    flaky: 0,
    ...stats,
  },
});

function runStep(shardCount, lay) {
  const temp = mkdtempSync(join(tmpdir(), 'shard-merge-'));
  try {
    const shards = join(temp, 'shards');
    mkdirSync(shards);
    lay(shards);
    const output = join(temp, 'output');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', stepCommand()], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, RUNNER_TEMP: temp, SHARD_COUNT: String(shardCount), GITHUB_OUTPUT: output },
    });
    const merged = join(temp, 'journeys/report.json');
    return {
      status: r.status,
      out: r.stdout,
      err: r.stderr,
      found: existsSync(output) ? readFileSync(output, 'utf8') : '',
      merged: existsSync(merged) ? JSON.parse(readFileSync(merged, 'utf8')) : null,
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const put = (dir, text) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'report.json'), typeof text === 'string' ? text : JSON.stringify(text));
};
const foldered = (reports) => (shards) => reports.forEach((r, i) => put(join(shards, `real-app-journeys-shard-${i + 1}`), r));
const ONE = report(1, [walk('J-pay-01.pw.mjs', [['J-pay-01 #1 pays', 'expected']])]);

test('one shard, its artifact unpacked flat into shards/: its report is found and merged (#13687)', () => {
  const r = runStep(1, (shards) => put(shards, ONE));
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 1 of 1$/m);
  assert.equal(r.found, 'found=1\n');
  assert.deepEqual(r.merged.suites, ONE.suites);
  assert.deepEqual(r.merged.stats, ONE.stats);
});

test('a re-run of one shard: its newest result, in a folder, counts in place of the older one lying flat', () => {
  const newest = report(2, [walk('J-pay-01.pw.mjs', [['J-pay-01 #1 pays', 'unexpected']])]);
  const r = runStep(1, (shards) => {
    put(shards, ONE);
    put(join(shards, 'real-app-journeys-shard-1'), newest);
  });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.found, 'found=1\n');
  assert.deepEqual(r.merged.suites, newest.suites);
});

test('several shards, each in its own folder: every walk, every count and every error of each is in the one report', () => {
  const r = runStep(
    3,
    foldered([
      report(1, [walk('J-wallet-01.pw.mjs', [['J-wallet-01 #1 sends', 'unexpected']])], { expected: 0, unexpected: 1 }),
      report(2, [walk('J-pay-01.pw.mjs', [['J-pay-01 #1 pays', 'flaky']])], { expected: 0, flaky: 1 }),
      report(3, [walk('J-bank-31.pw.mjs', [['J-bank-31 #1 pays in', 'expected']])], { skipped: 2 }, [{ message: 'worker died' }]),
    ]),
  );
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 3 of 3$/m);
  assert.equal(r.found, 'found=3\n');
  assert.deepEqual(
    r.merged.suites.map((s) => s.file),
    ['J-bank-31.pw.mjs', 'J-pay-01.pw.mjs', 'J-wallet-01.pw.mjs'],
  );
  assert.deepEqual(r.merged.stats, {
    startTime: '2026-12-24T00:00:01.000Z',
    duration: 12_000,
    expected: 1,
    skipped: 2,
    unexpected: 1,
    flaky: 1,
  });
  assert.deepEqual(r.merged.errors, [{ message: 'worker died' }]);
  assert.deepEqual(readReport(r.merged).states, { 'J-bank-31#1': 'passed', 'J-pay-01#1': 'flaky', 'J-wallet-01#1': 'failed' });
});

test('a money walk that failed in one shard, and one that passed only on its second try in another, stay failed in the verdict', () => {
  const r = runStep(
    2,
    foldered([
      report(1, [walk('J-wallet-01.pw.mjs', [['J-wallet-01 #1 sends', 'unexpected']])]),
      report(2, [walk('J-pay-01.pw.mjs', [['J-pay-01 #1 pays', 'flaky']])]),
    ]),
  );
  const journeys = ['J-wallet-01', 'J-pay-01'].map((id) => ({ id, steps: [{ n: 1 }] }));
  const said = judgeMain({ report: r.merged, planned: ['J-wallet-01.pw.mjs', 'J-pay-01.pw.mjs'], journeys });
  assert.deepEqual(said.failed.map((f) => f.file).sort(), ['J-pay-01.pw.mjs', 'J-wallet-01.pw.mjs']);
});

test('no shard sent anything: 0 found and nothing merged, so the red step after it names the missing shards', () => {
  const r = runStep(2, () => {});
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 0 of 2$/m);
  assert.equal(r.found, 'found=0\n');
  assert.equal(r.merged, null);
});

test('a report cut off halfway, or the same walk from two shards: red, and nothing is counted as found', () => {
  for (const reports of [
    [ONE, JSON.stringify(ONE).slice(0, 90)],
    [ONE, ONE],
  ]) {
    const r = runStep(2, foldered(reports));
    assert.notEqual(r.status, 0);
    assert.equal(r.found, '');
    assert.equal(r.merged, null);
  }
});

test('a shard report uploaded under -retry merges once; duplicate identical shard + shard-retry counts as one shard, and conflicting bytes fail red', () => {
  const onlyRetry = runStep(1, (shards) => put(join(shards, 'real-app-journeys-shard-1-retry'), ONE));
  assert.equal(onlyRetry.status, 0, onlyRetry.err);
  assert.equal(onlyRetry.found, 'found=1\n');
  assert.equal(onlyRetry.merged.suites.length, 1);

  const bothIdentical = runStep(2, (shards) => {
    put(join(shards, 'real-app-journeys-shard-1'), ONE);
    put(join(shards, 'real-app-journeys-shard-1-retry'), ONE);
  });
  assert.equal(bothIdentical.status, 0, bothIdentical.err);
  // Shard 1 + shard 1-retry must count as 1 of 2 (never hiding missing shard 2!).
  assert.equal(bothIdentical.found, 'found=1\n');

  const conflicting = runStep(1, (shards) => {
    put(join(shards, 'real-app-journeys-shard-1'), ONE);
    put(join(shards, 'real-app-journeys-shard-1-retry'), report(1, [walk('J-pay-01.pw.mjs', [['J-pay-01 #1 pays', 'unexpected']])]));
  });
  assert.notEqual(conflicting.status, 0);
  assert.equal(conflicting.found, '');
  assert.equal(conflicting.merged, null);
});

test('artifact transport retries in real-app-journeys.yml only wrap artifact transfers and never weaken walk or verdict steps', () => {
  const workflow = parse(readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8'));
  const retrySteps = [];
  for (const [jobName, job] of Object.entries(workflow.jobs)) {
    const steps = job.steps ?? [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step['continue-on-error'] === true) {
        const run = String(step.run ?? '');
        assert.doesNotMatch(
          run,
          /journey-shard\.sh\s+(start|markets|content|shard|journeys)|journey-verdict\.mjs|csp-report/,
          `${jobName}: "${step.name}" must never set continue-on-error on a walk, stack, CSP, or verdict step`,
        );
      }
      if (typeof step.name === 'string' && step.name.endsWith('(retry transport)')) {
        retrySteps.push(`${jobName}:${step.name}`);
        const uses = String(step.uses ?? '');
        const isUpload = uses.startsWith('actions/upload-artifact@');
        const isDownload = uses.startsWith('actions/download-artifact@');
        assert.ok(isUpload || isDownload, `${jobName}:${step.name} must be an artifact transfer step`);
        if (step.with?.name !== 'beta-fronts') {
          assert.equal(step['continue-on-error'], undefined, `${jobName}:${step.name} must stay strict so a second failure stays red`);
        }
        const match = /steps\.([a-z0-9-]+)\.outcome == 'failure'/.exec(String(step.if ?? ''));
        assert.ok(match, `${jobName}:${step.name} must run only when the first transfer step failed`);
        const first = steps.slice(0, i).find((s) => s.id === match[1]);
        assert.ok(first, `${jobName}:${step.name} references missing step id ${match[1]}`);
        assert.equal(first['continue-on-error'], true, `${jobName}:${first.name} must allow the retry step to run`);
        assert.equal(first.uses, step.uses, `${jobName}:${step.name} must match its first transfer action`);
        if (String(first.if ?? '').includes('always()')) {
          assert.match(String(step.if ?? ''), /always\(\)/, `${jobName}:${step.name} must preserve always() from ${first.name}`);
        }
        if (jobName === 'scoreboard' && isUpload) {
          assert.equal(
            step.with?.overwrite,
            undefined,
            'final verdict report retry must not overwrite/delete finalized money-failure evidence',
          );
        } else if (isUpload && String(first.with?.name ?? '').startsWith('real-app-journeys-shard-')) {
          assert.equal(
            step.with?.name,
            `${first.with.name}-retry`,
            'shard report retry must use distinct -retry name (upload-artifact#839)',
          );
        } else if (isUpload && String(first.with?.name ?? '').startsWith('real-app-journeys-pictures-')) {
          assert.equal(
            step.with?.name,
            `${first.with.name}-retry`,
            'shard pictures retry must use distinct -retry name (upload-artifact#839)',
          );
        }
      }
    }
  }
  for (const required of [
    "build:Upload the run's build (retry transport)",
    "journeys:Keep the shard's report (retry transport)",
    "journeys:Keep the shard's pictures (retry transport)",
    "own:Keep the shard's report (retry transport)",
    "own:Keep the shard's pictures (retry transport)",
    'scoreboard:Download the shards (retry transport)',
    'scoreboard:Keep the report (retry transport)',
  ]) {
    assert.ok(retrySteps.includes(required), `missing retry step ${required}`);
  }
});
