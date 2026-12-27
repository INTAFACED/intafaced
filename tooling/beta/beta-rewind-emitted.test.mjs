// tooling-tests: first. Writes a test, runs it in a process and a Chromium of its own, and does so four times (~20 s on CI).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { emitRegressionTest } from './beta-rewind-emit-test.mjs';
import { makeBaseTape, makeTempDir, removeTempDirs, writeDistApp } from './beta-rewind-fixtures.mjs';
import { formatReport, launchReplayBrowser, main as rewindMain, replayTape, runCompare } from './beta-rewind.mjs';

let sharedBrowser = null;

before(async () => {
  sharedBrowser = await launchReplayBrowser();
});

after(async () => {
  if (sharedBrowser) {
    try {
      await sharedBrowser.close();
    } catch {}
    sharedBrowser = null;
  }
  removeTempDirs();
});

// ============================================================================
// 7. --emit-test End-to-End Proof (FAILS on buggy build, PASSES on repaired!)
// ============================================================================
test('emitRegressionTest produces zero-leak private test that FAILS on buggy build and PASSES on repaired build', async () => {
  const buggyDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <button data-testid="submit-btn">Place Order</button>
  <script>
    document.querySelector('[data-testid="submit-btn"]').addEventListener('click', () => {
      throw new Error('OrderFormCrash: null quantity precision');
    });
  </script>
</body>
</html>`);

  const repairedDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <button data-testid="submit-btn">Place Order</button>
  <div id="ok"></div>
  <script>
    document.querySelector('[data-testid="submit-btn"]').addEventListener('click', () => {
      document.getElementById('ok').textContent = 'submitted safely';
    });
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'ui.press', seq: 1, tMs: 20, target: { tag: 'button', testId: 'submit-btn' } },
    { kind: 'fault', seq: 2, tMs: 25, faultKind: 'error', name: 'Error', message: 'OrderFormCrash: null quantity precision' },
  ]);

  // Verify runCompare detects the fix cleanly!
  const cmp = await runCompare({
    tape,
    recordedDistDir: buggyDist,
    todayDistDir: repairedDist,
    captureScreenshots: false,
  });
  assert.equal(cmp.recorded.verdict.reproduced, true);
  assert.equal(cmp.today.verdict.reproduced, false);
  assert.equal(cmp.today.faults.length, 0);
  assert.equal(cmp.fixed, true);

  const missingButton = writeDistApp('<!doctype html><html data-money-mode="test"><body></body></html>');
  const incomplete = await runCompare({
    tape,
    recordedDistDir: buggyDist,
    todayDistDir: missingButton,
    browser: sharedBrowser,
    captureScreenshots: false,
  });
  assert.equal(incomplete.today.divergences[0].kind, 'ui_target_missing');
  assert.equal(incomplete.fixed, false);

  // A press that something covers is told as a difference, and the picture of the moment is still made.
  const coveredButton = writeDistApp(
    '<!doctype html><html data-money-mode="test"><body><button data-testid="submit-btn">Place Order</button><div style="position:fixed;inset:0"></div></body></html>',
  );
  const covered = await replayTape({ tape, distDir: coveredButton, browser: sharedBrowser, outDir: makeTempDir('rewind-covered-') });
  assert.deepEqual(
    covered.divergences.map((d) => d.kind),
    ['ui_action_failed'],
  );
  assert.ok(fs.existsSync(covered.screenshots.end));
  assert.match(formatReport(covered), /A PRESS WAS LOST \(1\): this picture may not be the moment/);
  assert.doesNotMatch(formatReport(cmp.recorded), /A PRESS WAS LOST/);
  assert.match(incomplete.summary, /incomplete/i);

  // 1) Default private output under <rewindDir>/tests/ (mode 0o600)
  const tempRewindDir = makeTempDir('rewind-private-');
  const privEmit = emitRegressionTest({
    tape,
    verdict: cmp.recorded.verdict,
    rewindDir: tempRewindDir,
    recordedBuild: buggyDist,
  });
  assert.equal(privEmit.privateByDefault, true);
  assert.ok(privEmit.outPath.startsWith(path.join(tempRewindDir, 'tests') + path.sep));
  assert.equal(fs.statSync(privEmit.outPath).mode & 0o777, 0o600);
  const emittedSource = fs.readFileSync(privEmit.outPath, 'utf8');
  assert.match(emittedSource, /replayTape/);
  assert.doesNotMatch(emittedSource, /example\.invalid/);

  // 2) Refuse to emit if a canary leak is present
  const canaryViewer = `canary_${randomBytes(4).toString('hex')}@example.invalid`;
  assert.throws(
    () =>
      emitRegressionTest({
        tape: makeBaseTape([{ kind: 'fault', seq: 1, tMs: 10, faultKind: 'error', name: 'Error', message: `leak ${canaryViewer}` }]),
        outPath: path.join(makeTempDir('rewind-leak-'), 'should-not-exist.test.mjs'),
        canaryContext: { viewerEmail: canaryViewer },
      }),
    /rewind secret leak detected/,
  );

  // 3) Actually EXECUTE the emitted test file against buggyDist -> MUST FAIL on the target assertion!
  const childEnvBase = { ...process.env };
  delete childEnvBase.NODE_TEST_CONTEXT;

  let buggyExitStatus = 0;
  let buggyOutput = '';
  try {
    execFileSync(process.execPath, ['--test', privEmit.outPath], {
      env: { ...childEnvBase, REWIND_RECORDED_DIST: buggyDist, REWIND_TARGET_DIST: buggyDist },
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 90_000,
    });
  } catch (err) {
    buggyExitStatus = err.status;
    buggyOutput = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
  }
  assert.equal(
    buggyExitStatus,
    1,
    `emitted regression test MUST FAIL with exit 1 on buggy build (got ${String(buggyExitStatus)}):\n${buggyOutput}`,
  );
  assert.match(buggyOutput, /OrderFormCrash/, `emitted failure must cite the exact recorded fault:\n${buggyOutput}`);

  // 4) Actually EXECUTE the EXACT SAME emitted test file against repairedDist -> MUST PASS!
  const passOut = execFileSync(process.execPath, ['--test', privEmit.outPath], {
    env: { ...childEnvBase, REWIND_RECORDED_DIST: buggyDist, REWIND_TARGET_DIST: repairedDist },
    encoding: 'utf8',
    timeout: 90_000,
  });
  assert.match(passOut, /pass 2/i, `emitted regression test must pass both subtests on repaired build:\n${passOut}`);
});

// Catches: a second swap in the generated test undoing the race that triggered the fault, or another build shown as the recorded moment.
test('a repair test runs the changed order exactly once and rejects a missing press', async () => {
  const dir = makeTempDir('rewind-swap-test-');
  const cli = path.join(import.meta.dirname, 'beta-rewind.mjs');
  const tape = makeBaseTape([
    { kind: 'ui.press', seq: 1, tMs: 20, target: { testId: 'quote' } },
    { kind: 'ui.press', seq: 2, tMs: 40, target: { testId: 'review' } },
    { kind: 'fault', seq: 3, tMs: 50, faultKind: 'error', name: 'Error', message: 'Missing quote' },
  ]);
  const file = path.join(dir, 'fixture.json');
  const emitted = path.join(dir, 'order.test.mjs');
  const build = path.join(dir, 'builds', tape.servedCommit);
  const today = path.join(dir, 'apps', 'customer', 'dist');
  const buttons = `<!doctype html><html data-money-mode="test"><body>
    <button data-testid="quote">Quote</button><button data-testid="review">Review</button>`;
  fs.mkdirSync(today, { recursive: true });
  fs.writeFileSync(path.join(today, 'index.html'), buttons);
  fs.writeFileSync(file, JSON.stringify(tape));
  const input = ['--tape', file, '--dir', dir];
  await assert.rejects(rewindMain([...input, '--compare'], { repoRoot: dir }), /without the archived/);
  await assert.rejects(rewindMain(input, { repoRoot: dir }), /without the archived/);
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(
    path.join(build, 'index.html'),
    buttons +
      `<script>
    let ready = false;
    document.querySelector('[data-testid=quote]').onclick = () => { ready = true; };
    document.querySelector('[data-testid=review]').onclick = () => { if (!ready) throw new Error('Missing quote'); };
  </script>`,
  );
  const env = { ...process.env, REWIND_TARGET_DIST: today, REWIND_RECORDED_DIST: build };
  delete env.NODE_TEST_CONTEXT;
  const opts = { env, timeout: 60_000, encoding: 'utf8', stdio: 'pipe' };
  const report = JSON.parse(execFileSync(process.execPath, [cli, ...input, '--swap', '1,2', '--emit-test', emitted, '--json'], opts));
  assert.equal(report.verdict.reproduced, true);
  const run = () => execFileSync(process.execPath, ['--test', emitted], opts);
  assert.match(run(), /pass 2/i);
  fs.writeFileSync(path.join(today, 'index.html'), '<html data-money-mode="test"><body></body></html>');
  assert.throws(run, (error) => error.status === 1 && /incomplete target replay/.test(error.stdout));
});
