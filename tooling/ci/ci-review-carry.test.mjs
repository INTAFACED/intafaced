// The carry (ci-review.mjs carriedVerdict, writeCarried; project-state #3728): a head whose diff against main is byte for
// byte an earlier reviewed head's carries that head's verdicts. The diffs here are real `git diff base...head` text from a
// scratch repository, the shape the compare API returns, so "a main that changed a patched file changes the diff" is
// checked on git's own output, not assumed. Failure it prevents: 111 of 699 CI reviews over 48 h to 22 Nov 2026 re-read
// a patch an earlier head of the same pull request had already passed, after a merge of main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carriedVerdict, writeCarried, readVerdicts, CARRY_HEADS } from './ci-review.mjs';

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
const carry = async (s, runs, jobsByRun) => carriedVerdict({ ...io(s, jobsByRun), runs, diff: await s.diffOf(s.head) });

test('the same patch over a main that touched other files carries the earlier PASS', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
  assert.deepEqual(got, { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-carry-out-'));
  writeCarried(dir, { head: s.head, carried: got });
  assert.ok(existsSync(join(dir, 'skip-reviewer')) && existsSync(join(dir, 'tests', 'skip-judge')), 'the reviewer is not called');
  assert.equal(readVerdicts(dir).ok, true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8')).verdict, 'PASS');
  assert.equal(JSON.parse(readFileSync(join(dir, 'tests', 'verdict.json'), 'utf8')).verdict, 'PASS');
});

test('the same patch over a main that touched a patched file is reviewed afresh', async () => {
  // main changes the patched file's first line, far from the patch's last: the merge is clean and the patch the same.
  const s = scene({ 'a.txt': `line 0 changed on main\n${LINES.slice(1).join('\n')}\n` });
  assert.equal(
    s
      .git('diff', `${s.base}...${s.first}`)
      .split('\n')
      .filter((l) => /^[+-][^+-]/.test(l))
      .join(),
    s
      .git('diff', `${s.base}...${s.head}`)
      .split('\n')
      .filter((l) => /^[+-][^+-]/.test(l))
      .join(),
    'the same changed lines',
  );
  const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
  assert.equal(got, null);
});

test('a review FAIL of a patch citing a project-state decision PR is not carried: the decision may have merged since', async () => {
  const cites = { 'a.txt': PATCHED.replace('fixed', 'fixed (project-state decision PR #3989)') };
  const s = scene({ 'b.txt': 'b\nmoved on main\n' }, cites);
  const runs = [run(1, s.first, '2026-11-22T10:00:00Z')];
  assert.equal(await carry(s, runs, { 1: [job(s.first, 'failure', 'success')] }), null);
  assert.deepEqual(await carry(s, runs, { 1: [job(s.first, 'success')] }), { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  assert.deepEqual(await carry(s, runs, { 1: [job(s.first, 'success', 'failure')] }), {
    from: s.first.toLowerCase(),
    review: 'PASS',
    tests: 'FAIL',
  });
});

test('a changed patch is reviewed afresh, even by whitespace alone', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  s.commit({ 'a.txt': PATCHED.replace('fixed', 'fixed ') }, 'a trailing space');
  const head = s.git('rev-parse', 'HEAD');
  const got = await carriedVerdict({
    ...io({ ...s, head }, { 1: [job(s.first, 'success')] }),
    runs: [run(1, s.first, '2026-11-22T10:00:00Z')],
    diff: await s.diffOf(head),
  });
  assert.equal(got, null);
});

test('an earlier FAIL on the same patch stands, in either part, even after a later attempt passed', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const runs = [{ ...run(1, s.first, '2026-11-22T10:00:00Z'), run_attempt: 2 }];
  const failThenPass = { attempts: async () => [[job(s.first, 'failure', 'success')], [job(s.first, 'success')]] };
  const got = await carriedVerdict({ ...io(s, {}), ...failThenPass, runs, diff: await s.diffOf(s.head) });
  assert.deepEqual(got, { from: s.first.toLowerCase(), review: 'FAIL', tests: 'PASS' });
  const testsFail = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success', 'failure')] });
  assert.deepEqual(testsFail, { from: s.first.toLowerCase(), review: 'PASS', tests: 'FAIL' });
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-carry-out-'));
  writeCarried(dir, { head: s.head, carried: got });
  const v = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  assert.equal(v.verdict, 'FAIL');
  assert.match(v.findings[0], /^the CI review FAILed on [0-9a-f]{40}/, 'a blocking finding, never a note');
});

test('a head with no verdict, another pull request, or a run outside the workflow carries nothing', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const at = '2026-11-22T10:00:00Z';
  const down = { ...job(s.first, 'skipped', 'skipped'), conclusion: 'success' };
  assert.equal(await carry(s, [run(1, s.first, at)], { 1: [down] }), null, 'judge down');
  assert.equal(
    await carry(s, [{ ...run(1, s.first, at), pull_requests: [{ number: PR + 1, base: { ref: 'main' } }] }], {
      1: [job(s.first, 'success')],
    }),
    null,
  );
  assert.equal(await carry(s, [{ ...run(1, s.first, at), event: 'pull_request' }], { 1: [job(s.first, 'success')] }), null);
  assert.equal(await carry(s, [run(1, s.head, at)], { 1: [job(s.head, 'success')] }), null, 'its own head is the seal’s, not a carry');
});

test('a FAIL on any matching head stands over a PASS on another, and only the newest CARRY_HEADS heads are read', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  // Two heads with one diff (the second an empty commit on the first): a FAIL on either stands over the other's PASS.
  const twin = s.git('commit-tree', `${s.first}^{tree}`, '-p', s.first, '-m', 'empty');
  const runs = [run(1, s.first, '2026-11-22T09:00:00Z'), run(2, twin, '2026-11-22T10:00:00Z')];
  assert.equal((await carry(s, runs, { 1: [job(s.first, 'success')], 2: [job(twin, 'failure')] })).review, 'FAIL');
  const older = await carry(s, runs, { 1: [job(s.first, 'failure')], 2: [job(twin, 'success')] });
  assert.deepEqual(older, { from: s.first.toLowerCase(), review: 'FAIL', tests: 'FAIL' }, 'a newer PASS never clears an older FAIL');
  const again = twin;
  const many = Array.from({ length: CARRY_HEADS }, (_, i) => run(10 + i, again.replace(/.$/, String(i)), `2026-11-22T11:0${i}:00Z`));
  assert.equal(await carry(s, [...many, run(1, s.first, '2026-11-22T09:00:00Z')], { 1: [job(s.first, 'success')] }), null);
});

test('a mode change names no blob, so main editing that file can not be seen in the diff: nothing is carried', async () => {
  const r = repo();
  r.commit({ 'run.sh': 'echo a\n', 'b.txt': 'b\n' }, 'base');
  r.git('switch', '-q', '-c', 'pr');
  chmodSync(join(r.dir, 'run.sh'), 0o755);
  r.git('add', 'run.sh');
  r.git('commit', '-q', '-m', 'executable');
  const first = r.git('rev-parse', 'HEAD');
  r.git('switch', '-q', 'main');
  const base = r.commit({ 'run.sh': 'echo changed on main\n' }, 'main edits the script');
  r.git('switch', '-q', 'pr');
  r.git('merge', '-q', '--no-edit', 'main');
  const head = r.git('rev-parse', 'HEAD');
  const diffOf = async (sha) => r.git('diff', `${base}...${sha}`);
  assert.equal(await diffOf(first), await diffOf(head), 'git gives the same bytes: the planted fault is real');
  const s = { head, base, first, diffOf };
  assert.equal(await carry(s, [run(1, first, '2026-11-22T10:00:00Z')], { 1: [job(first, 'success')] }), null);
});

test('an earlier head whose merge base reached main after it was reviewed carries nothing', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const got = await carriedVerdict({
    ...io(s, { 1: [job(s.first, 'success')] }),
    baseAtOf: async () => Date.parse('2026-11-22T11:00:00Z'),
    runs: [run(1, s.first, '2026-11-22T10:00:00Z')],
    diff: await s.diffOf(s.head),
  });
  assert.equal(got, null);
});

test('a brief changed on main since the earlier review carries nothing, so a FAIL a new owner entry answers is reviewed again', async () => {
  // intafaced#10229, 23 Nov 2026: reviewed and FAILed at 05:50 UTC for want of an owner decision; the entry merged into
  // REVIEW.md at 06:41; the branch merged main at 06:44, and its same patch still carried the 05:50 FAIL.
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const runs = [run(1, s.first, '2026-11-23T05:50:00Z')];
  const jobs = { 1: [job(s.first, 'failure', 'success')] };
  const diff = await s.diffOf(s.head);
  const at = (briefsAt) => carriedVerdict({ ...io(s, jobs), runs, diff, briefsAt });
  assert.equal((await at(Date.parse('2026-11-23T05:00:00Z'))).review, 'FAIL', 'briefs unchanged since: the FAIL stands');
  assert.equal(await at(Date.parse('2026-11-23T06:41:00Z')), null, 'a brief changed since: reviewed again');
  assert.equal(await at(NaN), null, 'an unread brief date carries nothing');
  assert.equal(await at(undefined), null);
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
