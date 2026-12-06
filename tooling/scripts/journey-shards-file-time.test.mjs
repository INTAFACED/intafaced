// The shard plan counts what a shard spends on a journey file besides its steps' own time (project-state#4415).
// Run: node --test tooling/scripts/journey-shards-file-time.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JOURNEY_DIR, journeyFiles, sourceTitles, tapeFiles } from './journey-shards.mjs';

// Pull request run 47566329964 (5 Dec 2026) in small: its shards ran 1.31 times their plan on average, since each file
// spent about 35 s between and before its steps that no step's duration holds. Here every step takes 60 s and the
// worker spends another 60 s between each step and the next, as a world restore or a fixture does.
test("the planner as the workflow calls it counts the time between a file's steps and the entry to each file", () => {
  const files = journeyFiles(JOURNEY_DIR);
  const tape = tapeFiles(JOURNEY_DIR, files);
  const picked = files
    .filter((f) => !tape.has(f))
    .map((f) => [f, sourceTitles(fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8'))])
    .filter(([, titles]) => titles && titles.length >= 5)
    .slice(0, 2);
  assert.equal(picked.length, 2, 'two journey files whose step titles can be read');
  const step = 60_000;
  const t0 = Date.parse('2026-12-05T21:00:00Z');
  const suites = picked.map(([file, titles], f) => ({
    file,
    specs: titles.map((title, i) => ({
      title,
      tests: [
        {
          results: [{ status: 'passed', duration: step, startTime: new Date(t0 + f * 3_600_000 + i * 2 * step).toISOString() }],
        },
      ],
    })),
  }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-shards-file-time-'));
  const report = path.join(dir, 'report.json');
  fs.writeFileSync(report, JSON.stringify({ suites }));
  const run = spawnSync(
    process.execPath,
    ['tooling/scripts/journey-shards.mjs', '--shards', 'auto', '--report', report, '--only', picked.map(([f]) => f).join(' '), '--pull'],
    { encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  const steps = picked.reduce((n, [, titles]) => n + titles.length, 0);
  const own = steps * step;
  const between = (steps - picked.length) * step;
  const said = Number(/about (\d+) min in all/.exec(run.stderr)?.[1]);
  assert.ok(Math.round(own / 60_000) !== Math.round((own + between) / 60_000), 'the planted gaps change the total');
  assert.ok(
    said >= Math.round((own + between) / 60_000),
    `the plan says ${said} min for ${Math.round(own / 60_000)} min of steps and ${Math.round(between / 60_000)} min between them: ${run.stderr}`,
  );
});
