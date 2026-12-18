import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BRIEF_PATH,
  narrowedReview,
  narrowNote,
  readVerdicts,
  writeReviewInputs,
  NARROW_MIN_BYTES,
  NARROW_MAX_SHARE,
} from './ci-review.mjs';

const PR = 41;
const BIG = Array.from({ length: 2500 }, (_, i) => `big line ${i} ${'x'.repeat(30)}`).join('\n') + '\n';
const SMALL = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n') + '\n';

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
  assert.match(note, /Your checkout is main's, without this pull request/);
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
  const m = scene({
    first: { 'c.txt': SMALL.replace('line 11', 'line 11 patched') },
    main: { 'c.txt': SMALL.replace('line 0', 'line 0 on main') },
    next: { 'a.txt': SMALL.replace('line 11', 'line 11 again') },
  });
  const got = await narrow(m);
  assert.deepEqual(got.carried, ['big.txt']);
  assert.match(got.diff, /^diff --git a\/c\.txt b\/c\.txt\n/m, 'the file main touched is in the review');
  done(m);
  const leans = scene({
    first: {
      'Vault.sol': 'contract Vault {\n  function redeem(uint256 shares) external {}\n}\n',
      'helpers.mjs': 'export function sharesFor(amount) {\n  return amount;\n}\n',
      'Vault.json': '{ "abi": [] }\n',
      'Other.sol': 'contract Other {\n  function unrelated() external {}\n}\n',
    },
    next: { 'Vault.t.sol': 'contract VaultTest {\n  Vault vault;\n  function test_redeem() public { vault.redeem(sharesFor(1)); }\n}\n' },
  });
  const leaned = await narrow(leans);
  const shown = [...leaned.diff.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]);
  assert.deepEqual(shown, ['Vault.sol', 'Vault.t.sol', 'helpers.mjs']);
  assert.match(leaned.diff, /^\+  function redeem/m);
  assert.deepEqual(leaned.carried, ['Other.sol', 'Vault.json', 'a.txt', 'big.txt']);
  done(leans);
  const whole = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 reads big.txt') } });
  assert.equal(await narrow(whole), null, 'what it names is most of the diff: reviewed whole');
  done(whole);
});

test('the newest decided head FAILing either part, a dropped file, new briefs or a small diff: reviewed whole', async () => {
  const s = scene({ next: { 'a.txt': SMALL.replace('line 11', 'line 11 fixed again') } });
  assert.equal(await narrow(s, { jobs: { 1: [job(s.first, 'failure', 'success')] } }), null, 'review FAIL');
  assert.equal(await narrow(s, { jobs: { 1: [job(s.first, 'success', 'failure')] } }), null, 'test part FAIL');
  const mid = s.git('rev-parse', 'HEAD~1');
  const runs = [run(1, s.first, '2026-11-22T10:00:00Z'), run(2, mid, '2026-11-22T11:00:00Z')];
  assert.equal(await narrow(s, { runs, jobs: { 1: [job(s.first, 'success')], 2: [job(mid, 'failure')] } }), null, 'a newer FAIL');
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

const fileDiff = (path, lines) =>
  `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;

// Catches: narrowed CI review drops owner/decision PR citations from carried files and fails Look review for missing authority (#15838); types, lint and un-narrowed tests miss the narrowed-vs-fullDiff split.
test('a narrowed diff without citations still loads owner records from fullDiff and guards private words', async () => {
  const head = 'a'.repeat(40);
  const base = 'b'.repeat(40);
  const ref = 'c'.repeat(40);
  const narrowedDiff = fileDiff('a.txt', ['line 11 fixed again']);
  const fullDiff =
    narrowedDiff +
    fileDiff('apps/customer/src/features/home/Home.tsx', [
      'export const note = "project-state decision PR #4930: the public decision phrase from full diff";',
    ]) +
    fileDiff(BRIEF_PATH, ['- OWNER 277: "the public owner phrase from full diff".']);
  const ownerText = '277. Public part: "the public owner phrase from full diff". Private part: "secret owner words only the job reads".';
  const decisionBody = 'His words: "the public decision phrase from full diff". Private card: "secret decision prose never in the diff".';
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-narrow-owner-'));
  let asked = null;
  let reads = 0;
  try {
    await writeReviewInputs(dir, {
      diff: narrowedDiff,
      fullDiff,
      base,
      head,
      pr: PR,
      src: {
        diff: async () => ({ diff: fullDiff, mergeBase: base }),
        read: async () => null,
        journeys: async () => [],
        readGraph: () => null,
      },
      loadWords: async () => assert.fail('no step words for a non-journey change'),
      reviewBrief: 'THE BRIEF\n<!-- RELEVANT_OWNER_DECISIONS -->\n',
      testsBrief: 'THE TESTS BRIEF',
      narrow: 'narrowed note',
      loadOwner: async (rows) => {
        reads++;
        asked = rows;
        return { text: ownerText, ref, rows: new Map([['#4930', decisionBody]]) };
      },
    });
    assert.equal(reads, 1);
    assert.deepEqual(asked, ['#4930']);
    const [trusted, untrusted] = readFileSync(join(dir, 'prompt.txt'), 'utf8').split('\nBEGIN UNTRUSTED DIFF\n');
    assert.match(trusted, /2026-11-20/, 'standing owner decisions matching fullDiff are injected into the brief');
    assert.match(trusted, /\nBEGIN OWNER RECORD\n/);
    assert.match(trusted, /277\. Public part:/);
    assert.match(trusted, /Decision PR #4930 \(project-state, merged into main, labelled `decision`; its body\):/);
    assert.match(trusted, /secret decision prose never in the diff/);
    assert.match(untrusted, /line 11 fixed again/);
    assert.doesNotMatch(untrusted, /#4930|OWNER 277/);
    assert.ok(existsSync(join(dir, 'owner-shingles.json')));
    const quoted = 'note: cites "the public decision phrase from full diff" and "the public owner phrase from full diff"';
    const leaked = 'Home.tsx:1: repeats "secret decision prose never in the diff" and "secret owner words only the job reads"';
    writeFileSync(
      join(dir, 'answer.json'),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        structured_output: { verdict: 'FAIL', findings: [quoted, leaked], cleared: ['checked'] },
      }),
    );
    const v = readVerdicts(dir);
    assert.equal(v.ok, true, v.why);
    const { verdict, findings } = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
    assert.equal(verdict, 'FAIL');
    assert.equal(findings[0], quoted, 'public phrases quoted in fullDiff are not withheld');
    assert.match(findings[1], /\[the owner's words, withheld\]/, 'private record prose is withheld');
    assert.doesNotMatch(findings[1], /secret decision prose|secret owner words/);
    await assert.rejects(
      writeReviewInputs(join(dir, 'no-loader'), {
        diff: narrowedDiff,
        fullDiff,
        base,
        head,
        pr: PR,
        src: { diff: async () => ({ diff: fullDiff, mergeBase: base }) },
        loadWords: async () => assert.fail('no step words'),
        reviewBrief: 'THE BRIEF',
        testsBrief: 'THE TESTS BRIEF',
      }),
      /cites OWNER items 277 and rows #4930 and the job can't read the owner's record/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: omitting fullDiff in writeReviewInputs breaks default owner-citation loading for callers that pass only diff (#15838); untyped JS does not enforce the default fallback.
test('writeReviewInputs falls back to diff for owner citations when fullDiff is omitted', async () => {
  const head = 'a'.repeat(40);
  const base = 'b'.repeat(40);
  const ref = 'c'.repeat(40);
  const citedDiff = fileDiff('a.txt', ['project-state decision PR #4930']);
  const plainDiff = fileDiff('a.txt', ['plain change']);
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-narrow-fallback-'));
  try {
    let asked = null;
    await writeReviewInputs(join(dir, 'cited'), {
      diff: citedDiff,
      base,
      head,
      pr: PR,
      src: { diff: async () => ({ diff: citedDiff, mergeBase: base }) },
      loadWords: async () => assert.fail('no step words'),
      reviewBrief: 'THE BRIEF',
      testsBrief: 'THE TESTS BRIEF',
      loadOwner: async (rows) => {
        asked = rows;
        return { text: '', ref, rows: new Map([['#4930', 'His words: "approved".']]) };
      },
    });
    assert.deepEqual(asked, ['#4930']);
    assert.match(readFileSync(join(dir, 'cited', 'prompt.txt'), 'utf8'), /Decision PR #4930/);

    await writeReviewInputs(join(dir, 'plain'), {
      diff: plainDiff,
      base,
      head,
      pr: PR,
      src: { diff: async () => ({ diff: plainDiff, mergeBase: base }) },
      loadWords: async () => assert.fail('no step words'),
      reviewBrief: 'THE BRIEF',
      testsBrief: 'THE TESTS BRIEF',
      loadOwner: async () => assert.fail('nothing cited, nothing read'),
    });
    assert.doesNotMatch(readFileSync(join(dir, 'plain', 'prompt.txt'), 'utf8'), /BEGIN OWNER RECORD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
