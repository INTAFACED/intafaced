/**
 * test-diff-guard.mjs: every check on planted diffs, from a skip added to a test that failed on an earlier head and was
 * then loosened. tooling-tests.mjs runs it with every other tooling test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const log = [
  '2026-11-13T05:17:14.7515515Z \x1b[31m FAIL \x1b[39m src/edge-trust.test.ts [ src/edge-trust.test.ts ]',
  '2026-11-13T05:17:14.7523672Z  FAIL  src/engine/checks.test.ts > checks > refuses a stale bar',
  '2026-11-13T05:17:20.0000000Z  Failed:    @intafaced/svc-quant#test',
  '2026-11-13T05:17:20.0000000Z  FAIL  is the word in a sentence about nothing',
].join('\n');

// #13260: on 4 Dec 2026 a spent hourly budget on the earlier-heads read failed the guard at once, as a plain 403 (#12948,
// #13119). The whole guard runs here on a planted repository that deletes a test; only GitHub's answers and the clock's
// waits are planted.
test('check 7: a spent API budget is waited for and then judged; still spent says judge down; any other 403 fails at once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-diff-guard-'));
  try {
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, 'services/svc-quant/src'), { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    git('init', '-q');
    writeFileSync(join(repo, 'services/svc-quant/src/edge-trust.ts'), 'export const a = 1;\n');
    writeFileSync(join(repo, 'services/svc-quant/src/edge-trust.test.ts'), 'expect(a).toBe(1);\n');
    // Check 8's list, fresh and naming no catch for the deleted test, so only check 7 judges here.
    mkdirSync(join(repo, 'tooling/ci'), { recursive: true });
    writeFileSync(join(repo, 'tooling/ci/test-catches.json'), JSON.stringify({ generatedAt: new Date().toISOString(), catches: {} }));
    git('add', '.');
    git('commit', '-qm', 'base');
    git('branch', 'base');
    git('rm', '-q', 'services/svc-quant/src/edge-trust.test.ts');
    git('commit', '-qm', 'delete the test');

    // GitHub, and the waits githubFetch asks for: no time passes, each is printed.
    const preload = join(dir, 'github.mjs');
    writeFileSync(
      preload,
      `const [log, ...answers] = JSON.parse(process.env.PLANTED);
       const reset = String(Math.floor(Date.now() / 1000) + 33 * 60);
       const real = globalThis.setTimeout;
       globalThis.setTimeout = (f, ms) => (console.log('waited ' + Math.round(ms / 60000) + ' min'), real(f, 0));
       globalThis.fetch = async (url) => {
         const refusal = answers.shift();
         if (refusal)
           return new Response('{}', { status: 403, statusText: 'Forbidden', headers: refusal === 'spent' ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } : { 'x-ratelimit-remaining': '900' } });
         const path = String(url);
         if (path.endsWith('/logs')) return new Response(log);
         if (path.includes('/jobs')) return Response.json({ total_count: 1, jobs: [{ id: 20, name: 'Tests (1/16)', conclusion: 'failure' }] });
         return Response.json({ workflow_runs: [{ id: 2, head_sha: 'a'.repeat(40), head_repository: { full_name: 'o/r' } }] });
       };`,
    );
    const guard = (log, ...answers) => {
      const run = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(preload).href, fileURLToPath(new URL('./test-diff-guard.mjs', import.meta.url))],
        {
          cwd: repo,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            PLANTED: JSON.stringify([log, ...answers]),
            GUARD_BASE: 'base',
            PR_BODY: 'Test-change: still guarded by x.test.ts',
            PR_HEAD_REF: 'x',
            PR_HEAD_SHA: 'h'.repeat(40),
            GITHUB_REPOSITORY: 'o/r',
            GITHUB_ACTIONS: 'true',
            GH_TOKEN: 'test-token-not-real',
            API_BUDGET_WAIT_MIN: '61',
          },
        },
      );
      return { status: run.status, out: run.stdout + run.stderr };
    };

    // Spent once: waits for the reset, then judges, both ways.
    const passed = guard('nothing failed', 'spent');
    assert.match(passed.out, /waited 33 min/);
    assert.match(passed.out, /earlier heads read: 0 with a failed Tests job/);
    assert.equal(passed.status, 0, passed.out);
    const caught = guard(log, 'spent');
    assert.match(caught.out, /waited 33 min/);
    assert.match(caught.out, /title=Test-diff guard::deleted or loosened after it failed on an earlier head/);
    assert.equal(caught.status, 1);

    // Still spent after the wait: fails closed, as a judge down.
    const still = guard('nothing failed', 'spent', 'spent');
    assert.match(
      still.out,
      /::error [^\n]*title=judge down: GitHub API budget::[^\n]*judge down: GitHub's hourly API budget is spent until/,
    );
    assert.equal(still.status, 1);

    // Any other 403: at once, as a red of its own.
    const refused = guard('nothing failed', 'refused');
    assert.doesNotMatch(refused.out, /waited|judge down/);
    assert.match(refused.out, /title=Test-diff guard::could not read this pull request's earlier heads[^\n]*GitHub 403 Forbidden on /);
    assert.equal(refused.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Test-diff guard's step allows the wait, and its job's time limit holds it", () => {
  const yml = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = yml.slice(yml.indexOf('\n  rules:'));
  const step = job.slice(job.indexOf('- name: Test-diff guard'), job.indexOf('- name: Journey baseline guard'));
  const wait = Number(/\n {10}API_BUDGET_WAIT_MIN: (\d+)/.exec(step)?.[1]);
  assert.ok(wait >= 60, 'a reset is up to an hour away');
  assert.ok(Number(/\n {4}timeout-minutes: (\d+)/.exec(job)?.[1]) >= wait + 10);
});
