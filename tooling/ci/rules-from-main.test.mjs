/**
 * A workflow step that runs main's copy of a script runs it from a worktree of main (`git worktree add --detach <dir>
 * origin/main`), never from single files copied out with `git show origin/main:<file> > ...`.
 *
 * Why (INTAFACED/project-state#2284): the Test-diff guard copied test-diff-guard.mjs and a hand-kept list of its imports
 * out of main. A run whose workflow file predates the merge that added an import (#8166 added exact-revert.mjs) still
 * copied the old list from the newer main, and the guard died with ERR_MODULE_NOT_FOUND: the most frequent first cause
 * of a lost push in the Doctrine gates job on 12 and 13 Nov 2026 (#8147, #8143 and more). A worktree takes the script
 * and every import from the same commit, so there is no list to keep. Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = '.github/workflows';
// `git show <ref>:<path to code>` written to a file: a script taken from another commit without its imports.
const COPY = /git\s+show\s+["']?[^\s"':]*:[^\s"']+\.(?:[cm]?js|ts)["']?\s*>/;
// A `git show` that names its file through a shell variable (`origin/main:tooling/ci/$f`) copies code the same way.
const COPY_VAR = /git\s+show\s+["']?[^\s"':]*:[^\s"']*\$[^\s"']*["']?\s*>/;

/** The lines of a workflow's text that copy a script out of another commit. */
export function copiesOutOfMain(text) {
  return text
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line.trim() }))
    .filter((l) => !l.text.startsWith('#') && (COPY.test(l.text) || COPY_VAR.test(l.text)));
}

test("no workflow copies a script out of main one file at a time; main's rules run from a worktree of main", () => {
  const found = [];
  for (const name of readdirSync(DIR).filter((n) => /\.ya?ml$/.test(n))) {
    for (const l of copiesOutOfMain(readFileSync(join(DIR, name), 'utf8'))) found.push(`${DIR}/${name}:${l.line}: ${l.text}`);
  }
  assert.deepEqual(
    found,
    [],
    `run main's copy from \`git worktree add --detach "$RUNNER_TEMP/<dir>" origin/main\` instead:\n${found.join('\n')}`,
  );
});

test("the Test-diff guard and Look drift run main's copy from the Rules from main job's checkout of main", () => {
  // The checkout is main whole, so the script and every import it has come from the same commit (#2284).
  const job = workflowJobs(readFileSync(join(DIR, 'ci.yml'), 'utf8')).find((j) => j.id === 'rules')?.text ?? '';
  assert.match(job, /\n {10}ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n/, 'the rules job checks out main');
  for (const step of ['Test-diff guard (rules from main)', 'Look drift (rules from main)']) {
    const at = job.indexOf(`name: ${step}`);
    assert.ok(at > 0, `ci.yml's rules job has no step "${step}"`);
    const body = job.slice(at, job.indexOf('\n      - ', at + 1) >>> 0);
    assert.match(body, /node "\$GITHUB_WORKSPACE\/\$\w+"/, `${step} runs main's copy from the checkout of main`);
  }
});

test('fails (planted): the step that lost pushes on 12 and 13 Nov 2026, and its look-drift twin', () => {
  const lost = [
    'for f in test-diff-guard.mjs judged-paths.mjs; do',
    '  if git cat-file -e "origin/main:tooling/ci/$f" 2>/dev/null; then',
    '    git show "origin/main:tooling/ci/$f" > "$RUNNER_TEMP/$f"',
    '  fi',
    'done',
  ].join('\n');
  assert.equal(copiesOutOfMain(lost).length, 1);
  assert.equal(copiesOutOfMain('git show origin/main:tooling/ci/look-drift.mjs > "$RUNNER_TEMP/look-drift.mjs"').length, 1);
  assert.equal(copiesOutOfMain("git show 'origin/main:tooling/ci/x.ts' >out.ts").length, 1);
});

test('passes: a worktree of main, a comment, and a data file read from main', () => {
  assert.deepEqual(copiesOutOfMain('git worktree add --detach "$RUNNER_TEMP/diff-rules" origin/main'), []);
  assert.deepEqual(copiesOutOfMain('# git show origin/main:tooling/ci/x.mjs > y.mjs was the old way'), []);
  assert.deepEqual(copiesOutOfMain('git show origin/main:docs/roadmap/journeys.json > "$RUNNER_TEMP/journeys.json"'), []);
});

/**
 * The guards that judge a pull request by main's rules run in a job that never runs the pull request's code
 * (project-state#4413, ask #1704). In the Doctrine gates job they ran after `pnpm install` and `pnpm gates` had run the
 * pull request's code on the same runner, which could put its own `node`, `git` or `gh` first on the PATH, set the
 * guards' environment or rewrite main's worktree before a guard read it (#7442's review). A job holding a step named
 * `(rules from main)` or `(builder from main)` checks out the default branch with no token kept, installs with no
 * install scripts, runs no local action and no other pnpm command, and runs node only on main's checkout
 * ($GITHUB_WORKSPACE) or the base commit's worktree ($RUNNER_TEMP/reach-base): the pull request is only data there.
 */
// The one job that runs main's script beside the pull request's code on purpose: its verdict is the pull request's own
// tests failing on the base, so it runs them; main's copy only picks which bug the pull request fixes.
export const RUNS_PR_CODE_BY_DESIGN = { 'bug-test': "it runs the pull request's own tests on the base" };

/** ci.yml's jobs: { id, text }. */
export function workflowJobs(text) {
  const at = text.indexOf('\njobs:\n');
  const body = text.slice(at + 7);
  const heads = [...body.matchAll(/^ {2}([\w-]+):\n/gm)];
  return heads.map((h, i) => ({ id: h[1], text: body.slice(h.index, heads[i + 1]?.index ?? body.length) }));
}

/** The lines of a job that run or install the pull request's code, or check it out as the job's own folder. */
export function runsPrCode(job) {
  const found = [];
  const lines = job
    .split('\n')
    .map((l) => l.replace(/\s+#.*$/, ''))
    .filter((l) => !/^\s*#/.test(l));
  const checkouts = job.split(/\n {6}- /).filter((s) => /uses: actions\/checkout@/.test(s));
  for (const c of checkouts) {
    if (!/\n\s+ref: \$\{\{ github\.event\.repository\.default_branch \}\}/.test(c)) found.push('a checkout of the pull request');
    if (!/\n\s+persist-credentials: false/.test(c)) found.push('a checkout that keeps its token in git config');
  }
  for (const l of lines) {
    const t = l
      .trim()
      .replace(/^- /, '')
      .replace(/^run: /, '');
    if (t.startsWith('name: ')) continue;
    if (/uses: \.\//.test(t)) found.push(t);
    for (const m of t.matchAll(/\bpnpm\s+(\S+)([^;&|]*)/g)) if (m[1] !== 'install' || !/--ignore-scripts/.test(m[2])) found.push(t);
    if (/\b(npx|pnpx|bun|deno|tsx|bash|sh)\s+(?!-c\b)\S/.test(t) || /(^|[\s;&|])\.\/\S/.test(t)) found.push(t);
    for (const m of t.matchAll(/(^|[\s;&|(])node\s+(?!-e\b)("?)(\S+)/g))
      if (!/^\$(GITHUB_WORKSPACE|RUNNER_TEMP\/reach-base)\//.test(m[3].replace(/^\$\{(\w+)\}/, '$$$1'))) found.push(t);
  }
  return [...new Set(found)];
}

test("main's guards run in a job that never runs the pull request's code (project-state#4413)", () => {
  const ci = readFileSync(join(DIR, 'ci.yml'), 'utf8');
  const guarded = workflowJobs(ci).filter((j) => /^ +- name: [^\n]*\((rules|builder) from main\)$/m.test(j.text));
  assert.ok(
    guarded.some((j) => /- name: Test-diff guard \(rules from main\)/.test(j.text)),
    'ci.yml runs the Test-diff guard',
  );
  const bad = guarded.filter((j) => !RUNS_PR_CODE_BY_DESIGN[j.id]).flatMap((j) => runsPrCode(j.text).map((l) => `${j.id}: ${l}`));
  assert.deepEqual(bad, [], `move the guards into ci.yml's rules job, which runs only main's code:\n${bad.join('\n')}`);
});

test('fails (planted): the Doctrine gates job that ran the guards after the pull request had run its install and gates', () => {
  const before = [
    '  gates:',
    '    name: Doctrine gates',
    '    steps:',
    '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          fetch-depth: 0',
    '      - run: pnpm install --frozen-lockfile',
    '      - name: Doctrine gates (the same list `pnpm verify` runs)',
    '        run: pnpm gates',
    '      - name: Test-diff guard (rules from main)',
    '        run: |',
    '          git worktree add --detach "$RUNNER_TEMP/diff-rules" origin/main',
    '          node "$RUNNER_TEMP/diff-rules/tooling/ci/test-diff-guard.mjs"',
    '',
  ].join('\n');
  const found = runsPrCode(before);
  assert.ok(found.includes('a checkout of the pull request'), found.join('\n'));
  assert.ok(found.includes('pnpm install --frozen-lockfile'), found.join('\n'));
  assert.ok(found.includes('pnpm gates'), found.join('\n'));
  assert.ok(
    found.some((l) => l.includes('diff-rules/tooling/ci/test-diff-guard.mjs')),
    'a script in a worktree PR code could rewrite',
  );
  // Each other way in: a local action, a script of the pull request's tree, a pnpm script, an install with its scripts.
  for (const l of [
    '- uses: ./.github/actions/test-infra',
    'node tooling/ci/look-drift.mjs',
    'pnpm exec x',
    'npx prettier x',
    './run.sh',
    'bash run.sh',
  ])
    assert.equal(runsPrCode(`      ${l}\n`).length, 1, l);
});

test("passes: the rules job's own shape", () => {
  const ok = [
    '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          ref: ${{ github.event.repository.default_branch }}',
    '          persist-credentials: false',
    '      - run: pnpm install --frozen-lockfile --ignore-scripts',
    '      - run: |',
    '          cd "$RUNNER_TEMP/pr"',
    '          node "$GITHUB_WORKSPACE/$guard" --base-ref HEAD^1',
    '          node "$RUNNER_TEMP/reach-base/tooling/ci/journey-reach-map.mjs" verify',
    '',
  ].join('\n');
  assert.deepEqual(runsPrCode(ok), []);
});
