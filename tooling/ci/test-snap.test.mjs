import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bugEvidence,
  cited,
  requiredCheckInputs,
  cutCases,
  namesInTitles,
  snappable,
  dropReexports,
  dynamicReads,
  emptied,
  namedTests,
  dropClockReaders,
  keptTargets,
  carrySubjects,
  keptByKept,
  dropRequires,
  dropAllows,
  deadAfter,
  prune,
  reachers,
  readsBuildOf,
  resolveSpecifier,
  sameBug,
  subjectsSince,
  unexport,
  withDeadReferrers,
} from './test-snap.mjs';

test('unexport: the export goes, the declaration stays; a list loses only those names', () => {
  const src = [
    "import { a } from './a';",
    'export const LIMIT = 5;',
    'export function used() { return LIMIT; }',
    'export interface Shape { x: number }',
    'export const one = 1, two = 2;',
    'const g = 1, h = 2;',
    'export { g, h as k };',
    "export { r } from './r';",
    '',
  ].join('\n');
  const { src: out, missed } = unexport('a.ts', src, ['LIMIT', 'Shape', 'k', 'r', 'one', 'nowhere']);
  assert.equal(
    out,
    [
      "import { a } from './a';",
      'const LIMIT = 5;',
      'export function used() { return LIMIT; }',
      'interface Shape { x: number }',
      'export const one = 1, two = 2;',
      'const g = 1, h = 2;',
      'export { g };',
      '',
    ].join('\n'),
  );
  assert.deepEqual(missed, ['one', 'nowhere'], 'a two-name declaration with one name unused is left for a person');
});

test('prune: an unread declaration goes, with what only it read and its comment; read ones stay', () => {
  const src = [
    "import { helper, kept } from './h';",
    "import type { T } from './t';",
    "import './side-effect';",
    '',
    '/** Only dead() reads it. */',
    'const ONLY = 3;',
    'const SHARED = 4;',
    'function dead(x: T) { return helper(ONLY + SHARED); }',
    'function alive() { return kept(SHARED); }',
    'export const out = alive();',
    'const obj = { dead: 1 };',
    'console.log(obj.dead);',
    '',
  ].join('\n');
  assert.equal(
    prune('a.ts', src, ['dead']),
    [
      "import { kept } from './h';",
      "import './side-effect';",
      '',
      'const SHARED = 4;',
      'function alive() { return kept(SHARED); }',
      'export const out = alive();',
      'const obj = { dead: 1 };',
      'console.log(obj.dead);',
      '',
    ].join('\n'),
  );
});

test('prune: a name a key or a member shares is not a read of it; a shadowing parameter is (it keeps, never deletes)', () => {
  const src = 'const a = 1;\nconst b = 2;\nconst o = { a: 0 };\nexport const v = o.a;\nexport function f(b: number) { return b; }\n';
  assert.equal(
    prune('a.ts', src, ['a', 'b']),
    'const b = 2;\nconst o = { a: 0 };\nexport const v = o.a;\nexport function f(b: number) { return b; }\n',
  );
});

test('prune: JSX and type positions read a name', () => {
  const src =
    "import { Icon } from './icon';\ntype P = { n: number };\nfunction Row(p: P) { return <Icon n={p.n} />; }\nexport const R = Row;\n";
  assert.equal(prune('a.tsx', src, ['Row', 'P', 'Icon']), src);
});

test('a file that does not parse is refused, never edited blind', () => {
  assert.throws(() => prune('a.ts', 'const = ;', ['x']), /does not parse/);
});

test('a dead file that re-exports a deleted one goes with it, transitively; a live one never joins (svc-protocol mpc/index.ts)', () => {
  const tracked = ['s/mpc/custody.ts', 's/mpc/index.ts', 's/barrel.ts', 's/live.ts'];
  const text = {
    's/mpc/index.ts': "export { MpcCustody } from './custody.js';\nexport type { MpcShare } from './custody.js';\n",
    's/barrel.ts': "export * from './mpc/index.js';\n",
    's/live.ts': "import { MpcCustody } from './mpc/custody.js';\n",
  };
  const read = (f) => text[f] ?? '';
  const isFile = (f) => tracked.includes(f);
  assert.equal(resolveSpecifier('s/mpc/index.ts', './custody.js', isFile), 's/mpc/custody.ts');
  assert.equal(resolveSpecifier('s/barrel.ts', './mpc', isFile), 's/mpc/index.ts', 'a folder reads as its index file');
  assert.equal(resolveSpecifier('s/barrel.ts', './none.js', isFile), null);
  assert.deepEqual(withDeadReferrers(['s/mpc/custody.ts'], new Set(['s/mpc/index.ts', 's/barrel.ts']), tracked, read, isFile).sort(), [
    's/barrel.ts',
    's/mpc/custody.ts',
    's/mpc/index.ts',
  ]);
  assert.deepEqual(
    withDeadReferrers(['s/mpc/custody.ts'], new Set(), tracked, read, isFile),
    ['s/mpc/custody.ts'],
    'a referrer knip does not list as dead never joins',
  );
});

test('a dead file importing a name this round un-exported goes too (svc-trade copy/index.ts); a live one never does', () => {
  const tracked = ['s/copy/index.ts', 's/copy/copy-service.ts', 's/app.ts'];
  const text = {
    's/copy/index.ts': "export { LIST_MY_FOLLOWS_LIMIT_MAX } from './copy-service.js';\n",
    's/app.ts': "import { x } from './copy/copy-service.js';\n",
  };
  const read = (f) => text[f] ?? '';
  const isFile = (f) => tracked.includes(f);
  assert.deepEqual(withDeadReferrers([], new Set(['s/copy/index.ts']), tracked, read, isFile, ['s/copy/copy-service.ts']), [
    's/copy/index.ts',
  ]);
  assert.deepEqual(withDeadReferrers([], new Set(), tracked, read, isFile, ['s/copy/copy-service.ts']), []);
});

test('a file read by path stays, with the tests that reached it (svc-notify market-halt-notice.ts)', () => {
  const hits = {
    'market-halt-notice.ts': ['s/src/event-href-targets.test.ts', 's/src/market-halt-notice.test.ts'],
    'helper.ts': ['s/src/helper.test.ts'],
    'channels/index.ts': [],
  };
  const grep = (n) => hits[n] ?? [];
  const gone = new Set(['s/src/market-halt-notice.test.ts', 's/src/helper.test.ts']);
  assert.deepEqual(
    cited(['s/src/market-halt-notice.ts', 's/src/helper.ts', 's/src/channels/index.ts', 's/data.json'], grep, gone),
    [{ file: 's/src/market-halt-notice.ts', by: ['s/src/event-href-targets.test.ts'] }],
    'a mention only in a file leaving now does not count; an index file is searched with its folder',
  );
  const text = {
    's/src/market-halt-notice.test.ts': "import { notice } from './halt-helper.js';\n",
    's/src/halt-helper.ts': "export { notice } from './market-halt-notice.js';\n",
    's/src/other.test.ts': "import { x } from './helper.js';\n",
  };
  const files = ['s/src/market-halt-notice.ts', 's/src/halt-helper.ts', 's/src/helper.ts', ...Object.keys(text)];
  assert.deepEqual(
    reachers(
      ['s/src/market-halt-notice.test.ts', 's/src/other.test.ts'],
      ['s/src/market-halt-notice.ts'],
      ['s/src/halt-helper.ts', 's/src/helper.ts'],
      (f) => text[f] ?? '',
      (p) => files.includes(p),
    ),
    ['s/src/market-halt-notice.test.ts'],
    'through a helper leaving with the cut; a test reaching only other code is not kept',
  );
});

test('a barrel re-exporting a name taken away loses it there too (svc-trade algo/index.ts)', () => {
  const isFile = (p) => ['s/algo/schedule.ts', 's/algo/other.ts'].includes(p);
  const src =
    "export { MAX_ALGO_SEED, keep } from './schedule.js';\nexport { gone } from './schedule.js';\nexport { MAX_ALGO_SEED as X } from './other.js';\n";
  assert.equal(
    dropReexports('s/algo/index.ts', src, 's/algo/schedule.ts', ['MAX_ALGO_SEED', 'gone'], isFile),
    "export { keep } from './schedule.js';\nexport { MAX_ALGO_SEED as X } from './other.js';\n",
  );
});

test('a target reached by path, not import, keeps the tests naming its file (customer public/push-sw.js)', () => {
  const text = {
    'a/src/push-sw.test.ts': "const source = readFileSync(new URL('../public/push-sw.js', import.meta.url), 'utf8');\n",
    'a/src/x.test.ts': "import { y } from './y.js';\n",
  };
  const files = ['a/public/push-sw.js', 'a/src/y.ts', ...Object.keys(text)];
  assert.deepEqual(
    reachers(
      Object.keys(text),
      ['a/public/push-sw.js'],
      [],
      (f) => text[f] ?? '',
      (p) => files.includes(p),
    ),
    ['a/src/push-sw.test.ts'],
  );
});

// Catches: the snap deleting a test a kept done bar names by path, so a kept gate loses its subject silently; only a planted tree shows it, types and the other cases never read this tool's holding rules
test('a test another kept file names by path stays: a done bar; history, fixtures, docs and the tracker data never hold one', () => {
  const tests = [
    'services/svc-notify/src/alerts/evaluate.test.ts',
    'services/svc-notify/src/a.test.ts',
    'services/svc-notify/src/b.test.ts',
    'services/svc-notify/src/c.test.ts',
    'services/svc-notify/src/d.test.ts',
  ];
  const text = {
    'services/svc-notify/src/alerts-mount-vs-tracker.ts': "export const ALERTS_DONE_BAR_TEST_FILES = ['alerts/evaluate.test.ts'];\n",
    'tooling/tracker/features.mjs': "tests: ['services/svc-notify/src/a.test.ts'],\n",
    'services/svc-notify/src/alerts/other.ts': '// see ./x.test.ts and src/b.test.ts\n',
    'tooling/ci/test-catches.json': '"services/svc-notify/src/c.test.ts": "x"',
    'tooling/ci/fixtures/journey-touch-19-nov.json': '"services/svc-notify/src/d.test.ts"',
    'services/svc-notify/README.md': 'services/svc-notify/src/d.test.ts',
    'services/svc-notify/src/a.test.ts': '// names ./b.test.ts but leaves with the cut\n',
  };
  assert.deepEqual(
    namedTests(tests, Object.keys(text), (f) => text[f]),
    ['services/svc-notify/src/alerts/evaluate.test.ts', 'services/svc-notify/src/b.test.ts'],
  );
});

test('a list about tests never holds one: clock-readers.json', () => {
  const tests = ['apps/customer/src/b.test.ts', 'services/svc-pay/src/c.test.ts'];
  const text = {
    'apps/customer/scripts/clock-readers.json': '{ "files": ["src/b.test.ts"] }',
    'tooling/lint/nested/x.json': '"services/svc-pay/src/c.test.ts"',
  };
  assert.deepEqual(
    namedTests(tests, Object.keys(text), (f) => text[f]),
    ['services/svc-pay/src/c.test.ts'],
  );
});

test('clock-readers.json loses the deleted customer tests and nothing else; with none of them it is left as it was', () => {
  const text = `${JSON.stringify({ about: 'x', files: ['src/a.test.ts', 'src/b.test.ts', 'tests/c.test.ts'] }, null, 2)}\n`;
  assert.deepEqual(JSON.parse(dropClockReaders(text, ['apps/customer/src/a.test.ts', 'services/svc-pay/src/b.test.ts'])), {
    about: 'x',
    files: ['src/b.test.ts', 'tests/c.test.ts'],
  });
  assert.equal(dropClockReaders(text, ['apps/admin/src/a.test.ts']), text);
});

test('a kept file the cut would delete keeps what it imports from the cut reached, and nothing else (svc-pay dump-openapi.ts)', () => {
  const text = {
    's/scripts/dump-openapi.ts': "import { a } from '../src/hooks.ts';\nimport { b } from '../src/kept.ts';\n",
  };
  const files = ['s/scripts/dump-openapi.ts', 's/src/hooks.ts', 's/src/kept.ts'];
  assert.deepEqual(
    keptTargets(
      ['s/scripts/dump-openapi.ts'],
      new Set(['s/scripts/dump-openapi.ts', 's/src/hooks.ts', 's/src/other.ts']),
      (f) => text[f],
      (p) => files.includes(p),
    ),
    ['s/scripts/dump-openapi.ts', 's/src/hooks.ts'],
  );
});

test('a test a kept file imports stays (customer desk money-paths.test.ts imports data/money-paths.test)', () => {
  const tests = ['a/src/data/money-paths.test.ts', 'a/src/other.test.ts'];
  const text = { 'a/src/screens/desk/money-paths.test.ts': "import { PATHS } from '../../data/money-paths.test';\n" };
  const files = [...tests, ...Object.keys(text)];
  assert.deepEqual(
    namedTests(
      tests,
      Object.keys(text),
      (f) => text[f],
      (p) => files.includes(p),
    ),
    ['a/src/data/money-paths.test.ts'],
  );
});

test('a bare test name joined to a folder keeps that test of the same package only (venue-adapter latency done bar)', () => {
  const tests = ['packages/venue-adapter/src/fabric/latency.test.ts', 'packages/other/src/fabric/latency.test.ts'];
  const text = { 'packages/venue-adapter/src/latency-mount-vs-tracker.ts': "existsSync(join(here, 'fabric', 'latency.test.ts'))\n" };
  assert.deepEqual(
    namedTests(
      tests,
      Object.keys(text),
      (f) => text[f],
      () => false,
    ),
    ['packages/venue-adapter/src/fabric/latency.test.ts'],
  );
});

test('a script loading a file from its package build reads it; another file or package does not (svc-mining-pool pow.ts)', () => {
  const f = 'services/svc-mining-pool/src/pow.ts';
  assert.equal(readsBuildOf(f, "path.join(REPO, 'services', 'svc-mining-pool', 'dist', 'pow.js')"), true);
  assert.equal(readsBuildOf(f, "import('../services/svc-mining-pool/dist/pow.js')"), true);
  assert.equal(readsBuildOf(f, "path.join(REPO, 'services', 'svc-mining-pool', 'dist', 'power.js')"), false);
  assert.equal(readsBuildOf(f, "path.join(REPO, 'services', 'svc-other', 'dist', 'pow.js')"), false);
});

test('a package the cut leaves with no test is named; one keeping a test, or a file outside a package, is not (money-math)', () => {
  const gone = ['packages/money-math/src/a.test.ts', 'packages/kept/src/a.test.ts', 'tooling/x.test.mjs'];
  const tracked = [...gone, 'packages/money-math/src/a.ts', 'packages/kept/src/b.test.ts'];
  assert.deepEqual(emptied(gone, tracked), ['packages/money-math']);
});

test('in-window bug evidence the list misses: a run of the window, a red-before note, a fix commit; a purge or a refactor is none', () => {
  assert.equal(bugEvidence('// the Skipped tab dropped clicks in run 43781336614', [], 35_000_000_000), 'names run 43781336614');
  assert.equal(bugEvidence('// run 34000000000, before the window', [], 35_000_000_000), null);
  assert.equal(bugEvidence('/* RED before: ordinary users approved each other */', [], 1), 'reads "RED before"');
  assert.equal(
    bugEvidence('', ['refactor(x): as T', 'fix(svc-edge): a dot segment is refused (#12398) (#12437)'], 1),
    'touched by "fix(svc-edge): a dot segment is refused (#12398) (#12437)"',
  );
  assert.equal(
    bugEvidence('', ['PAYOUTDEST: stop payout destination redirects (#4931)'], 1),
    'touched by "PAYOUTDEST: stop payout destination redirects (#4931)"',
  );
  assert.equal(bugEvidence('', ['customer: the room reads whole (#10319)', 'ci: a step (#1)'], 1), null);
  assert.equal(
    bugEvidence(
      '',
      ["test(svc-edge): delete 330 tests that name no realistic production bug (Theo's rule)", 'design(ui): kit (#1) (#2)'],
      1,
    ),
    null,
  );
  const log = '\0fix(a): one\n\na/x.test.ts\na/y.ts\n\0feat(b): two\n\na/x.test.ts\n';
  assert.deepEqual(
    [...subjectsSince(log)],
    [
      ['a/x.test.ts', ['fix(a): one', 'feat(b): two']],
      ['a/y.ts', ['fix(a): one']],
    ],
  );
});

test('a test citing in a title the bug a kept regression test names stays (svc-identity approval router, #4724)', () => {
  const text = { 'r.test.ts': "it('four-eyes needs an operator (#4724)', () => {});", 'o.test.ts': "it('other (#99)', () => {});" };
  assert.deepEqual(
    sameBug(['// #4724 RED before'], Object.keys(text), (f) => text[f]),
    ['r.test.ts'],
  );
});

test('a name a kept test reads through a mock or a dynamic import counts as read (customer partner-settings)', () => {
  const text = {
    'a/src/p.render.test.tsx':
      "vi.mock('./partner-settings', async (original) => {\n  const real = await original<typeof import('./partner-settings')>();\n  return { use: () => real.mergePartnerSettings(1) };\n});\n",
    'a/src/other.test.ts': "import { x } from './partner-settings';\nmergePartnerSettings;\n",
  };
  const isFile = (p) => p === 'a/src/partner-settings.ts';
  assert.deepEqual(
    dynamicReads('a/src/partner-settings.ts', ['mergePartnerSettings', 'unused'], Object.keys(text), (f) => text[f], isFile),
    ['mergePartnerSettings'],
  );
  assert.deepEqual(
    dynamicReads('a/src/partner-settings.ts', ['mergePartnerSettings'], ['a/src/other.test.ts'], (f) => text[f], isFile),
    [],
  );
});

test('a fix commit that touched a test before it moved is still its evidence; a file it never was gets none', () => {
  const by = new Map([
    ['a/screens/x.test.ts', ['fix(charts): the scale holds (#13388)']],
    ['a/other.test.ts', ['docs: words']],
  ]);
  const out = carrySubjects(by, [
    ['a/screens/x.test.ts', 'a/features/x.test.ts'],
    ['a/features/x.test.ts', 'a/features/z/x.test.ts'],
  ]);
  assert.deepEqual(out.get('a/features/z/x.test.ts'), ['fix(charts): the scale holds (#13388)']);
  assert.ok(bugEvidence('', out.get('a/features/z/x.test.ts'), 1).startsWith('touched by'));
  assert.equal(out.get('a/new.test.ts'), undefined);
});

test('a test kept for its bug keeps the test file it imports, and that one its own (Sol, ps#4594)', () => {
  const text = {
    'src/renamed.test.ts': "import { h } from './helper.test';\n",
    'src/helper.test.ts': "import { g } from './deeper.test';\n",
    'src/deeper.test.ts': '',
    'src/alone.test.ts': '',
  };
  const listed = Object.keys(text);
  const named = new Set();
  const shown = new Map([['src/renamed.test.ts', 'touched by "fix: x"']]);
  const isFile = (p) => p in text;
  for (
    let more = keptByKept(listed, named, shown, (f) => text[f], isFile);
    more.length;
    more = keptByKept(listed, named, shown, (f) => text[f], isFile)
  )
    for (const f of more) named.add(f);
  assert.deepEqual([...named].sort(), ['src/deeper.test.ts', 'src/helper.test.ts']);
});

test('a kept test loading a test file through vitest (vi.importActual, vi.mock) keeps it (Sol, ps#4594)', () => {
  const text = {
    'src/root.test.ts':
      "const h = await vi.importActual<typeof import('./helper.test.js')>('./helper.test.js');\nvi.mock('./mocked.test');\n",
    'src/helper.test.ts': '',
    'src/mocked.test.ts': '',
    'src/alone.test.ts': '',
  };
  const isFile = (p) => p in text;
  assert.deepEqual(
    namedTests(['src/helper.test.ts', 'src/mocked.test.ts', 'src/alone.test.ts'], ['src/root.test.ts'], (f) => text[f], isFile),
    ['src/helper.test.ts', 'src/mocked.test.ts'],
  );
});

// Catches: a deleted test left in the tracker's requires lists, which would fail the tracker check on the next run; no type or lint reads that data against the cut
test('the tracker data names tests without holding them, and loses the deleted ones from its requires lists', () => {
  const tests = ['apps/admin/src/lib/a.test.ts', 'apps/admin/src/lib/b.test.ts'];
  const text = {
    'tooling/tracker/features.mjs': "requires: [\n      'apps/admin/src/lib/a.test.ts',\n    ],\n",
    'apps/admin/src/lib/bar.ts': "existsSync(join(here, 'b.test.ts'))\n",
  };
  assert.deepEqual(
    namedTests(tests, Object.keys(text), (f) => text[f]),
    ['apps/admin/src/lib/b.test.ts'],
  );
  const features = "    requires: [\n      'apps/admin/src/lib/a.ts',\n      'apps/admin/src/lib/a.test.ts',\n    ],\n";
  assert.equal(dropRequires(features, ['apps/admin/src/lib/a.test.ts']), "    requires: [\n      'apps/admin/src/lib/a.ts',\n    ],\n");
  assert.equal(dropRequires(features, ['x.ts']), features);
});

// Catches: a page or list about tests citing a file keeping that file alive, so the purge stalls on names nothing runs; the other cases only plant real readers
test('a file only a list about tests or a page cites is not read by path', () => {
  const hits = { 'bar-vs-tracker.ts': ['tooling/tracker/features.mjs', 'docs/x.md'], 'kept.ts': ['tooling/scripts/run.ts'] };
  const grep = (needle) => hits[needle] ?? [];
  assert.deepEqual(
    cited(['a/bar-vs-tracker.ts', 'a/kept.ts'], grep, new Set()).map((c) => c.file),
    ['a/kept.ts'],
  );
});

// Catches: knip run with the cut still on disk reading the deleted files as live, so dead code the cut freed stays; only a run against a planted tree shows the order
test('deadAfter asks knip with the cut gone from disk and puts it back', async () => {
  const { mkdtempSync, writeFileSync: write, existsSync: exists, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(j(tmpdir(), 'dead-after-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]);
  g('init', '-q');
  mkdirSync(j(dir, 'src'));
  write(j(dir, 'src', 'bar.ts'), 'export const x = 1;\n');
  write(j(dir, 'src', 'bar.test.ts'), "import { x } from './bar';\n");
  g('add', '.');
  g('commit', '-qm', 'x');
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    let sawTest = null;
    const knip = () => {
      sawTest = exists(j(dir, 'src', 'bar.test.ts'));
      return {
        issues: [
          { file: 'src/bar.ts', files: [{}] },
          { file: 'src/old.ts', files: [{}] },
        ],
      };
    };
    const dead = deadAfter(dir, ['src/bar.test.ts'], ['src/old.ts'], knip);
    assert.equal(sawTest, false);
    assert.deepEqual([...dead], ['src/bar.ts']);
    assert.equal(exists(j(dir, 'src', 'bar.test.ts')), true);
  } finally {
    process.chdir(cwd);
  }
});

// Catches: the boundary allowlist or this tool's own files holding a deleted test by name, or a deleted file left in the allowlist so the boundary check fails; types and lint do not read that JSON
test('the boundary allowlist and this tool name files without reading them; a deleted file leaves the allowlist', () => {
  const hits = {
    'mount-vs-tracker.ts': ['tooling/ci/boundary-allow.json', 'tooling/ci/test-snap.mjs', 'tooling/ci/test-snap.test.mjs'],
    'other.ts': ['tooling/ci/boundary-scan.mjs'],
  };
  assert.deepEqual(
    cited(['a/mount-vs-tracker.ts', 'a/other.ts'], (n) => hits[n] ?? [], new Set()).map((c) => c.file),
    ['a/other.ts'],
  );
  const text = `${JSON.stringify(
    {
      allow: [
        { rule: 'B-reads', file: 'a/x.ts', reason: 'r' },
        { rule: 'B-reads', file: 'a/y.ts', reason: 'r' },
      ],
    },
    null,
    2,
  )}\n`;
  assert.deepEqual(
    JSON.parse(dropAllows(text, ['a/x.ts'])).allow.map((e) => e.file),
    ['a/y.ts'],
  );
  assert.equal(dropAllows(text, ['a/z.ts']), text);
});

// Catches: a file name shared by several files (routing-policy.test.ts) cited from another package and keeping the wrong file; no type sees a name matched by text
test('a name several files share is cited only from the same package or with its path (routing-policy.test.ts)', () => {
  const tracked = [
    'services/svc-pay/src/routing/mount-vs-tracker.ts',
    'services/svc-notify/src/mount-vs-tracker.ts',
    'packages/x/src/solo.ts',
  ];
  const text = {
    'services/svc-pay/src/routing-policy.test.ts': "import './routing/mount-vs-tracker.ts';\n",
    'tooling/ci/list.json': '"services/svc-notify/src/mount-vs-tracker.ts"',
    'tooling/ci/other.json': '"solo.ts"',
  };
  const grep = (n) => Object.keys(text).filter((h) => text[h].includes(n));
  assert.deepEqual(
    cited(tracked, grep, new Set(), tracked, (h) => text[h] ?? '').map((c) => [c.file, c.by]),
    [
      ['services/svc-pay/src/routing/mount-vs-tracker.ts', ['services/svc-pay/src/routing-policy.test.ts']],
      ['services/svc-notify/src/mount-vs-tracker.ts', ['tooling/ci/list.json']],
      ['packages/x/src/solo.ts', ['tooling/ci/other.json']],
    ],
  );
});

test('snappable: a freed product test is cut; a tooling test (a merge check proof) and a journey stay', () => {
  assert.equal(snappable('services/svc-pay/src/fx.test.ts'), true);
  assert.equal(snappable('apps/customer/src/features/x.test.tsx'), true);
  assert.equal(snappable('tooling/ci/ci-review-owner.test.mjs'), false);
  assert.equal(snappable('tooling/lint/oxlint-plugin-garden/money-rules.test.mjs'), false);
  assert.equal(snappable('apps/customer/tests/real-app/trade.pw.mjs'), false);
});

// Catches: the case cut deleting a catching case, a journey step or a run-time-titled case, or leaving a helper or import only the cut cases used (dead code that fails the dead-code check)
test('a listed file cut to its catching cases: the others go with what only they used; run-time titles and journey steps stay', () => {
  const src = [
    "import { a, b } from './x';",
    'const helper = () => b();',
    '',
    "describe('pays', () => {",
    '  beforeEach(() => {});',
    "  it('refuses a doubled post', () => { a(); });",
    '  // only this one used helper',
    "  it('pays once', () => { helper(); });",
    "  describe('inner', () => {",
    "    it('gone', () => {});",
    '  });',
    "  it.each([1])('each %s', () => {});",
    '});',
    '',
    "test('J-pay-01 #2 stays', () => {});",
    "test('other', () => {});",
    '',
  ].join('\n');
  const r = cutCases('a.test.ts', src, ['pays > refuses a doubled post']);
  assert.deepEqual([r.removed, r.kept], [3, 3]);
  assert.equal(
    r.src,
    [
      "import { a } from './x';",
      '',
      "describe('pays', () => {",
      '  beforeEach(() => {});',
      "  it('refuses a doubled post', () => { a(); });",
      "  it.each([1])('each %s', () => {});",
      '});',
      '',
      "test('J-pay-01 #2 stays', () => {});",
      '',
    ].join('\n'),
  );
  assert.equal(cutCases('a.test.ts', src, ['nowhere']).src, null, 'no listed case found: the file stays whole');
  assert.equal(
    cutCases('a.test.ts', "it('other', () => {});\nit('refuses a doubled post', () => {});\n", ['refuses a doubled post']).src,
    "it('refuses a doubled post', () => {});\n",
    "a fix's title alone, with no describe path, matches",
  );
});

// Catches: a listed .each case vitest named by its row not matched to its source title, so the file is left whole or the case is cut
test('a listed .each case keeps its row title; the plain cases beside it go', () => {
  const src = "describe('G6', () => {\n  it.each(P)('%s redirects', f);\n  it('other', f);\n});\n";
  const r = cutCases('a.test.ts', src, ['G6 > /merchants redirects']);
  assert.equal(r.src, "describe('G6', () => {\n  it.each(P)('%s redirects', f);\n});\n");
});

// Catches: a case under a describe titled for a journey step (`J-<id> #<n>`) cut because its own title names no step;
// vitest names it with the describe, so it is a journey test and keeps every protection (CI review of intafaced#14961).
test('a case under a journey-step describe stays, whatever its own title', () => {
  const src =
    "describe('panel (J-charts-desk-19 #1)', () => {\n  it('reads nothing until asked', f);\n});\nit('caught', f);\nit('other', f);\n";
  const r = cutCases('a.test.ts', src, ['caught']);
  assert.equal(r.src, "describe('panel (J-charts-desk-19 #1)', () => {\n  it('reads nothing until asked', f);\n});\nit('caught', f);\n");
});

// Catches: a case whose name cites an issue cut because test-catches.json does not list it; the list is a lower bound,
// and a case citing a bug fixed inside the window is its regression test (CI review of intafaced#15157: #14005, #10582).
test('a case whose vitest name cites an issue number stays; a step number does not count', () => {
  const src =
    "describe('settlement (#12394)', () => {\n  it('pays once', f);\n});\nit('still counted (#14005)', f);\nit('#3 a step', f);\nit('caught', f);\nit('other', f);\n";
  const r = cutCases('a.test.ts', src, ['caught']);
  assert.equal(
    r.src,
    "describe('settlement (#12394)', () => {\n  it('pays once', f);\n});\nit('still counted (#14005)', f);\nit('caught', f);\n",
  );
});

// Catches: a journey case cut because its id and step are written apart (a describe `J-wallet-13 …` over a case `#1 …`),
// as `step 8`, or as the journey alone; the CI review of intafaced#15157 found 182 such cases in 27 files.
test('a case whose vitest name names a journey, in any form, stays', () => {
  const src =
    "describe('J-wallet-13 the freeze', () => {\n  it('#1 revokes every key', f);\n});\ndescribe('preview (J-cex-spot-02 step 8)', () => {\n  it('refuses a halted market', f);\n});\ndescribe('sim: J-agents-21 sub-accounts', () => {\n  it('moves once', f);\n});\nit('caught', f);\nit('other', f);\nit('RC-p2p-02 escrow', f);\n";
  const r = cutCases('a.test.ts', src, ['caught']);
  assert.equal(
    r.src,
    "describe('J-wallet-13 the freeze', () => {\n  it('#1 revokes every key', f);\n});\ndescribe('preview (J-cex-spot-02 step 8)', () => {\n  it('refuses a halted market', f);\n});\ndescribe('sim: J-agents-21 sub-accounts', () => {\n  it('moves once', f);\n});\nit('caught', f);\n",
  );
});

// Catches: a freed test file (90-day list) deleted whole though a case in it names a journey or cites a fixed bug;
// file mode never read case names, and the first cut of intafaced#15190 deleted 9 such files (venue-sim J-derivatives-07, #12976).
test('a freed file whose case names a journey or cites an issue keeps those cases, not the file (venue-sim liquidation, svc-trade skip-log)', () => {
  const src = [
    "describe('TEST venue liquidation (J-derivatives-07)', () => {",
    "  it('liquidates', () => {});",
    '});',
    "describe('copy refusal handling (#12976)', () => {",
    "  it('skips', () => {});",
    '});',
    "it('plain', () => {});",
    "it.each([1])('each %s', () => {});",
    '',
  ].join('\n');
  const r = cutCases('a.test.ts', src, [], true);
  assert.deepEqual([r.removed, r.kept], [2, 2]);
  assert.equal(r.src.includes("it('plain'"), false);
  assert.equal(r.src.includes('each %s'), false, 'a run-time title with no journey or issue goes in a freed file');
  assert.equal(r.src.includes('J-derivatives-07') && r.src.includes('#12976'), true);
  assert.equal(
    cutCases('a.test.ts', "it('plain', () => {});\n// J-pay-01 in a comment\n", [], true).src,
    null,
    'a journey named only in a comment holds nothing',
  );
  assert.equal(cutCases('a.test.ts', src, []).src, null, 'outside a freed file, no listed case still keeps the file whole');
});

// Catches: a freed file deleted whole because its naming describe sits inside an if block the case cut does not visit
// (svc-identity handle-lookup.pg.test.ts, #4689, in the first cut of intafaced#15190).
test('a title naming a journey or an issue is seen where the case cut cannot reach it, inside an if block (svc-identity handle-lookup.pg, #4689)', () => {
  const src =
    "if (!url) {\n  describe.skip('off', () => {});\n} else {\n  describe('the shared budget (real Postgres, #4689)', () => {\n    it('x', () => {});\n  });\n}\n";
  assert.equal(cutCases('a.test.ts', src, [], true).src, null);
  assert.equal(namesInTitles(src), true);
  assert.equal(namesInTitles("it('J-pay-01 #2 pays', () => {});"), true);
  assert.equal(namesInTitles("// J-pay-01 and #4689\nit('plain', () => {});"), false, 'a comment holds nothing');
});

// Catches: a case whose own text says it went red, names the run that caught it or calls itself a regression test, cut
// because its fix commit's lines missed it; test-snap's file-level bugEvidence reads the same words.
test('a case whose source says RED before, names a run or calls itself a regression test stays', () => {
  const src =
    "it('pays once', () => {\n  // RED before the fix\n});\nit('seen in run 48858806374', f);\nit('a regression test', f);\nit('caught', f);\nit('other', f);\n";
  const r = cutCases('a.test.ts', src, ['caught']);
  assert.equal(
    r.src,
    "it('pays once', () => {\n  // RED before the fix\n});\nit('seen in run 48858806374', f);\nit('a regression test', f);\nit('caught', f);\n",
  );
});

// Catches: scheduled cleanup treated two generated registries and two required exports as test-only (run 50340612255).
test('snap retries with the tests protecting generator and compose-only inputs, without retaining ordinary exports', () => {
  const text = {
    '.oxlintrc.json': JSON.stringify({
      overrides: [
        {
          files: ['apps/x/contracts.ts'],
          rules: { 'garden/compose-only': ['error', { spreads: ['reads', 'writes'], names: ['optional'] }] },
        },
      ],
    }),
    'packages/x/package.json': JSON.stringify({
      scripts: { 'procedures:write': 'node ../contracts/scripts/procedure-registry.mjs . API ./procedure.js' },
    }),
    'packages/y/package.json': '{}',
    'packages/x/src/procedure-registry.test.ts': "import { api } from './procedure-registry.js';",
    'apps/x/rules.test.ts': "import { reads } from './contracts';",
    'apps/x/ordinary.test.ts': "import { helper } from './ordinary';",
  };
  const registry = 'packages/x/src/procedure-registry.ts',
    composer = 'apps/x/contracts.ts';
  const inputs = requiredCheckInputs(
    [registry, 'packages/y/src/procedure-registry.ts', composer + '#reads', composer + '#writes', 'apps/x/ordinary.ts#reads'],
    (f) => text[f],
  );
  assert.deepEqual(inputs.map((k) => k.file).sort(), [composer, registry]);
  assert.deepEqual(
    requiredCheckInputs([composer + '#optional', 'apps/x/ordinary.ts'], (f) => text[f]),
    [],
  );
  assert.deepEqual(
    reachers(
      Object.keys(text).filter((f) => f.endsWith('.test.ts')),
      inputs.map((k) => k.file),
      [],
      (f) => text[f],
      (f) => [registry, composer, 'apps/x/ordinary.ts'].includes(f),
    ),
    ['packages/x/src/procedure-registry.test.ts', 'apps/x/rules.test.ts'],
  );
});

// Catches: a partial cut dropped the registry's last import, but the retry only searched deleted files (run 50351493579).
test('the monthly retry keeps a partly cut test whose removed case reads a required registry', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { execFileSync, spawnSync } = await import('node:child_process');
  const cwd = mkdtempSync(join(tmpdir(), 'snap-partial-'));
  const write = (name, text) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), text);
  };
  const file = 'packages/x/src/registry.test.ts';
  const registry = 'packages/x/src/procedure-registry.ts';
  try {
    write('.oxlintrc.json', '{}');
    write('tooling/ci/dead-code-baseline.json', '[]');
    write('tooling/ci/test-catches.json', '{"since":"2026-09-19","catches":{}}');
    write('packages/x/package.json', '{"scripts":{"procedures:write":"node procedure-registry.mjs"}}');
    write(registry, 'export const api = 1;\n');
    write(
      file,
      "import { api } from './procedure-registry.js';\nit('checks schemas', () => check(api));\nit('keeps #8847', () => check(1));\n",
    );
    write('packages/x/src/other.test.ts', "it('unrelated', () => check(2));\n");
    for (const args of [
      ['init', '-q'],
      ['add', '.'],
      ['commit', '-qm', 'fixture'],
    ])
      execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd });
    write('list', file + '\npackages/x/src/other.test.ts\n');
    write('node_modules/knip/bin/knip.js', `console.log(JSON.stringify({ issues: [{ file: '${registry}', files: [{}] }] }));`);
    const script = fileURLToPath(new URL('./test-snap.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, '--list', 'list', '--keep-out', 'keep'], { cwd, encoding: 'utf8' });
    assert.equal(run.status, 3, run.stdout + run.stderr);
    assert.equal(readFileSync(join(cwd, 'keep'), 'utf8'), file + '\n');
    const remaining = readFileSync(join(cwd, file), 'utf8');
    assert.match(remaining, /keeps #8847/);
    assert.doesNotMatch(remaining, /procedure-registry/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
