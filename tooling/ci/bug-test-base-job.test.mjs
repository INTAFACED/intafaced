// CI runs a bug fix's test on the code before the fix (#11267): the job's wiring in ci.yml, read as text. Kept apart from
// bug-test-base.test.mjs, which imports the script, so this file loads on any base and fails there by its own assertion.
// Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mainRuleSteps, otherRedJobs } from './ci-jobs-seal.mjs';

const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const merged = readFileSync(new URL('../../.github/workflows/bug-test-merged.yml', import.meta.url), 'utf8');
const infra = readFileSync(new URL('../../.github/actions/test-infra/action.yml', import.meta.url), 'utf8');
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
  const infra = at(/^uses: \.\/\.github\/actions\/test-infra\n\s+with:\n\s+save-cache: 'false'/);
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
    which < infra &&
    infra < move &&
    move < judge &&
    judge === steps.length - 1 &&
    /SCRIPT: \$\{\{ steps\.fix\.outputs\.script \}\}\n\s+run: node "\$SCRIPT" --issue "\$ISSUE" --base HEAD\^1 --install\n?$/.test(
      steps[judge],
    ) &&
    !/pnpm install/.test(text) &&
    !/\n\s+cache: pnpm\n/.test(text) &&
    !/node tooling\/ci\/bug-test-base\.mjs/.test(text) &&
    !/run:[^\n]*\$\{\{ inputs\./.test(text) &&
    !/: write\b/.test(text)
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
    merged.replace(
      '      - uses: ./.github/actions/test-infra\n',
      '      - run: pnpm install --frozen-lockfile\n      - uses: ./.github/actions/test-infra\n',
    ),
    merged.replace(' --base HEAD^1 --install', ' --base HEAD^1'),
    // The test databases' action saving its caches after the fix's code ran (GPT's second read, the shared cache).
    merged.replace("          save-cache: 'false'", "          save-cache: 'true'"),
    // Main's test databases set up from the fix's checkout: the action moved after the checkout does.
    merged
      .replace('      - uses: ./.github/actions/test-infra\n', '')
      .replace('      - name: The test for issue', '      - uses: ./.github/actions/test-infra\n      - name: The test for issue'),
    merged.replace('          node-version-file: .node-version\n', '          node-version-file: .node-version\n          cache: pnpm\n'),
    `${merged}      - run: echo done\n`,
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
 * Whether test-infra's text saves no cache in a job that asks it not to: no combined `actions/cache` step (which saves at
 * the job's end, after any code the job ran), and every save step behind `inputs.save-cache`.
 */
export function infraSavesOnlyWhenAsked(text) {
  const steps = text.split(/\n {4}- /).slice(1);
  const saves = steps.filter((st) => /uses: actions\/cache\/save@/.test(st));
  return (
    /\n {2}save-cache:\n[\s\S]*?default: 'true'\n/.test(text) &&
    !/uses: actions\/cache@/.test(text) &&
    saves.length > 0 &&
    saves.every((st) => /\n\s+if: inputs\.save-cache == 'true' && /.test(st))
  );
}

test("test-infra saves its caches only when asked, and never at the job's end", () => {
  assert.equal(infraSavesOnlyWhenAsked(infra), true);
});

test('fails (planted): the archives cached by the combined action, or saved whatever the job asked', () => {
  const combined = infra.replace(
    'uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n      with:\n        path: ${{ runner.temp }}/java-archives',
    'uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n      with:\n        path: ${{ runner.temp }}/java-archives',
  );
  const always = infra.replace("if: inputs.save-cache == 'true' && steps.java-archives", 'if: steps.java-archives');
  for (const text of [combined, always]) {
    assert.notEqual(text, infra);
    assert.equal(infraSavesOnlyWhenAsked(text), false);
  }
});
