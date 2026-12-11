// The CI review's non-blocking notes stay in the review run's job summary and log, and are never a pull request
// comment: T3's watch counts an edited comment as new, so the one notes comment per pull request (#14106) still woke
// the builder for notes it must not answer (project-state#4480; AGENTS.md, How work flows 5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./ci-review.mjs', import.meta.url));
const HEAD = 'a'.repeat(40);
// #8823's real note (shortened): a PASS that carried it.
const NOTE = "note: services/svc-ws/src/server.ts:212: the per-IP cap reads the socket's address, which behind the proxy is the proxy's";

/** Run ci-review.mjs with a gh on PATH that records every call and answers as an open pull request on HEAD. */
function run(args, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-notes-'));
  const calls = join(dir, 'gh-calls');
  writeFileSync(calls, '');
  // The pull request already carries an older head's notes comment, as #14116 did, so an edit would be the write.
  const listed = join(dir, 'comments');
  const old = { id: 5, body: `<!-- ci-review-notes -->\n**CI review notes on ${'b'.repeat(40)}**` };
  writeFileSync(listed, `${JSON.stringify(old)}\n`);
  const answer = `case "$*" in *pulls/*) echo ${HEAD};; *-X*) ;; *comments*) cat '${listed}';; esac`;
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho "$*" >> '${calls}'\n${answer}\ncat > /dev/null\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  const summary = join(dir, 'summary');
  const output = join(dir, 'output');
  writeFileSync(summary, '');
  writeFileSync(output, '');
  const env = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    GITHUB_EVENT_PATH: join(dir, 'none.json'),
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_OUTPUT: output,
    REPO: 'o/r',
    PR_NUMBER: '7',
    HEAD_SHA: HEAD,
    RUN_URL: 'https://example.test/run/1',
    NOTES: JSON.stringify([NOTE]),
    ...extraEnv,
  };
  let code = 0;
  let log = '';
  try {
    log = execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    code = e.status;
    log = String(e.stdout ?? '');
  }
  const read = (f) => readFileSync(f, 'utf8');
  return { code, log, summary: read(summary), output: read(output), gh: read(calls) };
}

/** Any write to a pull request's comments: a new one (POST) or an edit (PATCH), both of which wake T3's watch. */
const writesComment = (gh) => /-X (POST|PATCH) [^\n]*issues\/(\d+\/)?comments/.test(gh) || /issues\/comments\/\d+/.test(gh);

function judge(v) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-verdict-'));
  writeFileSync(join(dir, 'verdict.json'), JSON.stringify(v));
  return run(['judge', dir]);
}

test('a notes run writes the notes to the job summary and the log, and no pull request comment', () => {
  const pass = judge({ head: HEAD, verdict: 'PASS', findings: [NOTE], cleared: ['x.ts: checked'] });
  assert.equal(pass.code, 0, 'a PASS with notes stays a PASS');
  assert.ok(pass.summary.includes(`- ${NOTE}`), 'the notes are in the job summary');
  assert.ok(pass.log.includes(NOTE), 'and in the run log');
  assert.ok(!writesComment(pass.gh), `no comment written or edited: ${pass.gh}`);
  assert.doesNotMatch(pass.output, /^notes=/m, 'no notes handed on to a posting job');
});

test('the notes command that posted or edited the comment is gone: run as its job ran it, it writes nothing', () => {
  const notes = run(['notes']);
  assert.ok(!writesComment(notes.gh), `the notes job wrote a comment: ${notes.gh}`);
  assert.notEqual(notes.code, 0, 'no notes command');
});

test("a FAIL's blocking findings and notes stay in the summary and it still fails", () => {
  const fail = judge({ head: HEAD, verdict: 'FAIL', findings: ['x.ts:2: item 3: y', NOTE] });
  assert.equal(fail.code, 1);
  assert.ok(fail.summary.includes('- x.ts:2: item 3: y') && fail.summary.includes(`- ${NOTE}`));
  assert.ok(!writesComment(fail.gh));
});

test('no CI review job writes on the pull request or runs a notes command', () => {
  const wf = readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(wf, /pull-requests: write/, 'no job may comment on the pull request');
  assert.doesNotMatch(wf, /ci-review\.mjs notes/);
  assert.doesNotMatch(wf, /outputs\.notes/);
});
