import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  FILE_ENTRY_MS,
  JOURNEY_DIR,
  MAX_SHARDS,
  SHARD_MINUTES,
  UNTIMED_STEP_MS,
  bringsItsStack,
  estimateDurations,
  fileDurations,
  fileGaps,
  journeyFiles,
  journeyIdOf,
  launchFiles,
  longestDurations,
  planShards,
  readListedJourneyIds,
  shardNeedsAdmin,
  sourceTitles,
  stepTime,
  targetFiles,
  timedSteps,
  titleDurations,
  titleEstimates,
  usesWebKitOnly,
  withFileTime,
} from './journey-shards.mjs';

const MIN = 60_000;
const planner = (...args) => spawnSync(process.execPath, ['tooling/scripts/journey-shards.mjs', ...args], { encoding: 'utf8' });
const filesOf = (run) => JSON.parse(run.stdout).map((shard) => shard.split(' '));

// Catches: a launch walk that no machine runs, so main and the beta go on without it.
test('the plan main runs holds every launch walk exactly once', () => {
  const listed = readListedJourneyIds();
  const launch = launchFiles(journeyFiles(JOURNEY_DIR), listed);
  assert.deepEqual(
    journeyFiles(JOURNEY_DIR).filter((f) => !launch.includes(f)),
    [],
    'a walk main would leave out',
  );
  const run = planner();
  assert.equal(run.status, 0, run.stderr);
  const plan = filesOf(run);
  assert.deepEqual(plan.flat().sort(), [...launch].sort());
  assert.ok(plan.length <= MAX_SHARDS);
  const ownStack = (f) => bringsItsStack(fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8'));
  const webkitOnly = (f) => usesWebKitOnly(f, fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8'));
  for (const files of plan) {
    assert.equal(new Set(files.map(ownStack)).size, 1, `${files.join(' ')}: one brings its own stack`);
    assert.equal(new Set(files.map(webkitOnly)).size, 1, `${files.join(' ')}: mixes WebKit-only and Chromium walks`);
  }
  // Catch a move or rename before main starts a different walk ahead of the planner.
  const workflow = fs.readFileSync('.github/workflows/real-app-journeys.yml', 'utf8');
  const first = /^  FIRST_JOURNEY: (\S+)$/m.exec(workflow)?.[1];
  assert.deepEqual(plan[0], [first]);
  assert.ok(ownStack(first));
});

test('a journey file names its journey; a part file names its journey too', () => {
  assert.equal(journeyIdOf('J-cex-spot-10.pw.mjs'), 'J-cex-spot-10');
  assert.equal(journeyIdOf('J-cex-spot-10-venue.pw.mjs'), 'J-cex-spot-10');
  assert.equal(journeyIdOf('apps/customer/tests/real-app/J-identity-06-trusted.pw.mjs'), 'J-identity-06');
  assert.equal(journeyIdOf('no-journey.pw.mjs'), null);
});

test('main runs the launch journeys and the walks of no single journey; the rest wait for their turn', () => {
  const files = ['J-a-1.pw.mjs', 'J-a-1-venue.pw.mjs', 'J-b-1.pw.mjs', 'shared.pw.mjs'];
  assert.deepEqual(launchFiles(files, new Set(['J-a-1'])), ['J-a-1.pw.mjs', 'J-a-1-venue.pw.mjs', 'shared.pw.mjs']);
});

test('the walks of each machine end within the target, and a longer file runs alone', () => {
  const minutes = { a: 14, b: 4, c: 3, d: 3, e: 2, f: 2, g: 1, h: 5, i: 2 };
  const files = Object.keys(minutes);
  const plan = planShards(files, new Map(files.map((f) => [f, minutes[f] * MIN])), 6 * MIN);
  assert.deepEqual(plan.flatMap((bin) => bin.files).sort(), files);
  for (const { files: own, ms } of plan) assert.ok(ms <= 6 * MIN || own.length === 1, `${own} take ${ms / MIN} min`);
  assert.deepEqual(planShards(files, new Map(files.map((f) => [f, minutes[f] * MIN])), 6 * MIN), plan, 'the same plan again');
});

test('refuses a file name that would match other files as a glob', () => {
  assert.throws(() => planShards(['J-x-[a].pw.mjs', 'b'], new Map(), MIN), /as a glob/);
});

test('walks that need more than the most machines still run, each machine for longer', () => {
  const many = Array.from({ length: MAX_SHARDS + 1 }, (_, i) => `f${i}`);
  const plan = planShards(many, new Map(many.map((f) => [f, 9 * MIN])), MIN);
  assert.ok(plan.length <= MAX_SHARDS, `${plan.length} machines`);
  assert.deepEqual(plan.flatMap((bin) => bin.files).sort(), many.sort());
});

test('finds journey files in nested folders, never in node_modules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-shards-'));
  for (const f of ['J-a.pw.mjs', 'bank/J-b.pw.mjs', 'helper.mjs', 'node_modules/x/J-c.pw.mjs']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  assert.deepEqual(journeyFiles(dir), ['J-a.pw.mjs', 'bank/J-b.pw.mjs']);
  fs.rmSync(dir, { recursive: true });
});

test('a targeted run takes only journey files that exist, with or without the folder and the ending', () => {
  const files = ['J-bank-04.pw.mjs', 'J-p2p-21.pw.mjs'];
  assert.deepEqual(targetFiles('apps/customer/tests/real-app/J-p2p-21.pw.mjs, J-bank-04 J-p2p-21', files), files);
  assert.throws(() => targetFiles('J-gone-01', files), /not a journey file .*J-gone-01/);
  assert.throws(() => targetFiles(' , ', files), /names no journey file/);
});

test("a pull request's plan holds exactly the files it names, and is never the whole list", () => {
  const picked = launchFiles(journeyFiles(JOURNEY_DIR), readListedJourneyIds()).slice(0, 5);
  const run = planner('--pull', '--only', picked.join(' '));
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(filesOf(run).flat().sort(), [...picked].sort());
  const all = planner('--pull', '--only', launchFiles(journeyFiles(JOURNEY_DIR), readListedJourneyIds()).join(' '));
  assert.deepEqual(filesOf(all), filesOf(planner()), 'every launch walk: spread over as many machines as on main');
  const whole = planner('--pull');
  assert.equal(whole.status, 1);
  assert.match(whole.stderr, /never the full suite/);
});

const at = (minute, duration) => ({ status: 'passed', duration, startTime: new Date(Date.UTC(2026, 11, 5) + minute * MIN).toISOString() });
const report = {
  suites: [
    {
      file: 'J-a.pw.mjs',
      specs: [
        { title: 'J-a #1 opens', tests: [{ results: [at(0, MIN), at(2, MIN)] }] },
        { title: 'J-a #2 pays', tests: [{ results: [at(5, 2 * MIN)] }] },
        { title: 'J-a #3 later', tests: [{ results: [{ status: 'skipped', duration: 0 }] }] },
      ],
      suites: [],
    },
    { title: 'group', suites: [{ file: 'nested/J-b.pw.mjs', specs: [{ title: 'J-b #1', tests: [{ results: [at(0, 400)] }] }] }] },
  ],
};

test("a file's time is read from a run: its steps with their retries, the time between them, and its entry", () => {
  assert.deepEqual([...fileDurations(report)], [['J-a.pw.mjs', 4 * MIN], ['nested/J-b.pw.mjs', 400]]); // prettier-ignore
  assert.deepEqual([...fileGaps(report)], [['J-a.pw.mjs', 3 * MIN], ['nested/J-b.pw.mjs', 0]]); // prettier-ignore
  assert.deepEqual([...timedSteps(report)], [['J-a.pw.mjs', 2], ['nested/J-b.pw.mjs', 1]]); // prettier-ignore
  assert.equal(titleDurations(report).get('J-a #1 opens'), 2 * MIN);
  const whole = withFileTime(new Map([['J-a.pw.mjs', 4 * MIN], ['new', MIN]]), new Map([['J-a.pw.mjs', 3 * MIN]])); // prettier-ignore
  assert.equal(whole.get('J-a.pw.mjs'), 7 * MIN + FILE_ENTRY_MS);
  assert.equal(whole.get('new'), 4 * MIN + FILE_ENTRY_MS, 'a file no run timed takes the middle gap');
  assert.equal(fileDurations(undefined).size + fileGaps({}).size, 0, 'a report with nothing in it');
  assert.deepEqual([...longestDurations([new Map([['a', 5]]), new Map([['a', 50]]), new Map()])], [['a', 50]]); // prettier-ignore
});

test('a file no run timed counts by its steps, and a step moved into a part file takes its time along', () => {
  const past = new Map([['old', 100]]);
  const timed = new Map([['old', 4]]);
  const steps = new Map([['old', 6], ['new', 3]]); // prettier-ignore
  assert.equal(stepTime(['old', 'new'], past, timed), 25);
  assert.deepEqual([...estimateDurations(['old', 'new'], past, timed, steps)], [['old', 150], ['new', 75]]); // prettier-ignore
  assert.equal(stepTime(['new'], new Map(), new Map()), UNTIMED_STEP_MS);
  const text = "const J = 'J-a';\ntest(`${J} #1 opens`, () => {});\n  test('J-a #9 is new', () => {});\n";
  assert.deepEqual(sourceTitles(text), ['J-a #1 opens', 'J-a #9 is new']);
  assert.equal(sourceTitles('test(`${other} #1`, () => {});'), null, 'a title built from anything else is not guessed');
  const moved = titleEstimates(['part', 'none'], new Map([['part', text]]), titleDurations(report), 7, new Map([['none', 3]])); // prettier-ignore
  assert.deepEqual([...moved], [['part', 2 * MIN + 7], ['none', 3]]); // prettier-ignore
});

// Catches: one long walk file holding up every merge while nobody is told which.
test('a file that alone takes longer than a machine may is named', () => {
  const file = launchFiles(journeyFiles(JOURNEY_DIR), readListedJourneyIds())[0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-shards-'));
  const long = { suites: [{ file, specs: [{ title: 'x', tests: [{ results: [at(0, 3 * SHARD_MINUTES * MIN)] }] }] }] };
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(long));
  const run = planner('--report', path.join(dir, 'report.json'));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, new RegExp(`::warning::${file} takes about`));
  fs.rmSync(dir, { recursive: true });
});

// Catches: skipping the founder console for a walk that needs it, or starting it when uncertain fails closed to admin=true.
test('shardNeedsAdmin and --admin detect console walks and default to true whenever uncertain', () => {
  assert.equal(shardNeedsAdmin(['next-held-venue.pw.mjs']), false);
  assert.equal(shardNeedsAdmin('next-held-venue.pw.mjs next-front-venue.pw.mjs'), false);
  assert.equal(shardNeedsAdmin(['J-ops-console-02-customer-search.pw.mjs']), true);
  assert.equal(shardNeedsAdmin('next-held-venue.pw.mjs J-ops-console-02-customer-search.pw.mjs'), true);

  // Uncertain inputs always fail safe to true.
  assert.equal(shardNeedsAdmin([]), true);
  assert.equal(shardNeedsAdmin(''), true);
  assert.equal(shardNeedsAdmin(null), true);
  assert.equal(shardNeedsAdmin(['J-does-not-exist-99.pw.mjs']), true);
  assert.equal(
    shardNeedsAdmin(['next-held-venue.pw.mjs'], JOURNEY_DIR, () => {
      throw new Error('EACCES');
    }),
    true,
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-shards-admin-'));
  try {
    fs.writeFileSync(path.join(dir, 'plain.pw.mjs'), "import { x } from './helper.mjs';\n");
    fs.writeFileSync(path.join(dir, 'helper.mjs'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(dir, 'via-helper.pw.mjs'), "import { a } from './console-helper.mjs';\n");
    fs.writeFileSync(path.join(dir, 'console-helper.mjs'), "import { ADMIN } from './admin.mjs';\nexport const a = ADMIN;\n");
    fs.writeFileSync(path.join(dir, 'broken-import.pw.mjs'), "import { z } from './missing-dep.mjs';\n");
    fs.writeFileSync(path.join(dir, 'outside.pw.mjs'), "import '../unknown.mjs';\n");
    fs.mkdirSync(path.join(dir, 'nested'));
    fs.writeFileSync(path.join(dir, 'nested', 'journey.mjs'), "import '../admin.mjs';\n");
    assert.equal(shardNeedsAdmin(['nested/journey.mjs'], dir), true);
    assert.equal(shardNeedsAdmin(['outside.pw.mjs'], dir), true);
    assert.equal(shardNeedsAdmin(['plain.pw.mjs'], dir), false);
    assert.equal(shardNeedsAdmin(['via-helper.pw.mjs'], dir), true);
    assert.equal(shardNeedsAdmin(['broken-import.pw.mjs'], dir), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const noAdmin = planner('--admin', 'next-held-venue.pw.mjs');
  assert.equal(noAdmin.status, 0, noAdmin.stderr);
  assert.equal(noAdmin.stdout.trim(), 'false');

  const withAdmin = planner('--admin', 'next-held-venue.pw.mjs J-ops-console-02-customer-search.pw.mjs');
  assert.equal(withAdmin.status, 0, withAdmin.stderr);
  assert.equal(withAdmin.stdout.trim(), 'true');

  const empty = planner('--admin');
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(empty.stdout.trim(), 'true');

  const unknown = planner('--admin', 'J-does-not-exist-99.pw.mjs');
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.equal(unknown.stdout.trim(), 'true');
});

test('usesWebKitOnly matches top-level WebKit phone venue walks only', () => {
  assert.equal(usesWebKitOnly('next-phone-send-venue.pw.mjs', "test.use({ browserName: 'webkit' });\n"), true);
  assert.equal(usesWebKitOnly('next-phone-send-venue.pw.mjs', 'test.use({ browserName: "webkit" });\n'), true);
  assert.equal(usesWebKitOnly('next-phone-send-venue.pw.mjs', '// no webkit\n'), false);
  assert.equal(usesWebKitOnly('next-door.pw.mjs', "test.use({ browserName: 'webkit' });\n"), false);
});
