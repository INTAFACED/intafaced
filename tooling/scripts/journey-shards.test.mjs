import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOURNEY_DIR, freshFiles, fileDurations, journeyFiles, planCovers, planShards, targetFiles } from './journey-shards.mjs';

const report = {
  suites: [
    {
      file: 'J-bank-04.pw.mjs',
      specs: [{ tests: [{ results: [{ duration: 1000 }, { duration: 500 }] }] }, { tests: [{ results: [{ duration: 250 }] }] }],
      suites: [],
    },
    { title: 'group', suites: [{ file: 'nested/J-p2p-01.pw.mjs', specs: [{ tests: [{ results: [{ duration: 400 }] }] }] }] },
  ],
};

test('sums every result of every test per file, by its path in the report', () => {
  assert.deepEqual(
    [...fileDurations(report)],
    [
      ['J-bank-04.pw.mjs', 1750],
      ['nested/J-p2p-01.pw.mjs', 400],
    ],
  );
});

test('every file lands in exactly one shard and every shard gets one', () => {
  const files = Array.from({ length: 80 }, (_, i) => `J-${String(i).padStart(2, '0')}.pw.mjs`);
  const durations = new Map(files.map((f, i) => [f, (i * 7919) % 1200]));
  const plan = planShards(files, durations, 8);
  assert.equal(plan.length, 8);
  assert.ok(plan.every((bin) => bin.files.length > 0));
  assert.deepEqual(plan.flatMap((bin) => bin.files).sort(), [...files].sort());
});

test('a targeted run refuses a name that is not a journey file, and an empty list', () => {
  const files = ['J-bank-04.pw.mjs'];
  assert.deepEqual(targetFiles('./apps/customer/tests/real-app/J-bank-04.pw.mjs', files), ['J-bank-04.pw.mjs']);
  assert.throws(() => targetFiles('x/apps/customer/tests/real-app/J-bank-04.pw.mjs', files), /not a journey file/);
  assert.throws(() => targetFiles('J-bank-4.pw.mjs', files), /not a journey file.*J-bank-4\.pw\.mjs/);
  assert.throws(() => targetFiles('../../../etc/passwd', files), /not a journey file/);
  assert.throws(() => targetFiles('*.pw.mjs', files), /not a journey file/);
  assert.throws(() => targetFiles(' , ', files), /names no journey file/);
  assert.throws(() => targetFiles(undefined, files), /names no journey file/);
});

test('the coverage check names a dropped file, a repeated file, a stranger and an empty shard (planted faults)', () => {
  const files = ['a.pw.mjs', 'b.pw.mjs', 'c.pw.mjs'];
  assert.deepEqual(planCovers([{ files: ['a.pw.mjs'] }, { files: ['b.pw.mjs'] }], files), ['c.pw.mjs is in no shard']);
  assert.deepEqual(planCovers([{ files: ['a.pw.mjs', 'c.pw.mjs'] }, { files: ['b.pw.mjs', 'c.pw.mjs'] }], files), [
    'c.pw.mjs is in shards 1, 2',
  ]);
  assert.deepEqual(planCovers([{ files: ['a.pw.mjs', 'a.pw.mjs', 'b.pw.mjs', 'c.pw.mjs'] }], files), ['a.pw.mjs is in shards 1, 1']);
  assert.deepEqual(planCovers([{ files: ['a.pw.mjs', 'b.pw.mjs', 'c.pw.mjs', 'x.pw.mjs'] }], files), [
    'x.pw.mjs is not a journey file of this run',
  ]);
  assert.deepEqual(planCovers([{ files: ['a.pw.mjs', 'b.pw.mjs', 'c.pw.mjs'] }, { files: [] }], files), ['shard 2 has no file']);
});

test('every real journey file runs exactly once at every shard count, and a dropped or repeated file fails', () => {
  const files = journeyFiles(JOURNEY_DIR);
  assert.ok(files.length >= 8, `found ${files.length} journey files`);
  const durations = new Map(files.map((f, i) => [f, ((i * 7919) % 1500) * 1000]));
  for (let n = 1; n <= Math.min(48, files.length); n++) {
    const plan = planShards(files, durations, n);
    assert.equal(plan.length, n);
    assert.deepEqual(planCovers(plan, files), [], `${n} shards`);
  }
  const plan = planShards(files, durations, 32);
  const dropped = plan.map((bin, i) => ({ files: i === 0 ? bin.files.slice(1) : bin.files }));
  assert.deepEqual(planCovers(dropped, files), [`${plan[0].files[0]} is in no shard`]);
  const repeated = plan.map((bin, i) => ({ files: i === 1 ? [...bin.files, plan[0].files[0]] : bin.files }));
  assert.deepEqual(planCovers(repeated, files), [`${plan[0].files[0]} is in shards 1, 2`]);
});

test('the planner as the workflow calls it prints shards that hold every real journey file exactly once', () => {
  const out = execFileSync(process.execPath, ['tooling/scripts/journey-shards.mjs', '--shards', 'auto'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const shards = JSON.parse(out).map((s) => s.split(' '));
  const printed = shards.flat().sort();
  assert.deepEqual(printed, journeyFiles(JOURNEY_DIR));
  assert.equal(new Set(printed).size, printed.length);
});

test("the repo's fresh-stack files, J-more-catalogue-11 among them, each run first in their shard of the full plan and of a targeted one", () => {
  const all = journeyFiles(JOURNEY_DIR);
  const fresh = freshFiles(JOURNEY_DIR, all);
  assert.ok(fresh.has('J-more-catalogue-11.pw.mjs'), 'J-more-catalogue-11 carries // Stack: fresh');
  for (const only of [null, 'J-more-catalogue-01.pw.mjs J-more-catalogue-11.pw.mjs']) {
    const out = execFileSync(
      process.execPath,
      ['tooling/scripts/journey-shards.mjs', '--shards', 'auto', ...(only ? ['--only', only] : [])],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const shards = JSON.parse(out).map((s) => s.split(' '));
    for (const f of fresh) {
      const shard = shards.find((s) => s.includes(f));
      if (shard) assert.equal([...shard].sort()[0], f, `${only ?? 'full'}: ${f} runs after ${[...shard].sort()[0]}`);
    }
  }
});

test("the planner's real plan never mixes custody in a shard (launch-custody.mjs)", () => {
  const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const out = execFileSync('node', ['tooling/scripts/journey-shards.mjs', '--shards', 'auto'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const shard of JSON.parse(out)) {
    const r = spawnSync('node', ['tooling/scripts/launch-custody.mjs', '--files', shard], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^(on|off)\n$/);
  }
});
