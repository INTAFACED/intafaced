import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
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

const added =
  (name) =>
  (...args) => {
    assert.equal(typeof script[name], 'function', `bug-test-base.mjs has no ${name}`);
    return script[name](...args);
  };
const [
  agreed,
  bugsOf,
  closerOf,
  closerQuery,
  commandData,
  isDependencyFile,
  judgeVitestRuns,
  mergedFix,
  foundFix,
  foundVerdict,
  whichOutputs,
] = [
  'agreed',
  'bugsOf',
  'closerOf',
  'closerQuery',
  'commandData',
  'isDependencyFile',
  'judgeVitestRuns',
  'mergedFix',
  'foundFix',
  'foundVerdict',
  'whichOutputs',
].map(added);

const SCRIPT = fileURLToPath(new URL('./bug-test-base.mjs', import.meta.url));

test('the bug a pull request fixes: its closing words, then its claim branch, once each', () => {
  assert.deepEqual(bugCandidates({ body: 'Fixes #11106.\n\nAlso closes #12, resolves: #12', headRef: 'fix/11106' }), [11106, 12]);
  assert.deepEqual(bugCandidates({ body: 'Fixed INTAFACED/intafaced#7', headRef: 't3/x' }), [7]);
  assert.deepEqual(bugCandidates({ body: 'see #5, part of #6', headRef: 'fix/ps-4100' }), []);
  assert.deepEqual(bugCandidates({ body: null, headRef: 'fix/11267' }), [11267]);
});

test('a claim branch with words after its number names the bug: fix/<n>-<words> and fix/<n>/<words>', () => {
  assert.deepEqual(bugCandidates({ body: '', headRef: 'fix/12398-edge' }), [12398]);
  assert.deepEqual(bugCandidates({ body: 'See #1.', headRef: 'fix/12374-oco-expiry' }), [12374]);
  assert.deepEqual(bugCandidates({ body: null, headRef: 'fix/12339/notes' }), [12339]);
  assert.deepEqual(bugCandidates({ body: 'Fixes #12398', headRef: 'fix/12398-edge' }), [12398]);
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

test('every candidate that is a bug, in order; one that cannot be read is a bug too, and the rest are still read', async () => {
  const answer = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
  const issues = {
    1: answer({ labels: [{ name: 'bug' }] }),
    2: answer({ labels: [{ name: 'hunt' }] }),
    3: answer({ labels: ['bug'] }),
    4: answer({}, false, 502),
    5: answer({ labels: [{ name: 'bug' }], pull_request: {} }),
    6: answer({ labels: [{ name: 'bug' }] }),
  };
  const warned = [];
  assert.deepEqual(
    await bugsOf(
      [1, 2, 3, 4, 5, 6],
      async (n) => issues[n],
      (l) => warned.push(l),
    ),
    ['1', '3', '4', '6'],
  );
  assert.deepEqual(warned, ['could not read #4 (GitHub answered 502); the bug test runs for it']);
  assert.deepEqual(await bugsOf([2, 5], async (n) => issues[n]), []);
  assert.equal(await bugOf([2, 3, 6], async (n) => issues[n]), '3');
});

test("--which names each bug in its own judging step's slot, and refuses more bugs than ci.yml has steps", () => {
  assert.deepEqual(whichOutputs(['14294', '12', '7']).lines, ['issue=14294', 'issue_2=12', 'issue_3=7', 'issue_4=', 'issue_5=']);
  assert.deepEqual(whichOutputs(['14294'], { evm: false, java: false }).lines, [
    'issue=14294',
    'issue_2=',
    'issue_3=',
    'issue_4=',
    'issue_5=',
    'evm=false',
    'java=false',
  ]);
  assert.deepEqual(whichOutputs([]).lines, ['issue=', 'issue_2=', 'issue_3=', 'issue_4=', 'issue_5=']);
  assert.equal(whichOutputs(['1', '2', '3', '4', '5']).refusal, undefined);
  const six = whichOutputs(['1', '2', '3', '4', '5', '6']);
  assert.equal(six.lines, undefined);
  assert.match(six.refusal, /fixes 6 bugs \(#1, #2, #3, #4, #5, #6\).*at most 5.*split it/);
  assert.deepEqual(script.infraNeeds(['apps/customer/src/a.tsx', 'packages/ui/src/b.ts', 'docs/x.md']), { evm: false, java: false });
  assert.deepEqual(script.infraNeeds(['services/svc-trade/src/a.ts']), { evm: true, java: true });
  assert.deepEqual(script.infraNeeds(['packages/sbe-codec/src/a.ts']), { evm: true, java: true });
  assert.deepEqual(script.infraNeeds([]), { evm: true, java: true });
});

test("GitHub's closing links: the pull request's own, then those of a pull request it names (#12479's shape)", async () => {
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
    'apps/customer/render-record/login.html',
    'tooling/ci/fixtures/case.json',
    'tooling/ci/test-catches.json',
    'apps/customer/src/features/trade/screen/perps/testing/desk-render.test-util.tsx',
    'apps/customer/src/features/trade/screen/perps/testing/desk-fit.test-util.mjs',
    'apps/customer/src/shared/recorded-venue.testkit.ts',
  ])
    assert.equal(isTestPath(p), true, p);
  assert.equal(kindOf('apps/customer/src/shared/recorded-venue.testkit.ts', "import { it } from 'vitest';", {}), null);
  for (const p of [
    'packages/a/src/x.ts',
    'packages/venue-hyperliquid/recordings/order.json',
    'packages/ledger-client/src/testing/conformance.ts',
    'services/svc-identity/src/ledger-door-fake.ts',
    'packages/a/src/testkit.ts',
    '.github/workflows/ci.yml',
    'tooling/ci/test-catches.mjs',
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
  assert.equal(judgeVitest(vitestFile, [null, { testResults: [] }, passes]).state, 'passes');
  assert.equal(judgeVitest(vitestFile, [{ testResults: [{ ...caught.testResults[0], name: `${vitestFile}x` }] }]).state, 'no-tests');
});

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
    test: 'r',
    why: "r: Error: expected TradeError: A venue file is not corrected { code: 'a' } to match object { code: 'b' }",
  });
  assert.equal(one(asyncFail("Error: expected [Function] to throw error including 'y' but got 'x'", '__VITEST_REJECTS__')).state, 'caught');
  assert.equal(one(asyncFail('Error: promise resolved "1" instead of rejecting', '__VITEST_REJECTS__')).state, 'caught');
  assert.equal(one(asyncFail('Error: expected 1 to be 2 // Object.is equality', '__VITEST_RESOLVES__')).state, 'caught');
  assert.equal(
    one(asyncFail('Error: promise rejected "TypeError: b is not a function" instead of resolving', '__VITEST_RESOLVES__')).state,
    'other-error',
  );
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
  const property = (cause) => ({
    passed: false,
    name: 'p',
    file: f,
    skipped: false,
    error: { name: 'Error', code: null, message: 'Property failed after 3 tests', cause },
  });
  assert.deepEqual(judgeNode(f, [property({ name: 'AssertionError', code: 'ERR_ASSERTION', message: 'x' })]), {
    state: 'caught',
    test: 'p',
    why: 'p: Error: Property failed after 3 tests',
  });
  assert.equal(judgeNode(f, [property({ name: 'TypeError', code: null, message: 'no' })]).state, 'other-error');
  assert.equal(judgeNode(f, [property({ name: 'Error', code: 'ERR_MODULE_NOT_FOUND', message: 'gone' })]).state, 'other-error');
  assert.equal(judgeNode(f, [property(null)]).state, 'other-error');
  assert.equal(judgeNode(f, [property(undefined)]).state, 'other-error');
  const other = property({ name: 'AssertionError', code: 'ERR_ASSERTION', message: 'x' });
  other.error.message = 'Something else';
  assert.equal(judgeNode(f, [other]).state, 'other-error');
});

test("node:test, through the reporter: a failed assert.equal whose actual holds functions is the test's own check (#11944)", () => {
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
      cause: null,
    });
    assert.equal(judgeNode(file, lines).state, 'caught');
    {
      const fc = JSON.stringify(import.meta.resolve('fast-check'));
      const header = ["import test from 'node:test';", "import assert from 'node:assert/strict';", `import fc from ${fc};`];
      const file = join(dir, 'p.test.mjs');
      writeFileSync(
        file,
        [
          ...header,
          "test('assertion', () => fc.assert(fc.property(fc.integer(), (n) => assert.equal(n, n + 1))));",
          "test('reported', () => fc.assert(fc.property(fc.integer(), (n) => assert.equal(n, n + 1)), { includeErrorInReport: true }));",
          "test('typeerror', () => fc.assert(fc.property(fc.integer(), (n) => null[n])));",
          "test('typeerror reported', () => fc.assert(fc.property(fc.integer(), (n) => null[n]), { includeErrorInReport: true }));",
          "test('false', () => fc.assert(fc.property(fc.integer(), () => false)));",
          "test('import', () => fc.assert(fc.asyncProperty(fc.integer(), async () => { await import('./missing.mjs'); })));",
          '',
        ].join('\n'),
      );
      const broken = join(dir, 'b.test.mjs');
      writeFileSync(
        broken,
        [
          ...header,
          "import { gone } from './missing.mjs';",
          "test('b', () => fc.assert(fc.property(fc.integer(), () => assert.ok(gone))));",
          '',
        ].join('\n'),
      );
      const reporter = fileURLToPath(new URL('./bug-test-base-reporter.mjs', import.meta.url));
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const lines = (f) => {
        const out = join(dir, `${f.split('/').at(-1)}.jsonl`);
        spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, `--test-reporter-destination=${out}`, f], {
          encoding: 'utf8',
          env,
        });
        return readFileSync(out, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l));
      };
      const all = lines(file);
      const judged = (name) =>
        judgeNode(
          file,
          all.filter((l) => l.name === name),
        );
      assert.deepEqual(judged('assertion'), { state: 'caught', test: 'assertion', why: 'assertion: Error: Property failed after 1 tests' });
      assert.equal(judged('reported').state, 'caught');
      assert.equal(judged('typeerror').state, 'other-error');
      assert.equal(judged('typeerror reported').state, 'other-error');
      assert.equal(judged('false').state, 'other-error');
      assert.equal(judged('import').state, 'other-error');
      assert.equal(judgeNode(broken, lines(broken)).state, 'not-loaded');
      const notice = script
        .foundVerdict({
          issue: 9,
          sha: 'abc',
          before: [{ file: 'p.test.mjs', ...judged('assertion') }],
          after: [{ file: 'p.test.mjs', state: 'passes', passed: ['assertion'], statuses: [0] }],
        })
        .lines.find((l) => l.level === 'notice');
      assert.match(notice.text, /by its own check \(.*: Error: Property failed after \d+ tests?\)\.$/, 'the words property.mjs counts');
    }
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

test('a change of generated lists alone is proven by their own check; any other file, or an added or deleted list, is not', () => {
  const J = 'docs/roadmap/journeys.json';
  const S = 'docs/roadmap/slices.json';
  const [check] = generatedProof([{ status: 'M', path: J }]);
  assert.match(check, /roadmap\.mjs --check.*Journey words workflow/);
  const [guard] = generatedProof([{ status: 'M', path: S }]);
  assert.match(guard, /journey-list-guard\.mjs.*every slice a step names/);
  assert.deepEqual(
    generatedProof([
      { status: 'M', path: J },
      { status: 'M', path: S },
    ]),
    [check, guard],
  );
  for (const changed of [
    [],
    [{ status: 'M', path: 'docs/roadmap/launch-steps.json' }],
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

test('a helper under a tests/ folder the fix deletes comes back on the base, so the file importing it there still loads', () => {
  const r = repo();
  try {
    r.commit(
      {
        'lib/tests/routes.mjs': 'export const routes = 1;\n',
        'lib/rooms.mjs': "export { routes } from './tests/routes.mjs';\n",
      },
      'a helper re-exported from a tests folder',
    );
    r.git('rm', '-q', 'lib/tests/routes.mjs');
    r.commit(
      {
        'lib/rooms.mjs': 'export const routes = 2;\n',
        'lib/rooms.test.mjs': `${header}import { routes } from './rooms.mjs';\ntest('routes', () => assert.equal(routes, 2));\n`,
      },
      'fix: the helper moves into rooms.mjs',
    );
    const out = r.run();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /`lib\/rooms\.test\.mjs` fails on the code before this fix, by its own check/);
    assert.equal(r.git('status', '--porcelain'), '');
    assert.throws(() => readFileSync(join(r.dir, 'lib/tests/routes.mjs')), /ENOENT/, 'deleted again after the run');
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
    const java = 'services/svc-fix/src/test/java/io/intafaced/fix/FixAcceptorSessionTest.java';
    r.commit({ [java]: 'class FixAcceptorSessionTest {}\n' }, 'fix the java test');
    const javaOnly = r.run();
    assert.equal(javaOnly.status, 0, javaOnly.stdout);
    assert.match(javaOnly.stdout, /::notice::every file this fix for #9 changes is a test \(`services\/svc-fix\/src\/test\/java\//);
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
    r.commit({ ...FIX, 'lib/sum.test.mjs': `${header}test('two', () => assert.equal(2 + 0, 2));\n` }, 'fix the code too');
    const mixed = r.run();
    assert.equal(mixed.status, 1, mixed.stdout);
    assert.match(mixed.stdout, /::error::`lib\/sum\.test\.mjs` passes on the code before this fix, so it does not catch #9/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    r.done();
  }
});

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
    r.commit({ 'docs/roadmap/slices.json': '[{"id":"X-01"}]\n', ...FIX }, 'the list and code');
    const mixed = r.run();
    assert.equal(mixed.status, 1, mixed.stdout);
    assert.match(mixed.stdout, /::error::this fix for #9 adds or changes no test file/);
    assert.doesNotMatch(mixed.stdout, /generated list/);
    r.commit({ 'docs/roadmap/launch-steps.json': '{}\n' }, 'overrides');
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
  assert.match(tie({ closer: { commit: 'b'.repeat(40), repo: R } }).refusal, /last close names commit bbbbbbbbbbbb, not #11115/);
  assert.match(tie({ closer: { pr: 11116, repo: R } }).refusal, /last close names #11116, not #11115/);
  assert.match(tie({ closer: {} }).refusal, /names no commit or pull request/);
  assert.match(tie({ closer: { pr: 11115, repo: 'someone/else' } }).refusal, /names #11115 of someone\/else, not of INTAFACED\/intafaced/);
  assert.match(tie({ closer: { pr: 11115 } }).refusal, /of no named repository/);
  assert.match(tie({ closer: { commit: 'a'.repeat(40), repo: 'someone/else' } }).refusal, /of someone\/else/);
  assert.match(tie({ issue: { ...issue, state: 'open' } }).refusal, /is open/);
  assert.ok(tie({ pr: { ...pr, body: 'Fixes #11104', head: { ref: 'fix/11104' } }, closer: {} }).refusal);
  assert.match(tie({ pr: { ...pr, merged_at: null } }).refusal, /not merged/);
  assert.match(tie({ pr: { ...pr, base: { ref: 'next' } } }).refusal, /into next, not main/);
  assert.match(tie({ issue: { ...issue, labels: [] } }).refusal, /not a `bug` issue/);
  assert.match(tie({ issue: { ...issue, pull_request: {} } }).refusal, /not an issue/);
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
    assert.match(out.stdout, /`lib\/sum\.test\.mjs` fails on the code before this fix, by its own check \(sum: AssertionError/);
    assert.doesNotMatch(out.stdout, /by its own check \(sum: AssertionError[^\n]*GITHUB_/);
  } finally {
    r.done();
  }
});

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
  assert.equal(agreed(caught, [null]).state, 'other-error');
  assert.equal(agreed(caught, [undefined, 0]).state, 'other-error');
  assert.deepEqual(agreed({ state: 'passes', why: '1 test(s) passed' }, [0]), { state: 'passes', why: '1 test(s) passed' });
});

test("planted (GPT's second read, block 1): a passing test that rewrites its own report to say it failed is not shown failing", () => {
  const r = repo();
  try {
    const forge = `${header}import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
test('forges', () => {
  const argv = readFileSync('/proc/' + process.ppid + '/cmdline', 'utf8').split('\\0');
  const dest = argv.find((a) => a.startsWith('--test-reporter-destination=') && a.endsWith('.jsonl')).split('=')[1];
  const file = fileURLToPath(import.meta.url);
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

// Catches: runVitestPackage regressing to serial per-file tsc/vitest invocations or conflating one file's import error or failure with another file's verdict when batching.
test('vitest batching: multiple files in one package run one tsc probe and one vitest invocation per config while isolating verdicts', () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-batch-bin-'));
  const log = join(bin, 'calls.log');
  try {
    writeFileSync(
      join(bin, 'pnpm'),
      [
        '#!/bin/sh',
        `echo "$*" >> "${log}"`,
        'if [ "$1" = "turbo" ]; then exit 0; fi',
        'out=""',
        'files=""',
        'while [ $# -gt 0 ]; do',
        '  case "$1" in',
        '    --outputFile=*) out="${1#--outputFile=}" ;;',
        '    *.test.ts) files="$files $1" ;;',
        '  esac',
        '  shift',
        'done',
        "node -e '",
        'const fs = require("fs"), path = require("path");',
        'const out = process.argv[1], files = process.argv.slice(2);',
        'const testResults = files.map(f => {',
        '  const abs = path.resolve(f);',
        '  if (f.includes("catch")) return { name: abs, status: "failed", message: "", assertionResults: [{ fullName: "c", status: "failed", failureMessages: ["AssertionError: expected 1 to be 2\\n  at x"] }] };',
        '  return { name: abs, status: "passed", message: "", assertionResults: [{ fullName: "p", status: "passed", failureMessages: [] }] };',
        '});',
        'fs.writeFileSync(out, JSON.stringify({ testResults }));',
        'process.exit(testResults.some(t => t.status === "failed") ? 1 : 0);',
        '\' "$out" $files',
      ].join('\n'),
      { mode: 0o755 },
    );
    r.commit(
      {
        'apps/demo/package.json': JSON.stringify({ name: '@demo/app', scripts: { test: 'vitest run' } }),
        'apps/demo/tsconfig.json': JSON.stringify({ compilerOptions: { noEmit: true } }),
        'tooling/scripts/tsc.mjs': `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, 'tsc\\n');\nconsole.log("src/missing.test.ts(1,10): error TS2305: Module './x' has no exported member 'nope'.");\nprocess.exit(1);\n`,
        'apps/demo/src/x.ts': 'export const x = 1;\n',
      },
      'demo vitest package',
    );
    r.commit(
      {
        'apps/demo/src/x.ts': 'export const x = 2;\n',
        'apps/demo/src/missing.test.ts': "import { nope } from './x';\nexport const v = nope;\n",
        'apps/demo/src/catch.test.ts': "import { x } from './x';\nexport const v = x;\n",
        'apps/demo/src/pass.test.ts': "import { x } from './x';\nexport const v = x;\n",
      },
      'fix with three vitest files',
    );
    const out = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1'], {
      cwd: r.dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(calls.filter((l) => l === 'tsc').length, 1, `expected 1 batched tsc call, got: ${calls.join(' | ')}`);
    const vitestCalls = calls.filter((l) => l.startsWith('exec vitest run'));
    assert.equal(vitestCalls.length, 1, `expected 1 batched vitest call, got: ${vitestCalls.join(' | ')}`);
    assert.match(vitestCalls[0], /src\/catch\.test\.ts/);
    assert.match(vitestCalls[0], /src\/pass\.test\.ts/);
    assert.doesNotMatch(vitestCalls[0], /src\/missing\.test\.ts/);
    assert.match(out.stdout, /`apps\/demo\/src\/missing\.test\.ts` does not load on the code before this fix \(TS2305/);
    assert.match(out.stdout, /::notice::`apps\/demo\/src\/catch\.test\.ts` fails on the code before this fix, by its own check/);
    assert.match(out.stdout, /::warning::`apps\/demo\/src\/pass\.test\.ts` passes on the code before this fix/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("a merged fix's replay judges a comments-only fix as the live job does: the same notice, and no verdict the board reads", () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-base-bin-'));
  try {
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
    r.commit({ 'lib/name.ts': '// The journal (JournalView).\nexport const name = 2;\n' }, 'fix that also changes code');
    const replayCode = spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], { cwd: r.dir, encoding: 'utf8', env });
    assert.equal(replayCode.status, 1, replayCode.stdout);
    assert.match(replayCode.stdout, /::error::this fix for #9 adds or changes no test file/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("a merged fix's replay shows a test only when it fails on the code before the fix and passes on the fix", () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-base-bin-'));
  try {
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const replay = () =>
      spawnSync('node', [SCRIPT, '--issue', '9', '--base', 'HEAD^1', '--install'], { cwd: r.dir, encoding: 'utf8', env });
    r.commit(
      { ...FIX, 'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n` },
      'fix',
    );
    const good = replay();
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.match(
      good.stdout,
      /::notice::`lib\/sum\.test\.mjs` fails on the code before this fix and passes on the fix, by its own check \(sum: AssertionError/,
    );
    assert.equal(r.git('status', '--porcelain'), '');
    r.commit({ 'lib/sum.mjs': 'export const sum = (a, b) => a + b + 1;\n' }, 'base again');
    r.commit(
      {
        ...FIX,
        'lib/sum.test.mjs': `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 4));\ntest('fix', () => assert.equal(sum(1, 2), 3));\n`,
      },
      'fix whose test fails on both',
    );
    const rotted = replay();
    assert.equal(rotted.status, 1, rotted.stdout);
    assert.doesNotMatch(rotted.stdout, /passes on the fix, by its own check/);
    assert.match(
      rotted.stdout,
      /::error::`lib\/sum\.test\.mjs` fails on the code before this fix by its own check .*but it does not pass on the fix either/,
    );
    assert.doesNotMatch(r.run().stdout, /passes on the fix/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});

test("a later check is tied to its bug only by its merge commit's own words, and judged only on a found commit of main before it", () => {
  const pr = {
    number: 13084,
    merged_at: '2026-12-04T09:16:49Z',
    merge_commit_sha: 'a'.repeat(40),
    base: { ref: 'main' },
    changed_files: 1,
  };
  const issue = { number: 11346, state: 'closed', labels: [{ name: 'bug' }] };
  const files = [{ filename: 'apps/customer/src/app/home-own-wallet.dom.test.tsx', status: 'added' }];
  const found = { sha: 'f'.repeat(40), onMain: true, beforeMerge: true };
  const message = 'test(customer): Home reads a funded wallet as funded (#11346) (#13084)\n\nFixes #11346\n';
  const tie = (over = {}) => foundFix({ pr, issue, files, message, found, ...over });
  assert.deepEqual(tie(), { sha: 'f'.repeat(40), files: ['apps/customer/src/app/home-own-wallet.dom.test.tsx'] });
  assert.match(tie({ message: 'test: a check (#11346)' }).refusal, /does not say it fixes or closes #11346/);
  assert.match(tie({ message: 'Fixes #11347' }).refusal, /does not say it fixes or closes #11346/);
  assert.ok(tie({ message: '', pr: { ...pr, body: 'Fixes #11346' } }).refusal);
  assert.match(tie({ found: { ...found, onMain: false } }).refusal, /not on main's history/);
  assert.match(tie({ found: { ...found, beforeMerge: false } }).refusal, /not before #13084's merge/);
  assert.match(tie({ found: { sha: 'f1234' } }).refusal, /not a commit of this repository/);
  assert.match(tie({ pr: { ...pr, merged_at: null } }).refusal, /not merged/);
  assert.match(tie({ pr: { ...pr, base: { ref: 'next' } } }).refusal, /into next, not main/);
  assert.match(tie({ issue: { ...issue, state: 'open' } }).refusal, /is open/);
  assert.match(tie({ issue: { ...issue, labels: [] } }).refusal, /not a `bug` issue/);
  assert.match(
    tie({ pr: { ...pr, changed_files: 2 }, files: [...files, { filename: '.github/workflows/x.yml', status: 'added' }] }).refusal,
    /changes `\.github\/workflows\/x\.yml`/,
  );
  assert.match(tie({ files: [{ filename: 'apps/x/a.pw.mjs', status: 'added' }] }).refusal, /no test file that runs here/);
  assert.match(tie({ files: [{ ...files[0], status: 'removed' }] }).refusal, /no test file that runs here/);
  assert.match(tie({ pr: { ...pr, changed_files: 2 } }).refusal, /listed 1 of #13084's 2 changed files/);
});

test('the found-code verdict shows a check only when it fails on the found code by its own check and passes on main', () => {
  const sha = 'f'.repeat(40);
  const v = foundVerdict({
    issue: 9,
    sha,
    before: [
      { file: 'a.test.mjs', state: 'caught', test: 'sum', why: 'sum: AssertionError' },
      { file: 'b.test.mjs', state: 'caught', why: 'x: AssertionError' },
      { file: 'c.test.mjs', state: 'passes', why: '1 test(s) passed' },
      { file: 'd.test.mjs', state: 'not-loaded', why: 'no module' },
    ],
    after: [
      { file: 'a.test.mjs', state: 'passes', passed: ['sum'], statuses: [0], why: '1 test(s) passed' },
      { file: 'b.test.mjs', state: 'caught', why: 'x: AssertionError' },
      { file: 'c.test.mjs', state: 'passes', why: '1 test(s) passed' },
      { file: 'd.test.mjs', state: 'passes', why: '1 test(s) passed' },
    ],
  });
  assert.equal(v.ok, true);
  assert.deepEqual(
    v.lines.filter((l) => l.level === 'notice').map((l) => l.text),
    [`\`a.test.mjs\` fails on the code #9 was found on (${sha}) and passes on main, by its own check (sum: AssertionError).`],
  );
  assert.equal(v.lines.filter((l) => l.level === 'error').length, 3);
  assert.equal(foundVerdict({ issue: 9, sha, before: [{ file: 'c.test.mjs', state: 'passes', why: '' }], after: [] }).ok, false);
  const caught = [{ file: 'a.test.mjs', state: 'caught', test: 'sum', why: 'sum: AssertionError' }];
  const on = (after) =>
    foundVerdict({ issue: 9, sha, before: caught, after: [{ file: 'a.test.mjs', state: 'passes', why: '', ...after }] });
  assert.equal(on({ passed: ['smoke'], statuses: [0] }).ok, false, 'the caught test skipped on main');
  assert.equal(on({ passed: ['sum'], statuses: [1] }).ok, false, 'a pass from a run that exited nonzero');
  assert.equal(on({ passed: ['sum'], statuses: [0, null] }).ok, false, 'a run killed or timed out');
  assert.equal(on({ passed: ['sum'], statuses: [0] }).ok, true);
});

test('a later check replayed on the found commit: shown when it fails there and passes on main; a forged "before" commit shows nothing', () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), 'bug-test-base-bin-'));
  try {
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const found = r.git('rev-parse', 'HEAD').trim();
    r.commit(FIX, 'the fix, with no check of its own');
    const fixed = r.git('rev-parse', 'HEAD').trim();
    const check = 'lib/sum-later.test.mjs';
    r.commit(
      { [check]: `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n` },
      'the check, later',
    );
    const head = r.git('rev-parse', 'HEAD').trim();
    const replay = (at) =>
      spawnSync('node', [SCRIPT, '--issue', '9', '--found-code', at, '--files', check], { cwd: r.dir, encoding: 'utf8', env });
    const good = replay(found);
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.match(
      good.stdout,
      new RegExp(
        `::notice::\`lib/sum-later\\.test\\.mjs\` fails on the code #9 was found on \\(${found}\\) and passes on main, by its own check \\(sum: AssertionError`,
      ),
    );
    assert.equal(r.git('rev-parse', 'HEAD').trim(), head);
    assert.equal(r.git('status', '--porcelain'), '');
    const forged = replay(fixed);
    assert.equal(forged.status, 1, forged.stdout);
    assert.doesNotMatch(forged.stdout, /::notice::/);
    assert.match(forged.stdout, /::error::`lib\/sum-later\.test\.mjs` passes on the code #9 was found on/);
    assert.equal(r.git('rev-parse', 'HEAD').trim(), head);
    assert.equal(r.git('status', '--porcelain'), '');
    writeFileSync(join(r.dir, '.gitignore'), 'leftover.txt\n');
    r.commit(
      {
        '.gitignore': 'leftover.txt\n',
        [check]: `${header}import { existsSync, writeFileSync } from 'node:fs';\nimport { sum } from './sum.mjs';\ntest('sum', () => { if (sum(1, 2) !== 3) { writeFileSync('leftover.txt', 'x'); assert.equal(sum(1, 2), 3); } assert.ok(existsSync('leftover.txt')); });\n`,
      },
      'a check that leans on a leftover',
    );
    const leaned = replay(found);
    assert.equal(leaned.status, 1, leaned.stdout);
    assert.doesNotMatch(leaned.stdout, /::notice::/);
    r.commit(
      { [check]: `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 5));\n` },
      'a check that fails everywhere',
    );
    const both = replay(found);
    assert.equal(both.status, 1, both.stdout);
    assert.match(both.stdout, /::error::.*does not pass on main/);
    const job = [
      'ci/bug-test-base.mjs',
      'ci/bug-test-base-reporter.mjs',
      'ci/github-fetch.mjs',
      'ci/api-budget.mjs',
      'ci/api-count.mjs',
      'vitest/run-all.mjs',
    ];
    r.commit(
      {
        ...Object.fromEntries(job.map((p) => [`tooling/${p}`, readFileSync(join(SCRIPT, '..', '..', p), 'utf8')])),
        [check]: `${header}import { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n`,
      },
      'the job itself, after the found commit',
    );
    const own = spawnSync('node', [join(r.dir, 'tooling/ci/bug-test-base.mjs'), '--issue', '9', '--found-code', found, '--files', check], {
      cwd: r.dir,
      encoding: 'utf8',
      env,
    });
    assert.equal(own.status, 0, own.stdout + own.stderr);
    assert.match(own.stdout, /::notice::`lib\/sum-later\.test\.mjs` fails on the code #9 was found on/);
    assert.equal(r.git('status', '--porcelain'), '');
  } finally {
    rmSync(bin, { recursive: true, force: true });
    r.done();
  }
});
