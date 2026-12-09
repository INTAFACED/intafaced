// The carry (ci-review.mjs carriedVerdict, writeCarried; project-state #3728): a head whose diff against main is byte for
// byte an earlier reviewed head's carries that head's verdicts. The diffs here are real `git diff base...head` text from a
// scratch repository, the shape the compare API returns, so "a main that changed a patched file changes the diff" is
// checked on git's own output, not assumed. Failure it prevents: 111 of 699 CI reviews over 48 h to 22 Nov 2026 re-read
// a patch an earlier head of the same pull request had already passed, after a merge of main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carriedVerdict } from './ci-review.mjs';

const PR = 41;

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-carry-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  const commit = (files, msg) => {
    for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
    git('add', '-A');
    git('commit', '-q', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  return { dir, git, commit };
}

// A pull request's branch: one patch to a.txt, reviewed at `first`; main then moves, and the branch merges it in.
const LINES = Array.from({ length: 12 }, (_, i) => `line ${i}`);
const A = `${LINES.join('\n')}\n`;
const PATCHED = `${[...LINES.slice(0, -1), 'line 11 fixed'].join('\n')}\n`;
function scene(mainChange, patch = { 'a.txt': PATCHED }) {
  const r = repo();
  r.commit({ 'a.txt': A, 'b.txt': 'b\n' }, 'base');
  r.git('switch', '-q', '-c', 'pr');
  const first = r.commit(patch, 'the patch');
  r.git('switch', '-q', 'main');
  const base = r.commit(mainChange, 'main moves');
  r.git('switch', '-q', 'pr');
  r.git('merge', '-q', '--no-edit', 'main');
  const head = r.git('rev-parse', 'HEAD');
  const diffOf = async (sha) => r.git('diff', `${base}...${sha}`);
  return { ...r, first, base, head, diffOf };
}

const run = (id, sha, at) => ({
  id,
  head_sha: sha,
  path: '.github/workflows/ci-review.yml',
  event: 'pull_request_target',
  run_attempt: 1,
  created_at: at,
  pull_requests: [{ number: PR, base: { ref: 'main' } }],
});
const job = (sha, review, tests = review) => ({
  name: 'CI review',
  head_sha: sha,
  status: 'completed',
  conclusion: review === 'success' && tests === 'success' ? 'success' : 'failure',
  steps: [
    { name: 'Verdict', conclusion: review },
    { name: 'Test verdict', conclusion: tests },
  ],
});
const io = (s, jobsByRun) => ({
  pull: { number: PR, head: s.head, base: s.base },
  attempts: async (r) => [jobsByRun[r.id] ?? []],
  diffOf: s.diffOf,
  baseAtOf: async () => Date.parse('2026-11-22T08:00:00Z'), // main had the merge base before any review here
  briefsAt: Date.parse('2026-11-22T07:00:00Z'), // and the briefs as they stand
});

// intafaced #13395: `ci-review.mjs diff` spent ~36 GitHub calls a run, most of them in the carry, which read every run's
// jobs once for the review part and again for the test part, and read jobs that a draft's skipped run never ran.
test('the carry reads each run once for both parts, never a run skipped whole, and the brief dates only when a head could carry', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const diff = await s.diffOf(s.head);
  const skipped = { ...run(2, s.first, '2026-11-22T09:00:00Z'), status: 'completed', conclusion: 'skipped' };
  const rerunSkipped = { ...run(3, s.first, '2026-11-22T09:30:00Z'), status: 'completed', conclusion: 'skipped', run_attempt: 2 };
  const runs = [run(1, s.first, '2026-11-22T10:00:00Z'), skipped, rerunSkipped];
  const jobs = { 1: [job(s.first, 'success')], 3: [] };
  const read = [];
  let briefReads = 0;
  const base = io(s, jobs);
  const args = {
    ...base,
    runs,
    diff,
    attempts: async (r) => (read.push(r.id), base.attempts(r)),
    briefsAt: async () => (briefReads++, base.briefsAt),
  };
  // The same verdict as when every run is read twice and the dates are given (the tests above).
  assert.deepEqual(await carriedVerdict(args), { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  assert.deepEqual(read.sort(), [1, 3], 'run 1 once for both parts; run 3 (a re-run attempt) read; run 2 (skipped, one attempt) never');
  assert.equal(briefReads, 1);
  // A FAIL in a run read once still stands for both parts.
  const failing = { 1: [job(s.first, 'failure', 'success')] };
  assert.deepEqual(await carriedVerdict({ ...args, attempts: io(s, failing).attempts }), {
    from: s.first.toLowerCase(),
    review: 'FAIL',
    tests: 'PASS',
  });
  // An earlier head with another patch: the brief dates are never read, and nothing carries.
  briefReads = 0;
  assert.equal(await carriedVerdict({ ...args, diff: `${diff}\n` }), null);
  assert.equal(briefReads, 0);
  // A head whose runs were all skipped whole: neither its jobs nor its patch is read.
  let diffReads = 0;
  const onlySkipped = { ...args, runs: [skipped], diffOf: async (sha) => (diffReads++, s.diffOf(sha)) };
  read.length = 0;
  assert.equal(await carriedVerdict(onlySkipped), null);
  assert.deepEqual([read, diffReads], [[], 0]);
  // No earlier head: nothing read, nothing carried.
  briefReads = 0;
  assert.equal(await carriedVerdict({ ...args, runs: [] }), null);
  assert.equal(briefReads, 0);
  // An unread brief date, read lazily, still carries nothing.
  assert.equal(await carriedVerdict({ ...args, briefsAt: async () => NaN }), null);
});
