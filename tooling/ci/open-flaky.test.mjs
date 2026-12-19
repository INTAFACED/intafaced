import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flakyIssue } from './open-flaky.mjs';
import { moneyGuardAt } from './journey-verdict.mjs';

const base = {
  sha: 'abcdef1234567',
  run: 'https://github.com/o/r/actions/runs/42',
  title: 'the quote answers no liquidity once',
  body: 'saw x',
};

test('a journey step that failed then passed on one commit opens labelled flaky, the pick 1 label', () => {
  const i = flakyIssue({ ...base, steps: ['J-cex-spot-11 #12'] });
  assert.equal(i.label, 'flaky');
  assert.equal(i.title, 'Flaky: J-cex-spot-11 #12: the quote answers no liquidity once');
  assert.match(i.body, /failed, then passed, on the same commit `abcdef1234`/);
});

test('a unit test opens labelled flaky-test and says it carries no pick 1 label', () => {
  const i = flakyIssue({ ...base, tests: ['services/svc-bank/src/cards-procedures.test.ts'] });
  assert.equal(i.label, 'flaky-test');
  assert.match(i.body, /no journey step, so it carries `flaky-test` and no pick 1 label/);
});

test('nothing opens bare or mixed: no kind, both kinds, a bad step, no commit or no run is refused', () => {
  assert.throws(() => flakyIssue(base), /name the flaky journey step/);
  assert.throws(() => flakyIssue({ ...base, steps: ['J-a-01 #1'], tests: ['services/x/a.test.ts'] }), /not both/);
  assert.throws(() => flakyIssue({ ...base, steps: ['J-a-01'] }), /not a journey step/);
  assert.throws(() => flakyIssue({ ...base, tests: ['services/x/../../etc/a.test.ts'] }), /not a repo-relative/);
  assert.throws(() => flakyIssue({ ...base, sha: 'main', steps: ['J-a-01 #1'] }), /--sha/);
  assert.throws(() => flakyIssue({ ...base, run: '', steps: ['J-a-01 #1'] }), /--run/);
  assert.throws(() => flakyIssue({ ...base, body: ' ', steps: ['J-a-01 #1'] }), /--body-file/);
});

test('a money step carries the money-flaky mark, as main trust writes it; a non-money step and a unit test do not (#8763)', () => {
  const guard = moneyGuardAt('.');
  assert.equal(guard['J-cex-spot-02#1'], true);
  assert.equal(guard['J-academy-01#3'], false);
  const money = flakyIssue({ ...base, guard, steps: ['J-cex-spot-02 #1'] });
  assert.match(money.body, /^<!-- money-flaky: J-cex-spot-02#1 -->$/m);
  assert.match(money.body, /failure screenshot.*write the cause/i);
  const plain = flakyIssue({ ...base, guard, steps: ['J-academy-01 #3'] });
  assert.doesNotMatch(plain.body, /money-flaky/);
  assert.doesNotMatch(plain.body, /failure screenshot.*write the cause/i);
  const unit = flakyIssue({ ...base, guard, tests: ['services/svc-bank/src/a.test.ts'] });
  assert.doesNotMatch(unit.body, /money-flaky/);
  assert.doesNotMatch(unit.body, /failure screenshot.*write the cause/i);
  const both = flakyIssue({ ...base, guard, steps: ['J-academy-01 #3', 'J-cex-spot-02 #1'] });
  assert.deepEqual(both.body.match(/<!-- money-flaky: [^>]+ -->/g), ['<!-- money-flaky: J-cex-spot-02#1 -->']);
  assert.match(both.body, /failure screenshot.*write the cause/i);
  const unknown = flakyIssue({ ...base, guard: {}, steps: ['J-nowhere-01 #1'] });
  assert.match(unknown.body, /<!-- money-flaky: J-nowhere-01#1 -->/);
  assert.match(unknown.body, /failure screenshot.*write the cause/i);
});
