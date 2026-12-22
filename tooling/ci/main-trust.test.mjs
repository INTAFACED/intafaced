import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastThatSays, mergedIn, message, newlyFailing, toJudge } from './main-trust.mjs';

const run = (n, conclusion) => ({
  id: 100 + n,
  run_number: n,
  head_sha: String(n).repeat(40).slice(0, 40),
  html_url: `https://github.com/o/r/actions/runs/${100 + n}`,
  path: '.github/workflows/real-app-journeys.yml',
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
});
const judged = (ended, ...runs) =>
  toJudge(
    runs.find((r) => r.run_number === ended),
    runs,
  ).map(({ red, before }) => [red.run_number, before[0].run_number]);

// Catches: a break nobody hears of because main's runs overlap, or one pinned on the wrong change.
test('a red run is judged against the run before it, once both have ended', () => {
  assert.deepEqual(judged(2, run(1, 'success'), run(2, 'failure')), [[2, 1]]);
  assert.deepEqual(judged(2, run(1, null), run(2, 'failure')), [], 'the run before it may break the same thing');
  assert.deepEqual(judged(1, run(1, 'success'), run(2, 'failure')), [[2, 1]], 'and its end judges the one after it');
  assert.deepEqual(judged(1, run(0, 'success'), run(1, 'failure'), run(2, 'failure')), [[1, 0], [2, 1]]); // prettier-ignore
  assert.deepEqual(judged(3, run(1, 'success'), run(2, 'cancelled'), run(3, 'failure')), [[3, 1]], 'a cancelled run says nothing');
  assert.deepEqual(judged(2, run(1, 'success'), run(2, 'success'), run(3, null)), []);
  assert.deepEqual(judged(1, run(1, 'failure')), [], 'with nothing before it, nobody is blamed');
});

test('only what is newly red is told; a run that could not say what fails still is', () => {
  const [a, b] = [{ what: 'J-a › one' }, { what: 'J-b › two' }];
  assert.deepEqual(newlyFailing([a, b], [a]), [b]);
  assert.deepEqual(newlyFailing([a], [a, b]), []);
  assert.equal(newlyFailing(null, []).length, 1);
});

// Catches: 22 Dec 2026, #16549 told that it broke two walks which had failed before it: the run before it left no list.
test('a run that left no list of what it failed clears nobody: the one before it is asked', async () => {
  const old = [{ what: 'J-a › one' }];
  const lists = { 101: old, 102: null };
  const before = [run(3, null), run(2, 'failure'), run(1, 'failure')];
  assert.deepEqual(await lastThatSays(before, async (r) => lists[r.id]), { run: before[2], failed: old });
  assert.equal(await lastThatSays([before[1]], async () => null), null);
});

test('the pull request is read from the squash commit, and never from the words before it', () => {
  const commits = ['Pay again (#12)\n\nCloses (#7)', 'Reverts (#3) by hand', 'fix: (#4) and more (#15)'].map((message) => ({
    commit: { message },
  }));
  assert.deepEqual(mergedIn(commits), [12, 15]);
});

test('the message names the walks, both ways out, and nobody by accident', () => {
  const failing = [{ what: 'J-wallet-05.pw.mjs › J-wallet-05 #3', why: 'Error: `@someone` 1.00,\nnot 2.00' }];
  const say = (others) => message({ red: run(2, 'failure'), before: run(1, 'success'), failing, pull: 12, others, repo: 'o/r' });
  assert.match(say([]), /^<!-- main-broke: 102 -->\n\*\*Main fails since this change came in\.\*\*/);
  assert.match(say([]), /- `J-wallet-05\.pw\.mjs › J-wallet-05 #3`: `Error: {2}?@someone {1,2}1\.00, not 2\.00`/);
  assert.match(say([]), /gh pr revert 12 -R o\/r/);
  assert.match(say([15]), /Main fails since this change and #15 came in/);
});
