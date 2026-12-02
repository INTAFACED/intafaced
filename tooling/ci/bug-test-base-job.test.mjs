// CI runs a bug fix's test on the code before the fix (#11267): the job's wiring in ci.yml, read as text. Kept apart from
// bug-test-base.test.mjs, which imports the script, so this file loads on any base and fails there by its own assertion.
// Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mainRuleSteps, otherRedJobs } from './ci-jobs-seal.mjs';

const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const job = (name) => {
  const at = ci.indexOf(`\n  ${name}:\n`);
  assert.notEqual(at, -1, `ci.yml has no job ${name}`);
  const rest = ci.slice(at + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return end === -1 ? rest : rest.slice(0, end + 1);
};

test('a pull request that closes a bug runs its tests on the code before the fix', () => {
  const bug = job('bug-test');
  assert.match(bug, /if: github\.event_name == 'pull_request'\n/);
  assert.match(bug, /fetch-depth: 2/);
  assert.match(bug, /issues: read/);
  assert.match(bug, /pull-requests: read/);
  assert.match(bug, /if: steps\.bug\.outputs\.issue != ''\n\s+env:\n\s+ISSUE: \$\{\{ steps\.bug\.outputs\.issue \}\}/);
  assert.match(bug, /run: node "\$SCRIPT" --issue "\$ISSUE" --base HEAD\^1/);
});

/** Whether ci.yml's text runs main's copy of the bug test for both of its decisions: which bug, and the test. */
export function mainDecides(text) {
  const at = text.indexOf('\n  bug-test:\n');
  if (at < 0) return false;
  const rest = text.slice(at + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  const bug = end === -1 ? rest : rest.slice(0, end + 1);
  const which = /- name: Which bug this fixes \(rules from main\)\n\s+id: bug\n[\s\S]*?\n {6}- /.exec(bug)?.[0] ?? '';
  // Anywhere in the workflow, a `--which` run that is not the one step reading main's copy is the pull request's own.
  const runs = [...text.matchAll(/node [^\n]*bug-test-base\.mjs[^\n]*--which|node "\$script" --which/g)];
  return (
    /git cat-file -e FETCH_HEAD:tooling\/ci\/bug-test-base\.mjs/.test(which) &&
    /git worktree add --detach "\$RUNNER_TEMP\/rules" FETCH_HEAD/.test(which) &&
    /script="\$RUNNER_TEMP\/rules\/tooling\/ci\/bug-test-base\.mjs"/.test(which) &&
    /echo "script=\$script" >> "\$GITHUB_OUTPUT"\n\s+node "\$script" --which/.test(which) &&
    runs.length === 1 &&
    /SCRIPT: \$\{\{ steps\.bug\.outputs\.script \}\}/.test(bug) &&
    !/node tooling\/ci\/bug-test-base\.mjs --issue/.test(bug) &&
    !/needs\.changes\.outputs\.bug/.test(text) &&
    // The seal reads the step as the one that takes main's copy, so main changing it re-runs this job (#12467).
    mainRuleSteps(text).some((s) => s.path === 'tooling/ci/bug-test-base.mjs' && s.job === 'Bug test on the base')
  );
}

test("main's copy decides which bug a pull request fixes, so a pull request can't switch its own bug test off", () => {
  assert.equal(mainDecides(ci), true);
});

test("fails (planted): the wiring before, where the Affected tests job ran the pull request's own copy for --which", () => {
  // As it stood until this change: the pull request's own copy of bug-test-base.mjs decided whether there was a bug, so
  // a pull request that made its `which()` answer nothing got no bug test, and the skipped job was never re-judged.
  const before = ci
    .replace(
      "  bug-test:\n    name: Bug test on the base\n    if: github.event_name == 'pull_request'\n",
      "  bug-test:\n    name: Bug test on the base\n    needs: [changes]\n    if: needs.changes.outputs.bug != ''\n",
    )
    .replace(
      '      - id: cls\n',
      '      - id: bug\n        name: Which bug this fixes\n        run: node tooling/ci/bug-test-base.mjs --which\n      - id: cls\n',
    );
  assert.notEqual(before, ci);
  assert.equal(mainDecides(before), false);
  // The test step running the pull request's own copy, or the which step without main's worktree.
  assert.equal(mainDecides(ci.replace('run: node "$SCRIPT" --issue', 'run: node tooling/ci/bug-test-base.mjs --issue')), false);
  assert.equal(mainDecides(ci.replace('git worktree add --detach "$RUNNER_TEMP/rules" FETCH_HEAD', 'true')), false);
  // A step the seal can't read as main's (its id before its name, as this change's first draft had it).
  assert.equal(
    mainDecides(
      ci.replace(
        '      - name: Which bug this fixes (rules from main)\n        id: bug\n',
        '      - id: bug\n        name: Which bug this fixes (rules from main)\n',
      ),
    ),
    false,
  );
});

test('a red bug test holds the merge: the seal fails on a red job it does not otherwise read', () => {
  const name = /\n {2}bug-test:\n {4}name: (.+)\n/.exec(ci)?.[1];
  assert.equal(name, 'Bug test on the base');
  const red = otherRedJobs([{ id: 1, name, status: 'completed', conclusion: 'failure' }]);
  assert.deepEqual(red, [`${name} was failure (a job that ran red stays red)`]);
  assert.deepEqual(otherRedJobs([{ id: 1, name, status: 'completed', conclusion: 'skipped' }]), []);
});
