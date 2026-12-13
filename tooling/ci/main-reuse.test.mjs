import test from 'node:test';
import assert from 'node:assert/strict';
import { mayReuse, mergedPull, testedIn, testedThisTree } from './main-reuse.mjs';
import { sealNeeded } from './ci-affected.mjs';

const P = 'a'.repeat(40);
const H = 'b'.repeat(40);
const M = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const pr = { number: 7, head: { ref: 'fix/x', sha: H } };
const run = { id: 1, status: 'completed', conclusion: 'success' };
const job = (name, steps = []) => ({ name, conclusion: 'success', steps });
const jobs = [
  job('Affected tests'),
  job('Doctrine gates'),
  job('Tests (changed)', [{ name: 'Failures main already has', conclusion: 'skipped' }]),
];
const tests = (over = {}) =>
  testedThisTree({ kind: 'tests', run, jobs, seen: { head: H, base: P, merge: M }, parent: P, head: H, sameTree: true, ...over });

// Catches: main reusing a pull request's run that tested the head on an older main, the case of 14 of main's 20 pushes on
// 10 and 11 Dec (the merge landed after main moved), so a break between the two changes would pass unseen; the run is
// green and its head is right, so only the base and tree comparison stop it.
test('a run that tested the head on an older main, or another tree, stands for nothing', () => {
  assert.equal(tests().ok, true);
  assert.match(tests({ seen: { head: H, base: OLD, merge: M } }).why, /not on this commit's parent/);
  assert.match(tests({ sameTree: false }).why, /tree is not this commit's/);
  assert.match(tests({ seen: { head: OLD, base: P, merge: M } }).why, /tested head/);
});

// Catches: main reusing a Tests job that was green only because base-failures.mjs excused failures main already had; main
// never excuses them, so the reuse would turn a red main green. The job's conclusion is success, so only its steps tell.
test('a Tests job green on failures main already has stands for nothing', () => {
  const excused = [...jobs.slice(0, 2), job('Tests (3/30)', [{ name: 'Failures main already has', conclusion: 'success' }])];
  assert.match(tests({ jobs: excused }).why, /failures main already has/);
  assert.match(tests({ run: { ...run, conclusion: 'failure' } }).why, /ended failure/);
  const tShards = ['1/4', '2/4', '3/4', '4/4'].map((s) => job(`Tooling tests (${s})`));
  const gatesCheck = (j) => testedThisTree({ kind: 'gates', run, jobs: j, seen: { head: H, base: P }, parent: P, head: H, sameTree: true });
  assert.equal(gatesCheck([job('Doctrine gates'), ...tShards]).ok, true);
  assert.match(gatesCheck([job('Doctrine gates'), ...tShards.slice(1)]).why, /missing Tooling tests \(1\/4\)/);
  assert.match(gatesCheck([job('Doctrine gates'), { ...tShards[0], conclusion: 'failure' }, ...tShards.slice(1)]).why, /was failure/);
});

// Catches: a push reused while a red or skipped run sits before it on main (its tests would never run again), a change to
// CI itself judged by the pull request's copy, or main-bisect's revert reused though its gates judged it against X^.
test("only a squash merge on main's newest green run, changing no CI file, from a pull request, may reuse", () => {
  const ok = { parents: [P], base: P, pr, files: ['services/svc-bank/src/a.ts'] };
  assert.equal(mayReuse(ok).ok, true);
  assert.match(mayReuse({ ...ok, base: OLD }).why, /newest green run is not on this commit's parent/);
  assert.match(mayReuse({ ...ok, base: null }).why, /newest green run/, "the day's first run tests everything");
  assert.match(mayReuse({ ...ok, files: ['tooling/ci/gates.mjs'] }).why, /changes CI itself/);
  assert.match(mayReuse({ ...ok, files: ['.github/workflows/ci.yml'] }).why, /changes CI itself/);
  assert.match(mayReuse({ ...ok, pr: { ...pr, head: { ...pr.head, ref: 'revert/auto-0123456789' } } }).why, /automatic revert/);
  assert.match(mayReuse({ ...ok, pr: null }).why, /no pull request/);
  const pulls = [{ merge_commit_sha: H, merged_at: 'x', base: { ref: 'main' }, head: { repo: { full_name: 'fork/intafaced' } } }];
  assert.equal(mergedPull(pulls, H, 'INTAFACED/intafaced'), null, "a fork's pull request");
});

// Catches: reading the tested merge from the wrong line of a job's log (the checkout prints several shas); a log line
// format change then reads as no tree at all, never as a match. Lines as run 48700794970 printed them.
test("the tested merge is read from the checkout and the Doctrine gates' own lines", () => {
  const checkout = [
    `[command]/usr/bin/git -c protocol.version=2 fetch --no-tags --prune origin +${M}:refs/remotes/pull/14904/merge`,
    `HEAD is now at ${M.slice(0, 9)} Merge ${H} into ${P}`,
  ].join('\n');
  assert.deepEqual(testedIn('tests', checkout), { head: H, base: P, merge: M });
  assert.equal(testedIn('tests', checkout.replace(`at ${M.slice(0, 9)}`, `at ${OLD.slice(0, 9)}`)), null);
  assert.deepEqual(testedIn('gates', `judging ${H} merged onto main ${P}`), { head: H, base: P });
  assert.equal(testedIn('gates', 'no such line'), null);
});

// Catches: the CI jobs step failing a reused push for its skipped build (main red on every reuse), or passing a skipped
// build on a push that reused nothing.
test("the seal takes a skipped build only from a push that reused its pull request's run", () => {
  const ok = { changes: 'success', gates: 'success', build: 'skipped' };
  assert.deepEqual(sealNeeded({ reused: true }, ok), []);
  assert.equal(sealNeeded({ reused: false }, ok).length, 1);
  assert.equal(sealNeeded({ reused: true }, { ...ok, build: 'failure' }).length, 1);
});
