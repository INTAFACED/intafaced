// The judge-down rule (project-state OWNER 289 point 11: "A judge that stops shows as 'judge down', with the one action
// it needs, never as red PRs. No PR merges without its judge."), end to end offline: a planted bad key's answer goes
// through the Review step's own shell (read from ci-review.yml), the job it leaves is built the way GitHub reports it,
// and the seal's verdict reader and its wait read that job. Down never passes and the seal waits; a real FAIL still
// blocks; a real PASS still passes.
//
//   node --test tooling/ci/judge-down.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  JUDGE_CHECK,
  JUDGE_DOWN_STEP,
  REVIEW_CHECK,
  REVIEW_WORKFLOW,
  ciReviewVerdict,
  isJudgeDown,
  judgeDownNeed,
  missingTitle,
  reviewJob,
} from './review-marker.mjs';
import { inputsGoing, isModelDown, readGoing, sealNow, CI_JOBS_NAME } from './journey-seal.mjs';
import {
  CATCH_UP_CAP,
  JOBS_READ_CAP,
  ISSUE_TITLE,
  KEY_ISSUE_TITLE,
  KEY_LABEL,
  LABEL,
  AFTER_MERGE_LABEL,
  afterMergeIssue,
  catchUpTargets,
  describe,
  issueBody,
  keyIssueBody,
} from './judge-down.mjs';

const WF = readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8');
const REVIEW = WF.slice(WF.indexOf('\n  review:\n'), WF.indexOf('\n  # The proof read, a check'));
const HEAD = 'a'.repeat(40);
/** CI's finished run on the head: with none, the seal waits for it (journey-seal.mjs inputsGoing NO_RUN). */
const CI_DONE = { id: 1, head_sha: HEAD, event: 'pull_request', status: 'completed' };
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const stepOf = (name, text = REVIEW) => {
  const at = text.indexOf(`- name: ${name}\n`);
  assert.ok(at > 0, `step ${name}`);
  const next = text.indexOf('\n      - ', at + 1);
  return text.slice(at, next === -1 ? undefined : next);
};

// ---- judge-down.mjs run as its step runs it, with fetch answered from routes and each request logged ----
const STUB_FETCH = `import { appendFileSync, readFileSync } from 'node:fs';
const routes = JSON.parse(readFileSync(process.env.STUB_ROUTES, 'utf8'));
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = (init.method ?? 'GET').toUpperCase();
  const path = u.pathname + u.search;
  appendFileSync(process.env.STUB_LOG, JSON.stringify({ method, path, body: init.body ? JSON.parse(init.body) : null }) + '\\n');
  const r = routes.find((x) => (x.method ?? 'GET') === method && new RegExp(x.path).test(path));
  if (!r) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  return new Response(r.json === undefined ? '' : JSON.stringify(r.json), { status: r.status ?? 200 });
};
`;
/** Runs `judge-down.mjs <args>` with `env` and fetch answered by `routes`: { status, stdout, requests }. */
function judgeDown(args, env, routes) {
  const dir = mkdtempSync(join(tmpdir(), 'judge-down-'));
  try {
    writeFileSync(join(dir, 'stub.mjs'), STUB_FETCH);
    writeFileSync(join(dir, 'routes.json'), JSON.stringify(routes));
    writeFileSync(join(dir, 'log'), '');
    const r = spawnSync(
      process.execPath,
      ['--import', pathToFileURL(join(dir, 'stub.mjs')).href, join(ROOT, 'tooling/ci/judge-down.mjs'), ...args],
      {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, STUB_ROUTES: join(dir, 'routes.json'), STUB_LOG: join(dir, 'log'), ...env },
      },
    );
    const requests = readFileSync(join(dir, 'log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, requests };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const JD_ENV = {
  GH_TOKEN: 't',
  ISSUE_TOKEN: 't',
  REPO: 'o/r',
  HEAD_SHA: HEAD,
  RUN_URL: 'https://example.test/run/1',
  PR_NUMBER: '7',
  VERDICT: 'failure',
};
/** Every command the Review job runs, as `judge-down.mjs <cmd> <source> <part>`. */
const JD_COMMANDS = [
  ['down', 'CI review', 'status'],
  ['down', 'CI review', 'issue'],
  ['back', 'CI review', 'status'],
  ['back', 'CI review', 'issue'],
  ['back', 'CI review', 'catchup'],
  ['second', 'CI review', 'key'],
  ['first', 'CI review', 'key'],
  ['merged', 'CI review', 'issue'],
];

// The answers a planted bad key and a used-up account get from the reviewer CLI (the 429 is the real one of 10 Nov).
const BAD_KEY = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 401,
  result:
    'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid bearer token"}}',
};
const WEEKLY = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 429,
  result: "You've hit your weekly limit · resets Nov 14, 10am (UTC)",
};
const MALFORMED = { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: 'no structured output' };

/**
 * The Review step's whole `run:` block (a YAML literal block: the lines indented past `run: |`, de-indented), exactly
 * the script GitHub hands its default shell.
 */
function reviewScript(text = REVIEW) {
  const step = stepOf('Review', text);
  const lines = step.slice(step.indexOf('        run: |\n') + '        run: |\n'.length).split('\n');
  const body = [];
  for (const l of lines) {
    if (l.trim() && !l.startsWith(' '.repeat(10))) break;
    body.push(l.slice(10));
  }
  return `${body.join('\n').replace(/\n+$/, '')}\n`;
}

/**
 * The Review step run as GitHub runs it (`bash --noprofile --norc -eo pipefail`), with a stub reviewer CLI on its path
 * that prints `answer`, writes `err` to stderr and exits `code`; then the Verdict step's own command when its `if:`
 * holds. Returns the step's exit, its log, its outputs, and the review folder.
 */
function replayReview(answer, code = 1, err = '') {
  const t = mkdtempSync(join(tmpdir(), 'judge-down-'));
  const dir = join(t, 'review');
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, 'schema.json'), '{}');
  writeFileSync(join(dir, 'prompt.txt'), 'x');
  writeFileSync(join(dir, 'head.txt'), HEAD);
  writeFileSync(join(dir, 'tests', 'verdict.json'), JSON.stringify({ head: HEAD, verdict: 'PASS', lines: [], findings: [] }));
  // The stub sits where the step calls the pinned reviewer CLI, under the name the step itself uses.
  const cli = /\$RUNNER_TEMP\/reviewer\/node_modules\/\.bin\/([\w-]+)/.exec(reviewScript())?.[1];
  assert.ok(cli, "the Review step's reviewer CLI path");
  const bin = join(t, 'reviewer/node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(t, 'answer'), typeof answer === 'string' ? answer : JSON.stringify(answer));
  writeFileSync(join(t, 'err'), err);
  writeFileSync(join(bin, cli), `#!/bin/bash\ncat > /dev/null\ncat "${t}/answer"\ncat "${t}/err" >&2\nexit ${code}\n`);
  chmodSync(join(bin, cli), 0o755);
  const out = join(t, 'out');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', reviewScript()], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, RUNNER_TEMP: t, GITHUB_WORKSPACE: ROOT, GITHUB_OUTPUT: out, CLAUDE_CODE_OAUTH_TOKEN: 'planted-bad-key' },
  });
  const outputs = Object.fromEntries(
    readFileSync(out, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  // The Verdict step: `if: steps.review.outputs.kind != 'down'` with GitHub's implicit success().
  let verdict = 'skipped';
  if (r.status === 0 && outputs.kind !== 'down')
    verdict =
      spawnSync('node', [join(ROOT, 'tooling/ci/ci-review.mjs'), 'judge', dir], { encoding: 'utf8' }).status === 0 ? 'success' : 'failure';
  return { status: r.status, stdout: `${r.stdout}${r.stderr}`, outputs, verdict };
}

/**
 * The CI review job as GitHub's jobs API reports it after the Review step left `outputs`, following the workflow's own
 * `if:`s: on down the verdict steps and the seal re-run are skipped and Judge down runs; the job concludes success.
 */
function jobAfter(outputs, verdict = 'success') {
  const down = outputs.kind === 'down';
  const steps = [
    { name: 'Review', status: 'completed', conclusion: 'success' },
    { name: 'Verdict', status: 'completed', conclusion: down ? 'skipped' : verdict },
    { name: 'Test verdict', status: 'completed', conclusion: down ? 'skipped' : 'success' },
    { name: 'Re-run a red seal on this head', status: 'completed', conclusion: down ? 'skipped' : 'success' },
    { name: JUDGE_DOWN_STEP, status: 'completed', conclusion: down ? 'success' : 'skipped' },
  ];
  const failed = steps.some((s) => s.conclusion === 'failure');
  return { name: 'CI review', head_sha: HEAD, status: 'completed', conclusion: failed ? 'failure' : 'success', steps };
}

const run = (jobs, id = 1) => ({
  id,
  path: REVIEW_WORKFLOW,
  event: 'pull_request_target',
  head_sha: HEAD,
  status: 'completed',
  pull_requests: [{ number: 7, base: { ref: 'main' } }],
  jobs: [jobs],
});
const seal = (job, check = REVIEW_CHECK) =>
  ciReviewVerdict({ sha: HEAD, base: 'main', number: 7, runs: [run([job])], attempts: async (r) => r.jobs, check });

test('the workflow: on down the verdict steps are skipped, Judge down is the marker, and the job the seal reads holds no statuses permission', () => {
  assert.match(stepOf('Verdict'), /\n {8}if: steps\.review\.outputs\.kind != 'down'\n/);
  assert.match(
    stepOf('Test verdict'),
    /\n {8}if: \$\{\{ !cancelled\(\) && steps\.review\.outcome == 'success' && steps\.review\.outputs\.kind != 'down' \}\}\n/,
  );
  const marker = stepOf(JUDGE_DOWN_STEP);
  assert.match(marker, /\n {8}if: \$\{\{ !cancelled\(\) && steps\.review\.outputs\.kind == 'down' \}\}\n/);
  assert.match(marker, /\n {8}continue-on-error: true\n/);
  assert.ok(WF.indexOf(`- name: ${JUDGE_DOWN_STEP}\n`) > WF.indexOf('- name: Verdict\n'), 'the marker comes after the verdicts');
  assert.doesNotMatch(REVIEW, /statuses: write/);
  // The step's own failure exits 0 (judge-down.mjs), so the marker can't turn into a failed step: every command, with
  // GitHub refusing each call, ends 0 and says why in a warning.
  for (const cmd of JD_COMMANDS) {
    const r = judgeDown(cmd, JD_ENV, [
      { method: 'GET', path: '.', status: 403, json: { message: 'Forbidden' } },
      ...['POST', 'PATCH'].map((method) => ({ method, path: '.', status: 403 })),
    ]);
    assert.equal(r.status, 0, `${cmd.join(' ')} exits 0 when GitHub refuses: ${r.stderr}`);
    assert.match(r.stdout, new RegExp(`::warning::judge-down ${cmd[0]} ${cmd[2]}: GitHub 403 on (GET|POST) `), cmd.join(' '));
    assert.ok(r.requests.length >= 1, `${cmd.join(' ')} called GitHub`);
  }
});

const ok = (verdict) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  structured_output: { verdict, findings: verdict === 'FAIL' ? ['blocking: x'] : [] },
});
const TOO_LONG = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 400,
  result:
    'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 250000 tokens > 200000 maximum"}}',
};

test('replay, the whole Review step: a planted 401 and the real 429 end it without failing and without a verdict, and the seal never reads a pass', async () => {
  for (const answer of [BAD_KEY, WEEKLY]) {
    const r = replayReview(answer);
    assert.equal(r.status, 0, 'the step ends without failing');
    assert.match(r.stdout, /^::warning::judge down/m);
    assert.doesNotMatch(r.stdout, /verdict: review/, 'the answer is never read as a verdict');
    assert.equal(r.outputs.kind, 'down');
    assert.equal(r.outputs.called, undefined, 'a down call is not a call that answered');
    assert.equal(r.verdict, 'skipped');
    const job = jobAfter(r.outputs);
    assert.equal(isJudgeDown(job), true);
    for (const check of [REVIEW_CHECK, JUDGE_CHECK]) {
      const v = await seal(job, check);
      assert.equal(v.ok, false, `${check.label}: down is never a pass`);
      assert.equal(v.state, 'none');
      assert.match(v.why, /the judge was down/);
    }
  }
  assert.equal(replayReview(BAD_KEY).outputs.sign_in, 'true');
  assert.match(replayReview(WEEKLY).outputs.action, /^wait for the reset at Nov 14, 18:00 Bali time/);
});

test('replay, the whole Review step: a real PASS passes and a real FAIL blocks', async () => {
  for (const [verdict, state, conclusion] of [
    ['PASS', 'pass', 'success'],
    ['FAIL', 'fail', 'failure'],
  ]) {
    const r = replayReview(ok(verdict), 0);
    assert.equal(r.status, 0, verdict);
    assert.equal(r.outputs.called, 'true');
    assert.equal(r.outputs.kind, undefined);
    assert.equal(r.verdict, conclusion);
    assert.equal((await seal(jobAfter(r.outputs, r.verdict))).state, state);
  }
});

test('replay, the whole Review step: a 400, a malformed answer, and a crash with no answer still fail it, as before', () => {
  for (const [answer, err] of [
    [TOO_LONG, ''],
    [MALFORMED, ''],
    ['', ''],
    ['', 'TypeError: Cannot read properties of undefined (reading "map")\n'],
  ]) {
    const r = replayReview(answer, 1, err);
    assert.equal(r.status, 1, JSON.stringify(answer).slice(0, 60));
    assert.equal(r.outputs.kind, 'error');
    assert.match(r.stdout, /^::error::/m);
    assert.equal(r.verdict, 'skipped');
  }
  // No answer with an outage on stderr is down, and stderr is printed only as its error line, keys masked.
  const r = replayReview('', 1, `noise\nError: getaddrinfo ENOTFOUND api.example.com sk-ant-oat01-${'Z'.repeat(30)}\n`);
  assert.equal(r.status, 0);
  assert.equal(r.outputs.kind, 'down');
  assert.doesNotMatch(r.stdout, /noise|Z{30}/);
  assert.match(r.stdout, /stderr: Error: getaddrinfo ENOTFOUND api\.example\.com sk-ant-\*\*\*/);
});

test("no shape of a down job reads as a pass: a failed marker, a missing marker, or verdict steps that didn't run", async () => {
  const down = jobAfter({ kind: 'down' });
  const markerFailed = {
    ...down,
    conclusion: 'failure',
    steps: down.steps.map((s) => (s.name === JUDGE_DOWN_STEP ? { ...s, conclusion: 'failure' } : s)),
  };
  const noMarker = { ...down, steps: down.steps.filter((s) => s.name !== JUDGE_DOWN_STEP) };
  const noVerdicts = { ...down, steps: down.steps.filter((s) => !['Verdict', 'Test verdict'].includes(s.name)) };
  for (const job of [down, markerFailed, noMarker, noVerdicts])
    for (const check of [REVIEW_CHECK, JUDGE_CHECK]) assert.equal((await seal(job, check)).ok, false, JSON.stringify(job.steps));
  // A marker beside a real verdict is not down: the verdict decides.
  assert.equal(
    isJudgeDown({
      ...jobAfter({}, 'failure'),
      steps: [...jobAfter({}, 'failure').steps.slice(0, 4), { name: JUDGE_DOWN_STEP, conclusion: 'success' }],
    }),
    false,
  );
});

test('a real FAIL still blocks and a real PASS still passes', async () => {
  const fail = await seal(jobAfter({ kind: '' }, 'failure'));
  assert.equal(fail.state, 'fail');
  assert.equal((await seal(reviewJob(HEAD, 'failure'))).state, 'fail');
  assert.equal((await seal(jobAfter({ kind: '' }, 'success'))).state, 'pass');
  assert.equal((await seal(reviewJob(HEAD, 'success'))).state, 'pass');
  // A FAIL on the head stands even when a later run on it went down.
  const runs = [run([reviewJob(HEAD, 'failure')], 1), run([jobAfter({ kind: 'down' })], 2)];
  const v = await ciReviewVerdict({ sha: HEAD, base: 'main', number: 7, runs, attempts: async (r) => r.jobs });
  assert.equal(v.state, 'fail');
});

test('the seal waits on a down judge, as for a review still running, only for a change that needs the review', () => {
  const runsOf = {
    'ci.yml': [CI_DONE],
    'ci-review.yml': [{ id: 9, head_sha: HEAD, event: 'pull_request_target', status: 'completed', judgeDown: true }],
  };
  const going = inputsGoing({ sha: HEAD, runsOf, needJourneys: false, needJudge: true });
  assert.deepEqual(going, ['the CI review run 9 (judge down: no verdict; it re-runs when the judge is back)']);
  assert.deepEqual(
    inputsGoing({ sha: HEAD, runsOf, needJourneys: false, needJudge: false }),
    [],
    "a change that needs no review doesn't wait",
  );
  const headCi = `jobs:\n  merge-seal:\n    name: ${CI_JOBS_NAME}\n`;
  assert.equal(sealNow({ files: ['tooling/ci/x.mjs'], headCi, going }).now, false, 'the seal is not run, so it is neither green nor red');
  runsOf['ci-review.yml'][0].judgeDown = false;
  assert.deepEqual(inputsGoing({ sha: HEAD, runsOf, needJourneys: false, needJudge: true }), []);
});

test('readGoing holds a down judge only for a change it could stop: a gate file waits, a product change merges (OWNER 302)', async () => {
  const asked = [];
  const fake = (files) => async (p) => {
    asked.push(p);
    if (p.includes('/actions/workflows/ci-review.yml/runs'))
      return {
        workflow_runs: [
          { id: 8, head_sha: HEAD, event: 'pull_request_target', status: 'completed' },
          { id: 9, head_sha: HEAD, event: 'pull_request_target', status: 'completed' },
        ],
      };
    if (p.includes('/actions/workflows/ci.yml/runs')) return { workflow_runs: [CI_DONE] };
    if (p.includes('/actions/workflows/')) return { workflow_runs: [] };
    if (p.includes('/pulls/7/files')) return files.map((filename) => ({ filename, status: 'modified' }));
    if (p.endsWith('/actions/runs/9/jobs?filter=latest&per_page=30&page=1')) return { jobs: [jobAfter({ kind: 'down' })] };
    throw new Error(`unexpected ${p}`);
  };
  const pulls = [{ number: 7, title: 'ci: x' }];
  const gate = await readGoing({ get: fake(['.github/workflows/ci-review.yml']), repo: 'o/r', sha: HEAD, pulls });
  assert.deepEqual(gate, ['the CI review run 9 (judge down: no verdict; it re-runs when the judge is back)']);
  const test = await readGoing({ get: fake(['apps/customer/tests/real-app/J-x-01.pw.mjs']), repo: 'o/r', sha: HEAD, pulls });
  assert.deepEqual(test, gate, 'a journey test change waits on a down judge: its Test verdict can stop it');
  const plain = await readGoing({ get: fake(['services/svc-x/src/a.ts']), repo: 'o/r', sha: HEAD, pulls });
  assert.deepEqual(plain, [], 'a product change, which the review only advises on, does not wait on a down judge (OWNER 302)');
});

test('catch-up: a pull request merged while the judge was down is read when it is back; one merged with a verdict, or without one for another reason, is not', async () => {
  const repo = 'o/r';
  const sha = (i) => String(i).padStart(40, '0');
  const pull = (n, i, extra) => ({ number: n, base: { ref: 'main' }, head: { sha: sha(i), repo: { full_name: repo } }, ...extra });
  const pulls = [
    pull(1, 1, { state: 'closed', merged_at: '2026-11-11T16:00:00Z' }), // merged, its review down: read now
    pull(2, 2, { state: 'closed', merged_at: '2026-11-11T16:05:00Z' }), // merged with a verdict
    pull(3, 3, { state: 'closed', merged_at: '2026-11-11T16:10:00Z' }), // merged, its review errored (not down)
    pull(4, 4, { state: 'closed', merged_at: null }), // closed unmerged
    pull(5, 5, { state: 'open' }), // open, its review down: read now, as before
  ];
  const runs = pulls.map((p, i) => ({
    id: 10 + i,
    path: REVIEW_WORKFLOW,
    event: 'pull_request_target',
    head_sha: p.head.sha,
    status: 'completed',
    created_at: `2026-11-11T16:0${i}:00Z`,
  }));
  const errored = { ...reviewJob(sha(3), 'skipped'), steps: [{ name: 'Review', status: 'completed', conclusion: 'failure' }] };
  const jobs = {
    10: jobAfter({ kind: 'down' }),
    11: reviewJob(sha(2), 'failure'),
    12: errored,
    13: jobAfter({ kind: 'down' }),
    14: jobAfter({ kind: 'down' }),
  };
  const { targets } = await catchUpTargets({ pulls, runs, repo, skipSha: 'x', jobsOf: async (r) => [jobs[r.id]] });
  assert.deepEqual(
    targets.map((t) => t.pull.number),
    [5, 1],
    'open heads first, then merged ones, so a merged backlog never crowds an open pull request out of the cap',
  );
});

test('a FAIL on a pull request that merged while the judge was down becomes one fix issue; an open or clean one opens none (OWNER 302)', () => {
  const merged = { number: 42, merged_at: '2026-11-11T16:00:00Z' };
  const issue = afterMergeIssue({ pull: merged, head: HEAD, runUrl: 'https://x/run/1', failed: true });
  assert.equal(issue.title, 'CI review after merge: #42');
  assert.deepEqual(issue.labels, [AFTER_MERGE_LABEL]);
  assert.equal(AFTER_MERGE_LABEL, 'regression', "the label a builder's pick rule reads (post-merge-trust.mjs ISSUE_LABELS.break)");
  assert.match(issue.body, /https:\/\/x\/run\/1/);
  assert.match(issue.body, new RegExp(HEAD));
  assert.equal(afterMergeIssue({ pull: merged, head: HEAD, runUrl: 'u', failed: false }), null, 'nothing found: no issue');
  assert.equal(
    afterMergeIssue({ pull: { number: 42, merged_at: null }, head: HEAD, runUrl: 'u', failed: true }),
    null,
    'open: its FAIL holds it',
  );
});

test('the fix issue job holds issues: write, needs the review, and Start the seal waits for it', () => {
  const job = WF.slice(WF.indexOf('\n  after-merge:\n'), WF.indexOf('\n  seal-start:\n'));
  assert.match(job, /\n    needs: review\n/);
  assert.match(job, /\n      issues: write /);
  assert.doesNotMatch(job, /\n      (contents|actions|statuses|checks|id-token): write/);
  assert.match(job, /run: node tooling\/ci\/judge-down\.mjs merged "CI review" issue/);
  assert.match(WF, /\n    needs: \[review, read, after-merge, notes\]\n/);
});

test('judgeDownNeed: a head whose CI review was down needs the judge, whatever it changes; a pass, a FAIL, a review never run do not', () => {
  const need = judgeDownNeed({
    ok: false,
    state: 'none',
    why: 'the judge was down in run 9 attempt 1, so abc has no CI review verdict yet',
  });
  assert.equal(need?.check, REVIEW_CHECK);
  assert.equal(judgeDownNeed({ ok: true, state: 'pass', why: 'CI review passed on abc' }), null);
  assert.equal(judgeDownNeed({ ok: false, state: 'fail', why: 'CI review FAIL on abc' }), null);
  assert.equal(judgeDownNeed({ ok: false, state: 'none', why: 'no CI review on abc' }), null);
  assert.equal(judgeDownNeed(undefined), null);
});

test('the judge-down issue pages no one: it carries only its own label (CI review on 0cef53f9b, item 5)', () => {
  // Every issue judge-down.mjs opens, with none open yet: the judge-down issue, the second-key issue and the after-merge fix.
  const opened = [];
  for (const cmd of [JD_COMMANDS[1], JD_COMMANDS[5], JD_COMMANDS[7]]) {
    const r = judgeDown(cmd, JD_ENV, [
      { method: 'GET', path: '/issues\\?state=open', json: [] },
      { method: 'GET', path: '^/repos/o/r/pulls/7$', json: { number: 7, merged_at: '2026-11-20T00:00:00Z' } },
      { method: 'POST', path: '/issues$', status: 201, json: { number: 1, html_url: 'u' } },
    ]);
    assert.equal(r.status, 0, r.stderr);
    const posts = r.requests.filter((q) => q.method === 'POST' && q.path.endsWith('/issues'));
    assert.equal(posts.length, 1, `${cmd.join(' ')} opens one issue: ${r.stdout}`);
    opened.push([posts[0].body.title, posts[0].body.labels]);
  }
  assert.deepEqual(opened, [
    [ISSUE_TITLE, [LABEL]],
    [KEY_ISSUE_TITLE, [KEY_LABEL]],
    ['CI review after merge: #7', [AFTER_MERGE_LABEL]],
  ]);
  assert.ok(!opened.flatMap(([, labels]) => labels).includes('nino'), 'no issue carries a label that pages anyone');
});

test('catch-up: the oldest heads with no verdict first, at most the cap, never a running run or this head', async () => {
  const repo = 'o/r';
  const sha = (i) => String(i).padStart(40, '0');
  const pulls = Array.from({ length: 14 }, (_, i) => ({
    number: 100 + i,
    state: 'open',
    base: { ref: 'main' },
    head: { sha: sha(i), repo: { full_name: repo } },
  }));
  pulls.push({ number: 200, state: 'open', base: { ref: 'main' }, head: { sha: sha(99), repo: { full_name: 'fork/r' } } });
  const runs = pulls.map((p, i) => ({
    id: 1000 + i,
    path: REVIEW_WORKFLOW,
    event: 'pull_request_target',
    head_sha: p.head.sha,
    status: i === 2 ? 'in_progress' : 'completed',
    created_at: `2026-11-10T0${9 - (i % 10)}:${String(i).padStart(2, '0')}:00Z`,
  }));
  const withVerdict = new Set([1003]);
  const jobsOf = async (r) => [withVerdict.has(r.id) ? reviewJob(r.head_sha, 'failure') : jobAfter({ kind: 'down' })];
  const { targets, left } = await catchUpTargets({ pulls, runs, jobsOf, repo, skipSha: sha(0) });
  assert.equal(CATCH_UP_CAP, 10);
  assert.equal(targets.length, CATCH_UP_CAP);
  const nums = targets.map((t) => t.pull.number);
  assert.ok(!nums.includes(100), 'not this head');
  assert.ok(!nums.includes(102), 'not a run still going');
  assert.ok(!nums.includes(103), 'not a head with a verdict');
  assert.ok(!nums.includes(200), 'not a fork');
  const created = targets.map((t) => t.run.created_at);
  assert.deepEqual(created, [...created].sort(), 'oldest first');
  assert.equal(left, 14 - 1 - 1 - 1 - CATCH_UP_CAP);
});

test('the status says the one action in 140 characters, and a sign-in issue names the exact link', () => {
  const d = describe('CI review', 'wait for the reset at Nov 14, 18:00 Bali time (Nov 14, 10am UTC)');
  assert.equal(d, 'judge down: CI review. One action: wait for the reset at Nov 14, 18:00 Bali time (Nov 14, 10am UTC)');
  assert.ok(describe('CI review', 'x'.repeat(300)).length <= 140);
  const now = new Date('2026-11-10T04:39:00Z');
  const signIn = issueBody({
    source: 'CI review',
    line: 'the reviewer CLI exited 1; api_error_status=401',
    action: 'sign-in',
    signIn: true,
    signInUrl: 'https://sign-in.example/login',
    runUrl: 'u',
    now,
  });
  assert.match(signIn, /Sign in: https:\/\/sign-in\.example\/login\./);
  assert.match(signIn, /settings\/environments/);
  assert.match(signIn, /12:39 Bali time \(2026-11-10 04:39 UTC\)/);
  assert.match(signIn, /api_error_status=401/);
  assert.doesNotMatch(issueBody({ source: 'CI review', line: 'l', action: 'wait', signIn: false, runUrl: 'u', now }), /Sign in/);
});

// A title or body edit starts a CI review run whose job is skipped by its `if:`, with no steps (head e1d3ad61: run
// 42803694870 skipped, 0 steps; run 42803607208 the real review). It must neither hide a down run nor be re-run for one.
const SKIPPED = { name: 'CI review', head_sha: HEAD, status: 'completed', conclusion: 'skipped', steps: [] };

test('a skipped `edited` run on top of a down run: the seal still waits on the down run', async () => {
  const runs = [
    { id: 10, head_sha: HEAD, event: 'pull_request_target', status: 'completed' },
    { id: 9, head_sha: HEAD, event: 'pull_request_target', status: 'completed' },
  ];
  const jobs = { 9: [jobAfter({ kind: 'down' })], 10: [SKIPPED] };
  const get = async (p) => {
    if (p.includes('/actions/workflows/ci-review.yml/runs')) return { workflow_runs: runs.map((r) => ({ ...r })) };
    if (p.includes('/actions/workflows/ci.yml/runs')) return { workflow_runs: [CI_DONE] };
    if (p.includes('/actions/workflows/')) return { workflow_runs: [] };
    if (p.includes('/pulls/7/files')) return [{ filename: 'AGENTS.md', status: 'modified' }];
    const m = /\/actions\/runs\/(\d+)\/jobs\?filter=latest&per_page=30&page=1$/.exec(p);
    if (m) return { jobs: jobs[m[1]] };
    throw new Error(`unexpected ${p}`);
  };
  const pulls = [{ number: 7, title: 'ci: x', body: '' }];
  assert.deepEqual(await readGoing({ get, repo: 'o/r', sha: HEAD, pulls }), [
    'the CI review run 9 (judge down: no verdict; it re-runs when the judge is back)',
  ]);
  // A real review after the down run (the judge back, a verdict) ends the wait, edit run or not.
  jobs[9] = [reviewJob(HEAD, 'success')];
  assert.deepEqual(await readGoing({ get, repo: 'o/r', sha: HEAD, pulls }), []);
});

test('catch-up: a skipped `edited` run on top of a down run re-runs the down run, never the skipped one', async () => {
  const repo = 'o/r';
  const pulls = [{ number: 7, state: 'open', base: { ref: 'main' }, head: { sha: HEAD, repo: { full_name: repo } } }];
  const base = { path: REVIEW_WORKFLOW, event: 'pull_request_target', head_sha: HEAD, status: 'completed' };
  const runs = [
    { ...base, id: 10, created_at: '2026-11-10T06:00:00Z' },
    { ...base, id: 9, created_at: '2026-11-10T05:00:00Z' },
  ];
  const jobs = { 9: [jobAfter({ kind: 'down' })], 10: [SKIPPED] };
  const { targets } = await catchUpTargets({ pulls, runs, repo, skipSha: 'x', jobsOf: async (r) => jobs[r.id] });
  assert.deepEqual(
    targets.map((t) => t.run.id),
    [9],
  );
  // A verdict under the skipped run is a verdict: nothing to re-run.
  jobs[9] = [reviewJob(HEAD, 'failure')];
  assert.deepEqual((await catchUpTargets({ pulls, runs, repo, skipSha: 'x', jobsOf: async (r) => jobs[r.id] })).targets, []);
});

test('catch-up: an open head whose review passed while only the proof read was down is re-run; a cleared or CI review status, or a merged head, is not (#10771)', async () => {
  const repo = 'o/r';
  const sha = (i) => String(i).padStart(40, '0');
  const pull = (n, i, extra = { state: 'open' }) => ({
    number: n,
    base: { ref: 'main' },
    head: { sha: sha(i), repo: { full_name: repo } },
    ...extra,
  });
  const pulls = [
    pull(1, 1), // its review passed, its proof read down: read now (#10609 on 24 Nov)
    pull(2, 2), // its review passed, its proof read down and then back
    pull(3, 3), // its review passed, no judge status at all
    pull(4, 4, { state: 'closed', merged_at: '2026-11-24T10:00:00Z' }), // merged while its proof read was down: nothing waits on it
    pull(5, 5), // its review down: read now, as before
  ];
  const runs = pulls.map((p, i) => ({
    id: 10 + i,
    path: REVIEW_WORKFLOW,
    event: 'pull_request_target',
    head_sha: p.head.sha,
    status: 'completed',
    created_at: `2026-11-24T06:0${i}:00Z`,
  }));
  const jobs = {
    10: reviewJob(sha(1), 'success'),
    11: reviewJob(sha(2), 'success'),
    12: reviewJob(sha(3), 'success'),
    13: reviewJob(sha(4), 'success'),
    14: jobAfter({ kind: 'down' }),
  };
  const proofDown = { context: 'judge', state: 'pending', description: describe('proof read', 'wait for the reset') };
  const statuses = {
    [sha(1)]: [{ context: 'proof v2 read', state: 'success' }, proofDown],
    [sha(2)]: [{ context: 'judge', state: 'success', description: 'judge back: proof read' }, proofDown],
    [sha(3)]: [],
    [sha(4)]: [proofDown],
  };
  const judgeOf = async (s) => (statuses[s] ?? []).find((x) => x.context === 'judge') ?? null;
  const { targets } = await catchUpTargets({ pulls, runs, repo, skipSha: 'x', jobsOf: async (r) => [jobs[r.id]], judgeOf });
  assert.deepEqual(
    targets.map((t) => [t.pull.number, t.run.id]),
    [
      [1, 10],
      [5, 14],
    ],
    'the proof-read-down head and the review-down head, oldest first',
  );

  // As the Start the seal step runs it: the head's statuses are read and its run re-run.
  const r = judgeDown(JD_COMMANDS[4], JD_ENV, [
    { path: '/pulls\\?state=open', json: [pulls[0]] },
    { path: '/pulls\\?state=closed', json: [] },
    { path: '/actions/workflows/ci-review.yml/runs', json: { workflow_runs: [runs[0]] } },
    { path: '/actions/runs/10/jobs', json: { total_count: 1, jobs: [jobs[10]] } },
    { path: `/commits/${sha(1)}/statuses`, json: statuses[sha(1)] },
    { method: 'POST', path: '/actions/runs/10/rerun$', status: 201 },
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(
    r.requests.some((q) => q.method === 'POST' && q.path.endsWith('/actions/runs/10/rerun')),
    `the head left waiting on its proof read is re-run: ${r.stdout}`,
  );
});

test('a sign-off the seal finds missing because the judge was down is titled judge down, never "Review sign-off missing"', () => {
  assert.match(
    missingTitle('the judge was down in run 42 attempt 1, so abc has no CI review verdict yet; the review re-runs when the judge is back'),
    /^judge down: CI review/,
  );
  assert.equal(missingTitle('no CI review on abc'), 'Review sign-off missing');
  assert.equal(missingTitle(undefined), 'Review sign-off missing');
});

test('the catch-up re-runs are the Start the seal job’s, after the review job closed the issue or on a re-run that reviewed; the review job re-runs nothing', () => {
  const review = WF.slice(WF.indexOf('\n  review:\n'), WF.indexOf('\n  read:\n'));
  const start = WF.slice(WF.indexOf('\n  seal-start:\n'));
  assert.doesNotMatch(review, /catchup|permission-actions|RERUN_TOKEN/);
  assert.match(review, /judge-closed: \$\{\{ steps\.judge-back\.outputs\.closed \}\}/);
  assert.match(
    start,
    /if: \$\{\{ !cancelled\(\) && \(needs\.review\.outputs\.judge-closed == 'true' \|\| \(github\.run_attempt != '1' && needs\.review\.outputs\.judge == 'back'\)\) \}\}[\s\S]*judge-down\.mjs back "CI review" catchup/,
  );
  // 11 Nov: the one catch-up left heads past its cap; a re-run attempt that reviewed carries it on, a push never does.
  assert.match(
    WF,
    /judge: \$\{\{ steps\.review\.outputs\.kind == 'down' && 'down' \|\| \(steps\.review\.outputs\.called == 'true' && 'back' \|\| ''\) \}\}/,
  );
  assert.match(start, /actions: write/);
});

test("the second-key issue names the first key's error, the time and the one action, and never a key", () => {
  const body = keyIssueBody({
    line: "the reviewer CLI exited 1; api_error_status=429; result: You've hit your weekly limit `x`",
    runUrl: 'https://github.com/r/actions/runs/1',
    now: new Date('2026-11-11T15:28:00Z'),
  });
  assert.match(body, /runs on its second key, `CLAUDE_CODE_OAUTH_TOKEN_2`/);
  assert.match(body, /weekly limit 'x'`/, 'backticks in the line cannot break its code span');
  assert.match(body, /2026-11-11 23:28 Bali time \(2026-11-11 15:28 UTC\), https:\/\/github\.com\/r\/actions\/runs\/1/);
  assert.match(body, /renew the first key before the second runs out too/);
  assert.equal(KEY_ISSUE_TITLE, 'CI review on its second key');
  assert.notEqual(KEY_LABEL, LABEL, 'a second key in use is not the judge down');
});

test('11 Nov replayed: the catch-up drains every head without a verdict through its own re-runs, past the cap and the read cap', async () => {
  // 60 open PRs (as at 00:11 UTC on 12 Nov): 44 heads with a verdict, 16 down heads with a skipped `edited` run on top.
  const repo = 'o/r';
  const sha = (i) => String(i).padStart(40, '0');
  const pulls = Array.from({ length: 60 }, (_, i) => ({
    number: 7800 + i,
    state: 'open',
    base: { ref: 'main' },
    head: { sha: sha(i), repo: { full_name: repo } },
  }));
  const down = new Set(Array.from({ length: 16 }, (_, i) => 44 + i)); // the newest heads, as #8003 and #8000 were
  let runs = [];
  pulls.forEach((p, i) => {
    const at = `2026-11-11T${String(10 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00Z`;
    runs.push({
      id: 1000 + i,
      path: REVIEW_WORKFLOW,
      event: 'pull_request_target',
      head_sha: p.head.sha,
      status: 'completed',
      created_at: at,
    });
    if (down.has(i))
      runs.push({
        id: 5000 + i,
        path: REVIEW_WORKFLOW,
        event: 'pull_request_target',
        head_sha: p.head.sha,
        status: 'completed',
        created_at: at.replace(':00Z', ':30Z'),
      });
  });
  const reviewed = new Set();
  const jobsOf = async (r) => {
    if (r.id >= 5000) return [SKIPPED];
    const i = r.id - 1000;
    return [down.has(i) && !reviewed.has(i) ? jobAfter({ kind: 'down' }) : reviewJob(r.head_sha, 'success')];
  };
  const rounds = [];
  for (let round = 0; round < 5; round++) {
    const { targets, left } = await catchUpTargets({ pulls, runs, jobsOf, repo, skipSha: 'x' });
    rounds.push([targets.length, left]);
    if (!targets.length) break;
    // Each re-run reviews (the judge is back), and its own success carries the catch-up on.
    for (const t of targets) reviewed.add(t.run.id - 1000);
    runs = runs.map((r) => ({ ...r }));
  }
  assert.deepEqual(rounds, [
    [10, 6],
    [6, 0],
    [0, 0],
  ]);
  assert.equal(reviewed.size, 16);
  assert.ok(JOBS_READ_CAP >= 60 + 16, 'every open head and its edited run can be read');
});

test('project-state#2962: a Model check that could not check holds the seal as a down judge, for every change', () => {
  const runsOf = {
    'ci.yml': [CI_DONE],
    'model-check.yml': [{ id: 7, head_sha: HEAD, event: 'pull_request', status: 'completed', judgeDown: true }],
  };
  for (const needJudge of [false, true])
    assert.deepEqual(inputsGoing({ sha: HEAD, runsOf, needJourneys: false, needJudge }), [
      'the Model check run 7 (judge down: a model could not be checked, no verdict; re-run it once the cause in its log is gone)',
    ]);
  runsOf['model-check.yml'][0].judgeDown = false;
  assert.deepEqual(inputsGoing({ sha: HEAD, runsOf, needJourneys: false }), []);
  const s = (name, conclusion) => ({ name, conclusion });
  const job = (steps) => ({ name: 'Model check', status: 'completed', conclusion: 'success', steps });
  assert.equal(isModelDown(job([s('Judge down', 'success'), s('Verdict', 'skipped')])), true);
  assert.equal(isModelDown(job([s('Judge down', 'skipped'), s('Verdict', 'success')])), false);
  assert.equal(isModelDown({ ...job([s('Judge down', 'success')]), name: 'OneHold model' }), false);
});

test('project-state#2962: readGoing reads the newest finished Model check run on the head and marks it down', async () => {
  const get = async (p) => {
    if (p.includes('/actions/workflows/model-check.yml/runs'))
      return {
        workflow_runs: [
          { id: 30, head_sha: HEAD, event: 'pull_request', status: 'completed' },
          { id: 31, head_sha: HEAD, event: 'pull_request', status: 'completed' },
        ],
      };
    if (p.includes('/actions/runs/31/jobs'))
      return {
        jobs: [{ name: 'Model check', status: 'completed', conclusion: 'success', steps: [{ name: 'Judge down', conclusion: 'success' }] }],
      };
    if (p.includes('/jobs')) return { jobs: [] };
    if (p.includes('/workflows/ci.yml/runs?')) return { workflow_runs: [CI_DONE] };
    if (p.includes('/runs?')) return { workflow_runs: [] };
    throw new Error(`unexpected ${p}`);
  };
  assert.deepEqual(await readGoing({ get, repo: 'o/r', sha: HEAD, pulls: [] }), [
    'the Model check run 31 (judge down: a model could not be checked, no verdict; re-run it once the cause in its log is gone)',
  ]);
});

// intafaced#13276: every re-run attempt whose reviewer call answered scanned every open head (about 80 calls of the
// workflow token's hourly budget), 17 times in the 6 minutes after the 14:42 UTC reset on 4 Dec 2026.
const ciRun = (id, attempt, status, startedAt) => ({
  id,
  run_attempt: attempt,
  status,
  run_started_at: startedAt,
  created_at: '2026-12-04T10:00:00Z',
  event: 'pull_request_target',
  path: REVIEW_WORKFLOW,
});

// The new names are imported in their tests, so this file still loads on the code before the fix and the whole-run test
// below fails there by its own assertion (bug-test-base.mjs).
const CATCH_UP_JOB = 'Start the seal';

test('catch-up takers: only a later re-run attempt still going, newest first; never for the run that closed the issue', async () => {
  const { catchUpTakers } = await import('./judge-down.mjs');
  const runs = [
    ciRun(10, 2, 'in_progress', '2026-12-04T14:43:00Z'), // this run
    ciRun(11, 2, 'in_progress', '2026-12-04T14:44:00Z'), // later re-run, going
    ciRun(12, 3, 'in_progress', '2026-12-04T14:45:00Z'), // later still
    ciRun(13, 1, 'in_progress', '2026-12-04T14:46:00Z'), // a first attempt never scans: not a taker
    ciRun(14, 2, 'completed', '2026-12-04T14:47:00Z'), // ended: its scan is done
    ciRun(15, 2, 'queued', '2026-12-04T14:48:00Z'), // queued: may be replaced in its group, never relied on
    ciRun(9, 2, 'in_progress', '2026-12-04T14:42:00Z'), // started before this one
    { ...ciRun(16, 2, 'in_progress', '2026-12-04T14:49:00Z'), path: '.github/workflows/merge-seal.yml' },
  ];
  assert.deepEqual(
    catchUpTakers(runs, { runId: 10 }).map((r) => r.id),
    [12, 11],
  );
  // Same start: the higher id is the later one.
  assert.deepEqual(
    catchUpTakers([ciRun(10, 2, 'in_progress', '2026-12-04T14:43:00Z'), ciRun(17, 2, 'in_progress', '2026-12-04T14:43:00Z')], {
      runId: 10,
    }).map((r) => r.id),
    [17],
  );
  assert.deepEqual(catchUpTakers(runs, { runId: 10, closedHere: true }), [], 'the run that closed the issue always scans');
  assert.deepEqual(catchUpTakers(runs, { runId: 999 }), [], 'a run not in the list scans');
  assert.deepEqual(catchUpTakers(runs, { runId: 12 }), [], 'the newest scans');
  assert.deepEqual(catchUpTakers(null, { runId: 10 }), []);
});

test('catch-up ahead: a review that ran and a Start the seal job not yet started; anything else scans here', async () => {
  const { catchUpAhead, CATCH_UP_JOB: job } = await import('./judge-down.mjs');
  assert.equal(job, CATCH_UP_JOB, "ci-review.yml's seal-start job name");
  const review = (conclusion) => ({ name: 'CI review', status: conclusion ? 'completed' : 'in_progress', conclusion });
  const start = (status) => ({ name: CATCH_UP_JOB, status, conclusion: status === 'completed' ? 'success' : null });
  assert.equal(catchUpAhead([review('success'), { name: 'Proof read', status: 'in_progress' }]), true, 'not listed yet: to come');
  assert.equal(catchUpAhead([review(null)]), true, 'the review still running');
  assert.equal(catchUpAhead([review('failure'), start('queued')]), true, 'a FAIL answered too, so its catch-up runs');
  assert.equal(catchUpAhead([review('success'), start('in_progress')]), false, 'already scanning: it may read before this run');
  assert.equal(catchUpAhead([review('success'), start('completed')]), false);
  assert.equal(catchUpAhead([review('skipped')]), false, "an edit's run skips its catch-up");
  assert.equal(catchUpAhead([{ name: 'Proof read', status: 'in_progress' }]), false, 'no review job listed');
  assert.equal(catchUpAhead(null), false);
});

test('the catch-up step tells the script whether this run closed the issue', () => {
  const step = WF.slice(WF.indexOf('- name: Judge back, catch up'));
  assert.match(step, /CLOSED_HERE: \$\{\{ needs\.review\.outputs\.judge-closed \}\}/);
  assert.match(step, /run: node tooling\/ci\/judge-down\.mjs back "CI review" catchup/);
});

/** Runs `judge-down.mjs back "CI review" catchup` against a planted API; returns its output and the paths it asked. */
function runCatchUp({ runs, jobs = {}, pulls = [], env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'catchup-'));
  const asked = join(dir, 'asked.txt');
  const plant = join(dir, 'plant.mjs');
  writeFileSync(
    plant,
    `import { appendFileSync } from 'node:fs';
const data = ${JSON.stringify({ runs, jobs, pulls })};
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace('https://api.github.com', '');
  appendFileSync(${JSON.stringify(asked)}, (init.method ?? 'GET') + ' ' + path + '\\n');
  const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'x-ratelimit-remaining': '100' } });
  if (path.includes('/actions/workflows/ci-review.yml/runs')) return json({ workflow_runs: data.runs });
  const m = /\\/actions\\/runs\\/(\\d+)\\/jobs/.exec(path);
  if (m) return json({ total_count: (data.jobs[m[1]] ?? []).length, jobs: data.jobs[m[1]] ?? [] });
  if (path.includes('/pulls?')) return json(path.includes('state=open') ? data.pulls : []);
  if (path.includes('/statuses')) return json([]);
  return new Response('{}', { status: 404 });
};
`,
  );
  try {
    const r = spawnSync(
      process.execPath,
      ['--import', pathToFileURL(plant).href, 'tooling/ci/judge-down.mjs', 'back', 'CI review', 'catchup'],
      {
        encoding: 'utf8',
        env: { ...process.env, GH_TOKEN: 't', REPO: 'o/r', HEAD_SHA: HEAD, GITHUB_RUN_ID: '10', ...env },
      },
    );
    let paths = [];
    try {
      paths = readFileSync(asked, 'utf8').trim().split('\n').filter(Boolean);
    } catch {}
    return { out: `${r.stdout}${r.stderr}`, paths };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('catch-up, run whole: a re-run leaves its scan to a later one still to come, in two calls, and scans when none is', () => {
  const runs = [ciRun(10, 2, 'in_progress', '2026-12-04T14:43:00Z'), ciRun(11, 2, 'in_progress', '2026-12-04T14:44:00Z')];
  const ahead = { 11: [{ name: 'CI review', status: 'completed', conclusion: 'success', steps: [{ name: 'Verdict' }] }] };
  const left = runCatchUp({ runs, jobs: ahead });
  assert.match(left.out, /No catch-up from this run: CI review run 11 .* its catch-up reads every head when it does/);
  assert.deepEqual(left.paths, [
    'GET /repos/o/r/actions/workflows/ci-review.yml/runs?event=pull_request_target&per_page=100',
    'GET /repos/o/r/actions/runs/11/jobs?filter=latest&per_page=30&page=1',
  ]);
  // The later run is already in its Start the seal job: this run scans, as before.
  const going = { 11: [...ahead[11], { name: CATCH_UP_JOB, status: 'in_progress' }] };
  const scans = runCatchUp({ runs, jobs: going });
  assert.match(scans.out, /No open PR head, and no PR merged while the judge was down, was left without a verdict/);
  assert.ok(
    scans.paths.some((p) => p.includes('/pulls?state=open')),
    scans.paths.join('\n'),
  );
  // The run that closed the issue scans whatever runs after it.
  const closer = runCatchUp({ runs, jobs: ahead, env: { CLOSED_HERE: 'true' } });
  assert.match(closer.out, /No open PR head/);
  assert.ok(!closer.paths.some((p) => p.includes('/actions/runs/11/jobs')), 'reads no taker');
});
