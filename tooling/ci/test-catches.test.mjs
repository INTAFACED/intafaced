import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  casesInAnnotations,
  casesOf,
  failedInAnnotations,
  failedInLog,
  forward,
  freed,
  newest,
  renamesOf,
  testPatches,
  casesFixed,
  isFixSubject,
  renamedNow,
} from './test-catches.mjs';

test('annotations: a held vitest failure counts, an excused one does not', () => {
  const ann = [
    { path: 'services/svc-market/scripts/migrate.down.test.ts', title: 'x', message: 'AssertionError' },
    { path: 'services/svc-pay/src/a.test.ts', title: 'y', message: 'AssertionError' },
    { path: '.github', title: 'Held', message: '@intafaced/svc-market › services/svc-market/scripts/migrate.down.test.ts › refuses: why' },
    { path: '.github', title: 'Excused: main fails it too', message: '@intafaced/svc-pay › services/svc-pay/src/a.test.ts › b: reason' },
  ];
  assert.deepEqual(failedInAnnotations(ann), ['services/svc-market/scripts/migrate.down.test.ts']);
});

test('logs: node:test names the failed file by `test at`, runner paths made repo-relative', () => {
  const log = [
    '2026-12-07T16:57:10.1Z \x1b[31m✖ failing tests:\x1b[0m',
    '2026-12-07T16:57:10.1Z test at tooling/board/four.test.mjs:12:3',
    '2026-12-07T16:57:10.1Z test at /home/runner/work/intafaced/intafaced/tooling/ci/gates.test.mjs:40:1',
    '2026-12-07T16:57:10.1Z test at tooling/board/four.mjs:1:1',
  ].join('\n');
  assert.deepEqual(failedInLog(log), ['tooling/board/four.test.mjs', 'tooling/ci/gates.test.mjs']);
});

test('logs: a TAP not ok names its file by its location', () => {
  const log = [
    '2026-11-09T06:10:00.1Z ok 1 - passes',
    "2026-11-09T06:10:00.1Z   location: '/home/runner/work/project-state/project-state/tooling/a.test.mjs:3:1'",
    '2026-11-09T06:10:00.1Z not ok 2 - forecast fault',
    '2026-11-09T06:10:00.1Z   ---',
    "2026-11-09T06:10:00.1Z   location: '/home/runner/work/project-state/project-state/tooling/truth/forecast.test.mjs:12:1'",
  ].join('\n');
  assert.deepEqual(failedInLog(log), ['tooling/truth/forecast.test.mjs']);
});

// Catches: a fix commit's test edit read under the wrong file or lines (a renamed path, a deleted line counted as none),
// so the list names the wrong cases as that fix's regression tests and the case cut deletes the real ones.
test('a fix commit names each test file it created or changed, by its line ranges on the new side', () => {
  const log = [
    '\0' + 'a'.repeat(40) + ' 2026-12-01T00:00:00Z fix(pay): refuse a doubled post (#12)',
    'diff --git a/a/y.test.ts b/a/y.test.ts',
    '--- a/a/y.test.ts',
    '+++ b/a/y.test.ts',
    '@@ -9,0 +10,3 @@',
    "+  it('refuses a doubled post', () => {",
    '@@ -20,2 +22,0 @@',
    'diff --git a/a/z.test.ts b/a/z.test.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/a/z.test.ts',
    '@@ -0,0 +1 @@',
    'diff --git a/a/w.ts b/a/w.ts',
    '--- a/a/w.ts',
    '+++ b/a/w.ts',
    '@@ -1 +1 @@',
  ].join('\n');
  const p = testPatches(log);
  assert.deepEqual(
    p.map((x) => [x.file, x.created, x.ranges, x.pr]),
    [
      [
        'a/y.test.ts',
        false,
        [
          [10, 12],
          [22, 23],
        ],
        12,
      ],
      ['a/z.test.ts', true, [[1, 1]], 12],
    ],
  );
  assert.equal(isFixSubject('fix(pay): refuse a doubled post (#12)'), true);
  assert.equal(isFixSubject('test(purge): 90-day rule cut (#13)'), false);
});

test('newest catch per file wins', () => {
  const l = newest([
    { file: 'a.test.ts', at: '2026-10-01T00:00:00Z', kind: 'caught', pr: 1, run: 9 },
    { file: 'a.test.ts', at: '2026-11-01T00:00:00Z', kind: 'regression', pr: 2, issue: 3 },
  ]);
  assert.deepEqual(l, { 'a.test.ts': '2026-11-01T00:00:00Z regression #2 bug #3' });
});

test('free: never a listed test, a journey file, a journey-step test or a skipped path', () => {
  const files = ['a.test.ts', 'b.test.ts', 'c.pw.mjs', 'd.test.ts', 'e.ts', 'f.test.ts', 'g.test.ts'];
  const text = {
    'd.test.ts': "it('J-bank-03 #2 they see the balance', () => {})",
    'g.test.ts': "describe('the grid bot public API (J-copy-bots-otc-19 #1, #4)', () => {})",
  };
  assert.deepEqual(
    freed(files, { 'a.test.ts': {} }, (p) => text[p] ?? '', new Set(['f.test.ts'])),
    ['b.test.ts'],
  );
});

// Annotations as GitHub keeps them (check run 147480864174, #14722, 8 Dec): vitest's title names the case.
// Catches: a caught case read from the wrong part of vitest's annotation title, or a load failure read as naming a case, so the list names a case that never caught and the cut deletes the one that did; no type or lint reads annotation text
test("cases from annotations: the case after the file in vitest's title; a file failed with no case is whole", () => {
  const ann = [
    {
      path: 'packages/venue-adapter/src/latency-mount-vs-tracker.test.ts',
      title: 'src/latency-mount-vs-tracker.test.ts > connect.latency-grading mount vs tracker (D26-P1-X1) > backend done bar met on tip',
      message: 'AssertionError',
    },
    { path: 'packages/x/src/load.test.ts', title: '', message: 'Failed to load' },
    {
      path: '.github',
      title: 'Held',
      message: '@intafaced/venue-adapter › packages/venue-adapter/src/latency-mount-vs-tracker.test.ts › c: why',
    },
    { path: 'services/svc-pay/src/a.test.ts', title: 'src/a.test.ts > b', message: 'x' },
    { path: '.github', title: 'Excused: main fails it too', message: '@intafaced/svc-pay › services/svc-pay/src/a.test.ts › b: reason' },
  ];
  const c = casesInAnnotations(ann);
  assert.deepEqual([...c.keys()].sort(), ['packages/venue-adapter/src/latency-mount-vs-tracker.test.ts', 'packages/x/src/load.test.ts']);
  assert.deepEqual(
    [...c.get('packages/venue-adapter/src/latency-mount-vs-tracker.test.ts')],
    ['connect.latency-grading mount vs tracker (D26-P1-X1) > backend done bar met on tip'],
  );
  assert.equal(c.get('packages/x/src/load.test.ts'), null);
});

// Catches: a regression case lost because a fix's added title is misread from its patch (quotes, .each, template titles), so check 8 would pass a cut that deleted it
// Catches: a fix that changed a case's assertions, or only setup a case needs, read as naming no case, so the case
// cut deletes the regression test the fix wrote (the old regex read only an added `it(` line).
test('cases a fix changed: each case its lines touch; setup lines alone or a title built at run time keep the file whole', () => {
  const src = [
    "import { a } from './a';",
    "vi.mock('./b');",
    "describe('pay', () => {",
    "  it('refuses a doubled post', () => {",
    '    expect(a()).toBe(1);',
    '  });',
    "  it('keeps the first', () => {",
    '    expect(2).toBe(2);',
    '  });',
    '  it(`pays ${a}`, () => {});',
    '});',
  ].join('\n');
  assert.deepEqual(
    [
      ...casesFixed('x.test.ts', src, [
        [1, 2],
        [5, 5],
      ]),
    ],
    ['pay > refuses a doubled post'],
  );
  assert.deepEqual(
    [
      ...casesFixed('x.test.ts', src, [
        [3, 3],
        [8, 8],
      ]),
    ],
    ['pay > keeps the first'],
  );
  assert.equal(casesFixed('x.test.ts', src, [[3, 3]]), null);
  assert.equal(casesFixed('x.test.ts', src, [[10, 10]]), null);
  assert.equal(casesFixed('x.test.ts', src, [[1, 2]]).size, 0);
});

// Catches: a file whose fix touched only a helper or a hook kept whole, so its cases that never use that setup could not be cut (project-state#4594)
test('setup a fix touched: the cases that use it, a hook keeps its describe, the top of the file keeps it whole', () => {
  const src = [
    "import { a } from './a';",
    'const rate = 2;',
    'function price(n) {',
    '  return n * rate;',
    '}',
    'const fee = price(1);',
    "describe('pay', () => {",
    '  beforeEach(() => {',
    '    a();',
    '  });',
    "  it('prices a lot', () => {",
    '    expect(price(3)).toBe(6);',
    '  });',
    "  it('takes the fee', () => {",
    '    expect(fee).toBe(2);',
    '  });',
    "  it('sends', () => {",
    '    expect(1).toBe(1);',
    '  });',
    '});',
    "describe('refund', () => {",
    "  it('refunds', () => {",
    '    expect(0).toBe(0);',
    '  });',
    '});',
  ].join('\n');
  assert.deepEqual([...casesFixed('x.test.ts', src, [[2, 2]])], ['pay > prices a lot', 'pay > takes the fee']);
  assert.deepEqual([...casesFixed('x.test.ts', src, [[9, 9]])], ['pay > prices a lot', 'pay > takes the fee', 'pay > sends']);
  assert.deepEqual([...casesFixed('x.test.ts', src, [[21, 21]])], ['refund > refunds']);
  assert.equal(
    casesFixed('x.test.ts', src.replace("describe('refund', () => {", "afterEach(() => {});\ndescribe('refund', () => {"), [[21, 21]]),
    null,
  );
  assert.equal(casesFixed('x.test.ts', `${src}\nbeforeAll(() => price(1));`, [[2, 2]]), null);
  assert.equal(casesFixed('x.test.ts', `${src}\nconst spare = 9;`, [[26, 26]]), null);
});

// Catches: a file with one catch naming no case listed with only another catch's cases, so its unnamed catching cases could be cut
test("cases per file: the union of the window's catches; any catch naming none keeps the file whole", () => {
  assert.deepEqual(
    casesOf([
      { file: 'a.test.ts', cases: new Set(['x']) },
      { file: 'a.test.ts', cases: new Set(['y']) },
      { file: 'b.test.ts', cases: new Set(['x']) },
      { file: 'b.test.ts', cases: null },
      { file: 'c.test.ts', cases: null },
    ]),
    { 'a.test.ts': ['x', 'y'] },
  );
});
test('a catch follows its file through each rename since, and an uncaught file stays freed', () => {
  const log =
    'R100\ta/screens/x.test.ts\ta/features/x.test.ts\nM\ta/y.ts\n\nR087\ta/features/x.test.ts\ta/features/z/x.test.ts\nR100\ta/old.test.ts\ta/new.test.ts\n';
  const renames = renamesOf(log);
  assert.deepEqual(renames, [
    ['a/screens/x.test.ts', 'a/features/x.test.ts'],
    ['a/features/x.test.ts', 'a/features/z/x.test.ts'],
    ['a/old.test.ts', 'a/new.test.ts'],
  ]);
  const list = forward({ 'a/screens/x.test.ts': 'caught' }, renames);
  assert.deepEqual(
    freed(['a/features/z/x.test.ts', 'a/new.test.ts'], list, () => ''),
    ['a/new.test.ts'],
  );
});

test('free follows a rename from a name git would quote', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'catches-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  g('init', '-q');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'café.test.ts'), "it('x', () => {});\n");
  g('add', '.');
  g('commit', '-qm', 'add');
  g('mv', 'src/café.test.ts', 'src/cafe.test.ts');
  g('commit', '-qm', 'move');
  const list = join(dir, 'list.json');
  writeFileSync(
    list,
    JSON.stringify({ since: '2000-01-01T00:00:00.000Z', catches: { 'src/café.test.ts': '2026-12-01T00:00:00Z caught #1' } }),
  );
  const script = new URL('./test-catches.mjs', import.meta.url).pathname;
  const out = execFileSync(process.execPath, [script, 'free', '--list', list], { cwd: dir, encoding: 'utf8' });
  assert.equal(out.trim(), '');
});

// Catches: a run whose failures GitHub cut at its annotation cap read as naming all its catching cases, so a file's
// unlisted catching case would be cut (the CI review of 4531cbd9a0).
test('cases from annotations: a run at the annotation cap keeps every file whole', () => {
  const ann = Array.from({ length: 10 }, (_, i) => ({
    path: 'services/svc-pay/src/a.test.ts',
    title: `src/a.test.ts > pays > case ${i}`,
    message: 'AssertionError',
  }));
  const c = casesInAnnotations(ann);
  assert.equal(c.get('services/svc-pay/src/a.test.ts'), null);
  assert.deepEqual([...casesInAnnotations(ann.slice(0, 9)).get('services/svc-pay/src/a.test.ts')].length, 9);
});

// Catches: a catch recorded under a file's old path replaced by a newer catch under its new path, so its catching
// cases drop off the list (customer's screens/ move: cost.test.ts #10707, ticket-summary.test.ts #14643; CI review of
// intafaced#15200's first head).
test('a catch under a name the file had before a rename joins its catches under the new name: one naming no case keeps it whole', () => {
  const now = renamedNow([
    ['src/screens/buy/cost.test.ts', 'src/features/buy/cost.test.ts'],
    ['src/features/buy/cost.test.ts', 'src/features/trade/cost.test.ts'],
  ]);
  const found = [
    { file: 'src/screens/buy/cost.test.ts', cases: null },
    { file: 'src/features/trade/cost.test.ts', cases: new Set(['spreadOf > is the ask less the bid']) },
    { file: 'src/screens/buy/fee.test.ts', cases: new Set(['a']) },
    { file: 'src/features/buy/cost.test.ts', cases: new Set(['b']) },
  ].map((c) => ({ ...c, file: now(c.file) }));
  assert.deepEqual(casesOf(found), { 'src/screens/buy/fee.test.ts': ['a'] });
  assert.deepEqual(casesOf(found.slice(1)), {
    'src/features/trade/cost.test.ts': ['b', 'spreadOf > is the ask less the bid'],
    'src/screens/buy/fee.test.ts': ['a'],
  });
});
