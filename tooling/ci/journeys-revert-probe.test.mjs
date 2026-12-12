import test from 'node:test';
import assert from 'node:assert/strict';
import { failingStepsOf, probeVerdict } from './journeys-revert-probe.mjs';

const rep = (status) => ({ suites: [{ specs: [{ title: 'J-a-01 #2 y', tests: [{ status }] }] }] });

// Catches: a confirm run that carries several break issues' steps writing one result for all of them again, so a step that
// passed alone is told "still fail" on its issue (#15216, run 48904188543). Types and lint can't see which steps a
// report holds, and probeVerdict's tests only check the one verdict for the whole run.
test("a confirm run of several steps names each one still red, not the run's result (failingStepsOf)", () => {
  const report = {
    suites: [
      { specs: [{ title: 'J-cex-spot-15 #1 the desk', tests: [{ status: 'expected' }] }] },
      { specs: [{ title: 'J-copy-bots-otc-06 #1 the bot', tests: [{ status: 'unexpected' }] }] },
      { specs: [{ title: 'J-copy-bots-otc-24 #9 the copy', tests: [{ status: 'unexpected' }] }] },
    ],
  };
  const steps = ['J-cex-spot-15#1', 'J-copy-bots-otc-06#1', 'J-copy-bots-otc-24#9', 'J-new-01#1'];
  assert.equal(probeVerdict(report, steps), 'bad');
  assert.deepEqual(
    failingStepsOf(report, steps),
    ['J-copy-bots-otc-06#1', 'J-copy-bots-otc-24#9'],
    'the passing step and the absent one are not named',
  );
  assert.deepEqual(failingStepsOf(rep('flaky'), ['J-a-01#2']), [], 'a pass on the retry is not still red');
});
