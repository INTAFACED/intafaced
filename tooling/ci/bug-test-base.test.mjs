// A bug fix's test, shown failing on the code before the fix (bug-test-base.mjs, #11267): what counts as the test's own
// check, what is told apart from it, and the whole run on a throwaway repository with a real fix and planted faults.
// Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  bugCandidates,
  bugOf,
  buildFilter,
  childOn,
  fixOn,
  flipped,
  namedFix,
  generatedProof,
  importProblems,
  isSupportPath,
  isTestPath,
  judgeNode,
  judgeVitest,
  kindOf,
  linkedCandidates,
  linkQuery,
  mainTestRefusal,
  mergedFix,
  namedPreFix,
  preFixOn,
  relativeImports,
  supportFiles,
  verdict,
  vitestConfigs,
} from './bug-test-base.mjs';

const SCRIPT = fileURLToPath(new URL('./bug-test-base.mjs', import.meta.url));

test('the bug a pull request fixes: its closing words, then its claim branch, once each', () => {
  assert.deepEqual(bugCandidates({ body: 'Fixes #11106.\n\nAlso closes #12, resolves: #12', headRef: 'fix/11106' }), [11106, 12]);
  assert.deepEqual(bugCandidates({ body: 'Fixed INTAFACED/intafaced#7', headRef: 't3/x' }), [7]);
  assert.deepEqual(bugCandidates({ body: 'see #5, part of #6', headRef: 'fix/ps-4100' }), []);
  assert.deepEqual(bugCandidates({ body: null, headRef: 'fix/11267' }), [11267]);
});

test('a claim branch with words after its number names the bug: fix/<n>-<words> and fix/<n>/<words>', () => {
  // #12437 (fix/12398-edge), #12403 (fix/12339-notes) and #12443 (fix/12374-oco-expiry) had no closing line, and the job
  // skipped them.
  assert.deepEqual(bugCandidates({ body: '', headRef: 'fix/12398-edge' }), [12398]);
  assert.deepEqual(bugCandidates({ body: 'See #1.', headRef: 'fix/12374-oco-expiry' }), [12374]);
  assert.deepEqual(bugCandidates({ body: null, headRef: 'fix/12339/notes' }), [12339]);
  assert.deepEqual(bugCandidates({ body: 'Fixes #12398', headRef: 'fix/12398-edge' }), [12398]);
  // Not a claim branch: a weed's, a number run into words, or the number elsewhere in the name.
  for (const headRef of ['fix/ps-4100', 'fix/ps-4100-x', 'fix/12398edge', 'fix/x-12398', 'refix/12398-a', 'fix/12398_a'])
    assert.deepEqual(bugCandidates({ body: '', headRef }), [], headRef);
});

test('which candidate is a bug; one that cannot be read, refused or unreachable, is checked as a bug', async () => {
  const answer = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
  const issues = {
    1: answer({ labels: [{ name: 'hunt' }] }),
    2: answer({ labels: [{ name: 'bug' }], pull_request: {} }),
    3: answer({ labels: ['bug'] }),
  };
  assert.equal(await bugOf([1, 2, 3], async (n) => issues[n]), '3');
  assert.equal(await bugOf([1, 2], async (n) => issues[n]), '');
  const warned = [];
  assert.equal(
    await bugOf(
      [1, 4],
      async (n) => (n === 4 ? answer({}, false, 502) : issues[n]),
      (l) => warned.push(l),
    ),
    '4',
  );
  assert.equal(
    await bugOf(
      [5],
      async () => {
        throw new Error('fetch failed');
      },
      (l) => warned.push(l),
    ),
    '5',
  );
  assert.deepEqual(warned, [
    'could not read #4 (GitHub answered 502); the bug test runs for it',
    'could not read #5 (fetch failed); the bug test runs for it',
  ]);
});

test("GitHub's closing links: the pull request's own, then those of a pull request it names (#12479's shape)", async () => {
  // #12479 on fix/12469-funding-shortfalls-and-holds, no closing line: #12469 is the pull request it followed, which
  // closed bug #12405. Its bug test was skipped.
  const named = bugCandidates({ body: 'Follow-up to #12469 (`3c3da29814`).', headRef: 'fix/12469-funding-shortfalls-and-holds' });
  assert.deepEqual(named, [12469]);
  const data = {
    repository: {
      self: { closingIssuesReferences: { nodes: [] } },
      n12469: { closingIssuesReferences: { nodes: [{ number: 12405 }] } },
    },
  };
  const linked = linkedCandidates(data, named);
  assert.deepEqual(linked, [12405]);
  const issues = { 12469: { labels: [{ name: 'bug' }], pull_request: {} }, 12405: { labels: [{ name: 'bug' }] } };
  const read = async (n) => ({ ok: true, status: 200, json: async () => issues[n] });
  assert.equal(await bugOf([...named, ...linked], read), '12405');
  // A Development link alone, which neither body nor branch shows; an issue (not a pull request) named has no links;
  // a number GitHub answered nothing for is passed over; each issue once.
  assert.deepEqual(
    linkedCandidates(
      {
        repository: {
          self: { closingIssuesReferences: { nodes: [{ number: 7 }, { number: 8 }] } },
          n7: {},
          n9: null,
          n10: { closingIssuesReferences: { nodes: [{ number: 8 }, { number: 11 }] } },
        },
      },
      [7, 9, 10],
    ),
    [7, 8, 11],
  );
  assert.deepEqual(linkedCandidates(undefined, [1]), []);
});

test("the query asks for the pull request's closing issues and each named pull request's", () => {
  const q = linkQuery('INTAFACED/intafaced', 12479, [12469]);
  assert.match(q, /repository\(owner: "INTAFACED", name: "intafaced"\)/);
  assert.match(q, /self: pullRequest\(number: 12479\) \{ closingIssuesReferences\(first: 20\) \{ nodes \{ number \} \} \}/);
  assert.match(q, /n12469: issueOrPullRequest\(number: 12469\) \{ \.\.\. on PullRequest \{ closingIssuesReferences/);
  // Run by hand, with no pull request in the event: only the named ones.
  assert.doesNotMatch(linkQuery('o/r', undefined, [3]), /self:/);
});

test('test paths stay at the head; everything else goes back to the base', () => {
  for (const p of [
    'packages/a/src/x.test.ts',
    'apps/customer/src/y.render.test.tsx',
    'tooling/ci/z.test.mjs',
    'apps/customer/tests/real-app/J-bank-01.pw.mjs',
    'crates/svc-tax/tests/it.rs',
    'services/svc-protocol/test/forge/X.t.sol',
    'services/svc-fix/src/test/java/io/intafaced/fix/FixAcceptorSessionTest.java',
    'packages/a/src/__snapshots__/x.test.ts.snap',
    'tooling/ci/fixtures/case.json',
  ])
    assert.equal(isTestPath(p), true, p);
  for (const p of [
    'packages/a/src/x.ts',
    'packages/venue-hyperliquid/recordings/order.json',
    'packages/ledger-client/src/testing/conformance.ts',
    '.github/workflows/ci.yml',
  ])
    assert.equal(isTestPath(p), false, p);
});

test('how each test runs here, and the kinds named as a gap', () => {
  assert.equal(kindOf('tooling/ci/a.test.mjs', "import { test } from 'node:test';", {}), 'node');
  assert.equal(kindOf('packages/a/src/a.test.ts', "import { it } from 'vitest';", { scripts: { test: 'vitest run' } }), 'vitest');
  assert.equal(
    kindOf('apps/customer/src/a.test.tsx', '', { scripts: { test: 'node ../../tooling/vitest/run-all.mjs vite.config.ts' } }),
    'vitest',
  );
  assert.match(kindOf('apps/customer/tests/real-app/J-x.pw.mjs', '', {}).gap, /real-app journey test/);
  assert.match(kindOf('crates/a/tests/it.rs', '', {}).gap, /Rust/);
  assert.match(kindOf('services/svc-protocol/test/forge/X.t.sol', '', {}).gap, /forge test.*CI's forge job runs it on the head/);
  assert.equal(kindOf('services/svc-protocol/contracts/X.sol', '', {}), null);
  // #7232: a JUnit test is a test, named as a gap; Java code outside src/test/java is not.
  assert.match(
    kindOf('services/svc-fix/src/test/java/io/intafaced/fix/FixAcceptorSessionTest.java', '', {}).gap,
    /Java test.*Maven on the head/,
  );
  assert.equal(kindOf('packages/sbe-codec/src/main/java/io/intafaced/sbe/SbeCodec.java', '', {}), null);
  assert.match(kindOf('apps/invitation/a.test.js', '', { scripts: { test: 'node a.golden.js' } }).gap, /neither vitest nor node:test/);
  assert.equal(kindOf('tooling/ci/fixtures/case.json', '', {}), null);
  assert.deepEqual(vitestConfigs('node ../../tooling/vitest/run-all.mjs vite.config.ts vitest.render.config.ts'), [
    'vite.config.ts',
    'vitest.render.config.ts',
  ]);
  assert.deepEqual(vitestConfigs('vitest run'), [null]);
  assert.deepEqual(vitestConfigs('vitest run --config vitest.unit.config.ts'), ['vitest.unit.config.ts']);
});

const vitestFile = '/r/packages/a/src/a.test.ts';
const report = (entry) => ({ testResults: [{ name: vitestFile, status: 'failed', message: '', assertionResults: [], ...entry }] });

test("vitest: only a test's own expect failing counts; a missing module, a TypeError and a skip do not", () => {
  const caught = report({
    assertionResults: [
      { fullName: 'a', status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2 // Object.is equality\n  at x'] },
    ],
  });
  assert.equal(judgeVitest(vitestFile, [caught]).state, 'caught');
  const query = report({
    assertionResults: [{ fullName: 'q', status: 'failed', failureMessages: ['TestingLibraryElementError: Unable to find an element'] }],
  });
  assert.equal(judgeVitest(vitestFile, [query]).state, 'caught');
  const missing = report({ message: "Cannot find module './nope' imported from /r/packages/a/src/a.test.ts" });
  assert.deepEqual(judgeVitest(vitestFile, [missing]), {
    state: 'not-loaded',
    why: "Cannot find module './nope' imported from /r/packages/a/src/a.test.ts",
  });
  const typeError = report({
    assertionResults: [{ fullName: 't', status: 'failed', failureMessages: ['TypeError: b is not a function'] }],
  });
  assert.deepEqual(judgeVitest(vitestFile, [typeError]), { state: 'other-error', why: 't: TypeError: b is not a function' });
  const skipped = report({ status: 'skipped', assertionResults: [{ fullName: 's', status: 'skipped', failureMessages: [] }] });
  assert.equal(judgeVitest(vitestFile, [skipped]).state, 'no-tests');
  const passes = report({ status: 'passed', assertionResults: [{ fullName: 'p', status: 'passed', failureMessages: [] }] });
  assert.equal(judgeVitest(vitestFile, [passes]).state, 'passes');
  // A config that does not hold the file reports nothing for it; another file whose path holds this one's is not it.
  assert.equal(judgeVitest(vitestFile, [null, { testResults: [] }, passes]).state, 'passes');
  assert.equal(judgeVitest(vitestFile, [{ testResults: [{ ...caught.testResults[0], name: `${vitestFile}x` }] }]).state, 'no-tests');
});

// Vitest's own words for a failed `rejects`/`resolves` matcher (vitest 4.1.12, #11484): the stack is the one
// `__VITEST_REJECTS__`/`__VITEST_RESOLVES__` made, so its first line says `Error:` whatever the matcher threw.
const asyncFail = (line, frame) =>
  `${line}\n    at _Assertion.${frame} (file:///n/@vitest/expect/dist/index.js:1747:17)\n    at a.test.ts:3:9`;

test("vitest: a failed rejects or resolves matcher is the test's own check; a promise that rejects where it should resolve is not", () => {
  const one = (msg) =>
    judgeVitest(vitestFile, [report({ assertionResults: [{ fullName: 'r', status: 'failed', failureMessages: [msg] }] })]);
  const rejects = asyncFail(
    "Error: expected TradeError: A venue file is not corrected { code: 'a' } to match object { code: 'b' }",
    '__VITEST_REJECTS__',
  );
  assert.deepEqual(one(rejects), {
    state: 'caught',
    why: "r: Error: expected TradeError: A venue file is not corrected { code: 'a' } to match object { code: 'b' }",
  });
  assert.equal(one(asyncFail("Error: expected [Function] to throw error including 'y' but got 'x'", '__VITEST_REJECTS__')).state, 'caught');
  assert.equal(one(asyncFail('Error: promise resolved "1" instead of rejecting', '__VITEST_REJECTS__')).state, 'caught');
  assert.equal(one(asyncFail('Error: expected 1 to be 2 // Object.is equality', '__VITEST_RESOLVES__')).state, 'caught');
  // The code under test threw where the test awaited a value: judged as a thrown error is, not as the check.
  assert.equal(
    one(asyncFail('Error: promise rejected "TypeError: b is not a function" instead of resolving', '__VITEST_RESOLVES__')).state,
    'other-error',
  );
  // A plain Error, or a bad use of rejects, is not the check: only `Error:` with the matcher's own frame first counts.
  assert.equal(one('Error: boom\n    at a.test.ts:3:9\n    at _Assertion.__VITEST_REJECTS__ (x.js:1:1)').state, 'other-error');
  assert.equal(
    one(asyncFail("TypeError: You must provide a Promise to expect() when using .rejects, not 'number'.", '__VITEST_REJECTS__')).state,
    'other-error',
  );
});

test('node:test: an assertion counts; a file that fails to load, a thrown error and a describe failing with its test do not', () => {
  const f = '/r/tooling/ci/a.test.mjs';
  const assertion = {
    passed: false,
    name: 'a',
    file: f,
    skipped: false,
    error: { name: 'AssertionError', code: 'ERR_ASSERTION', message: 'x' },
  };
  const suite = { passed: false, name: 'd', file: f, skipped: false, error: { name: 'Error', code: null, message: '1 subtest failed' } };
  assert.equal(judgeNode(f, [assertion, suite]).state, 'caught');
  const load = { passed: false, name: 'a.test.mjs', file: f, skipped: false, error: { name: 'Error', code: null, message: 'test failed' } };
  assert.equal(judgeNode(f, [load]).state, 'not-loaded');
  const thrown = { passed: false, name: 't', file: f, skipped: false, error: { name: 'TypeError', code: null, message: 'no' } };
  assert.deepEqual(judgeNode(f, [thrown, suite]), { state: 'other-error', why: 't: TypeError: no' });
  assert.equal(judgeNode(f, [{ passed: true, name: 's', file: f, skipped: true, error: null }]).state, 'no-tests');
  assert.equal(judgeNode(f, [{ passed: true, name: 'p', file: f, skipped: false, error: null }]).state, 'passes');
});

test("node:test, through the reporter: a failed assert.equal whose actual holds functions is the test's own check (#11944)", () => {
  // node cannot carry such an error across from the test's process: its cause arrives with no name, code or message.
  const dir = mkdtempSync(join(tmpdir(), 'bug-test-reporter-'));
  try {
    const file = join(dir, 'fn.test.mjs');
    const out = join(dir, 'out.jsonl');
    writeFileSync(
      file,
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('plugins', () => { assert.equal({ plugins: [{ postcssPlugin: 'tailwindcss', run() {} }] }, undefined); });",
        '',
      ].join('\n'),
    );
    const reporter = fileURLToPath(new URL('./bug-test-base-reporter.mjs', import.meta.url));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, `--test-reporter-destination=${out}`, file], {
      encoding: 'utf8',
      env,
    });
    assert.doesNotMatch(run.stderr, /TypeError/, run.stderr);
    const lines = readFileSync(out, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const failed = lines.find((l) => l.name === 'plugins');
    assert.deepEqual(failed.error, {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:',
    });
    assert.equal(judgeNode(file, lines).state, 'caught');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the compiler's import errors in the test file only, leaving type-only imports and other files out", () => {
  const text = [
    "import { it } from 'vitest';",
    "import { added } from './lib.js';",
    "import type { Shape } from './types.js';",
    "import { type Other, kept } from './more.js';",
    'import type {',
    '  Spread,',
    "} from './spread.js';",
  ].join('\n');
  const out = [
    "src/a.test.ts(2,10): error TS2305: Module '\"./lib.js\"' has no exported member 'added'.",
    "src/a.test.ts(3,15): error TS2305: Module '\"./types.js\"' has no exported member 'Shape'.",
    "src/a.test.ts(4,15): error TS2305: Module '\"./more.js\"' has no exported member 'Other'.",
    "src/a.test.ts(6,3): error TS2305: Module '\"./spread.js\"' has no exported member 'Spread'.",
    "src/a.test.ts(4,3): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/other.ts(1,1): error TS2307: Cannot find module 'x' or its corresponding type declarations.",
  ].join('\n');
  assert.deepEqual(importProblems(out, 'src/a.test.ts', text), ["TS2305: Module '\"./lib.js\"' has no exported member 'added'."]);
});

test('the verdict: one test shown failing passes it; a test passing on the base is named with the fix; no test fails it', () => {
  const pass = verdict({
    issue: 9,
    results: [
      { file: 'a.test.ts', state: 'caught', why: 'x' },
      { file: 'b.test.ts', state: 'passes', why: '1' },
    ],
  });
  assert.equal(pass.ok, true);
  assert.deepEqual(
    pass.lines.map((l) => l.level),
    ['notice', 'warning'],
  );
  const fail = verdict({ issue: 9, results: [{ file: 'b.test.ts', state: 'passes', why: '1' }] });
  assert.equal(fail.ok, false);
  assert.equal(fail.lines[0].text, '`b.test.ts` passes on the code before this fix, so it does not catch #9. Make it fail on the base.');
  assert.equal(verdict({ issue: 9, results: [] }).ok, false);
  const gap = verdict({ issue: 9, results: [{ file: 'J-x.pw.mjs', state: 'gap', why: 'a real-app journey test' }] });
  assert.equal(gap.ok, true);
  assert.equal(gap.lines[0].level, 'warning');
  assert.equal(verdict({ issue: 9, results: [{ file: 'a.test.ts', state: 'not-loaded', why: 'TS2305' }] }).ok, false);
});

test('the verdict: a fix whose every changed file is a test passes with a notice naming its head run as the proof', () => {
  const only = verdict({ issue: 9, testOnly: true, results: [{ file: 'a.test.ts' }] });
  assert.equal(only.ok, true);
  assert.deepEqual(only.lines, [
    {
      level: 'notice',
      text: "every file this fix for #9 changes is a test (`a.test.ts`), so the fix is in the tests themselves: there is no code before the fix, and the base would run the head's own code. Their head run, the package's own CI tests, is the proof.",
    },
  ]);
  assert.equal(verdict({ issue: 9, testOnly: true, results: [] }).ok, false);
});

// #11985: the Journey words workflow files a `bug` when docs/roadmap falls behind the words; its fix is the regenerated list.
test('a change of generated lists alone is proven by their own check; any other file, or an added or deleted list, is not', () => {
  const J = 'docs/roadmap/journeys.json';
  const S = 'docs/roadmap/slices.json';
  const [check] = generatedProof([{ status: 'M', path: J }]);
  assert.match(check, /roadmap\.mjs --check.*Journey words workflow/);
  assert.deepEqual(
    generatedProof([
      { status: 'M', path: J },
      { status: 'M', path: S },
    ]),
    [check],
  );
  for (const changed of [
    [],
    [{ status: 'M', path: 'docs/roadmap/lane-overrides.json' }], // hand-kept: an input to --index, not its output
    [{ status: 'A', path: J }],
    [{ status: 'D', path: S }],
    [
      { status: 'M', path: J },
      { status: 'M', path: 'tooling/scripts/roadmap.mjs' },
    ],
    [
      { status: 'M', path: J },
      { status: 'A', path: 'tooling/scripts/roadmap.test.mjs' },
    ],
  ])
    assert.equal(generatedProof(changed), null, JSON.stringify(changed));
  const v = verdict({ issue: 9, results: [], generated: { files: [J], checks: [check] } });
  assert.equal(v.ok, true);
  assert.equal(v.lines.length, 1);
  assert.equal(v.lines[0].level, 'notice');
  assert.match(v.lines[0].text, /every file this fix for #9 changes is a generated list \(`docs\/roadmap\/journeys\.json`\)/);
  assert.ok(v.lines[0].text.endsWith(`Its own staleness check is the proof: ${check}.`));
});

// ── The whole run, on a throwaway repository ───────────────────────────────────────────────────────────────────────

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'bug-test-base-test-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  const write = (files) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(join(dir, p, '..'), { recursive: true });
      writeFileSync(join(dir, p), text);
    }
  };
  const commit = (files, message) => {
    write(files);
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', message);
  };
  // Before the fix: a sum that is off by one, and a test of something else.
  commit(
    {
      'lib/sum.mjs': 'export const sum = (a, b) => a + b + 1;\n',
      'lib/sum.test.mjs':
        "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('two', () => assert.equal(2, 2));\n",
    },
    'base',
  );
  const run = () => spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1'], { cwd: dir, encoding: 'utf8' });
  return { dir, git, commit, run, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const FIX = { 'lib/sum.mjs': 'export const sum = (a, b) => a + b;\n' };
const header = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n";

test('a real fix: its changed test fails on the base by its own assertion, so the job passes and the checkout is back', () => {
  const r = repo();
  try {
    r.commit(
      { ...FIX, 'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n` },
      'fix',
    );
    const out = r.run();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /`lib\/sum\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/);
    assert.equal(r.git('status', '--porcelain'), '');
    assert.equal(readFileSync(join(r.dir, 'lib/sum.mjs'), 'utf8'), FIX['lib/sum.mjs']);
  } finally {
    r.done();
  }
});

test('planted: a test that also passes on the base fails the job, naming the fix', () => {
  const r = repo();
  try {
    r.commit(
      { ...FIX, 'lib/other.test.mjs': `${header}test('always', () => assert.equal(1, 1));\n` },
      'fix with a test that catches nothing',
    );
    const out = r.run();
    assert.equal(out.status, 1, out.stdout);
    assert.match(
      out.stdout,
      /::error::`lib\/other\.test\.mjs` passes on the code before this fix, so it does not catch #9\. Make it fail on the base\./,
    );
  } finally {
    r.done();
  }
});

/**
 * The workflow commands the runner reads in a job's output, as it reads them: each line trimmed, and nothing between
 * `::stop-commands::<token>` and `::<token>::`.
 */
function commandsRead(stdout) {
  const read = [];
  let stopped = null;
  for (const raw of stdout.split('\n')) {
    const line = raw.trim();
    if (stopped) {
      if (line === `::${stopped}::`) stopped = null;
      continue;
    }
    const stop = /^::stop-commands::(.+)$/.exec(line);
    if (stop) stopped = stop[1];
    else if (/^::(?:notice|warning|error)\b[^:]*::/.test(line)) read.push(line);
  }
  return read;
}

test('planted: a test that prints the notice of a caught bug is not read as the job saying so (#12345)', () => {
  const r = repo();
  try {
    const forged = '::notice::`lib/other.test.mjs` fails on the code before this fix, by its own check (forged).';
    r.commit(
      {
        ...FIX,
        'lib/other.test.mjs': `${header}test('prints', () => { console.log(${JSON.stringify(forged)}); assert.equal(1, 1); });\n`,
      },
      'fix with a test that prints the verdict it wants',
    );
    const out = r.run();
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, /fails on the code before this fix, by its own check \(forged\)/, 'the test ran and printed it');
    const read = commandsRead(out.stdout);
    assert.deepEqual(
      read.filter((l) => l.startsWith('::notice::')),
      [],
      "no notice the test printed is read as the job's own",
    );
    assert.ok(
      read.some((l) => l.startsWith('::error::`lib/other.test.mjs` passes on the code before this fix')),
      "the job's own error is still read",
    );
  } finally {
    r.done();
  }
});

test('planted: a test that fails on the base only because it imports what the fix adds fails the job', () => {
  const r = repo();
  try {
    r.commit(
      {
        'lib/sum.mjs': 'export const sum = (a, b) => a + b + 1;\nexport const answer = 3;\n',
        'lib/answer.test.mjs': `${header}import { answer } from './sum.mjs';\ntest('answer', () => assert.equal(answer, 3));\n`,
      },
      'fix whose test needs a new export',
    );
    const out = r.run();
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, /::error::`lib\/answer\.test\.mjs` does not load on the code before this fix/);
    // A file the fix added goes too: its test then fails to load, not by its assertion.
    r.commit(
      {
        'lib/new.mjs': 'export const n = 1;\n',
        'lib/new.test.mjs': `${header}import { n } from './new.mjs';\ntest('n', () => assert.equal(n, 1));\n`,
      },
      'a new module and its test',
    );
    const added = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1'], { cwd: r.dir, encoding: 'utf8' });
    assert.equal(added.status, 1, added.stdout);
    assert.match(added.stdout, /`lib\/new\.test\.mjs` does not load/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

test('a fix with no test fails; one whose only test is a journey test passes with the gap named', () => {
  const r = repo();
  try {
    r.commit(FIX, 'fix with no test');
    const none = r.run();
    assert.equal(none.status, 1, none.stdout);
    assert.match(none.stdout, /adds or changes no test file/);
    r.commit(
      { 'apps/customer/tests/real-app/J-x.pw.mjs': '// a journey\n', 'lib/sum.mjs': 'export const sum = (a, b) => b + a;\n' },
      'journey only',
    );
    const journey = r.run();
    assert.equal(journey.status, 0, journey.stdout);
    assert.match(
      journey.stdout,
      /::warning::`apps\/customer\/tests\/real-app\/J-x\.pw\.mjs` is not run on the base here: a real-app journey test/,
    );
  } finally {
    r.done();
  }
});

test('a fix whose every changed file is a test passes without a base run; one that also changes code still runs there', () => {
  const r = repo();
  try {
    // #11305: the bug was in the test itself, so the test is the whole fix and the code before it is the code after it.
    r.commit({ 'lib/sum.test.mjs': `${header}test('two', () => assert.equal(1 + 1, 2));\n` }, 'fix the test');
    const only = r.run();
    assert.equal(only.status, 0, only.stdout);
    assert.match(
      only.stdout,
      /::notice::every file this fix for #9 changes is a test \(`lib\/sum\.test\.mjs`\), so the fix is in the tests/,
    );
    assert.doesNotMatch(only.stdout, /passes on the code before this fix/);
    assert.match(only.stdout, /Not run on the base: the fix is in the tests\./);
    assert.doesNotMatch(only.stdout, /[Ss]hown failing/);
    // #7232: a fix whose only change is a JUnit test passes the same way, not as "no test file".
    const java = 'services/svc-fix/src/test/java/io/intafaced/fix/FixAcceptorSessionTest.java';
    r.commit({ [java]: 'class FixAcceptorSessionTest {}\n' }, 'fix the java test');
    const javaOnly = r.run();
    assert.equal(javaOnly.status, 0, javaOnly.stdout);
    assert.match(javaOnly.stdout, /::notice::every file this fix for #9 changes is a test \(`services\/svc-fix\/src\/test\/java\//);
    // A JUnit test beside a code change passes with the gap named: this job does not run Maven.
    r.commit(
      { [java]: 'class FixAcceptorSessionTest { int a; }\n', 'lib/sum.mjs': 'export const sum = (a, b) => b + a + 1;\n' },
      'java test and code',
    );
    const javaMixed = r.run();
    assert.equal(javaMixed.status, 0, javaMixed.stdout);
    assert.match(
      javaMixed.stdout,
      /::warning::`services\/svc-fix\/src\/test\/java\/io\/intafaced\/fix\/FixAcceptorSessionTest\.java` is not run on the base here: a Java test/,
    );
    // One changed file that is not a test brings the base run back: a test that passes there still fails the job.
    r.commit({ ...FIX, 'lib/sum.test.mjs': `${header}test('two', () => assert.equal(2 + 0, 2));\n` }, 'fix the code too');
    const mixed = r.run();
    assert.equal(mixed.status, 1, mixed.stdout);
    assert.match(mixed.stdout, /::error::`lib\/sum\.test\.mjs` passes on the code before this fix, so it does not catch #9/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

// PR #11330: the app's test imported @intafaced/i18n/t, and `...^@intafaced/customer` built 0 packages.
test("the base build selects what the tests import: an app's dependencies, a package's dependencies and itself", () => {
  const ROOT = fileURLToPath(new URL('../..', import.meta.url));
  const scope = (filter) => {
    const r = spawnSync('pnpm', ['-s', 'turbo', 'run', 'build', `--filter=${filter}`, '--dry=json'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).packages;
  };
  const app = scope(buildFilter('@intafaced/customer', true));
  assert.ok(app.includes('@intafaced/i18n'), `the app's build leaves out @intafaced/i18n: ${app.join(', ')}`);
  assert.ok(!app.includes('@intafaced/customer'), 'the app itself is not built: its tests run from source');
  const pkg = scope(buildFilter('@intafaced/i18n', false));
  assert.ok(pkg.includes('@intafaced/i18n'), `the package's build leaves out the package: ${pkg.join(', ')}`);
});

test('a fix that only regenerates the journey list passes naming its check; the list with an untested code change still fails', () => {
  const r = repo();
  try {
    const list = { 'docs/roadmap/journeys.json': '[]\n', 'docs/roadmap/slices.json': '[]\n' };
    r.commit(list, 'the list');
    r.commit({ 'docs/roadmap/journeys.json': '[{"id":"J-x-01"}]\n' }, 'the list follows the words');
    const regen = r.run();
    assert.equal(regen.status, 0, regen.stdout);
    assert.match(
      regen.stdout,
      /::notice::every file this fix for #9 changes is a generated list \(`docs\/roadmap\/journeys\.json`\).*roadmap\.mjs --check/,
    );
    assert.match(regen.stdout, /Not run on the base: the fix is a generated list, proven by its own check\./);
    assert.doesNotMatch(regen.stdout, /::error::/);
    // The list and a code change with no test: the bug test is back at full strength.
    r.commit({ 'docs/roadmap/slices.json': '[{"id":"X-01"}]\n', ...FIX }, 'the list and code');
    const mixed = r.run();
    assert.equal(mixed.status, 1, mixed.stdout);
    assert.match(mixed.stdout, /::error::this fix for #9 adds or changes no test file/);
    assert.doesNotMatch(mixed.stdout, /generated list/);
    // The hand-kept overrides are no generated list.
    r.commit({ 'docs/roadmap/lane-overrides.json': '{}\n' }, 'overrides');
    const overrides = r.run();
    assert.equal(overrides.status, 1, overrides.stdout);
    assert.match(overrides.stdout, /adds or changes no test file/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

// ── A test added later for a closed bug, run on the code before that bug's fix ────────────────────────────────────────

test('the pre-fix commit a pull request names: on a line with pre-fix words, never an issue number or another line', () => {
  assert.equal(namedPreFix('Fixes #10842\n\nPre-fix commit: 1a2b3c4d5e6f'), '1a2b3c4d5e6f');
  assert.equal(namedPreFix('The code before the fix (#10887) is `ABCDEF1234567`.'), 'abcdef1234567');
  assert.equal(namedPreFix('pre-fix: 0123456789abcdef0123456789abcdef01234567'), '0123456789abcdef0123456789abcdef01234567');
  assert.equal(namedPreFix('Fixes #10842\nmerged as 1a2b3c4d5e6f'), null, 'a commit on a line with no pre-fix words');
  assert.equal(namedPreFix('pre-fix test for #1234567'), null, 'an issue number is no commit');
  assert.equal(namedPreFix('pre-fix commit 1234567'), null, 'digits alone read as a number, not a commit');
  assert.equal(namedPreFix('pre-fix commit at fix/1a2b3c4d-words'), null, 'a branch name is no commit');
  assert.equal(namedPreFix(undefined), null);
});

/** GitHub's answers for preFixOn, on a line of history main: a (opened before the bug) - b (main when opened) - c - d. */
function history() {
  const order = ['aaaaaaa1', 'bbbbbbb2', 'ccccccc3', 'ddddddd4'];
  const full = (s) => `${s}${'0'.repeat(40 - s.length)}`;
  return async (path) => {
    let m = /^commits\/(\w+)$/.exec(path);
    if (m) {
      const at = order.find((o) => full(o).startsWith(m[1]));
      if (at) return { sha: full(at) };
      if (m[1].startsWith('eeeeeee')) return { sha: full('eeeeeee5') };
      throw new Error('GitHub answered 422');
    }
    m = /^compare\/(\w+)\.\.\.(\w+)$/.exec(path);
    if (m) {
      const [from, to] = [m[1], m[2]].map((x) => order.findIndex((o) => full(o) === x || o === x));
      if (from < 0 || to < 0) return { status: 'diverged' };
      return { status: from === to ? 'identical' : from < to ? 'ahead' : 'behind' };
    }
    if (path.startsWith('commits?sha=ddddddd4&until=')) return [{ sha: full('bbbbbbb2') }];
    throw new Error(`unexpected ${path}`);
  };
}

test('a named pre-fix commit counts only on the default branch, from main as it stood when the bug was opened', async () => {
  const issue = { number: 9, created_at: '2026-11-25T00:00:00Z' };
  const get = history();
  assert.deepEqual(await preFixOn('ccccccc3', issue, 'ddddddd4', get), { sha: `ccccccc3${'0'.repeat(32)}` });
  assert.deepEqual(await preFixOn('bbbbbbb2', issue, 'ddddddd4', get), { sha: `bbbbbbb2${'0'.repeat(32)}` });
  // Planted: code from before the bug was found, where the test may fail only because what it reaches is not there yet.
  assert.match((await preFixOn('aaaaaaa1', issue, 'ddddddd4', get)).error, /older than the default branch when #9 was opened/);
  // Planted: a commit off the default branch, where a pull request could put any code it likes.
  assert.match((await preFixOn('eeeeeee5', issue, 'ddddddd4', get)).error, /is not on the default branch/);
  await assert.rejects(preFixOn('fffffff6', issue, 'ddddddd4', get), /422/);
});

test("a merged fix replayed after its merge: tied to its bug by its words, its branch, GitHub's link or the bug's close", () => {
  const issue = { number: 9, state: 'closed', labels: [{ name: 'bug' }] };
  const pr = { number: 20, merged_at: '2026-11-24T00:00:00Z', merge_commit_sha: 'abc', body: '', head: { ref: 'feature/x' } };
  assert.deepEqual(mergedFix({ pr: { ...pr, body: 'Fixes #9' }, issue }), { sha: 'abc' });
  assert.deepEqual(mergedFix({ pr: { ...pr, head: { ref: 'fix/9-words' } }, issue }), { sha: 'abc' });
  assert.deepEqual(mergedFix({ pr, issue, linked: [9] }), { sha: 'abc' });
  assert.deepEqual(mergedFix({ pr, issue, closedBy: ['abc'] }), { sha: 'abc' });
  assert.match(mergedFix({ pr, issue, linked: [8], closedBy: ['def'] }).error, /#20 is not linked to #9/);
  assert.match(mergedFix({ pr: { ...pr, merged_at: null }, issue, linked: [9] }).error, /#20 has not merged/);
  assert.match(mergedFix({ pr, issue: { ...issue, labels: [] }, linked: [9] }).error, /#9 is not a `bug` issue/);
  assert.match(mergedFix({ pr, issue: { ...issue, state: 'open' }, linked: [9] }).error, /#9 is still open/);
});

/** A throwaway repository whose bug was fixed and merged, then main moved on; a later change adds only a test. */
function closedBug() {
  const r = repo();
  const before = r.git('rev-parse', 'HEAD').trim();
  r.commit({ ...FIX, 'lib/answer.mjs': 'export const answer = 3;\n' }, 'the fix, long merged');
  r.commit({ 'lib/later.mjs': 'export const later = 1;\n' }, 'main moves on');
  const runBefore = (rev = before) =>
    spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--before', rev], { cwd: r.dir, encoding: 'utf8' });
  return { ...r, before, runBefore };
}

test("a later test for a closed bug: shown failing on the code before that bug's fix, and the checkout is back", () => {
  const r = closedBug();
  try {
    const test = {
      'lib/sum-later.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n`,
    };
    r.commit(test, 'a test for the closed bug');
    // On today's main it can only pass: every file is a test, so the old run names no proof.
    const onMain = r.run();
    assert.equal(onMain.status, 0, onMain.stdout);
    assert.doesNotMatch(onMain.stdout, /fails on the code before this fix/);
    const out = r.runBefore();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(
      out.stdout,
      /::notice::`lib\/sum-later\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/,
    );
    assert.match(out.stdout, new RegExp(`### A test for #9, run on ${r.before.slice(0, 12)}, the code before its fix`));
    assert.equal(r.git('status', '--porcelain'), '');
    assert.equal(r.git('symbolic-ref', '--short', 'HEAD').trim(), 'main');
    assert.equal(readFileSync(join(r.dir, 'lib/sum.mjs'), 'utf8'), FIX['lib/sum.mjs']);
    assert.equal(readFileSync(join(r.dir, 'lib/later.mjs'), 'utf8'), 'export const later = 1;\n');
  } finally {
    r.done();
  }
});

test('planted: a later test that passes on the code before the fix fails the job, naming the bug', () => {
  const r = closedBug();
  try {
    r.commit(
      { 'lib/sum-later.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.ok(sum(1, 2) > 0));\n` },
      'a test that catches nothing',
    );
    const out = r.runBefore();
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, /::error::`lib\/sum-later\.test\.mjs` passes on the code before this fix, so it does not catch #9\./);
    assert.doesNotMatch(out.stdout, /::notice::/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

test('planted: a later test that fails on the code before the fix only by an import or a thrown error fails the job', () => {
  const r = closedBug();
  try {
    r.commit(
      {
        'lib/answer-later.test.mjs': `${header}import { answer } from './answer.mjs';\ntest('answer', () => assert.equal(answer, 3));\n`,
        'lib/throws-later.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('throws', () => { if (sum(1, 2) !== 3) throw new TypeError('not a sum'); });\n`,
      },
      'tests that fail on the old code for the wrong reason',
    );
    const out = r.runBefore();
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, /::error::`lib\/answer-later\.test\.mjs` does not load on the code before this fix/);
    assert.match(
      out.stdout,
      /::error::`lib\/throws-later\.test\.mjs` fails on the code before this fix only with throws: TypeError: not a sum/,
    );
    assert.doesNotMatch(out.stdout, /::notice::/);
    assert.equal(r.git('status', '--porcelain'), '');
    assert.equal(r.git('symbolic-ref', '--short', 'HEAD').trim(), 'main');
  } finally {
    r.done();
  }
});

test('test support a later test reaches comes from the head with it; product code it imports never does', () => {
  assert.deepEqual(
    relativeImports(
      "import { a } from './a.js';\nimport('../b');\nvi.mock('./c.testkit', () => ({}));\nexport * from './d';\nimport x from 'pkg';",
    ),
    ['./a.js', '../b', './c.testkit', './d'],
  );
  for (const p of [
    'src/venue/recorded-venue.testkit.ts',
    'src/x.fixtures.ts',
    'src/x.test-util.ts',
    'src/x.mock.ts',
    'apps/admin/src/testing/x.ts',
    'src/__fixtures__/x.json',
  ])
    assert.equal(isSupportPath(p), true, p);
  for (const p of ['src/venue/recorded-venue.ts', 'src/testkit.ts', 'src/fixture-loader.ts']) assert.equal(isSupportPath(p), false, p);
  const head = {
    'app/home.test.tsx': "import { kit } from '../venue/recorded-venue.testkit.js';\nimport { Home } from './home.js';",
    'venue/recorded-venue.testkit.ts': "import { pace } from './pace.fixtures';\nimport { venue } from './venue.js';",
    'venue/pace.fixtures.ts': "import { kit } from './recorded-venue.testkit.js';",
    'app/home.tsx': 'export const Home = 1;',
    'venue/venue.ts': 'export const venue = 1;',
  };
  assert.deepEqual(
    supportFiles(['app/home.test.tsx'], (p) => head[p] ?? null),
    ['venue/recorded-venue.testkit.ts', 'venue/pace.fixtures.ts'],
    'support followed through support only, once each; product modules stay',
  );
});

test('a later test whose testkit was added to main after the pre-fix commit: the testkit comes from the head, and it is shown failing', () => {
  const r = closedBug();
  try {
    r.commit({ 'lib/sum.testkit.mjs': 'export const cases = [[1, 2, 3]];\n' }, 'a testkit lands on main later');
    r.commit(
      {
        'lib/sum-later.test.mjs': `${header}import { sum } from './sum.mjs';\nimport { cases } from './sum.testkit.mjs';\ntest('sum', () => { for (const [a, b, c] of cases) assert.equal(sum(a, b), c); });\n`,
      },
      'a test for the closed bug, through the testkit',
    );
    const out = r.runBefore();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /test support from the head beside the tests: lib\/sum\.testkit\.mjs/);
    assert.match(
      out.stdout,
      /::notice::`lib\/sum-later\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/,
    );
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

test("planted: a test of a feature added after the fix fails on the old code by its own check, yet it is not this bug's", () => {
  const r = closedBug();
  try {
    r.commit({ 'lib/sum.mjs': 'export const sum = (a, b = 10) => a + b;\n' }, 'a later feature: a default addend');
    r.commit(
      { 'lib/sum-later.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('default', () => assert.equal(sum(1), 11));\n` },
      'a test of the later feature, named for the closed bug',
    );
    const out = r.runBefore();
    assert.equal(out.status, 1, out.stdout);
    assert.match(
      out.stdout,
      /::error::`lib\/sum-later\.test\.mjs` fails on the code before this fix by its own check, but not one of its tests that failed there passes on the fix itself \([0-9a-f]{12}: caught/,
    );
    assert.doesNotMatch(out.stdout, /::notice::/);
    assert.equal(r.git('status', '--porcelain'), '');
    assert.equal(r.git('symbolic-ref', '--short', 'HEAD').trim(), 'main');
  } finally {
    r.done();
  }
});

test('flipped: a caught file counts only when a test that failed before passes on the fix', () => {
  const caught = { file: 'a.test.mjs', state: 'caught', why: 'x: AssertionError', caughtNames: ['x', 'y'] };
  assert.equal(flipped([caught], [{ file: 'a.test.mjs', state: 'passes', passedNames: ['y'] }], 'f'.repeat(40))[0].state, 'caught');
  assert.equal(
    flipped([caught], [{ file: 'a.test.mjs', state: 'caught', why: 'z', passedNames: ['z'] }], 'f'.repeat(40))[0].state,
    'not-flipped',
    'another test passing there is no flip',
  );
  assert.equal(flipped([caught], [], 'f'.repeat(40))[0].state, 'not-flipped', 'not run on the fix');
  const other = { file: 'b.test.mjs', state: 'passes' };
  assert.deepEqual(flipped([other], [], 'f'.repeat(40)), [other]);
});

test('the commit after a pre-fix commit on the default branch: the one whose first parent it is', async () => {
  const get = async (path) => {
    if (path === 'commits/p') return { sha: 'p', commit: { committer: { date: '2026-11-25T00:00:00Z' } } };
    if (path.startsWith('commits?sha=main&since=2026-11-25T00%3A00%3A00Z&per_page=100&page=1'))
      return [
        { sha: 'm2', parents: [{ sha: 'c' }] },
        { sha: 'c', parents: [{ sha: 'p' }, { sha: 'side' }] },
        { sha: 'p', parents: [{ sha: 'o' }] },
      ];
    throw new Error(path);
  };
  assert.equal(await childOn('p', 'main', get), 'c');
  assert.equal(await childOn('p', 'main', async (path) => (path === 'commits/p' ? get(path) : [])), null);
});

test("the fix a later test must pass on: the commit after the pre-fix one, or a named one on main inside the bug's life", async () => {
  assert.equal(namedFix('Pre-fix commit: abcdef1\nFix commit: 1234abc'), '1234abc');
  assert.equal(namedFix('Pre-fix commit: abcdef1'), null, 'the pre-fix line is not the fix line');
  const issue = { number: 9, closed_at: '2026-11-30T00:00:00Z' };
  const order = ['p', 'c', 'f', 'late', 'main'];
  const dates = {
    c: '2026-11-26T00:00:00Z',
    f: '2026-11-28T00:00:00Z',
    late: '2026-12-02T00:00:00Z',
    off: '2026-11-27T00:00:00Z',
    p: '2026-11-25T00:00:00Z',
  };
  const get = async (path) => {
    let m = /^commits\/(\w+)$/.exec(path);
    if (m) return dates[m[1]] ? { sha: m[1], commit: { committer: { date: dates[m[1]] } } } : null;
    m = /^compare\/(\w+)\.\.\.(\w+)$/.exec(path);
    if (m) {
      const [a, b] = [order.indexOf(m[1]), order.indexOf(m[2])];
      return { status: a < 0 || b < 0 ? 'diverged' : a === b ? 'identical' : a < b ? 'ahead' : 'behind' };
    }
    if (path.startsWith('commits?sha=main&since=')) return [{ sha: 'c', parents: [{ sha: 'p' }] }];
    throw new Error(path);
  };
  assert.deepEqual(await fixOn(null, 'p', issue, 'main', get), { sha: 'c' }, 'by default the very next commit');
  assert.deepEqual(await fixOn('f', 'p', issue, 'main', get), { sha: 'f' }, "a fix of several merges, named, inside the bug's life");
  assert.match(
    (await fixOn('late', 'p', issue, 'main', get)).error,
    /later than #9's close/,
    'planted: a commit after the close may pass for a later change',
  );
  assert.match(
    (await fixOn('off', 'p', issue, 'main', get)).error,
    /does not come after the pre-fix commit/,
    'planted: a commit off the line',
  );
  assert.match((await fixOn('p', 'p', issue, 'main', get)).error, /does not come after/, 'planted: the pre-fix commit itself');
});

test('a class check already on the default branch, added by no pull request: run on the pre-fix commit and on the fix', () => {
  const r = closedBug();
  try {
    r.commit(
      { 'lib/sum-main.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(2, 2), 4));\n` },
      'a test on main for another reason',
    );
    r.commit({ 'lib/other.mjs': 'export const o = 1;\n' }, 'main moves on again');
    const run = (file) =>
      spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--before', r.before, '--tests', file], {
        cwd: r.dir,
        encoding: 'utf8',
      });
    const out = run('lib/sum-main.test.mjs');
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(
      out.stdout,
      /::notice::`lib\/sum-main\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError.*it passes on the fix/,
    );
    assert.equal(r.git('status', '--porcelain'), '');
    const without = spawnSync('node', [SCRIPT, '--issue', '9', '--tests', 'lib/sum-main.test.mjs'], { cwd: r.dir, encoding: 'utf8' });
    assert.equal(without.status, 1);
    assert.match(without.stdout, /needs --before/);
  } finally {
    r.done();
  }
  const exists = (p) => p === 'apps/a/src/x.test.ts' || p === 'apps/a/src/x.ts';
  assert.equal(mainTestRefusal('apps/a/src/x.test.ts', exists), null);
  assert.match(mainTestRefusal('apps/a/src/x.ts', exists), /is not a test file/, 'planted: product code named as the check');
  assert.match(mainTestRefusal('apps/a/src/y.test.ts', exists), /is not on the default branch/);
  assert.match(
    mainTestRefusal('apps/../../etc/x.test.ts', () => true),
    /is not a test file/,
  );
  assert.match(mainTestRefusal('', exists), /is not a test file/);
});
