// The carry, file by file (ci-review.mjs narrowedReview, project-state#4480): a later head of a pull request whose newest
// decided head PASSed both parts is reviewed on the files whose patch changed since; each file whose section of the diff
// against main is byte for byte that head's stands on its PASS. The diffs are real `git diff base...head` text from a
// scratch repository, as in ci-review-carry.test.mjs. Failure it prevents: 73% of the CI review's spend on 6 Dec 2026
// ($781 of $1,075) re-read later heads' patches whole, #13269's 906 KB diff 53 times.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { narrowedReview, narrowNote, writeReviewInputs, NARROW_MIN_BYTES, NARROW_MAX_SHARE } from './ci-review.mjs';

const PR = 41;
const BIG = Array.from({ length: 2500 }, (_, i) => `big line ${i} ${'x'.repeat(30)}`).join('\n') + '\n'; // about 100 KB
const SMALL = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n') + '\n';

/** A pull request adding big.txt and patching a.txt, reviewed at `first`; then `next` lands on the branch. */
function scene({ next, main = { 'b.txt': 'b\nmoved on main\n' }, first: firstFiles = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-narrow-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim();
  const commit = (files, msg) => {
    for (const [f, t] of Object.entries(files)) {
      if (t === null) git('rm', '-q', f);
      else writeFileSync(join(dir, f), t);
    }
    git('add', '-A');
    git('commit', '-q', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  commit({ 'a.txt': SMALL, 'b.txt': 'b\n', 'c.txt': SMALL }, 'base');
  git('switch', '-q', '-c', 'pr');
  const first = commit({ 'big.txt': BIG, 'a.txt': SMALL.replace('line 11', 'line 11 fixed'), ...firstFiles }, 'the patch');
  git('switch', '-q', 'main');
  const base = commit(main, 'main moves');
  git('switch', '-q', 'pr');
  git('merge', '-q', '--no-edit', 'main');
  const head = next ? commit(next, 'the next push') : git('rev-parse', 'HEAD');
  return { dir, git, first, base, head, diffOf: async (sha) => git('diff', `${base}...${sha}`) + '\n' };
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
const narrow = async (s, { runs = [run(1, s.first, '2026-11-22T10:00:00Z')], jobs = { 1: [job(s.first, 'success')] }, briefsAt } = {}) =>
  narrowedReview({
    pull: { number: PR, head: s.head, base: s.base },
    runs,
    attempts: async (r) => [jobs[r.id] ?? []],
    diffOf: s.diffOf,
    baseAtOf: async () => Date.parse('2026-11-22T08:00:00Z'),
    briefsAt: briefsAt ?? Date.parse('2026-11-22T07:00:00Z'),
    diff: await s.diffOf(s.head),
  });

const done = (s) => rmSync(s.dir, { recursive: true, force: true });

test('a later push that changes one small file of a large PASSed patch is reviewed on that file alone', async () => {
  const s = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 fixed again') } });
  const full = await s.diffOf(s.head);
  assert.ok(Buffer.byteLength(full) >= NARROW_MIN_BYTES, `a diff of ${Buffer.byteLength(full)} bytes`);
  const got = await narrow(s);
  assert.equal(got.from, s.first.toLowerCase());
  assert.deepEqual(got.carried, ['big.txt']);
  assert.deepEqual(got.dropped, []);
  assert.match(got.diff, /^diff --git a\/a\.txt b\/a\.txt\n/);
  assert.doesNotMatch(got.diff, /big\.txt/);
  assert.ok(full.includes(got.diff), 'the narrowed diff is the changed file sections, byte for byte');
  assert.ok(Buffer.byteLength(got.diff) <= NARROW_MAX_SHARE * Buffer.byteLength(full));
  const note = narrowNote(got, Buffer.byteLength(full));
  assert.match(note, new RegExp(`at head ${s.first.toLowerCase()}, which this review and its test part PASSed`));
  assert.match(note, /never fail it for a file left out/);
  assert.match(note, /\nbig\.txt$/);
  done(s);
});

test('the reviewer is given the note and the changed files only, while the test part keeps the whole diff', async () => {
  const s = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 fixed again') } });
  const full = await s.diffOf(s.head);
  const got = await narrow(s);
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-narrow-out-'));
  const said = await writeReviewInputs(dir, {
    diff: got.diff,
    base: s.base,
    head: s.head,
    pr: PR,
    src: { diff: async () => ({ diff: full, mergeBase: s.base }), read: async () => null, journeys: async () => [], readGraph: () => null },
    loadWords: async () => assert.fail('no step words for a text change'),
    reviewBrief: 'THE BRIEF',
    testsBrief: 'THE TESTS BRIEF',
    narrow: narrowNote(got, Buffer.byteLength(full)),
  });
  assert.match(said, /narrowed to the files whose patch changed since its last PASS/);
  const prompt = readFileSync(join(dir, 'prompt.txt'), 'utf8');
  assert.ok(prompt.indexOf('ci-review.mjs narrowedReview') > prompt.indexOf('THE BRIEF'), 'the note follows the brief');
  assert.ok(prompt.indexOf('ci-review.mjs narrowedReview') < prompt.indexOf('BEGIN UNTRUSTED DIFF'), 'and stands above the untrusted diff');
  assert.doesNotMatch(prompt.slice(prompt.indexOf('BEGIN UNTRUSTED DIFF')), /big line/);
  assert.match(prompt, /line 11 fixed again/);
  rmSync(dir, { recursive: true, force: true });
  done(s);
});

test('a file whose patch changed is never left out, and a head that changed most of the patch is reviewed whole', async () => {
  const s = scene({ next: { 'big.txt': BIG.replace('big line 7 ', 'big line 7 changed ') } });
  assert.equal(await narrow(s), null, 'the changed file is most of the diff');
  done(s);
  // main changes c.txt's first line, far from the branch's patch to its last: the merge is clean and the patch's lines
  // the same, but its index line names a new blob, so c.txt is reviewed again.
  const m = scene({
    first: { 'c.txt': SMALL.replace('line 11', 'line 11 patched') },
    main: { 'c.txt': SMALL.replace('line 0', 'line 0 on main') },
    next: { 'a.txt': SMALL.replace('line 11', 'line 11 again') },
  });
  const got = await narrow(m);
  assert.deepEqual(got.carried, ['big.txt']);
  assert.match(got.diff, /^diff --git a\/c\.txt b\/c\.txt\n/m, 'the file main touched is in the review');
  done(m);
});

test('the newest decided head FAILing either part, a dropped file, new briefs or a small diff: reviewed whole', async () => {
  const s = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 fixed again') } });
  assert.equal(await narrow(s, { jobs: { 1: [job(s.first, 'failure', 'success')] } }), null, 'review FAIL');
  assert.equal(await narrow(s, { jobs: { 1: [job(s.first, 'success', 'failure')] } }), null, 'test part FAIL');
  // An older PASS is not used past a newer FAIL.
  const mid = s.git('rev-parse', 'HEAD~1');
  const runs = [run(1, s.first, '2026-11-22T10:00:00Z'), run(2, mid, '2026-11-22T11:00:00Z')];
  assert.equal(await narrow(s, { runs, jobs: { 1: [job(s.first, 'success')], 2: [job(mid, 'failure')] } }), null, 'a newer FAIL');
  // An undecided newer head is passed over for the newest decided one.
  assert.ok(await narrow(s, { runs, jobs: { 1: [job(s.first, 'success')], 2: [] } }), 'an undecided newer head');
  assert.equal(await narrow(s, { briefsAt: Date.parse('2026-11-22T12:00:00Z') }), null, 'a brief changed since');
  assert.equal(await narrow(s, { runs: [] }), null, 'no earlier head');
  done(s);
  const d = scene({ first: { 'd.txt': 'd\n' }, next: { 'd.txt': null, 'a.txt': SMALL.replace('line 11', 'line 11 again') } });
  assert.equal(await narrow(d), null, 'a file dropped since');
  done(d);
  const small = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 again') } });
  const tiny = {
    ...small,
    diffOf: async (sha) => (await small.diffOf(sha)).replace(/^\+big line \d+ x+\n/gm, (l, i) => (i > 3000 ? '' : l)),
  };
  assert.equal(await narrow(tiny), null, 'a diff under NARROW_MIN_BYTES');
  done(small);
});
