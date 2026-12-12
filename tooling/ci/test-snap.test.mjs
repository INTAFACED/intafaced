import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bugEvidence,
  cutCases,
  namesInTitles,
  dynamicReads,
  emptied,
  namedTests,
  keptByKept,
  readsBuildOf,
  sameBug,
  subjectsSince,
} from './test-snap.mjs';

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
