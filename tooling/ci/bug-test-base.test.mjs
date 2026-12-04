// A bug fix's test, shown failing on the code before the fix (bug-test-base.mjs, #11267): what counts as the test's own
// check, what is told apart from it, and the whole run on a throwaway repository with a real fix and planted faults.
// Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  bugCandidates,
  bugOf,
  buildFilter,
  generatedProof,
  importProblems,
  isTestPath,
  judgeNode,
  judgeVitest,
  kindOf,
  linkedCandidates,
  linkQuery,
  verdict,
  vitestConfigs,
} from './bug-test-base.mjs';
import * as script from './bug-test-base.mjs';

// The functions this change adds, looked up when called: so this file loads on the code before them (CI's Bug test on
// the base runs it there) and fails there by its own assertion, not by an import (#4322).
const added =
  (name) =>
  (...args) => {
    assert.equal(typeof script[name], 'function', `bug-test-base.mjs has no ${name}`);
    return script[name](...args);
  };
const [agreed, closerOf, closerQuery, commandData, isDependencyFile, judgeVitestRuns, mergedFix] = [
  'agreed',
  'closerOf',
  'closerQuery',
  'commandData',
  'isDependencyFile',
  'judgeVitestRuns',
  'mergedFix',
].map(added);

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
    case: '["r"]',
    caseName: 'r',
    caseType: 'test',
    cases: 1,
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

test("a merged fix is tied to its bug only by the bug's last close naming the pull request or its merge commit, here", () => {
  const R = 'INTAFACED/intafaced';
  const pr = {
    number: 11115,
    merged_at: '2026-11-24T00:00:00Z',
    merge_commit_sha: 'a'.repeat(40),
    base: { ref: 'main' },
    changed_files: 2,
  };
  const issue = { number: 11104, state: 'closed', labels: [{ name: 'bug' }] };
  const files = [{ filename: 'services/svc-a/src/a.ts' }, { filename: 'services/svc-a/src/a.test.ts' }];
  const tie = (over = {}) => mergedFix({ pr, issue, files, closer: { commit: 'a'.repeat(40), repo: R }, ...over });
  assert.deepEqual(tie(), { sha: 'a'.repeat(40) });
  assert.deepEqual(tie({ closer: { pr: 11115, repo: R } }), { sha: 'a'.repeat(40) });
  // Planted: a close by another commit or another pull request, a close naming nothing (by hand), and no close at all.
  assert.match(tie({ closer: { commit: 'b'.repeat(40), repo: R } }).refusal, /last close names commit bbbbbbbbbbbb, not #11115/);
  assert.match(tie({ closer: { pr: 11116, repo: R } }).refusal, /last close names #11116, not #11115/);
  assert.match(tie({ closer: {} }).refusal, /names no commit or pull request/);
  // Planted (GPT's second read, block 2): another repository's pull request with the same number, or its commit.
  assert.match(tie({ closer: { pr: 11115, repo: 'someone/else' } }).refusal, /names #11115 of someone\/else, not of INTAFACED\/intafaced/);
  assert.match(tie({ closer: { pr: 11115 } }).refusal, /of no named repository/);
  assert.match(tie({ closer: { commit: 'a'.repeat(40), repo: 'someone/else' } }).refusal, /of someone\/else/);
  assert.match(tie({ issue: { ...issue, state: 'open' } }).refusal, /is open/);
  // The body and branch are not read: a pull request whose words or branch name the bug is not tied by them.
  assert.ok(tie({ pr: { ...pr, body: 'Fixes #11104', head: { ref: 'fix/11104' } }, closer: {} }).refusal);
  // Not merged, merged elsewhere, not a bug, a pull request.
  assert.match(tie({ pr: { ...pr, merged_at: null } }).refusal, /not merged/);
  assert.match(tie({ pr: { ...pr, base: { ref: 'next' } } }).refusal, /into next, not main/);
  assert.match(tie({ issue: { ...issue, labels: [] } }).refusal, /not a `bug` issue/);
  assert.match(tie({ issue: { ...issue, pull_request: {} } }).refusal, /not an issue/);
  // A fix that changes CI, a rename's old path included (block 5), and a file list GitHub cut short.
  assert.match(
    tie({ files: [...files.slice(0, 1), { filename: '.github/workflows/ci.yml' }] }).refusal,
    /changes `\.github\/workflows\/ci\.yml`: a fix that changes CI/,
  );
  assert.match(
    tie({ files: [files[0], { filename: 'tooling/ci.yml', previous_filename: '.github/workflows/ci.yml' }] }).refusal,
    /changes `\.github\/workflows\/ci\.yml`/,
  );
  assert.match(tie({ files: files.slice(0, 1) }).refusal, /listed 1 of #11115's 2 changed files/);
  assert.match(tie({ pr: { ...pr, changed_files: undefined } }).refusal, /changed files/);
  // Block 3: a fix that changes the dependencies is not replayed on the merge commit's install.
  for (const dep of ['package.json', 'services/svc-a/package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc'])
    assert.match(tie({ files: [files[0], { filename: dep }] }).refusal, /would run the code before it on the dependencies it brought/, dep);
  assert.match(tie({ files: [files[0], { filename: 'x/deps.json', previous_filename: 'x/package.json' }] }).refusal, /`x\/package\.json`/);
  assert.equal(isDependencyFile('docs/package.json.md'), false);
});

test('what GitHub recorded as closing a bug: a pull request or a commit with its repository, nothing for a close by hand', () => {
  assert.match(
    closerQuery('INTAFACED/intafaced', 11104),
    /issue\(number: 11104\) \{ timelineItems\(itemTypes: \[CLOSED_EVENT\], last: 1\)/,
  );
  assert.match(closerQuery('INTAFACED/intafaced', 11104), /PullRequest \{ number repository \{ nameWithOwner \} \}/);
  const at = (closer) => ({ repository: { issue: { timelineItems: { nodes: [{ closer }] } } } });
  const repository = { nameWithOwner: 'INTAFACED/intafaced' };
  assert.deepEqual(closerOf(at({ __typename: 'PullRequest', number: 10782, repository })), { pr: 10782, repo: 'INTAFACED/intafaced' });
  assert.deepEqual(closerOf(at({ __typename: 'Commit', oid: 'c'.repeat(40), repository })), {
    commit: 'c'.repeat(40),
    repo: 'INTAFACED/intafaced',
  });
  assert.deepEqual(closerOf(at(null)), {});
  assert.deepEqual(closerOf({}), {});
});

test("a verdict's words reach the runner whole: a line break in a test's name can't start a command of its own", () => {
  assert.equal(commandData('a%b\r\n::notice::forged'), 'a%25b%0D%0A::notice::forged');
  assert.equal(commandData('plain'), 'plain');
});

test("planted: a test can't find the runner's command files, so it can't write a later step's environment or outputs", () => {
  const r = repo();
  try {
    r.commit(
      {
        ...FIX,
        'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => {\n  for (const n of ['GITHUB_ENV', 'GITHUB_PATH', 'GITHUB_OUTPUT', 'GITHUB_STATE', 'GITHUB_STEP_SUMMARY']) assert.equal(process.env[n], undefined, n);\n  assert.equal(sum(1, 2), 3);\n});\n`,
      },
      'fix whose test looks for the runner files',
    );
    const files = Object.fromEntries(
      ['GITHUB_ENV', 'GITHUB_PATH', 'GITHUB_OUTPUT', 'GITHUB_STATE'].map((n) => [n, join(r.dir, `.${n.toLowerCase()}`)]),
    );
    const out = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1'], {
      cwd: r.dir,
      encoding: 'utf8',
      env: { ...process.env, ...files, GITHUB_STEP_SUMMARY: join(r.dir, '.summary') },
    });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    // Caught by the sum's own check, not by one of the runner's files being named to it.
    assert.match(out.stdout, /`lib\/sum\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/);
    assert.doesNotMatch(out.stdout, /by its own check \(sum: AssertionError[^\n]*GITHUB_/);
  } finally {
    r.done();
  }
});

// #13194: the fix renames a component in a comment of a .tsx file, so no test could fail on the code before it.
test('a fix that changes only comments passes with a notice; any change to what runs or shows still needs its test', () => {
  const r = repo();
  const path = 'app/Replay.tsx';
  const before = [
    'export function Replay({ owner }: { owner: string }) {',
    "  // The journal's own window (JournalRoom), so the trade is found where the journal lists it. \u{1F4C8}",
    "  const since = 'now // JournalRoom'; /* JournalRoom */",
    '  return (',
    '    <p title={`// ${owner}`}>',
    '      {/* JournalRoom */}',
    '      // JournalRoom {since}',
    '    </p>',
    '  );',
    '}',
    '',
  ].join('\n');
  // Each case is judged against the same base.
  const judge = (files, act = () => {}) => {
    r.git('reset', '-q', '--hard', 'start');
    act();
    r.commit(files, 'fix');
    const out = r.run();
    assert.equal(r.git('status', '--porcelain'), '');
    return out;
  };
  const swap = (from, to) => {
    assert.equal(before.split(from).length, 2, from);
    return { [path]: before.replace(from, to) };
  };
  try {
    r.commit({ [path]: before, 'a.md': 'a\n' }, 'base');
    r.git('tag', 'start');
    for (const files of [
      swap('(JournalRoom)', '(JournalView)'),
      swap('/* JournalRoom */}', '/* JournalView */}'),
      swap(' /* JournalRoom */\n  return', '\n  // JournalView,\n  // on two lines\n  return'),
    ]) {
      const out = judge(files);
      assert.equal(out.status, 0, JSON.stringify(files) + out.stdout + out.stderr);
      assert.match(out.stdout, /::notice::this fix for #9 changes only comments/);
    }
    const planted = {
      'one token': swap('const since', 'let since'),
      'a string': swap("'now // JournalRoom'", "'now // JournalView'"),
      'blank space in a string': swap("'now // JournalRoom'", "'now  // JournalRoom'"),
      'a template': swap('`// ${owner}`', '`/// ${owner}`'),
      'JSX text that looks like a comment': swap('      // JournalRoom {since}', '      // JournalView {since}'),
      'a comment beside a code change': { [path]: before.replace('(JournalRoom)', '(JournalView)').replace('const since', 'let since') },
      'a comment, and code in another file': { ...swap('(JournalRoom)', '(JournalView)'), ...FIX },
      'a comment, and a file that is not code': { ...swap('(JournalRoom)', '(JournalView)'), 'a.md': 'b\n' },
      'a comment a tool reads': swap("// The journal's own", "// @ts-expect-error The journal's own"),
      'code commented out': swap("const since = 'now // JournalRoom';", "// const since = 'now // JournalRoom';"),
      'a file that does not parse': swap('(JournalRoom), so', '(JournalView)\n  so ('),
    };
    for (const [what, files] of Object.entries(planted)) {
      const out = judge(files);
      assert.equal(out.status, 1, `${what}: ${out.stdout}`);
      assert.match(out.stdout, /::error::this fix for #9 adds or changes no test file/, what);
    }
    // A test file's comments can steer its run, so a test beside the comment is run on the base as any other.
    const beside = judge({
      ...swap('(JournalRoom)', '(JournalView)'),
      'lib/sum.test.mjs': `${header}// Stack: fresh\ntest('two', () => assert.equal(2, 2));\n`,
    });
    assert.equal(beside.status, 1, beside.stdout);
    assert.match(beside.stdout, /::error::`lib\/sum\.test\.mjs` passes on the code before this fix/);
    const mode = judge(swap('(JournalRoom)', '(JournalView)'), () => chmodSync(join(r.dir, path), 0o755));
    assert.equal(mode.status, 1, mode.stdout);
  } finally {
    r.done();
  }
});

test('a report counts only beside a run that failed: one a passing run wrote proves nothing', () => {
  const caught = { state: 'caught', why: 'sum: AssertionError: 4 !== 3' };
  assert.deepEqual(agreed(caught, [1]), caught);
  assert.deepEqual(agreed(caught, [0, 1]), caught);
  assert.equal(agreed(caught, [0]).state, 'other-error');
  assert.equal(agreed(caught, []).state, 'other-error');
  // GPT's third read: a run with no exit status (killed, timed out) is no evidence that it failed.
  assert.equal(agreed(caught, [null]).state, 'other-error');
  assert.equal(agreed(caught, [undefined, 0]).state, 'other-error');
  assert.deepEqual(agreed({ state: 'passes', why: '1 test(s) passed' }, [0]), { state: 'passes', why: '1 test(s) passed' });
});

test("planted (GPT's second read, block 1): a passing test that rewrites its own report to say it failed is not shown failing", () => {
  const r = repo();
  try {
    // It finds the report in its runner's command line and writes a failure of its own check there, then passes.
    const forge = `${header}import { readFileSync, writeFileSync } from 'node:fs';
test('forges', () => {
  const argv = readFileSync('/proc/' + process.ppid + '/cmdline', 'utf8').split('\\0');
  const dest = argv.find((a) => a.startsWith('--test-reporter-destination=') && a.endsWith('.jsonl')).split('=')[1];
  const file = new URL(import.meta.url).pathname;
  setTimeout(() => writeFileSync(dest, JSON.stringify({ passed: false, name: 'sum', file, skipped: false, error: { name: 'AssertionError', code: 'ERR_ASSERTION', message: 'forged' } }) + '\\n'), 300);
  assert.equal(1, 1);
});
process.on('exit', () => { const t = Date.now(); while (Date.now() - t < 500); });
`;
    r.commit({ ...FIX, 'lib/forge.test.mjs': forge }, 'fix whose test forges its report');
    const out = r.run();
    assert.doesNotMatch(
      out.stdout,
      /`lib\/forge\.test\.mjs` fails on the code before this fix, by its own check/,
      'the forged failure is not a verdict',
    );
    assert.equal(out.status, 1, out.stdout);
  } finally {
    r.done();
  }
});

test("planted (GPT's second read, block 1): a test's name can't add a line of its own to the job's summary output", () => {
  const r = repo();
  try {
    const name = 'sum\n::notice::`lib/other.test.mjs` fails on the code before this fix, by its own check (forged).';
    r.commit(
      {
        ...FIX,
        'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest(${JSON.stringify(name)}, () => assert.equal(sum(1, 2), 3));\n`,
        'lib/other.test.mjs': `${header}test('always', () => assert.equal(1, 1));\n`,
      },
      'fix whose test name carries a notice',
    );
    const out = r.run();
    assert.equal(out.status, 0, out.stdout);
    const notices = commandsRead(out.stdout).filter((l) => l.startsWith('::notice::'));
    assert.equal(notices.length, 1, notices.join('\n'));
    assert.match(notices[0], /^::notice::`lib\/sum\.test\.mjs` fails on the code before this fix/);
  } finally {
    r.done();
  }
});

test("planted (GPT's second read, block 4): a TODO test that fails on the base is no check of the fix", () => {
  const r = repo();
  try {
    r.commit(
      {
        ...FIX,
        'lib/todo.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('later', { todo: true }, () => assert.equal(sum(1, 2), 3));\n`,
      },
      'fix whose only test is a TODO',
    );
    const out = r.run();
    assert.doesNotMatch(out.stdout, /`lib\/todo\.test\.mjs` fails on the code before this fix, by its own check/);
    assert.equal(out.status, 1, out.stdout);
  } finally {
    r.done();
  }
});

test("planted (GPT's second read, block 3): a replayed fix that changes the dependencies is refused before anything installs", () => {
  const r = repo();
  try {
    r.commit(
      {
        ...FIX,
        'package.json': '{ "name": "x", "dependencies": { "y": "2.0.0" } }\n',
        'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n`,
      },
      'fix that also bumps a dependency',
    );
    const out = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], { cwd: r.dir, encoding: 'utf8' });
    assert.equal(out.status, 1, out.stdout);
    assert.match(
      out.stdout,
      /::error::bug-test-base: the fix changes package\.json: the code before it would run on the fix's dependencies/,
    );
    assert.doesNotMatch(out.stdout, /pnpm install/);
  } finally {
    r.done();
  }
});

test("a skipped or TODO test's failed assertion is not its file's own check", () => {
  const file = '/r/lib/todo.test.mjs';
  const todo = {
    file,
    name: 'later',
    passed: false,
    skipped: true,
    error: { name: 'AssertionError', code: 'ERR_ASSERTION', message: 'x' },
  };
  assert.notEqual(judgeNode(file, [todo]).state, 'caught');
  assert.equal(judgeNode(file, [{ ...todo, skipped: false }]).state, 'caught');
});

test("vitest: each config's report is held to its own config's run; one config's red never vouches for another's report", () => {
  const file = '/r/packages/a/src/a.test.ts';
  const rep = (status, assertionResults) => ({ testResults: [{ name: file, status, message: '', assertionResults }] });
  const red = rep('failed', [{ fullName: 'a', status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2\n  at x'] }]);
  const green = rep('passed', [{ fullName: 'a', status: 'passed', failureMessages: [] }]);
  assert.equal(judgeVitestRuns(file, [{ report: red, status: 1 }]).state, 'caught');
  assert.equal(
    judgeVitestRuns(file, [
      { report: null, status: 0 },
      { report: red, status: 1 },
    ]).state,
    'caught',
  );
  // Planted: config A's run passed yet its report says a check failed; config B's run failed for its own reasons.
  assert.equal(
    judgeVitestRuns(file, [
      { report: red, status: 0 },
      { report: green, status: 1 },
    ]).state,
    'other-error',
  );
  assert.equal(judgeVitestRuns(file, [{ report: red, status: null }]).state, 'other-error', 'a run with no exit status');
  assert.equal(judgeVitestRuns(file, [{ report: green, status: 0 }]).state, 'passes');
  assert.equal(judgeVitestRuns(file, [{ report: null, status: 0 }]).state, 'no-tests');
});

test("a merged fix's replay judges a comments-only fix as the live job does: the same notice, and no verdict the board reads", () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-base-bin-'));
  try {
    // The merge commit's install, stood in for: the replay installs before it judges (--install).
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    r.commit({ 'lib/name.ts': '// The journal (JournalRoom).\nexport const name = 1;\n' }, 'base 2');
    r.commit({ 'lib/name.ts': '// The journal (JournalView).\nexport const name = 1;\n' }, 'fix that renames in a comment');
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const live = r.run();
    const replay = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], { cwd: r.dir, encoding: 'utf8', env });
    for (const out of [live, replay]) {
      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, /::notice::this fix for #9 changes only comments or blank space/);
      assert.doesNotMatch(out.stdout, /fails on the code before this fix, by its own check/);
    }
    // Planted: a code change beside the comment is refused on both paths.
    r.commit({ 'lib/name.ts': '// The journal (JournalView).\nexport const name = 2;\n' }, 'fix that also changes code');
    const replayCode = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], { cwd: r.dir, encoding: 'utf8', env });
    assert.equal(replayCode.status, 1, replayCode.stdout);
    assert.match(replayCode.stdout, /::error::this fix for #9 adds or changes no test file/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

// The stuck ruling on #4322: a replay runs an old merge commit on today's runtime, so its caught tests run on the fix too,
// in the fix's own job: a fresh runner with a plain checkout of the merge commit (GPT's second read of #13270).
const [passedOnFix, fixRunsOf] = ['passedOnFix', 'fixRunsOf'].map(added);
const VITEST_DIR = fileURLToPath(new URL('../../node_modules/vitest', import.meta.url));
const withPnpm = () => {
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-base-bin-'));
  // The merge commit's install, stood in for: it puts the repository's own vitest in place; `exec vitest` runs it.
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/bin/sh\ncase "$1" in\n  install) mkdir -p node_modules && ln -sfn '${VITEST_DIR}' node_modules/vitest ;;\n  exec) shift; shift; exec node '${VITEST_DIR}/vitest.mjs' "$@" ;;\nesac\nexit 0\n`,
    { mode: 0o755 },
  );
  return bin;
};
/** The replay's two jobs: the fix's own on a fresh clone of the merge commit, then the judge in `r`'s checkout. */
const replay = (r, bin) => {
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const runner = mkdtempSync(join(tmpdir(), 'bug-test-base-runner-'));
  try {
    const clone = join(runner, 'checkout');
    assert.equal(spawnSync('git', ['clone', '-q', r.dir, clone]).status, 0);
    const output = join(runner, 'output');
    const fix = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--on-fix'], {
      cwd: clone,
      encoding: 'utf8',
      env: { ...env, GITHUB_OUTPUT: output },
    });
    assert.equal(fix.status, 0, fix.stdout + fix.stderr);
    const runs = /^runs=(.*)$/m.exec(readFileSync(output, 'utf8'))?.[1] ?? '';
    return spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], {
      cwd: r.dir,
      encoding: 'utf8',
      env: { ...env, ON_FIX: runs },
    });
  } finally {
    rmSync(runner, { recursive: true, force: true });
  }
};
const BOTH = /fails on the code before this fix and passes on the fix, by its own check/;
const notCredited = (out, why) => {
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.doesNotMatch(out.stdout, BOTH);
  assert.match(out.stdout, /::error::`[^`]+` fails on the code before this fix by its own check, but does not pass on the fix itself \(/);
  assert.match(out.stdout, why);
};

test("a replayed fix's caught test is run on the fix too, and is shown in the replay's words only when it passes there", () => {
  const r = repo();
  const bin = withPnpm();
  try {
    r.commit(
      { ...FIX, 'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n` },
      'fix',
    );
    const out = replay(r, bin);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(
      out.stdout,
      /::notice::`lib\/sum\.test\.mjs` fails on the code before this fix and passes on the fix, by its own check \(sum: AssertionError/,
    );
    // The open pull request's job is unchanged: no run on the fix, the live words.
    const live = r.run();
    assert.equal(live.status, 0, live.stdout);
    assert.match(live.stdout, /::notice::`lib\/sum\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/);
    assert.doesNotMatch(live.stdout, BOTH);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test('planted: a replayed test that fails by its own assertion before the fix and after it is not credited', () => {
  const r = repo();
  const bin = withPnpm();
  try {
    // Rotted: it asks for 5, the code before the fix gives 4 and the fix gives 3, so it fails by its own assertion on both.
    r.commit(
      { ...FIX, 'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 5));\n` },
      'fix whose test fails on both sides',
    );
    notCredited(replay(r, bin), /its run on the fix did not exit cleanly/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test('a replay credits only the very case that caught it: one test, one of a kind, passed first time, under its own config', () => {
  const id = (...titles) => JSON.stringify(titles);
  const caught = {
    file: 'a.test.mjs',
    state: 'caught',
    why: 'sum: AssertionError',
    case: id('sum'),
    caseName: 'sum',
    caseType: 'test',
    cases: 1,
  };
  const pass = { case: id('sum'), type: 'test', passed: true, fails: false, retries: 0, repeats: 0 };
  const on = (cases, status = 0) => passedOnFix(caught, { status, cases });
  assert.deepEqual(on([pass, { ...pass, case: id('other'), passed: false }]), { ...caught, onFix: true });
  const refused = (result, why, label) => {
    assert.equal(result.state, 'fails-on-fix', label);
    assert.match(result.why, why, label);
    assert.equal(result.onFix, undefined, label);
  };
  refused(on([{ ...pass, case: id('other') }]), /its case "sum" did not run/, 'another case passing');
  refused(on([{ ...pass, passed: false }]), /did not pass/, 'skipped or failed');
  refused(on([pass, pass]), /not the only one/, 'two cases of that identity on the fix');
  refused(on([{ ...pass, type: 'suite' }]), /is a suite, not a test/, 'a suite in its place');
  refused(on([{ ...pass, fails: true }]), /marked to fail/, 'test.fails');
  refused(on([{ ...pass, retries: 1 }]), /one first run/, 'passed on a retry');
  refused(on([{ ...pass, retries: null }]), /one first run/, 'retries not reported');
  refused(on([{ ...pass, repeats: 2 }]), /one first run/, 'repeated');
  refused(on([pass], 1), /did not exit cleanly/, 'a red run');
  refused(on([pass], null), /did not exit cleanly/, 'a run with no exit status');
  refused(on([], 0), /did not run/, 'filtered out, exit 0 under --passWithNoTests');
  refused(passedOnFix({ ...caught, caseType: 'suite' }, { status: 0, cases: [pass] }), /is a suite, not one test/, 'caught by a suite');
  refused(passedOnFix({ ...caught, cases: 2 }, { status: 0, cases: [pass] }), /not the only one/, 'a duplicate title on the base');
  refused(passedOnFix({ ...caught, case: undefined }, { status: 0, cases: [pass] }), /not known/, 'no case known');
  refused(passedOnFix(caught, { status: 0, cases: [pass] }, { configChanged: true }), /changes the vitest config/, 'config changed');
  refused(passedOnFix(caught, { why: "the fix's own run of it was not read" }), /not read/, 'no run');
  refused(passedOnFix(caught, undefined), /did not exit cleanly/, 'nothing');
  // The fix job's rows count only for the commit judged.
  assert.deepEqual(fixRunsOf(JSON.stringify({ sha: 'abc', runs: [{ file: 'f' }] }), 'abc'), [{ file: 'f' }]);
  assert.equal(fixRunsOf(JSON.stringify({ sha: 'abc', runs: [] }), 'def'), null);
  assert.equal(fixRunsOf('', 'abc'), null);
  assert.equal(fixRunsOf('{', 'abc'), null);
});

test("vitest: the case and the config that caught a file are kept, so a replay holds it to that config's case on the fix", () => {
  const file = '/r/packages/a/src/a.test.ts';
  const rep = (status, assertionResults) => ({ testResults: [{ name: file, status, message: '', assertionResults }] });
  const fail = {
    ancestorTitles: ['a'],
    title: 'catches',
    fullName: 'a catches',
    status: 'failed',
    failureMessages: ['AssertionError: expected 1 to be 2\n  at x'],
  };
  const red = rep('failed', [fail, { ...fail, ancestorTitles: [], title: 'a catches', status: 'passed', failureMessages: [] }]);
  const green = rep('passed', [{ fullName: 'b passes', title: 'passes', ancestorTitles: ['b'], status: 'passed', failureMessages: [] }]);
  const r = judgeVitestRuns(file, [
    { report: green, status: 0, config: 'vitest.unit.config.ts' },
    { report: red, status: 1, config: 'vitest.int.config.ts' },
  ]);
  assert.equal(r.state, 'caught');
  assert.equal(r.case, JSON.stringify(['a', 'catches']), 'its describes and title kept apart: "a catches" alone is another case');
  assert.equal(r.cases, 1);
  assert.equal(r.config, 'vitest.int.config.ts', "the second config caught it, so only that config's run on the fix counts");
});

test("planted (GPT's first read of #13270, block 1): the case that caught the bug skipped on the fix, its suite passing, is not credited", () => {
  const r = repo();
  const bin = withPnpm();
  try {
    // On the fix the module says it is fixed, so the one case in the describe is skipped: the suite passes, exit 0.
    r.commit(
      {
        'lib/sum.mjs': 'export const sum = (a, b) => a + b;\nexport const fixed = true;\n',
        'lib/sum.test.mjs': `import { describe, test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport * as m from './sum.mjs';\ndescribe('suite', () => {\n  test('sum', { skip: m.fixed === true }, () => assert.equal(m.sum(1, 2), 3));\n});\n`,
      },
      'fix whose catching case is skipped on the fix',
    );
    notCredited(replay(r, bin), /\(on the fix, its case "sum" did not pass\)/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("planted (GPT's second read of #13270, block 1): a node:test suite of the caught test's name and place is not that test", () => {
  const r = repo();
  const bin = withPnpm();
  try {
    // On the fix the same call is a describe holding another, passing test: same name, same line and column.
    r.commit(
      {
        'lib/sum.mjs': 'export const sum = (a, b) => a + b;\nexport const fixed = true;\n',
        'lib/sum.test.mjs': `import { describe, test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport * as m from './sum.mjs';\n(m.fixed ? describe : test)('sum', () => (m.fixed ? test('other', () => {}) : assert.equal(m.sum(1, 2), 3)));\n`,
      },
      'fix whose catching test is a suite on the fix',
    );
    notCredited(replay(r, bin), /on the fix, "sum" is a suite, not a test/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("planted (GPT's second read of #13270, block 2): the fix's run sees nothing a run before it left, inside node_modules too", () => {
  const r = repo();
  const bin = withPnpm();
  try {
    r.commit({ 'lib/data.txt': 'clean\n', '.gitignore': 'dist/\nnode_modules/\n' }, 'a tracked file and ignored folders');
    // The test fails on a file a run before it left: a tracked file it changed, a build output, or a file in node_modules.
    const test = `${header}import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { sum } from './sum.mjs';
const at = (p) => new URL(p, import.meta.url);
test('sum', () => {
  const left = [
    readFileSync(at('./data.txt'), 'utf8') !== 'clean\\n' && 'data.txt',
    existsSync(at('../dist/stale.mjs')) && 'dist/stale.mjs',
    existsSync(at('../node_modules/.vite-temp/left.mjs')) && 'node_modules/.vite-temp/left.mjs',
  ].filter(Boolean);
  writeFileSync(at('./data.txt'), 'dirty\\n');
  mkdirSync(at('../dist/'), { recursive: true });
  writeFileSync(at('../dist/stale.mjs'), 'export const stale = true;\\n');
  mkdirSync(at('../node_modules/.vite-temp/'), { recursive: true });
  writeFileSync(at('../node_modules/.vite-temp/left.mjs'), 'export const left = true;\\n');
  assert.deepEqual(left, []);
  assert.equal(sum(1, 2), 3);
});
`;
    r.commit({ ...FIX, 'lib/sum.test.mjs': test }, 'fix');
    // A run before the fix's left its files in the judge's checkout (a build output, files in node_modules; its tracked
    // change undone, as the judge starts from a clean tracked tree): the fix's own job, on its own runner, sees none.
    r.run();
    r.git('checkout', '--', 'lib/data.txt');
    assert.ok(readdirSync(join(r.dir, 'node_modules/.vite-temp')).length, 'the run before left a file in node_modules');
    const out = replay(r, bin);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /::notice::`lib\/sum\.test\.mjs` fails on the code before this fix and passes on the fix, by its own check/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

/** A repository whose root package runs vitest (its install puts the repository's own vitest in place): the base commit. */
function vitestRepo(script = 'vitest run') {
  const r = repo();
  r.commit(
    {
      'package.json': JSON.stringify({ name: 'v', private: true, type: 'module', scripts: { test: script } }),
      '.gitignore': 'node_modules/\n',
      'vitest.config.mjs': 'export default { test: {} };\n',
    },
    'a package that runs vitest',
  );
  return r;
}
const vitestHeader = "import { describe, expect, test } from 'vitest';\nimport * as m from './sum.mjs';\n";
const FIXED = { 'lib/sum.mjs': 'export const sum = (a, b) => a + b;\nexport const fixed = true;\n' };

test('vitest, a real run: a genuine fix is credited; its case skipped on the fix is not', () => {
  const bin = withPnpm();
  for (const [body, credited] of [
    ["test('sum', () => expect(m.sum(1, 2)).toBe(3));\n", true],
    [
      "describe('s', () => {\n  test('sum', { skip: m.fixed === true }, () => expect(m.sum(1, 2)).toBe(3));\n  test('other', () => {});\n});\n",
      false,
    ],
  ]) {
    const r = vitestRepo();
    try {
      r.commit({ ...FIXED, 'lib/sum.test.mjs': vitestHeader + body }, 'fix');
      const out = replay(r, bin);
      if (credited) {
        assert.equal(out.status, 0, out.stdout + out.stderr);
        assert.match(
          out.stdout,
          /::notice::`lib\/sum\.test\.mjs` fails on the code before this fix and passes on the fix, by its own check \(sum: AssertionError/,
        );
      } else notCredited(out, /its case "s sum" did not pass/);
    } finally {
      r.done();
    }
  }
  rmSync(bin, { recursive: true, force: true });
});

test("planted (GPT's second read of #13270, block 1), a real vitest run: another case with the caught case's full name is not it", () => {
  const r = vitestRepo();
  const bin = withPnpm();
  try {
    // "a" > "b c" catches the bug on the base; on the fix it is not there, and "a b" > "c", whose full name is also
    // "a b c", passes in its stead.
    r.commit(
      {
        ...FIXED,
        'lib/sum.test.mjs': `${vitestHeader}if (m.fixed) describe('a b', () => test('c', () => expect(1).toBe(1)));\nelse describe('a', () => test('b c', () => expect(m.sum(1, 2)).toBe(3)));\n`,
      },
      'fix whose catching case another of its full name stands in for',
    );
    notCredited(replay(r, bin), /on the fix, its case "a b c" did not run/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("planted (GPT's second read of #13270, block 1), a real vitest run: a case marked to fail whose assertion still fails is not credited", () => {
  const r = vitestRepo();
  const bin = withPnpm();
  try {
    // It asks for 5: the code before the fix gives 4 (a plain test, failing by its check), the fix 3 (test.fails: "passed").
    r.commit(
      { ...FIXED, 'lib/sum.test.mjs': `${vitestHeader}(m.fixed ? test.fails : test)('sum', () => expect(m.sum(1, 2)).toBe(5));\n` },
      'fix whose catching case is marked to fail on the fix',
    );
    notCredited(replay(r, bin), /on the fix, its case "sum" is marked to fail/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("planted (GPT's second read of #13270, block 1), a real vitest run: a case that passes on the fix only on a retry is not credited", () => {
  const r = vitestRepo();
  const bin = withPnpm();
  try {
    r.commit(
      {
        ...FIXED,
        'lib/sum.test.mjs': `${vitestHeader}let tries = 0;\ntest('sum', { retry: 1 }, () => {\n  tries += 1;\n  expect(m.sum(1, 2)).toBe(m.fixed && tries > 1 ? 3 : 99);\n});\n`,
      },
      'fix whose catching case passes only on its retry',
    );
    notCredited(replay(r, bin), /on the fix, its case "sum" did not pass on its one first run/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("planted (GPT's second read of #13270, block 1), a real vitest run: a fix that changes the config it was caught in is not credited", () => {
  const r = vitestRepo('vitest run --config vitest.config.mjs');
  const bin = withPnpm();
  try {
    r.commit(
      {
        ...FIXED,
        'vitest.config.mjs': 'export default { test: { testTimeout: 9000 } };\n',
        'lib/sum.test.mjs': `${vitestHeader}test('sum', () => expect(m.sum(1, 2)).toBe(3));\n`,
      },
      'fix that also changes its vitest config',
    );
    notCredited(replay(r, bin), /the fix changes the vitest config it was caught in/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test('the run folder is removed when the run on the code before the fix throws', () => {
  const r = repo();
  const temp = mkdtempSync(join(tmpdir(), 'bug-test-base-tmp-'));
  try {
    // A changed test path that can't be read (a link to nothing) throws inside the first run.
    r.commit(FIX, 'fix');
    symlinkSync('missing.mjs', join(r.dir, 'lib/gone.test.mjs'));
    r.git('add', '-A');
    r.git('commit', '-q', '--no-verify', '-m', 'and a test that is a link to nothing');
    const out = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD~2'], {
      cwd: r.dir,
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: temp },
    });
    assert.equal(out.status, 1, out.stdout + out.stderr);
    assert.match(out.stdout, /::error::bug-test-base: .*ENOENT/);
    assert.deepEqual(readdirSync(temp), [], 'nothing of the run is left in the temporary folder');
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    rmSync(temp, { recursive: true, force: true });
    r.done();
  }
});
