// CI runs a bug fix's test on the code before the fix (#11267): the job's wiring in ci.yml, read as text. Kept apart from
// bug-test-base.test.mjs, which imports the script, so this file loads on any base and fails there by its own assertion.
// Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as bugScript from './bug-test-base.mjs';
import { mainRuleSteps, otherRedJobs } from './ci-jobs-seal.mjs';

const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
// Read without throwing, so this file loads on the code before it, where the replay does not exist yet, and fails there
// by its own assertion (#4322: CI's Bug test on the base runs it there).
const readOr = (path) => {
  try {
    return readFileSync(new URL(path, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const merged = readOr('../../.github/workflows/bug-test-merged.yml');
const foundYml = readOr('../../.github/workflows/bug-test-found.yml');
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

/**
 * The bug-test job's judging steps, in order: the output each names its bug by (`issue`, `issue_2`, …), whether it runs
 * main's copy on the base for exactly that bug, and whether it still runs after an earlier one went red.
 */
export function judgingSteps(text) {
  const at = text.indexOf('\n  bug-test:\n');
  const rest = text.slice(at + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  const job = end === -1 ? rest : rest.slice(0, end + 1);
  return job
    .split(/\n {6}- /)
    .slice(1)
    .filter((s) => s.startsWith('name: The test for issue '))
    .map((s) => {
      const out = /^name: The test for issue \$\{\{ steps\.bug\.outputs\.(issue(?:_\d+)?) \}\} on the code before the fix\n/.exec(s)?.[1];
      const esc = String(out).replace(/\./g, '\\.');
      return {
        out,
        judges:
          new RegExp(`\\n\\s+ISSUE: \\$\\{\\{ steps\\.bug\\.outputs\\.${esc} \\}\\}\\n`).test(s) &&
          new RegExp(`\\n\\s+if: [^\\n]*steps\\.bug\\.outputs\\.${esc} != ''`).test(s) &&
          /\n\s+SCRIPT: \$\{\{ steps\.bug\.outputs\.script \}\}\n\s+run: node "\$SCRIPT" --issue "\$ISSUE" --base HEAD\^1(?:\n|$)/.test(s),
        afterRed: /\n\s+if: \$\{\{ !cancelled\(\) && steps\.judge\.outcome != 'skipped' && /.test(s),
      };
    });
}

// #14294: the job judged only the first bug a pull request closes.
test('one judging step per bug slot, each named after its bug and judging it, the later ones run after a red one', () => {
  assert.equal(typeof bugScript.BUG_SLOTS, 'number', 'bug-test-base.mjs has no BUG_SLOTS');
  const steps = judgingSteps(ci);
  assert.deepEqual(
    steps.map((s) => s.out),
    Array.from({ length: bugScript.BUG_SLOTS }, (_, i) => (i === 0 ? 'issue' : `issue_${i + 1}`)),
  );
  assert.ok(steps.every((s) => s.judges));
  assert.ok(steps.slice(1).every((s) => s.afterRed));
  assert.match(
    job('bug-test'),
    /- name: The test for issue \$\{\{ steps\.bug\.outputs\.issue \}\} on the code before the fix\n\s+id: judge\n/,
  );
});

test('fails (planted): a slot dropped, one judging the wrong bug, or one skipped after a red', () => {
  const slot = (k) => ci.indexOf(`      - name: The test for issue \${{ steps.bug.outputs.issue_${k} }}`);
  const dropped = ci.slice(0, slot(5)) + ci.slice(ci.indexOf('\n\n', slot(5)) + 1);
  const planted = [
    dropped,
    ci.replace('ISSUE: ${{ steps.bug.outputs.issue_3 }}', 'ISSUE: ${{ steps.bug.outputs.issue }}'),
    ci.replace(
      "if: ${{ !cancelled() && steps.judge.outcome != 'skipped' && steps.bug.outputs.issue_2 != '' }}",
      "if: steps.bug.outputs.issue_2 != ''",
    ),
  ];
  for (const text of planted) {
    assert.notEqual(text, ci);
    const steps = judgingSteps(text);
    assert.equal(steps.length === bugScript.BUG_SLOTS && steps.every((s) => s.judges) && steps.slice(1).every((s) => s.afterRed), false);
  }
});

/**
 * Whether the merged-fix replay (bug-test-merged.yml) runs main's rules alone: started by hand, on the default branch
 * only, its tie and its judging from main's copy, nothing of the fix run as a step of its own (the test databases come
 * before the checkout moves, the install inside the judge), the judge the last step, and no write.
 */
export function replayFromMain(text) {
  const on = /\non:\n([\s\S]*?)\n\S/.exec(text)?.[1] ?? '';
  const steps = text
    .slice(text.indexOf('\n    steps:\n'))
    .split(/\n {6}- /)
    .slice(1);
  const at = (re) => steps.findIndex((s) => re.test(s));
  const which = at(/node "\$script" --merged "\$PR" --issue "\$ISSUE"/);
  const move = at(/git checkout -q --detach "\$SHA"/);
  const judge = at(/^name: The test for issue \$\{\{ inputs\.issue \}\} on the code before the fix\n/);
  return (
    /^ {2}workflow_dispatch:$/m.test(on) &&
    !/^ {2}(?:pull_request|pull_request_target|push|schedule|workflow_run)\b/m.test(on) &&
    text.includes("\nrun-name: 'Bug test on the base: #${{ inputs.issue }} by #${{ inputs.pr }}'\n") &&
    /\n {4}name: Bug test on the base\n {4}if: github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)\n/.test(
      text,
    ) &&
    /git worktree add --detach "\$RUNNER_TEMP\/rules" HEAD\n\s+script="\$RUNNER_TEMP\/rules\/tooling\/ci\/bug-test-base\.mjs"/.test(text) &&
    which >= 0 &&
    which < move &&
    move < judge &&
    judge === steps.length - 1 &&
    /SCRIPT: \$\{\{ steps\.fix\.outputs\.script \}\}\n\s+run: node "\$SCRIPT" --issue "\$ISSUE" --base HEAD\^1 --install\n?$/.test(
      steps[judge],
    ) &&
    !/pnpm install/.test(text) &&
    // No database, bus or chain: they would hold today's schemas under the code before the fix.
    !/test-infra/.test(text) &&
    !/\n {4}services:\n/.test(text) &&
    !/\n\s+cache: pnpm\n/.test(text) &&
    !/node tooling\/ci\/bug-test-base\.mjs/.test(text) &&
    !/run:[^\n]*\$\{\{ inputs\./.test(text) &&
    !/: write\b/.test(text) &&
    // The merged code reads .git/config: the checkout keeps no token there (CI review note on #13088).
    /uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n\s+with:\n(?:\s+#[^\n]*\n)*\s+persist-credentials: false\n/.test(text) &&
    (text.match(/uses: actions\/checkout@/g) ?? []).length === 1
  );
}

test("a merged fix's replay runs main's rules on its merge commit, started by hand on main alone, its code fenced in the judge", () => {
  assert.equal(replayFromMain(merged), true);
});

test("fails (planted): a replay that runs the branch's copy, runs on a pull request, may write, or runs the fix outside the judge", () => {
  const planted = [
    merged.replace('run: node "$SCRIPT" --issue', 'run: node tooling/ci/bug-test-base.mjs --issue'),
    merged.replace('git worktree add --detach "$RUNNER_TEMP/rules" HEAD', 'true'),
    merged.replace("    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)\n", ''),
    merged.replace('on:\n  workflow_dispatch:\n', 'on:\n  pull_request:\n  workflow_dispatch:\n'),
    merged.replace('      contents: read\n', '      contents: write\n'),
    merged.replace(/\nrun-name: .*\n/, '\nrun-name: replay\n'),
    merged.replace('node "$script" --merged "$PR" --issue "$ISSUE"', 'echo "sha=$PR" >> "$GITHUB_OUTPUT"'),
    // The fix's install as a step of its own, before the judge (as this workflow's first draft had it).
    merged.replace('      - name: Restore turbo', '      - run: pnpm install --frozen-lockfile\n      - name: Restore turbo'),
    merged.replace(' --base HEAD^1 --install', ' --base HEAD^1'),
    // GPT's third read on project-state#4324: test databases set up from today's schemas, under the code before the fix.
    merged.replace('      - name: Restore turbo', '      - uses: ./.github/actions/test-infra\n      - name: Restore turbo'),
    merged.replace('    steps:\n', '    services:\n      postgres:\n        image: postgres:16-alpine\n    steps:\n'),
    merged.replace('          node-version-file: .node-version\n', '          node-version-file: .node-version\n          cache: pnpm\n'),
    `${merged}      - run: echo done\n`,
    // A checkout that leaves the job's token in .git/config, where the merged code under test can read it.
    merged.replace('          persist-credentials: false\n', ''),
    merged.replace('persist-credentials: false', 'persist-credentials: true'),
  ];
  for (const text of planted) {
    assert.notEqual(text, merged);
    assert.equal(replayFromMain(text), false);
  }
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

/**
 * Whether the found-code replay (bug-test-found.yml, project-state#4434) runs main's rules alone: started by hand, on the
 * default branch only, its tie and its judging from main's copy, both commits' installs and tests only inside the judge,
 * the judge the last step, and no write. Its run and job names are what project-state's board reads.
 */
export function foundFromMain(text) {
  const on = /\non:\n([\s\S]*?)\n\S/.exec(text)?.[1] ?? '';
  const steps = text
    .slice(text.indexOf('\n    steps:\n'))
    .split(/\n {6}- /)
    .slice(1);
  const at = (re) => steps.findIndex((s) => re.test(s));
  const which = at(/node "\$script" --found-fix "\$PR" --issue "\$ISSUE" --found "\$FOUND"/);
  const fetch = at(/git fetch --no-tags --depth=1 origin "\$SHA"/);
  const judge = at(/^name: The test for issue \$\{\{ inputs\.issue \}\} on the code it was found on\n/);
  return (
    /^ {2}workflow_dispatch:$/m.test(on) &&
    !/^ {2}(?:pull_request|pull_request_target|push|schedule|workflow_run)\b/m.test(on) &&
    text.includes("\nrun-name: 'Bug test on the found code: #${{ inputs.issue }} by #${{ inputs.pr }}'\n") &&
    /\n {4}name: Bug test on the found code\n {4}if: github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)\n/.test(
      text,
    ) &&
    /git worktree add --detach "\$RUNNER_TEMP\/rules" HEAD\n\s+script="\$RUNNER_TEMP\/rules\/tooling\/ci\/bug-test-base\.mjs"/.test(text) &&
    which >= 0 &&
    which < fetch &&
    fetch < judge &&
    judge === steps.length - 1 &&
    /SCRIPT: \$\{\{ steps\.fix\.outputs\.script \}\}[\s\S]*run: node "\$SCRIPT" --issue "\$ISSUE" --found-code "\$SHA" --files "\$FILES"\n?$/.test(
      steps[judge],
    ) &&
    !/pnpm install/.test(text) &&
    !/test-infra/.test(text) &&
    !/\n {4}services:\n/.test(text) &&
    !/\n\s+cache: pnpm\n/.test(text) &&
    !/node tooling\/ci\/bug-test-base\.mjs/.test(text) &&
    !/run:[^\n]*\$\{\{ inputs\./.test(text) &&
    !/: write\b/.test(text) &&
    /uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n\s+with:\n(?:\s+#[^\n]*\n)*\s+persist-credentials: false\n/.test(text) &&
    (text.match(/uses: actions\/checkout@/g) ?? []).length === 1
  );
}

test("a later check's replay runs main's rules on the found commit and on main, started by hand on main alone, fenced in the judge", () => {
  assert.equal(foundFromMain(foundYml), true);
});

test("fails (planted): a found-code replay that runs the branch's copy, skips the tie, may write, or runs code outside the judge", () => {
  const planted = [
    foundYml.replace('run: node "$SCRIPT" --issue', 'run: node tooling/ci/bug-test-base.mjs --issue'),
    foundYml.replace('git worktree add --detach "$RUNNER_TEMP/rules" HEAD', 'true'),
    foundYml.replace("    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)\n", ''),
    foundYml.replace('on:\n  workflow_dispatch:\n', 'on:\n  pull_request:\n  workflow_dispatch:\n'),
    foundYml.replace('      contents: read\n', '      contents: write\n'),
    foundYml.replace(/\nrun-name: .*\n/, '\nrun-name: replay\n'),
    // The found commit taken from the input, not from main's tie.
    foundYml.replace('node "$script" --found-fix "$PR" --issue "$ISSUE" --found "$FOUND"', 'echo "sha=$FOUND" >> "$GITHUB_OUTPUT"'),
    foundYml.replace('      - name: The code the bug', '      - run: pnpm install --frozen-lockfile\n      - name: The code the bug'),
    foundYml.replace('    steps:\n', '    services:\n      postgres:\n        image: postgres:16-alpine\n    steps:\n'),
    `${foundYml}      - run: echo done\n`,
    foundYml.replace('          persist-credentials: false\n', ''),
  ];
  for (const text of planted) {
    assert.notEqual(text, foundYml);
    assert.equal(foundFromMain(text), false);
  }
});
