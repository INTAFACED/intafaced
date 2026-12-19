import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { carriedVerdict, writeCarried, readVerdicts, CARRY_HEADS, diffReadLine, failReadOf } from './ci-review.mjs';
import { checkDisjointMainFiles, COMPARE_FILES_MAX, isHighRiskOrSharedMainPath, scopeOfPath } from './carry-merge.mjs';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';

const PR = 41;

function repo() {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'ci-review-carry-')));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  const commit = (files, msg) => {
    for (const [f, t] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), t);
    }
    git('add', '-A');
    git('commit', '-q', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  return { dir, git, commit };
}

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
  baseAtOf: async () => Date.parse('2026-11-22T08:00:00Z'),
  briefsAt: Date.parse('2026-11-22T07:00:00Z'),
  headParents: async (sha) => (s.git ? s.git('rev-list', '--parents', '-n', '1', sha).split(/\s+/).slice(1) : null),
  isAncestor: async (anc, desc) => {
    if (!s.git) return false;
    try {
      s.git('merge-base', '--is-ancestor', anc, desc);
      return true;
    } catch {
      return false;
    }
  },
  mainFilesBetween: async (p1, base) => {
    if (!s.git) return null;
    const oldBase = s.git('merge-base', base, p1);
    const out = s.git('diff', '--name-only', `${oldBase}..${base}`);
    return out ? out.split('\n').filter(Boolean) : [];
  },
});
const carry = async (s, runs, jobsByRun) => carriedVerdict({ ...io(s, jobsByRun), runs, diff: await s.diffOf(s.head) });

test('the same patch over a main that touched other files carries the earlier PASS', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
  assert.deepEqual(got, { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'ci-review-carry-out-')));
  writeCarried(dir, { head: s.head, carried: got });
  assert.ok(existsSync(join(dir, 'skip-reviewer')) && existsSync(join(dir, 'tests', 'skip-judge')), 'the reviewer is not called');
  assert.equal(readVerdicts(dir).ok, true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8')).verdict, 'PASS');
  assert.equal(JSON.parse(readFileSync(join(dir, 'tests', 'verdict.json'), 'utf8')).verdict, 'PASS');
});

test('the same patch over a main that touched a patched file is reviewed afresh', async () => {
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
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'ci-review-carry-out-')));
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
  assert.deepEqual(await carriedVerdict(args), { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  assert.deepEqual(read.sort(), [1, 3], 'run 1 once for both parts; run 3 (a re-run attempt) read; run 2 (skipped, one attempt) never');
  assert.equal(briefReads, 1);
  const failing = { 1: [job(s.first, 'failure', 'success')] };
  assert.deepEqual(await carriedVerdict({ ...args, attempts: io(s, failing).attempts }), {
    from: s.first.toLowerCase(),
    review: 'FAIL',
    tests: 'PASS',
  });
  briefReads = 0;
  assert.equal(await carriedVerdict({ ...args, diff: `${diff}\n` }), null);
  assert.equal(briefReads, 0);
  let diffReads = 0;
  const onlySkipped = { ...args, runs: [skipped], diffOf: async (sha) => (diffReads++, s.diffOf(sha)) };
  read.length = 0;
  assert.equal(await carriedVerdict(onlySkipped), null);
  assert.deepEqual([read, diffReads], [[], 0]);
  briefReads = 0;
  assert.equal(await carriedVerdict({ ...args, runs: [] }), null);
  assert.equal(briefReads, 0);
  assert.equal(await carriedVerdict({ ...args, briefsAt: async () => NaN }), null);
});

const failLog = (diff, sha, findings) =>
  [
    `2026-12-13T07:28:00.0000000Z ${diffReadLine(diff)}`,
    `2026-12-13T07:40:00.0000000Z ## CI review: FAIL on ${sha}`,
    '2026-12-13T07:40:00.0000000Z ',
    ...findings.map((f) => `2026-12-13T07:40:00.0000000Z - ${f}`),
    '2026-12-13T07:40:01.0000000Z ##[error]CI review classes',
  ].join('\n');
const failing = async (s, logOf) =>
  carriedVerdict({
    ...io(s, { 1: [job(s.first, 'failure')] }),
    runs: [run(1, s.first, '2026-11-22T10:00:00Z')],
    diff: await s.diffOf(s.head),
    failRead: async (sha) => (logOf ? [await logOf(sha)].flat().map((log) => (log === null ? null : failReadOf(log))) : null),
  });
const TOO_BIG =
  "the diff is 4953198 bytes, over 400000, and can't be reviewed in parts (part 3 is 512000 bytes); it can't be reviewed whole; split the pull request";
const REAL = 'tooling/ci/a.mjs:12: the catch {} swallows every error';

// Catches: a size refusal (which read no code) carried onto the same patch, so a pull request stays red with no review ever run;
// only the carry's own tests see what a carried verdict is made of.
test('#15497: a FAIL that only refused the size judged no code, so it is not carried to the same patch', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  assert.equal(await failing(s, async (sha) => failLog(await s.diffOf(sha), sha, [TOO_BIG])), null);
});

// Catches: a FAIL that judged a stale-base diff carried onto a patch no review read; the byte match uses today's base, so
// only the run's recorded diff tells them apart, and no type or lint sees it.
test('#15497: a FAIL whose run read another diff (a stale base) is not carried to the same patch', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const stale = s.git('diff', `${s.first}~1...${s.base}`);
  assert.equal(await failing(s, async (sha) => failLog(stale, sha, [REAL])), null);
});

// Catches: a carried FAIL of a size refusal carried on again from head to head, keeping the pull request red for good.
test('#15497: a FAIL that only carried another FAIL judged nothing itself, so it is not carried on', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const carriedOnly = `the CI review FAILed on ${'b'.repeat(40)}, whose diff against main is byte for byte this head's; a FAIL stands for the same patch, so push a fix that changes it`;
  assert.equal(await failing(s, async (sha) => failLog(await s.diffOf(sha), sha, [carriedOnly])), null);
});

// Catches: the fix weakening the carry: a real finding on the same patch, a pre-record run or an unreadable log no longer
// standing, or a chain of carries losing the finding; the other carry tests never read a log.
test('#15497: a FAIL with a real finding on the same diff still stands, carries its findings on, and an unreadable log changes nothing', async () => {
  const s = scene({ 'b.txt': 'b\nmoved on main\n' });
  const got = await failing(s, async (sha) => failLog(await s.diffOf(sha), sha, [TOO_BIG, REAL]));
  assert.deepEqual(got, { from: s.first.toLowerCase(), review: 'FAIL', tests: 'FAIL', findings: [TOO_BIG, REAL] });
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'ci-review-carry-out-')));
  writeCarried(dir, { head: s.head, carried: got });
  const v = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  assert.match(v.findings[0], /^the CI review FAILed on [0-9a-f]{40}/);
  assert.deepEqual(v.findings.slice(1), [TOO_BIG, REAL], 'the next head reads the real finding, so a carry of a carry still stands');
  const legacy = await failing(s, async (sha) =>
    failLog(await s.diffOf(sha), sha, [REAL])
      .split('\n')
      .slice(1)
      .join('\n'),
  );
  assert.equal(legacy.review, 'FAIL', 'a run from before the diff was recorded: its real finding stands');
  assert.equal((await failing(s, null)).review, 'FAIL', 'log unreadable: the FAIL stands as before');
  assert.equal(
    (await failing(s, async () => [null, failLog('other', s.first, [TOO_BIG])])).review,
    'FAIL',
    'one unreadable log of several',
  );
  const attempts = async (sha) => [
    failLog(await s.diffOf(sha), sha, [REAL]),
    failLog(await s.diffOf(sha), sha, [TOO_BIG]),
    failLog('x', sha, [REAL]),
  ];
  assert.deepEqual(
    (await failing(s, attempts)).findings,
    [REAL],
    'a later size refusal or another diff never hides an earlier real finding',
  );
  const chained = `the CI review FAILed on ${'b'.repeat(40)}, whose diff against main is byte for byte this head's; a FAIL stands for the same patch, so push a fix that changes it`;
  assert.equal((await failing(s, async (sha) => failLog(await s.diffOf(sha), sha, [chained, REAL]))).review, 'FAIL');
});

function workspaceScene({ baseFiles, prPatch, mainPatch, extraMergeEdit = null, nonMainMerge = false }) {
  const r = repo();
  r.commit(baseFiles, 'base');
  r.git('switch', '-q', '-c', 'pr');
  const first = r.commit(prPatch, 'pr change');
  r.git('switch', '-q', 'main');
  const base = r.commit(mainPatch, 'main moves');
  let head;
  if (nonMainMerge) {
    r.git('switch', '-q', '-c', 'side', `${base}~1`);
    r.commit({ 'docs/side/note.md': 'side branch\n' }, 'side');
    r.git('switch', '-q', 'pr');
    r.git('merge', '-q', '--no-edit', 'side');
    head = r.git('rev-parse', 'HEAD');
  } else {
    r.git('switch', '-q', 'pr');
    if (extraMergeEdit) {
      r.git('merge', '-q', '--no-commit', '--no-ff', 'main');
      for (const [f, t] of Object.entries(extraMergeEdit)) {
        mkdirSync(dirname(join(r.dir, f)), { recursive: true });
        writeFileSync(join(r.dir, f), t);
      }
      r.git('add', '-A');
      r.git('commit', '-q', '-m', 'merge with extra edit');
    } else {
      r.git('merge', '-q', '--no-edit', 'main');
    }
    head = r.git('rev-parse', 'HEAD');
  }
  const diffOf = async (sha) => r.git('diff', `${base}...${sha}`);
  return { ...r, first, base, head, diffOf };
}

// Catches: clean disjoint merge of origin/main failing to carry forward PASS or omitting the P1 SHA / zero-overlap confirmation in written review output; unit-level scope or diff regressions wouldn't surface until live CI spend spikes.
test('clean disjoint 2-parent merge carries forward PASS and names P1 SHA with zero-overlap confirmation', async () => {
  const s = workspaceScene({
    baseFiles: {
      'apps/admin/src/view.ts': 'export const view = 1;\n',
      'packages/i18n/src/en.ts': 'export const hello = "hi";\n',
    },
    prPatch: { 'apps/admin/src/view.ts': 'export const view = 2;\n' },
    mainPatch: { 'packages/i18n/src/en.ts': 'export const hello = "hello";\n' },
  });
  const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
  assert.deepEqual(got, { from: s.first.toLowerCase(), review: 'PASS', tests: 'PASS' });
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'ci-review-disjoint-')));
  const line = writeCarried(dir, { head: s.head, carried: got });
  assert.match(line, new RegExp(s.first.toLowerCase()));
  assert.match(line, /zero overlap/);
  const reviewVerdict = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  const testVerdict = JSON.parse(readFileSync(join(dir, 'tests', 'verdict.json'), 'utf8'));
  assert.equal(reviewVerdict.verdict, 'PASS');
  assert.equal(testVerdict.verdict, 'PASS');
  assert.match(reviewVerdict.findings[0], new RegExp(s.first.toLowerCase()));
  assert.match(reviewVerdict.findings[0], /zero overlapping or high-risk main changes/);
  assert.equal(readVerdicts(dir).ok, true);
});

// Catches: a main commit in the same package/service/app/tooling scope as the PR silently carrying forward PASS even though the sibling file can change callers, exports, or runtime behavior outside the PR diff.
test('same-package, same-service, same-app, or same-tooling main change forces full review', async () => {
  const overlapCases = [
    ['same package', 'packages/i18n/src/a.ts', 'packages/i18n/src/b.ts'],
    ['same service', 'services/svc-quant/src/a.ts', 'services/svc-quant/src/b.ts'],
    ['same app', 'apps/admin/src/a.ts', 'apps/admin/src/b.ts'],
    ['same tooling dir', 'tooling/scripts/a.mjs', 'tooling/scripts/b.mjs'],
  ];
  for (const [label, prFile, mainFile] of overlapCases) {
    const s = workspaceScene({
      baseFiles: { [prFile]: 'export const a = 1;\n', [mainFile]: 'export const b = 1;\n' },
      prPatch: { [prFile]: 'export const a = 2;\n' },
      mainPatch: { [mainFile]: 'export const b = 2;\n' },
    });
    const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
    assert.equal(got, null, `${label} must force full review`);
  }
});

// Catches: a high-risk money/auth/security/shared-contract/manifest/workflow/judge change on main carrying forward a stale PASS into a PR whose review assumptions changed.
test('money, auth, security, shared-contract, lockfile, workflow, or CI judge main change forces full review', async () => {
  const highRiskMainFiles = [
    'packages/ledger-client/src/post.ts',
    'services/svc-pay/src/payout.ts',
    'services/svc-bank/src/withdrawal.ts',
    'services/svc-quant/src/reconciliation.ts',
    'packages/auth/src/session.ts',
    'services/svc-compliance/src/sanctions.ts',
    'packages/shared/src/security/rbac.ts',
    'packages/shared/src/permissions.ts',
    'services/svc-custody/src/wallet.ts',
    'services/svc-p2p/src/escrow.ts',
    'packages/contracts/src/index.ts',
    'packages/db/src/schema.ts',
    'package.json',
    'pnpm-lock.yaml',
    'tsconfig.base.json',
    'Cargo.toml',
    'Cargo.lock',
    '.github/workflows/ci.yml',
    'tooling/ci/ci-review.mjs',
  ];
  for (const mainFile of highRiskMainFiles) {
    assert.equal(isHighRiskOrSharedMainPath(mainFile), true, `${mainFile} must be classified high-risk/shared`);
    const s = workspaceScene({
      baseFiles: { 'apps/admin/src/view.ts': 'export const v = 1;\n', [mainFile]: 'old\n' },
      prPatch: { 'apps/admin/src/view.ts': 'export const v = 2;\n' },
      mainPatch: { [mainFile]: 'new\n' },
    });
    const got = await carry(s, [run(1, s.first, '2026-11-22T10:00:00Z')], { 1: [job(s.first, 'success')] });
    assert.equal(got, null, `${mainFile} on main must force full review`);
  }
});

// Catches: a merge commit carrying manual edits/conflict resolutions, a non-merge commit, a merge of a non-main branch, or an unreadable/truncated main diff bypassing full review.
test('merge commit with extra edits, non-merge commit, non-main P2, or unreadable/truncated main diff forces full review', async () => {
  const edited = workspaceScene({
    baseFiles: {
      'apps/admin/src/view.ts': 'export const view = 1;\n',
      'packages/i18n/src/en.ts': 'export const hello = "hi";\n',
    },
    prPatch: { 'apps/admin/src/view.ts': 'export const view = 2;\n' },
    mainPatch: { 'packages/i18n/src/en.ts': 'export const hello = "hello";\n' },
    extraMergeEdit: { 'apps/admin/src/extra.ts': 'export const extra = true;\n' },
  });
  assert.equal(
    await carry(edited, [run(1, edited.first, '2026-11-22T10:00:00Z')], { 1: [job(edited.first, 'success')] }),
    null,
    'extra edit during merge must force full review',
  );

  const nonMain = workspaceScene({
    baseFiles: {
      'apps/admin/src/view.ts': 'export const view = 1;\n',
      'packages/i18n/src/en.ts': 'export const hello = "hi";\n',
    },
    prPatch: { 'apps/admin/src/view.ts': 'export const view = 2;\n' },
    mainPatch: { 'packages/i18n/src/en.ts': 'export const hello = "hello";\n' },
    nonMainMerge: true,
  });
  assert.equal(
    await carry(nonMain, [run(1, nonMain.first, '2026-11-22T10:00:00Z')], { 1: [job(nonMain.first, 'success')] }),
    null,
    'merge of non-main branch must force full review',
  );

  const clean = workspaceScene({
    baseFiles: {
      'apps/admin/src/view.ts': 'export const view = 1;\n',
      'packages/i18n/src/en.ts': 'export const hello = "hi";\n',
    },
    prPatch: { 'apps/admin/src/view.ts': 'export const view = 2;\n' },
    mainPatch: { 'packages/i18n/src/en.ts': 'export const hello = "hello";\n' },
  });
  const baseIo = io(clean, { 1: [job(clean.first, 'success')] });
  const diff = await clean.diffOf(clean.head);
  const runs = [run(1, clean.first, '2026-11-22T10:00:00Z')];
  assert.equal(
    await carriedVerdict({ ...baseIo, runs, diff, headParents: async () => [clean.first] }),
    null,
    '1-parent commit must not carry PASS',
  );
  assert.equal(await carriedVerdict({ ...baseIo, runs, diff, headParents: undefined }), null, 'missing parent reader fails closed');
  assert.equal(
    await carriedVerdict({ ...baseIo, runs, diff, mainFilesBetween: async () => null }),
    null,
    'unreadable main diff fails closed',
  );
  assert.equal(
    await carriedVerdict({
      ...baseIo,
      runs,
      diff,
      mainFilesBetween: async () => Array.from({ length: COMPARE_FILES_MAX }, (_, i) => `docs/notes/f${i}.md`),
    }),
    null,
    'truncated >=300-file main diff fails closed',
  );
  assert.equal(scopeOfPath('apps/admin/src/a.ts'), 'apps/admin/');
  assert.equal(checkDisjointMainFiles({ prFiles: ['apps/admin/src/a.ts'], mainFiles: ['docs/notes/x.md'] }).ok, true);
});

// Catches: a prior FAIL, error, or skipped CI review verdict ever carrying forward PASS across a clean disjoint merge.
test('prior FAIL, error, or skipped verdict never carries forward PASS across a clean disjoint merge', async () => {
  const s = workspaceScene({
    baseFiles: {
      'apps/admin/src/view.ts': 'export const view = 1;\n',
      'packages/i18n/src/en.ts': 'export const hello = "hi";\n',
    },
    prPatch: { 'apps/admin/src/view.ts': 'export const view = 2;\n' },
    mainPatch: { 'packages/i18n/src/en.ts': 'export const hello = "hello";\n' },
  });
  const runs = [run(1, s.first, '2026-11-22T10:00:00Z')];
  const reviewFail = await carry(s, runs, { 1: [job(s.first, 'failure', 'success')] });
  assert.notEqual(reviewFail?.review, 'PASS', 'prior review FAIL never carries PASS');
  const testsFail = await carry(s, runs, { 1: [job(s.first, 'success', 'failure')] });
  assert.notEqual(testsFail?.tests, 'PASS', 'prior test-judge FAIL never carries PASS');
  const errored = { ...job(s.first, 'cancelled', 'cancelled'), conclusion: 'failure' };
  assert.equal(await carry(s, runs, { 1: [errored] }), null, 'prior cancelled/error run carries nothing');
  const skipped = { ...job(s.first, 'skipped', 'skipped'), conclusion: 'skipped' };
  assert.equal(await carry(s, runs, { 1: [skipped] }), null, 'prior skipped run carries nothing');
});
