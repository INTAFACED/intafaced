import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastThatSays, mergedIn, message, newlyFailing, redsOf, repairOf, REPAIR, testOf, toJudge } from './main-trust.mjs';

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

// Catches: 24 Dec 2026, #17241 (only docs) told that it broke five walks: their file already failed, and this time it never ran (#17268).
test('a walk that never ran is not new while its file still fails what it failed before', () => {
  const walk = (n, skipped = false, file = 'J-a.pw.mjs') => ({ what: `${file} › J-a #${n}`, file, skipped });
  assert.deepEqual(newlyFailing([walk(2, true), walk(3, true)], [walk(2)]), []);
  assert.deepEqual(newlyFailing([walk(2), walk(3)], [walk(2)]), [walk(3)], 'one that ran and failed is new');
  assert.deepEqual(newlyFailing([walk(3, true)], [walk(2)]), [walk(3, true)], 'the old failure is gone, so the skip is new');
  const other = walk(3, true, 'J-b.pw.mjs');
  assert.deepEqual(newlyFailing([walk(2), other], [walk(2)]), [other], 'a file that did not fail before');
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

// Catches: a break on main that nobody repairs because no builder sees it, and one that opens a new issue with every run.
test('a red main opens one repair for each cause, with the label the builders look for', () => {
  const failing = [{ what: 'J-wallet-05.pw.mjs › J-wallet-05 #3 pays @someone -- 1,00', why: 'not 2.00' }, { what: 'Tests' }];
  const ask = (open, over) =>
    repairOf({ red: run(2, 'failure'), before: run(1, 'success'), failing, pulls: [12, 15], open, repo: 'o/r', ...over });
  const first = ask([]);
  assert.deepEqual([first.labels, REPAIR], [['regression'], 'regression']);
  assert.match(first.title, /^Main is red: J-wallet-05\.pw\.mjs › J-wallet-05 #3 .* and 1 more$/);
  assert.match(first.body, /Between the two came #12, #15\./);
  assert.equal(ask([null, first.body]), null, 'the same failures again');
  const later = ask([ask([], { failing: failing.slice(0, 1) }).body]);
  assert.match(later.title, /^Main is red: Tests$/, 'only what no open repair is about');
});

test('a browser check of a screen is named by its test, not by the machine it ran on', () => {
  const title = '  1) apps/customer/src/features/trade/screen/buy/buy.pw.mjs:105:1 › a double-click on Confirm sends one order ───';
  assert.deepEqual(testOf({ title, message: '\n    Error: expected 1, got 2\n  at x' }), {
    what: 'buy.pw.mjs › a double-click on Confirm sends one order',
    why: 'Error: expected 1, got 2',
  });
  assert.equal(testOf({ title: null, message: 'Process completed with exit code 1.' }), null);
});

// Catches: a room that dies before its tests load going untold, because another room's failing test is named and was known.
test('a red job that names no test is told by its own name, beside the tests the others name', async () => {
  const job = (name, step) => ({ name, conclusion: 'failure', steps: [{ name: step, conclusion: 'failure' }] });
  const desk = { what: 'desk.pw.mjs › X', why: 'late' };
  const jobs = [job('Perp desk frame (3/14)', 'Run'), job('Money rooms (4/6)', 'Install'), job('Money browser checks', 'Every part')];
  const reds = await redsOf(jobs, async (j) => (j.name.startsWith('Perp') ? [desk] : []));
  assert.deepEqual(reds, [desk, { what: 'Money rooms', why: 'Install' }]);
  assert.deepEqual(await redsOf([jobs[2]], async () => []), [{ what: 'Money browser checks', why: 'Every part' }]);
});
