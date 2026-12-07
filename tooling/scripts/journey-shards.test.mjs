// Proves the journey shard split without a run. Run: node --test tooling/scripts/journey-shards.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOURNEY_DIR,
  MAX_SHARDS,
  MIN_SHARDS,
  MIN_TARGET_MINUTES,
  TARGETED_MAX_SHARDS,
  freshFiles,
  fileGaps,
  fullPlan,
  journeyFiles,
  planByCustody,
  planCovers,
  planShards,
  shardCount,
  shardTarget,
  targetFiles,
  targetedShards,
  PR_MAX_SHARDS,
  TAPE_READY_MINUTES,
  shardEnd,
  liveFiles,
  tapeFiles,
  tapeMinutes,
} from './journey-shards.mjs';

test('finds journey files in nested folders, never in node_modules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-shards-'));
  for (const f of ['J-a.pw.mjs', 'bank/J-b.pw.mjs', 'helper.mjs', 'node_modules/x/J-c.pw.mjs']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  assert.deepEqual(journeyFiles(dir), ['J-a.pw.mjs', 'bank/J-b.pw.mjs']);
  fs.rmSync(dir, { recursive: true });
});

test('refuses a file name that would match other files as a glob', () => {
  assert.throws(() => planShards(['J-x-[a].pw.mjs', 'b'], new Map(), 1), /as a glob/);
});

test('every file lands in exactly one shard and every shard gets one', () => {
  const files = Array.from({ length: 80 }, (_, i) => `J-${String(i).padStart(2, '0')}.pw.mjs`);
  const durations = new Map(files.map((f, i) => [f, (i * 7919) % 1200]));
  const plan = planShards(files, durations, 8);
  assert.equal(plan.length, 8);
  assert.ok(plan.every((bin) => bin.files.length > 0));
  assert.deepEqual(plan.flatMap((bin) => bin.files).sort(), [...files].sort());
});

// #8032: run 43130806194 could not download the last reports (HTTP 403, the installation's rate limit), planned "about
// 0 min" on the 8-shard floor, and every shard hit its time limit. With no report the full suite still plans its size.
test('the planner as the workflow calls it with no report plans the full suite at its real size, not the floor', () => {
  const run = execFileSync(process.execPath, ['tooling/scripts/journey-shards.mjs', '--shards', 'auto'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const shards = JSON.parse(run);
  // Well past the 8-shard floor #8032 fell to: the untimed suite is far over 32 shards of 10 minutes, so it plans past
  // the old pull-request ceiling, within main's.
  assert.ok(shards.length > 32 && shards.length <= MAX_SHARDS, `${shards.length} shards`);
  assert.deepEqual(shards.flatMap((s) => s.split(' ')).sort(), journeyFiles(JOURNEY_DIR));
});

// Every full run aims each shard at the floor, up to main's ceiling, so a pull request's journey meets the same
// neighbours as on main (MAX_SHARDS: #8509's runs 43731598319 and 43745698376 went red in shards of 10 files on
// steps main passed in shards of 3 to 6). A targeted run keeps its own plan.
test('every full run, on main or off it, plans 10-minute shards up to 90, the same plan from the same reports', () => {
  const min = 60_000;
  assert.deepEqual(fullPlan(), { target: MIN_TARGET_MINUTES * min, max: MAX_SHARDS });
  assert.equal(MAX_SHARDS, 90);
  const plan = (args) =>
    JSON.parse(
      execFileSync(process.execPath, ['tooling/scripts/journey-shards.mjs', '--shards', 'auto', ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    );
  const main = plan(['--main']);
  // With no report every step counts UNTIMED_STEP_MS: more shards than the old 32, never past main's ceiling.
  assert.ok(main.length > 32 && main.length <= MAX_SHARDS, `${main.length} shards`);
  assert.deepEqual(main.flatMap((s) => s.split(' ')).sort(), journeyFiles(JOURNEY_DIR));
  // A pull request's full run (no --main) gets the very same shards, each with the same files.
  assert.deepEqual(plan([]), main);
  // --only wins: a targeted run is never main's, so --main never lifts its cap.
  assert.ok(plan(['--main', '--only', 'J-wallet-05']).length <= TARGETED_MAX_SHARDS);
});

test('a targeted run takes only existing journey files, with or without the folder and the suffix', () => {
  const files = ['J-bank-04.pw.mjs', 'J-wallet-05.pw.mjs', 'nested/J-p2p-01.pw.mjs'];
  assert.deepEqual(targetFiles('J-wallet-05.pw.mjs', files), ['J-wallet-05.pw.mjs']);
  assert.deepEqual(targetFiles(' apps/customer/tests/real-app/J-wallet-05.pw.mjs,J-bank-04\nnested/J-p2p-01 J-bank-04 ', files), [
    'J-bank-04.pw.mjs',
    'J-wallet-05.pw.mjs',
    'nested/J-p2p-01.pw.mjs',
  ]);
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

test('the coverage check passes a plan that runs every file once', () => {
  const files = ['a.pw.mjs', 'b.pw.mjs', 'c.pw.mjs'];
  assert.deepEqual(planCovers(planShards(files, new Map(), 2), files), []);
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

// The real journey list, through the planner as the workflow runs it, at every shard count it may pick: every file runs
// exactly once. Then the same check, planted with one file dropped and one repeated, must fail.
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

test("a pull request's run takes the shards its target asks, at most 60, and is never the full suite (project-state#3377, #3035)", () => {
  const min = 60_000;
  assert.equal(PR_MAX_SHARDS, 60);
  const timed = (n, each) => {
    const files = Array.from({ length: n }, (_, i) => `J-x-${String(i).padStart(3, '0')}.pw.mjs`);
    return { files, durations: new Map(files.map((f) => [f, each * min])) };
  };
  // #9170's bounded set (run 44668020108): 65 files, about 194 minutes, at the 10-minute target. A pull request's run
  // takes the 20 shards the target asks; packed into a run by hand's 10 they ran 20 to 25 minutes each.
  const bounded = timed(65, 3);
  assert.equal(
    targetedShards(bounded.files, bounded.durations, 10 * min, undefined, true),
    20,
    "a pull request's run: what the target asks",
  );
  assert.equal(targetedShards(bounded.files, bounded.durations, 10 * min), TARGETED_MAX_SHARDS, 'a run by hand keeps its cap');
  // Planted, the past mistake (#8836's run 44250481099: 355 files planned as a full run): a run by hand still fails open
  // to the full plan, a pull request's stops at 60.
  const big = timed(400, 5);
  assert.equal(targetedShards(big.files, big.durations, 15 * min), MAX_SHARDS, 'a run by hand: planned as a full run');
  assert.equal(targetedShards(big.files, big.durations, 15 * min, undefined, true), 60, "a pull request's run: 60");
  assert.equal(
    targetedShards(timed(60, 5).files, timed(60, 5).durations, 15 * min, undefined, true),
    20,
    'under the cap: what the target asks',
  );
  // Few files take as few shards as before.
  assert.equal(targetedShards(timed(3, 5).files, timed(3, 5).durations, 10 * min, undefined, true), 2);
  // The planner refuses a pull request's run with no journeys input (the full suite).
  const out = spawnSync('node', [fileURLToPath(new URL('./journey-shards.mjs', import.meta.url)), '--shards', 'auto', '--pull'], {
    encoding: 'utf8',
  });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /never the full suite/);
});

// Run 44250481099 (18 Nov 2026): the touched-journeys map narrowed four svc-bank paths to 355 journey files, about 877
// minutes. The targeted plan stopped at 32 shards of about 27 minutes and the run took 45 minutes, while full runs of 64
// shards took 28 to 34. A targeted run too big for its cap plans exactly as the full suite would.
test('a targeted run too big for its 10-shard cap plans as a full run does, up to 90 shards, never fewer', () => {
  const min = 60_000;
  const files = Array.from({ length: 355 }, (_, i) => `J-x-${String(i).padStart(3, '0')}.pw.mjs`);
  const durations = new Map(files.map((f) => [f, (877 / 355) * min]));
  const full = fullPlan();
  const asFull = Math.min(files.length, shardCount(877 * min, full.target, MIN_SHARDS, full.max));
  assert.equal(asFull, 88);
  assert.equal(targetedShards(files, durations, 10 * min), asFull);
  assert.equal(targetedShards(files, durations, 25 * min), asFull, 'a long target does not shrink it below the full plan');
  const plan = planShards(files, durations, asFull);
  assert.deepEqual(planCovers(plan, files), [], 'every file runs exactly once');
  assert.ok(Math.max(...plan.map((bin) => bin.ms)) <= 15 * min, 'shards of about 15 minutes, not 27');
});

test('the planner as the workflow calls it for a targeted run prints at most 10 shards holding exactly the named files', () => {
  const all = journeyFiles(JOURNEY_DIR);
  const named = all.slice(0, 40);
  const out = execFileSync(process.execPath, ['tooling/scripts/journey-shards.mjs', '--shards', 'auto', '--only', named.join(' ')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const shards = JSON.parse(out).map((s) => s.split(' '));
  assert.ok(shards.length <= TARGETED_MAX_SHARDS, `${shards.length} shards`);
  assert.deepEqual(shards.flat().sort(), [...named].sort());
});

// A file that needs a fresh stack (`// Stack: fresh`) runs first in its shard: only files after it in name order, the
// order Playwright runs a shard in, share its shard (#7994: J-more-catalogue-11 #1 read J-more-catalogue-01 #6's launch).
test('a file that needs a fresh stack runs first in its shard, whatever the times say', () => {
  const files = ['J-a.pw.mjs', 'J-b.pw.mjs', 'J-c.pw.mjs', 'J-m.pw.mjs', 'J-x.pw.mjs', 'J-y.pw.mjs', 'J-z.pw.mjs'];
  const durations = new Map(files.map((f, i) => [f, (i + 1) * 1000]));
  const fresh = new Set(['J-m.pw.mjs']);
  for (const shards of [2, 3, 4]) {
    const plan = planShards(files, durations, shards, fresh);
    const bin = plan.find((b) => b.files.includes('J-m.pw.mjs'));
    assert.equal(bin.files[0], 'J-m.pw.mjs', `${shards} shards: ${JSON.stringify(plan)}`);
    assert.deepEqual(planCovers(plan, files, fresh), []);
  }
  // Without the line the same times put J-c before J-m in J-m's shard: the order that broke #7994.
  const loose = planShards(files, durations, 2);
  assert.notEqual(loose.find((b) => b.files.includes('J-m.pw.mjs')).files[0], 'J-m.pw.mjs', JSON.stringify(loose));
});

test('the plan check names a fresh-stack file that another file runs before in its shard', () => {
  const files = ['J-a.pw.mjs', 'J-m.pw.mjs', 'J-z.pw.mjs'];
  const broken = [
    { ms: 2, files: ['J-a.pw.mjs', 'J-m.pw.mjs'] },
    { ms: 1, files: ['J-z.pw.mjs'] },
  ];
  assert.deepEqual(planCovers(broken, files, new Set(['J-m.pw.mjs'])), [
    'J-m.pw.mjs needs a fresh stack but runs after J-a.pw.mjs in shard 1',
  ]);
  assert.deepEqual(planCovers(broken, files), []);
});

test('a plan that cannot run every fresh-stack file first refuses by name', () => {
  assert.throws(
    () => planShards(['J-a.pw.mjs', 'J-m.pw.mjs'], new Map(), 1, new Set(['J-m.pw.mjs'])),
    /J-a\.pw\.mjs runs before every file that needs a fresh stack/,
  );
  assert.throws(
    () => planShards(['J-a.pw.mjs', 'J-m.pw.mjs'], new Map(), 1, new Set(['J-a.pw.mjs', 'J-m.pw.mjs'])),
    /2 journey files need a fresh stack and there are 1 shards/,
  );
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

test('a shard ends with its files in name order, the first that reads the tape once the market has run live long enough', () => {
  const min = 60_000;
  const d = new Map([
    ['J-academy-02.pw.mjs', 1.2 * min],
    ['J-algo-dev-08.pw.mjs', 2 * min],
    ['J-algo-dev-14.pw.mjs', 1 * min],
    ['J-identity-08.pw.mjs', 5 * min],
    ['J-wallet-01.pw.mjs', 9 * min],
  ]);
  const tape = new Set(['J-algo-dev-14.pw.mjs']);
  const live = new Set(['J-algo-dev-08.pw.mjs', 'J-algo-dev-14.pw.mjs']);
  const ready = TAPE_READY_MINUTES * min;
  // A still file before it adds no bar to the tape (project-state#4415): its whole wait comes after it.
  assert.equal(
    shardEnd(['J-wallet-01.pw.mjs', 'J-algo-dev-14.pw.mjs', 'J-academy-02.pw.mjs'], d, tape, undefined, live),
    1.2 * min + ready + 10 * min,
  );
  // A live file before it fills its wait.
  assert.equal(shardEnd(['J-algo-dev-14.pw.mjs', 'J-algo-dev-08.pw.mjs'], d, tape, undefined, live), ready + 1 * min);
  assert.equal(shardEnd(['J-academy-02.pw.mjs', 'J-identity-08.pw.mjs'], d, tape, undefined, live), 6.2 * min, 'no tape, no wait');
  assert.equal(shardEnd(['J-algo-dev-14.pw.mjs'], d, tape, 0.5 * min), 1.5 * min);
  assert.equal(shardEnd(['J-wallet-01.pw.mjs', 'J-academy-02.pw.mjs'], d), 10.2 * min, 'without a tape set it sums');
});

test("pull request run 47681189150's tape shards: the wait counts only the live market's minutes, and the plan that counts them keeps every shard within 1.3 times the median (project-state#4415)", () => {
  const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/journey-shards-run-47681189150.json', import.meta.url), 'utf8'));
  const d = new Map(Object.entries(fx.seconds).map(([f, s]) => [f, s * 1000]));
  const files = [...d.keys()];
  const tape = new Set(fx.tape);
  const live = new Set(fx.live);
  const min = 60_000;
  // The model against the run: each shard holding a file that reads the tape, from its own files' times.
  const holding = fx.plan.map((bin, i) => ({ bin, ran: fx.shardSeconds[i] * 1000 })).filter(({ bin }) => bin.some((f) => tape.has(f)));
  assert.equal(holding.length, 10);
  // The past mistake: the tape counted ready 8.5 minutes into the shard, whatever ran before it (every file live).
  const blindEnd = (bin) => shardEnd(bin, d, tape, 8.5 * min, new Set(files));
  const liveEnd = (bin) => shardEnd(bin, d, tape, undefined, live);
  const off = (end) => Math.max(...holding.map(({ bin, ran }) => Math.abs(end(bin) - ran)));
  assert.ok(off(blindEnd) > 5 * min, `the old model's worst shard is off by ${(off(blindEnd) / min).toFixed(1)} min`);
  assert.ok(off(liveEnd) < 3 * min, `the live model's worst shard is off by ${(off(liveEnd) / min).toFixed(1)} min`);
  // A shard job's setup before its journeys (SETUP_SPREAD_MINUTES).
  const ratio = (plan) => {
    const ends = plan.map((bin) => 2.1 * min + liveEnd(bin.files ?? bin)).sort((a, b) => a - b);
    return ends.at(-1) / ends[Math.floor(ends.length / 2)];
  };
  assert.ok(ratio(fx.plan) > 1.3, `the run's own plan's longest shard is ${ratio(fx.plan).toFixed(2)} times its median`);
  const plan = planShards(files, d, fx.plan.length, new Set(), tape, live);
  assert.deepEqual(planCovers(plan, files), []);
  assert.ok(ratio(plan) <= 1.3, `the plan's longest shard is ${ratio(plan).toFixed(2)} times its median`);
});

test("pull request run 47678498788's two custody switches: each takes the shards its own time asks, so neither group's shard runs past 1.3 times the median (project-state#4415)", () => {
  const min = 60_000;
  // The run's plan: the launch desk's 5 files about 13 minutes, today's 11 about 16, a 10-minute target.
  const launch = {
    'J-cex-spot-01-hl-venue.pw.mjs': 0.5,
    'J-cex-spot-01.pw.mjs': 3.3,
    'J-home-ia-01-venue.pw.mjs': 1.4,
    'J-home-ia-01.pw.mjs': 3.3,
    'J-identity-01.pw.mjs': 4.5,
  };
  const today = {
    'J-developer-18.pw.mjs': 2.7,
    'J-home-ia-01-custodial.pw.mjs': 2.4,
    'J-ops-console-01.pw.mjs': 1.8,
    'J-p2p-01.pw.mjs': 3.2,
    'J-ops-console-01-service-page.pw.mjs': 1.1,
    'J-ops-console-01-announcements.pw.mjs': 0.9,
    'J-ops-console-01-maintenance.pw.mjs': 0.8,
    'J-ops-console-01-search.pw.mjs': 0.8,
    'J-ops-console-01-settings.pw.mjs': 0.8,
    'J-ops-console-01-health.pw.mjs': 0.8,
    'J-ops-console-01-ops-room.pw.mjs': 0.7,
  };
  const d = new Map(Object.entries({ ...launch, ...today }).map(([f, m]) => [f, m * min]));
  const files = [...d.keys()].sort();
  const custodyOf = (f) => (f in launch ? 'off' : 'on');
  const ratio = (plan) => {
    const ends = plan.map((bin) => 2.1 * min + bin.ms).sort((a, b) => a - b);
    return ends.at(-1) / ends[Math.floor(ends.length / 2)];
  };
  // The past mistake: the count from the whole run's time, then split by custody.
  const blind = planByCustody(files, d, Math.ceil(29 / 10), new Set(), new Set(), custodyOf);
  assert.ok(ratio(blind) > 1.3, `the old count's longest shard is ${ratio(blind).toFixed(2)} times its median`);
  const shards = targetedShards(files, d, 10 * min, undefined, true, custodyOf);
  assert.equal(shards, 4);
  const plan = planByCustody(files, d, shards, new Set(), new Set(), custodyOf);
  assert.deepEqual(planCovers(plan, files, new Set(), custodyOf), []);
  assert.ok(ratio(plan) <= 1.3, `the plan's longest shard is ${ratio(plan).toFixed(2)} times its median`);
});

test("the repo's files the market runs live for are the ones with a Market: live line, and every file that reads the tape is one", () => {
  const files = journeyFiles(JOURNEY_DIR);
  const live = liveFiles(JOURNEY_DIR, files);
  assert.ok(live.has('J-algo-dev-14.pw.mjs') && !live.has('J-academy-02.pw.mjs'));
  for (const f of tapeFiles(JOURNEY_DIR, files)) assert.ok(live.has(f), `${f} reads the tape on a still market`);
});

test("the repo's files that read the tape are the ones that call tapeWindow", () => {
  const files = journeyFiles(JOURNEY_DIR);
  const tape = tapeFiles(JOURNEY_DIR, files);
  assert.ok(tape.has('J-algo-dev-14.pw.mjs') && tape.has('J-algo-dev-06.pw.mjs'));
  assert.ok(!tape.has('J-academy-02.pw.mjs'));
  // A window longer than the oldest seeded stack holds its chart history, so it waits on nothing (LIVE_TAPE_MAX_MINUTES).
  assert.ok(!tape.has('J-algo-dev-16.pw.mjs'));
  assert.deepEqual(tapeMinutes('const W = 60;\nawait tapeWindow(W);\nawait tapeWindow(30, { least: 3 });\nawait tapeWindow(LATER);'), [
    60,
    30,
    NaN,
  ]);
});

test("run 45138504039's shard waiting on the tape: the plan that counts the wait keeps every shard within 1.3 times the median (project-state#3917)", () => {
  const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/journey-shards-run-45138504039.json', import.meta.url), 'utf8'));
  const d = new Map(Object.entries(fx.seconds).map(([f, s]) => [f, s * 1000]));
  const files = [...d.keys()];
  const tape = new Set(fx.tape);
  // A shard job's setup before its journeys: the median of 136 shard jobs on 23 Nov 2026 (SETUP_SPREAD_MINUTES).
  const setup = 2.1 * 60_000;
  const ratio = (plan) => {
    const ends = plan.map((bin) => setup + shardEnd(bin.files, d, tape)).sort((a, b) => a - b);
    return ends.at(-1) / ends[Math.floor(ends.length / 2)];
  };
  // The past mistake: the run's own plan of 30 shards, made blind to the wait (no tape set), as before this change.
  const blind = planShards(files, d, 30);
  assert.ok(ratio(blind) > 1.3, `the blind plan's longest shard is ${ratio(blind).toFixed(2)} times its median`);
  // The plan as the workflow now makes it: the target and count from the times, the wait counted.
  const shards = targetedShards(files, d, shardTarget(d), undefined, true);
  const plan = planShards(files, d, shards, new Set(), tape);
  assert.deepEqual(planCovers(plan, files), []);
  assert.ok(ratio(plan) <= 1.3, `the plan's longest shard is ${ratio(plan).toFixed(2)} times its median`);
  // Counting the wait alone, at the run's own 30 shards, already brings it under the bar.
  assert.ok(ratio(planShards(files, d, 30, new Set(), tape)) <= 1.3);
});

// #11077: a launch-desk file's stack runs custody as launch does, a frozen journey's on today's, so no shard mixes them.
test('plans each custody switch apart, so no shard mixes a launch-desk file with a frozen one', () => {
  const files = [
    'J-a-1.pw.mjs',
    'J-a-1-venue.pw.mjs',
    'J-a-2.pw.mjs',
    'J-b-1.pw.mjs',
    'J-b-2.pw.mjs',
    'J-b-3.pw.mjs',
    'J-b-4.pw.mjs',
    'J-b-5.pw.mjs',
  ];
  const durations = new Map(files.map((f) => [f, 60_000]));
  const custodyOf = (f) => (f.startsWith('J-a-') ? 'off' : 'on');
  const plan = planByCustody(files, durations, 4, new Set(), new Set(), custodyOf);
  assert.equal(plan.length, 4);
  assert.deepEqual(planCovers(plan, files, new Set(), custodyOf), []);
  assert.deepEqual(
    plan.map((bin) => custodyOf(bin.files[0])),
    ['off', 'on', 'on', 'on'],
  );
  // The same files planned without the switch mix them, and planCovers names it.
  const mixed = planShards(files, durations, 3);
  assert.ok(planCovers(mixed, files, new Set(), custodyOf).some((p) => /mixes custody off and on/.test(p)));
  // One shard can't keep two switches apart; the caller takes one more shard.
  assert.throws(() => planByCustody(files, durations, 1, new Set(), new Set(), custodyOf), /cannot keep 2 custody switches apart/);
  // Without a switch the plan is planShards' own.
  assert.deepEqual(planByCustody(files, durations, 3), planShards(files, durations, 3));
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

test("a file's time between its steps is read from each result's start and end, in start order, retries included (project-state#4415)", () => {
  const at = (s) => new Date(Date.parse('2026-12-05T21:00:00Z') + s * 1000).toISOString();
  const r = {
    suites: [
      {
        file: 'J-a.pw.mjs',
        specs: [
          // Out of order in the report: #2 started 30 s after #1 ended, its retry 90 s after the failed try ended.
          {
            title: '#2',
            tests: [
              {
                results: [
                  { duration: 10_000, startTime: at(40) },
                  { duration: 5_000, startTime: at(140) },
                ],
              },
            ],
          },
          { title: '#1', tests: [{ results: [{ duration: 10_000, startTime: at(0) }] }] },
        ],
      },
      { file: 'J-b.pw.mjs', specs: [{ title: '#1', tests: [{ results: [{ duration: 1_000 }, { duration: 1_000 }] }] }] },
    ],
  };
  assert.deepEqual(
    [...fileGaps(r)],
    [
      ['J-a.pw.mjs', 120_000],
      ['J-b.pw.mjs', 0],
    ],
    'a result with no start time adds nothing',
  );
  assert.equal(fileGaps({}).size, 0);
});
