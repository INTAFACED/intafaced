/**
 * The "Merge the shards" step of real-app-journeys.yml's scoreboard job, run as CI runs it (bash -eo pipefail) on the
 * layouts actions/download-artifact leaves in shards/ (#13687): a pattern that matched several artifacts unpacks each into
 * shards/<artifact name>, one that matched a single artifact unpacks it flat into shards/. Every shard's blob must be
 * found and kept under its own name. `pnpm` is a stub that records the merge-reports call.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The "Merge the shards" step's own script, read from real-app-journeys.yml as CI runs it. */
function stepScript() {
  const yml = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8').split('\n');
  const at = yml.findIndex((l) => l.trim() === '- name: Merge the shards');
  assert.ok(at >= 0, 'real-app-journeys.yml has the "Merge the shards" step');
  const run = yml.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = yml[run + 1].length - yml[run + 1].trimStart().length;
  const lines = [];
  for (let i = run + 1; i < yml.length; i++) {
    const l = yml[i];
    if (l.trim() && l.length - l.trimStart().length < indent) break;
    lines.push(l.slice(indent));
  }
  return lines.join('\n');
}

/** What upload-artifact keeps of one shard (its paths share only `/`, so each keeps its full path), under `dir`. */
function shardFiles(dir, shard) {
  const blob = join(dir, 'home/runner/work/_temp/journeys/blob');
  mkdirSync(blob, { recursive: true });
  writeFileSync(join(blob, 'report.zip'), `blob of shard ${shard}`);
  writeFileSync(join(dir, 'home/runner/work/_temp/journeys/report.json'), '{}');
  const pic = join(dir, 'tmp/intafaced-real-app/results/journey-step');
  mkdirSync(pic, { recursive: true });
  writeFileSync(join(pic, 'test-finished-1.png'), 'png');
}

/** Runs the step in a fresh RUNNER_TEMP that `lay(shardsDir)` filled; returns its output, blobs and merge call. */
function runStep(shardCount, lay, script = stepScript()) {
  const temp = mkdtempSync(join(tmpdir(), 'shard-merge-'));
  try {
    const shards = join(temp, 'shards');
    mkdirSync(shards);
    lay(shards);
    const bin = join(temp, 'bin');
    mkdirSync(bin);
    const calls = join(temp, 'pnpm-calls');
    writeFileSync(join(bin, 'pnpm'), `#!/usr/bin/env bash\necho "$*" >> "${calls}"\necho '{}' > "$PLAYWRIGHT_JSON_OUTPUT_NAME"\n`);
    chmodSync(join(bin, 'pnpm'), 0o755);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: temp, SHARD_COUNT: String(shardCount) },
    });
    const blobs = existsSync(join(temp, 'blobs')) ? readdirSync(join(temp, 'blobs')).sort() : [];
    const contents = blobs.map((b) => readFileSync(join(temp, 'blobs', b), 'utf8'));
    const merged = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
    return { status: r.status, out: r.stdout, err: r.stderr, blobs, contents, merged };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const flatOne = (shards) => shardFiles(shards, 1);
const foldered = (n) => (shards) => {
  for (let s = 1; s <= n; s++) shardFiles(join(shards, `real-app-journeys-shard-${s}`), s);
};

test('one shard, its artifact unpacked flat into shards/: its report is found and merged (#13687)', () => {
  const r = runStep(1, flatOne);
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 1 of 1$/m);
  assert.deepEqual(r.blobs, ['real-app-journeys-shard-1-report.zip']);
  assert.deepEqual(r.contents, ['blob of shard 1']);
  assert.equal(r.merged.length, 1);
  assert.match(r.merged[0], /^exec playwright merge-reports --reporter json .*\/blobs$/);
});

test('several shards, each in its own folder: each report is merged under its own shard name', () => {
  const r = runStep(3, foldered(3));
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 3 of 3$/m);
  assert.doesNotMatch(r.out, /without its own folder/);
  assert.deepEqual(
    r.blobs,
    [1, 2, 3].map((s) => `real-app-journeys-shard-${s}-report.zip`),
  );
  assert.deepEqual(
    r.contents,
    [1, 2, 3].map((s) => `blob of shard ${s}`),
  );
  assert.equal(r.merged.length, 1);
});

test('one of several shards sent a report, unpacked flat: it counts as 1, so the run stays short of its shards', () => {
  const r = runStep(2, flatOne);
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 1 of 2$/m);
  assert.deepEqual(r.blobs, ['real-app-journeys-shard-only-report.zip']);
});

test('no shard sent anything: 0 found and nothing merged, so the red step after it names the missing shards', () => {
  const r = runStep(2, () => {});
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 0 of 2$/m);
  assert.deepEqual(r.blobs, []);
  assert.deepEqual(r.merged, []);
});

test('planted: the step without the flat-layout fold finds 0 of 1 on a one-shard run, as #13687 saw', () => {
  const script = stepScript();
  const start = script.indexOf('if ! compgen -G');
  const end = script.indexOf('\nfi\n', start);
  assert.ok(start >= 0 && end > start, 'the step folds a flat single artifact into its own folder');
  const r = runStep(1, flatOne, script.slice(0, start) + script.slice(end + 4));
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^shard reports found: 0 of 1$/m);
  assert.deepEqual(r.merged, []);
});
