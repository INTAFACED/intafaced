import assert from 'node:assert/strict';
import test from 'node:test';
import { helpPhoneBarFitScenario } from './examples/help-phone-bar-fit.scenario.mjs';
import { buildProof, parseProveArgs } from './prove-scenario.mjs';
import { ScenarioAssertionError, defineScenario } from './scenario-harness.mjs';

const side = (overrides) => ({
  sha: '1111111111111111',
  status: 'passed',
  title: 'Sample scenario',
  steps: [],
  captures: [],
  ...overrides,
});

// Catches: scenarios:prove exiting 0 on non-assertion failures or mis-pairing before/after capture links, which would turn an invalid repro into a green PR proof.
test('buildProof returns exit 0 only when base fails with assertion and head passes', () => {
  const base = side({
    sha: 'aaaaaaaaaaaa',
    status: 'failed',
    message: 'ASSERTION_FAILED: gap=16px',
    captures: ['/tmp/prove/base/results/01-help-phone-top.png'],
  });
  const head = side({
    sha: 'bbbbbbbbbbbb',
    status: 'passed',
    captures: ['/tmp/prove/head/results/01-help-phone-top.png'],
  });
  const proof = buildProof(base, head, (p) => `https://uploads.example/${p.split('/').at(-1)}`);
  assert.equal(proof.exitCode, 0);
  assert.equal(proof.failsOnBase, true);
  assert.equal(proof.passesOnHead, true);
  assert.match(proof.verdict, /^Proven:/);
  assert.match(proof.markdown, /help phone top/);
  assert.match(proof.markdown, /https:\/\/uploads\.example\/01-help-phone-top\.png/);
});

// Catches: a no-op, still-broken, or head-regressing scenario exiting 0 instead of 1, letting unverified fixes claim proof.
test('buildProof returns exit 1 on no-op (both pass), both fail, or head regression', () => {
  const noop = buildProof(side({ sha: 'aaaaaaaaaaaa', status: 'passed' }), side({ sha: 'bbbbbbbbbbbb', status: 'passed' }));
  assert.equal(noop.exitCode, 1);
  assert.match(noop.verdict, /passes on base/);

  const stillBroken = buildProof(
    side({ sha: 'aaaaaaaaaaaa', status: 'failed', message: 'ASSERTION_FAILED: x' }),
    side({ sha: 'bbbbbbbbbbbb', status: 'failed', message: 'ASSERTION_FAILED: x' }),
  );
  assert.equal(stillBroken.exitCode, 1);

  const regressed = buildProof(
    side({ sha: 'aaaaaaaaaaaa', status: 'passed' }),
    side({ sha: 'bbbbbbbbbbbb', status: 'failed', message: 'ASSERTION_FAILED: broken' }),
  );
  assert.equal(regressed.exitCode, 1);
  assert.match(regressed.verdict, /head breaks it/);
});

// Catches: app boot failures (exit 2) or pre-assertion scenario crashes (exit 3) being misclassified as bug reproductions (exit 0/1).
test('buildProof returns exit 2 on app boot failure and exit 3 on pre-assertion scenario error', () => {
  const bootFail = buildProof(
    side({ sha: 'aaaaaaaaaaaa', status: 'error', stopped: 'app', message: 'APP_BOOT_FAILED: missing dist' }),
    side({ sha: 'bbbbbbbbbbbb', status: 'passed' }),
  );
  assert.equal(bootFail.exitCode, 2);
  assert.equal(bootFail.couldNotRun, 'app');

  const preAssertFail = buildProof(
    side({ sha: 'aaaaaaaaaaaa', status: 'error', stopped: 'scenario', message: 'SCENARIO_ERROR: timeout waiting for locator' }),
    side({ sha: 'bbbbbbbbbbbb', status: 'passed' }),
  );
  assert.equal(preAssertFail.exitCode, 3);
  assert.equal(preAssertFail.couldNotRun, 'scenario');
});

// Catches: CLI flag parsing dropping --base/--upload-command or defineScenario losing its scenario marker and viewport defaults.
test('parseProveArgs and defineScenario validate CLI flags and scenario contract', () => {
  const opts = parseProveArgs([
    'tooling/scenarios/examples/help-phone-bar-fit.scenario.mjs',
    '--base',
    'main',
    '--head',
    'HEAD',
    '--upload-command',
    'ghdrop upload',
  ]);
  assert.equal(opts.scenario, 'tooling/scenarios/examples/help-phone-bar-fit.scenario.mjs');
  assert.equal(opts.base, 'main');
  assert.equal(opts.head, 'HEAD');
  assert.equal(opts.uploadCommand, 'ghdrop upload');

  const sc = defineScenario({ title: 'Demo', run: async () => {} });
  assert.equal(sc.__isScenario, true);
  assert.deepEqual(sc.viewport, { width: 1440, height: 900 });
  assert.equal(helpPhoneBarFitScenario.__isScenario, true);
  assert.deepEqual(helpPhoneBarFitScenario.viewport, { width: 390, height: 844 });

  const err = new ScenarioAssertionError('mismatch');
  assert.equal(err.code, 'ASSERTION_FAILED');
});
