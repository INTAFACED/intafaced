import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatedProof, isTestPath, kindOf } from '../ci/bug-test-base.mjs';
import { NEEDS_BUILD } from './tooling-tests.mjs';
import {
  bugTestRefusal,
  formatExtensions,
  needsToolingTestWalk,
  partOfFile,
  pickRecordings,
  piecesOfRecording,
  piecesOfSource,
  plan,
  registriesOf,
  renderPattern,
  toolingTestsOf,
} from './pre-push-changed.mjs';
import * as prePushChanged from './pre-push-changed.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readJson = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const EXTS = formatExtensions(readJson('package.json').scripts['format:check']);
const REGISTRIES = registriesOf(
  ['contracts', 'exchange-contract', 'ledger-client', 'ui'].map((d) => ({
    dir: `packages/${d}`,
    json: readJson(`packages/${d}/package.json`),
  })),
);
const all = () => true;
const ids = (changed, has = all) => plan({ changed, present: changed, formatExts: EXTS, registries: REGISTRIES, has }).map((c) => c.id);

test("format checks the extensions CI's Format job checks, on the pushed files only", () => {
  assert.ok(EXTS.includes('ts') && EXTS.includes('md') && EXTS.includes('yml'), EXTS.join(','));
  const [format] = plan({ changed: ['a.md', 'b.png'], present: ['a.md', 'b.png'], formatExts: EXTS, registries: [], has: all });
  assert.deepEqual(format.cmd, ['node_modules/.bin/prettier', '--check', 'a.md']);
  assert.equal(format.fix, 'pnpm exec prettier --write a.md');
  assert.deepEqual(plan({ changed: ['gone.md'], present: [], formatExts: EXTS, registries: [], has: all }), []);
});

test('each procedure registry is checked when its package source changes, with the write command its package runs', () => {
  assert.deepEqual(
    REGISTRIES.map((r) => r.name),
    ['@intafaced/contracts', '@intafaced/exchange-contract', '@intafaced/ledger-client'],
  );
  const [check] = plan({
    changed: ['packages/contracts/src/tax-procedures.ts'],
    present: [],
    formatExts: [],
    registries: REGISTRIES,
    has: all,
  }).filter((c) => c.id.startsWith('procedure registry'));
  assert.deepEqual(check.cmd, ['node', 'scripts/procedure-registry.mjs', '.', 'CONTRACT_PROCEDURES', './procedure.js', '--check']);
  assert.equal(check.cwd, 'packages/contracts');
  assert.equal(check.fix, 'pnpm --filter @intafaced/contracts procedures:write');
  assert.ok(!ids(['tooling/ci/x.yml']).some((id) => id.startsWith('procedure registry')));
});

test("the registry check is CI's own: it passes on this checkout and fails a planted stale registry", () => {
  const r = REGISTRIES[0];
  const ok = spawnSync('node', [r.script, ...r.args, '--check'], { cwd: join(ROOT, r.dir), encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const dir = mkdtempSync(join(tmpdir(), 'registry-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.ts'), 'export const A_CALL = defineProcedure({});\n');
    writeFileSync(join(dir, 'src', 'procedure-registry.ts'), '// stale\n');
    const stale = spawnSync('node', [join(ROOT, r.dir, r.script), dir, 'CONTRACT_PROCEDURES', './procedure.js', '--check'], {
      cwd: join(ROOT, r.dir),
      encoding: 'utf8',
    });
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.match(stale.stderr, /stale: run `procedures:write`/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the test checks run only on the changes they read, and none without the install', () => {
  assert.deepEqual(ids(['apps/customer/src/features/pay/screen/index.tsx']), [
    'format',
    'secrets',
    'dead-code',
    'ceilings',
    'brand',
    'look drift',
    'app values',
    'recorded calls',
    'ui tokens',
    'render record',
    'volt keep ids',
  ]);
  assert.deepEqual(ids(['services/svc-quant/src/routes/health.ts']), [
    'format',
    'secrets',
    'dead-code',
    'ceilings',
    'conflict keys',
    'ops-desk catalog',
  ]);
  assert.deepEqual(ids(['services/svc-quant/src/engine.ts']), ['format', 'secrets', 'dead-code', 'ceilings', 'conflict keys']);
  assert.deepEqual(ids(['services/svc-quant/src/engine.test.ts']), [
    'format',
    'secrets',
    'dead-code',
    'test keep bar',
    'ceilings',
    'conflict keys',
    'cross-package reads',
  ]);
  assert.deepEqual(ids(['apps/customer/index.html']), ['brand', 'app values', 'recorded calls', 'render record']);
  assert.deepEqual(ids(['services/svc-trade/src/routes.ts']), [
    'format',
    'secrets',
    'dead-code',
    'ceilings',
    'conflict keys',
    'published routes',
  ]);
  assert.deepEqual(ids(['crates/svc-ledger/src/lib.rs']), ['test keep bar', 'ceilings', 'conflict keys']);
  assert.deepEqual(ids(['apps/customer/tests/real-app/J-pay-01.pw.mjs']), [
    'format',
    'secrets',
    'dead-code',
    'ceilings',
    'look drift',
    'volt keep ids',
  ]);
  assert.deepEqual(ids(['apps/customer/tests/real-app/helpers.mjs']), [
    'format',
    'secrets',
    'dead-code',
    'ceilings',
    'look drift',
    'recorded calls',
    'render record',
    'volt keep ids',
  ]);
  assert.deepEqual(ids(['apps/customer/render-record/root.html']), ['recorded calls', 'render record']);
  assert.deepEqual(
    ids(['apps/customer/src/features/pay/screen/index.tsx'], (f) => !f.startsWith('node_modules/')),
    ['secrets', 'ceilings', 'brand', 'look drift', 'app values', 'volt keep ids'],
  );
  const wfSecret = plan({
    changed: ['.github/workflows/ci.yml'],
    present: ['.github/workflows/ci.yml'],
    formatExts: [],
    registries: [],
    has: all,
  }).find((c) => c.id === 'secrets');
  assert.deepEqual(wfSecret.cmd, ['node', 'tooling/ci/secret-scan.mjs', '--files', '.github/workflows/ci.yml']);
  const scopedClean = spawnSync('node', ['tooling/ci/secret-scan.mjs', '--files', '.github/workflows/ci.yml'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(scopedClean.status, 0, scopedClean.stderr);
  assert.deepEqual(
    toolingTestsOf(
      ['tooling/ci/helper.mjs'],
      all,
      {},
      {
        toolingTests: ['tooling/ci/other.test.mjs', 'tooling/ci/unrelated.test.mjs'],
        readSource: (f) => (f === 'tooling/ci/other.test.mjs' ? "import { x } from './helper.mjs';\n" : ''),
      },
    ),
    ['tooling/ci.test.mjs', 'tooling/ci/helper.test.mjs', 'tooling/ci/other.test.mjs'],
  );
  const related = plan({
    changed: ['apps/customer/src/shared/SessionGate.tsx'],
    present: ['apps/customer/src/shared/SessionGate.tsx'],
    formatExts: [],
    registries: [],
    has: all,
    workspaces: [{ dir: 'apps/customer', json: { name: '@intafaced/customer', scripts: { test: 'vitest run' } } }],
    packageTestsOf: () => ['apps/customer/src/features/trade/Desk.render.test.tsx', 'apps/customer/src/features/home/Home.test.tsx'],
    readSource: (f) =>
      f.includes('Desk.render.test.tsx') ? "import { SessionGate } from '../../shared/SessionGate';\n" : "import { x } from './other';\n",
  }).find((c) => c.id === 'unit tests (@intafaced/customer)');
  assert.deepEqual(related.cmd, ['node_modules/.bin/vitest', 'run', 'src/features/trade/Desk.render.test.tsx']);
});

test('every refusal names its fix command', () => {
  const checks = plan({
    changed: ['apps/customer/src/a.tsx', 'packages/contracts/src/b.ts', 'apps/admin/src/lib/c.ts'],
    present: ['apps/customer/src/a.tsx'],
    formatExts: EXTS,
    registries: REGISTRIES,
    has: all,
  });
  for (const c of checks) assert.match(c.fix, /pnpm |node /, c.id);
  assert.match(checks.find((c) => c.id === 'render record').fix, /^pnpm --filter @intafaced\/customer render:record/);
});

test("each test check runs its package's own vitest from that package, with no pnpm held beside it (project-state#3674)", () => {
  const checks = plan({
    changed: ['apps/customer/src/a.tsx', 'packages/ui/src/theme/t.ts', 'apps/admin/src/lib/c.ts'],
    present: ['apps/customer/src/a.tsx'],
    formatExts: EXTS,
    registries: REGISTRIES,
    has: all,
  });
  const where = Object.fromEntries(checks.filter((c) => c.cmd?.[1] === 'run').map((c) => [c.id, [c.cwd, ...c.cmd.slice(0, 3)]]));
  assert.deepEqual(where, {
    'recorded calls': ['apps/customer', 'node_modules/.bin/vitest', 'run', 'src/app/recorded-calls.test.ts'],
    'ui tokens': ['packages/ui', 'node_modules/.bin/vitest', 'run', 'src/theme/tokens.test.ts'],
    'ops-desk catalog': ['apps/admin', 'node_modules/.bin/vitest', 'run', 'src/lib/ops-desk/catalog.test.ts'],
  });
});

test("a test check's vitest takes the check's remaining limit per test and per hook, never under vitest's own 5 s", () => {
  assert.deepEqual(prePushChanged.ownLimit(84_321.7), ['--testTimeout=84321', '--hookTimeout=84321']);
  assert.deepEqual(prePushChanged.ownLimit(1_200), ['--testTimeout=5000', '--hookTimeout=5000']);
  assert.deepEqual(prePushChanged.ownLimit(-3), ['--testTimeout=5000', '--hookTimeout=5000']);
});

test('the one-at-a-time line runs the tests beside the changed files first, then the typecheck, then the list checks', () => {
  const line = ['recorded calls', 'typecheck', 'render record', 'unit tests (@intafaced/customer)', 'ui tokens'].map((id) => ({ id }));
  assert.deepEqual(
    [...line].sort((a, b) => prePushChanged.lineRank(a) - prePushChanged.lineRank(b)).map((c) => c.id),
    ['unit tests (@intafaced/customer)', 'typecheck', 'recorded calls', 'render record', 'ui tokens'],
  );
});

test("a push that changes a file the futures selector list is built from runs that list's own test; any other push doesn't", async () => {
  const { changesTheList } = await import('../../apps/customer/scripts/futures-selectors-reads.mjs');
  const planned = (changed) =>
    plan({ changed, present: changed, formatExts: [], registries: [], has: all, changesFuturesList: changesTheList }).find(
      (c) => c.id === 'futures selectors',
    );
  for (const f of [
    'apps/customer/tests/real-app/J-derivatives-01-venue.pw.mjs',
    'apps/customer/tests/real-app/futures-desk.mjs',
    'apps/customer/tests/real-app/venue-hl.mjs',
    'apps/customer/scripts/futures-selectors.json',
  ]) {
    const c = planned([f]);
    assert.ok(c, f);
    assert.deepEqual(
      [c.cwd, ...c.cmd.slice(0, 3)],
      ['apps/customer', 'node_modules/.bin/vitest', 'run', 'scripts/futures-selectors.test.mjs'],
    );
    assert.match(c.fix, /^node apps\/customer\/scripts\/futures-selectors\.mjs --write/);
  }
  for (const f of [
    'apps/customer/tests/real-app/J-bank-31.pw.mjs',
    'apps/customer/src/a.tsx',
    'apps/customer/tests/real-app/sub/venue.mjs',
  ])
    assert.equal(planned([f]), undefined, f);
  assert.equal(
    plan({ changed: ['apps/customer/tests/real-app/futures-desk.mjs'], present: [], formatExts: [], registries: [], has: all }).find(
      (c) => c.id === 'futures selectors',
    ),
    undefined,
  );
});

test('a recording names its part as render.compare names it', () => {
  assert.equal(partOfFile('root.html'), '/');
  assert.equal(partOfFile('trade__spot__BTC-USDT.html'), '/trade/spot/BTC-USDT');
  assert.equal(partOfFile('bank__transfers--standing-order-revision-0.html'), '/bank/transfers#standing-order-revision-0');
  assert.equal(partOfFile('bank--network-down.html'), '/bank#network-down');
  const re = new RegExp(renderPattern(['/pay', '/bank#network-down']));
  assert.match('the Customer app renders what main recorded, part by part /pay', re);
  assert.match('the Customer app renders what main recorded, part by part /bank#network-down', re);
  assert.doesNotMatch('the Customer app renders what main recorded, part by part /pay/bills', re);
  assert.match('the Customer app renders what main recorded, part by part records no part that no longer exists', re);
});

test('the parts picked are those that show what the change touches, rarer pieces first, never the shell alone', () => {
  const shell = '<div class="if-app"><header class="tb">Home</header>';
  const recordings = new Map(
    [
      ['pay.html', `${shell}<h1 class="pay-head">Send money</h1></div>`],
      ['trade__orders.html', `${shell}<table data-testid="order-table"><td>Open orders</td></table></div>`],
      ['uc__entrust__current.html', `${shell}<table data-testid="order-table"><td>Current entrusts</td></table></div>`],
      ['bank.html', `${shell}<p>Bank</p></div>`],
    ].map(([f, html]) => [f, piecesOfRecording(html.replace(/></g, '>\n<'))]),
  );
  const source = piecesOfSource(`export const T = () => <table data-testid="order-table"><td>Open orders</td></table>;`);
  const picked = pickRecordings({ recordings, changedPieces: source, filePieces: new Set() });
  assert.deepEqual(picked, ['trade__orders.html', 'uc__entrust__current.html']);
  assert.deepEqual(pickRecordings({ recordings, changedPieces: piecesOfSource(`className="if-app"`), filePieces: new Set() }), []);
  assert.equal(pickRecordings({ recordings, changedPieces: source, filePieces: new Set() }, 1).length, 1);
});

const BUILDER = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['CI', 'GITHUB_ACTIONS', 'NODE_TEST_CONTEXT'].includes(k)));
function plant(
  prettier,
  {
    copy = [],
    base = {},
    change = { 'notes.md': '# notes\n' },
    branch = 'feat',
    gh,
    worktree = false,
    parser = false,
    bins = {},
    unset = [],
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-changed-'));
  const work = join(dir, 'work');
  const git = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  execFileSync('git', ['init', '-q', '--bare', join(dir, 'remote.git')]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  for (const f of [
    '.githooks/pre-push',
    'tooling/scripts/pre-push-changed.mjs',
    'tooling/scripts/local-jobs.mjs',
    'tooling/scripts/tool-spawn.mjs',
    ...copy,
  ]) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    copyFileSync(join(ROOT, f), join(work, f));
  }
  const put = (files) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      writeFileSync(join(work, f), text);
    }
  };
  put(base);
  chmodSync(join(work, '.githooks/pre-push'), 0o755);
  writeFileSync(join(work, 'package.json'), JSON.stringify({ scripts: { 'format:check': 'prettier --check "**/*.{ts,md}"' } }));
  writeFileSync(join(work, '.gitignore'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('remote', 'add', 'origin', join(dir, 'remote.git'));
  git('push', '-q', 'origin', 'main');
  git('fetch', '-q', 'origin');
  git('config', 'core.hooksPath', '.githooks');
  mkdirSync(join(work, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(work, 'node_modules', '.bin', 'prettier'), `#!/bin/sh\n${prettier}\n`);
  chmodSync(join(work, 'node_modules', '.bin', 'prettier'), 0o755);
  for (const [f, text] of Object.entries(bins)) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    writeFileSync(join(work, f), `#!/bin/sh\n${text}\n`);
    chmodSync(join(work, f), 0o755);
  }
  if (parser) symlinkSync(realpathSync(join(ROOT, 'node_modules/oxc-parser')), join(work, 'node_modules/oxc-parser'));
  git('checkout', '-q', '-b', branch);
  put(change);
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
  const env = { ...BUILDER };
  for (const k of unset) delete env[k];
  if (worktree) env.GIT_DIR = join(work, '.git');
  if (gh !== undefined) {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'gh'), `#!/bin/sh\necho "$*" >> "${join(dir, 'gh-calls')}"\n${gh}\n`);
    chmodSync(join(dir, 'bin', 'gh'), 0o755);
    env.PATH = `${join(dir, 'bin')}:${process.env.PATH}`;
  }
  if (bins['node_modules/.bin/turbo'] !== undefined) {
    mkdirSync(join(dir, 'pnpm-bin'));
    writeFileSync(join(dir, 'pnpm-bin', 'pnpm'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(dir, 'pnpm-bin', 'pnpm'), 0o755);
    env.PATH = `${join(dir, 'pnpm-bin')}:${env.PATH ?? process.env.PATH}`;
  }
  const push = () => {
    const r = spawnSync('git', ['push', 'origin', `HEAD:refs/heads/${branch}`], { cwd: work, encoding: 'utf8', env });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const ghCalls = () => {
    try {
      return readFileSync(join(dir, 'gh-calls'), 'utf8');
    } catch {
      return '';
    }
  };
  return { push, ghCalls, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('an unformatted pushed file refuses the push, named, with the command that formats it; a formatted one goes through', () => {
  const red = plant('echo "[warn] $2"; exit 1');
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\[warn\] notes\.md/);
    assert.match(r.out, /Fix: pnpm exec prettier --write notes\.md/);
    assert.match(r.out, /- format\n/);
  } finally {
    red.done();
  }
  const green = plant('exit 0');
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /changed-file checks: format pass/);
  } finally {
    green.done();
  }
});

test("the tooling tests a push runs: each changed tooling test and each changed tooling file's own test, never one that reads a build", () => {
  const there = new Set([
    'tooling/ci/a.test.mjs',
    'tooling/ci/b.test.mjs',
    'tooling/lint/deep-entries.test.mjs',
    'tooling/ci/gone.test.mjs',
    'tooling/ci/parts.test.mjs',
  ]);
  const has = (f) => there.has(f);
  assert.deepEqual(
    toolingTestsOf(
      [
        'tooling/ci/a.mjs',
        'tooling/ci/b.test.mjs',
        'tooling/ci/c.mjs',
        'tooling/ci/parts/d.mjs',
        'tooling/ci/gone.mjs',
        'tooling/lint/deep-entries.mjs',
        'tooling/ci/x.test.mjs',
        'tooling/pay-sim/node_modules/y.mjs',
        'apps/customer/src/a.test.mjs',
      ],
      has,
      NEEDS_BUILD,
    ),
    ['tooling/ci/a.test.mjs', 'tooling/ci/b.test.mjs', 'tooling/ci/gone.test.mjs', 'tooling/ci/parts.test.mjs'],
  );
  const [check] = plan({ changed: ['tooling/ci/a.mjs'], present: [], formatExts: [], registries: [], has });
  assert.deepEqual(check.cmd, ['node', '--test', '--test-concurrency=1', 'tooling/ci/a.test.mjs']);
  assert.match(check.fix, /node --test tooling\/ci\/a\.test\.mjs$/);
  assert.deepEqual(plan({ changed: ['tooling/ci/a.mjs'], present: [], formatExts: [], registries: [], has, runsAlone: () => true }), []);
});

test("a fix with no test file is refused as CI's Bug test on the base refuses it; any test, journey, Rust, forge or Java test clears it", () => {
  const judge = (changedStatus) => bugTestRefusal({ issue: 7, changedStatus, isTestPath, kindOf });
  assert.match(
    judge([
      { status: 'M', path: 'services/svc-pay/src/a.ts' },
      { status: 'D', path: 'services/svc-pay/src/a.test.ts' },
      { status: 'A', path: 'services/svc-pay/src/__fixtures__/a.json' },
    ]),
    /this fix for #7 adds or changes no test file/,
  );
  for (const path of [
    'services/svc-pay/src/a.test.ts',
    'apps/customer/tests/real-app/J-x-01.pw.mjs',
    'crates/svc-tax/tests/a.rs',
    'services/svc-protocol/test/forge/VenueReservedQuoteStranded.t.sol',
    'services/svc-fix/src/test/java/io/intafaced/fix/FixAcceptorSessionTest.java',
    'tooling/ci/a.test.mjs',
  ])
    assert.equal(
      judge([
        { status: 'M', path: 'services/svc-pay/src/a.ts' },
        { status: 'A', path },
      ]),
      null,
      path,
    );
});

test("a fix that only regenerates the journey list is not refused; with any other untested file it is, as CI's Bug test on the base", () => {
  const judge = (changedStatus) => bugTestRefusal({ issue: 7, changedStatus, isTestPath, kindOf, generatedProof });
  const list = [
    { status: 'M', path: 'docs/roadmap/journeys.json' },
    { status: 'M', path: 'docs/roadmap/slices.json' },
  ];
  assert.equal(judge(list), null);
  assert.equal(judge(list.slice(0, 1)), null);
  for (const other of [
    { status: 'M', path: 'services/svc-pay/src/a.ts' },
    { status: 'M', path: 'tooling/scripts/roadmap.mjs' },
    { status: 'M', path: 'docs/roadmap/launch-steps.json' },
  ])
    assert.match(judge([...list, other]), /this fix for #7 adds or changes no test file/, other.path);
});

const BUG_TEST = [
  'tooling/ci/bug-test-base.mjs',
  'tooling/vitest/run-all.mjs',
  'tooling/ci/github-fetch.mjs',
  'tooling/ci/api-budget.mjs',
  'tooling/ci/api-count.mjs',
];
const issueAnswer = (labels) => `echo '${JSON.stringify({ number: 123, labels: labels.map((name) => ({ name })) })}'`;

test('a fix/<n> push for a bug issue that changes no test file is refused, named, with its fix; a test file in it lets it through', () => {
  const red = plant('exit 0', {
    copy: BUG_TEST,
    branch: 'fix/123',
    change: { 'src/a.mjs': 'export const a = 1;\n' },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ bug test failed — push refused/);
    assert.match(r.out, /this fix for #123 adds or changes no test file/);
    assert.match(r.out, /Fix: add the test that fails on the code before this fix/);
    assert.match(r.out, /- bug test\n/);
    assert.match(red.ghCalls(), /repos\/INTAFACED\/intafaced\/issues\/123/);
  } finally {
    red.done();
  }
  const green = plant('exit 0', {
    copy: BUG_TEST,
    branch: 'fix/123',
    change: { 'src/a.mjs': 'export const a = 1;\n', 'src/a.test.mjs': "import 'node:test';\n" },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.equal(green.ghCalls(), '');
  } finally {
    green.done();
  }
});

test('a fix/<n> push whose every changed test imports what only the fix adds is refused, named, with its fix; one test that loads on main lets it through', () => {
  const copy = [...BUG_TEST, 'tooling/scripts/pre-push-bug-imports.mjs'];
  const base = { 'src/a.mjs': 'export const a = 1;\n' };
  const red = plant('exit 0', {
    copy,
    base,
    branch: 'fix/123',
    change: {
      'src/a.mjs': "export const a = 2;\nexport { fresh } from './fresh.mjs';\n",
      'src/fresh.mjs': 'export const fresh = 1;\n',
      'src/a.test.mjs': "import { test } from 'node:test';\nimport { fresh } from './fresh.mjs';\n",
    },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /no test this fix for #123 changes loads on the code before the fix/);
    assert.match(r.out, /`src\/a\.test\.mjs` imports `\.\/fresh\.mjs`, a module only this fix adds \(TS2307\)/);
    assert.match(r.out, /Fix: at least one changed test must load on main/);
    assert.match(r.out, /- bug test\n/);
    assert.match(red.ghCalls(), /repos\/INTAFACED\/intafaced\/issues\/123/);
  } finally {
    red.done();
  }
  const green = plant('exit 0', {
    copy,
    base,
    branch: 'fix/123',
    change: {
      'src/a.mjs': 'export const a = 2;\n',
      'src/fresh.mjs': 'export const fresh = 1;\n',
      'src/a.test.mjs': "import { test } from 'node:test';\nimport { fresh } from './fresh.mjs';\n",
      'src/b.test.mjs': "import { test } from 'node:test';\nimport { a } from './a.mjs';\n",
    },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.equal(green.ghCalls(), '');
  } finally {
    green.done();
  }
});

test('a fix/<n> push for a bug issue that only regenerates the journey list goes through without asking GitHub; with untested code it is refused', () => {
  const base = { 'docs/roadmap/journeys.json': '[]\n', 'docs/roadmap/slices.json': '[]\n' };
  const green = plant('exit 0', {
    copy: BUG_TEST,
    branch: 'fix/123',
    base,
    change: { 'docs/roadmap/journeys.json': '[{"id":"J-x-01"}]\n' },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /bug test/);
    assert.equal(green.ghCalls(), '');
  } finally {
    green.done();
  }
  const red = plant('exit 0', {
    copy: BUG_TEST,
    branch: 'fix/123',
    base,
    change: { 'docs/roadmap/journeys.json': '[{"id":"J-x-01"}]\n', 'src/a.mjs': 'export const a = 1;\n' },
    gh: issueAnswer(['bug']),
  });
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /this fix for #123 adds or changes no test file/);
  } finally {
    red.done();
  }
});

test('a fix/<n> push for a bug issue that changes only a comment goes through, saying why; with a changed string it is refused', () => {
  const base = { 'src/a.tsx': "// JournalRoom\nexport const a = <p>{'a'}</p>;\n" };
  const push = (text) => {
    const p = plant('exit 0', {
      copy: BUG_TEST,
      branch: 'fix/123',
      base,
      change: { 'src/a.tsx': text },
      gh: issueAnswer(['bug']),
      parser: true,
    });
    try {
      return p.push();
    } finally {
      p.done();
    }
  };
  const green = push("// JournalView\nexport const a = <p>{'a'}</p>;\n");
  assert.equal(green.code, 0, green.out);
  assert.match(green.out, /bug test: this push changes only comments/);
  const red = push("// JournalView\nexport const a = <p>{'b'}</p>;\n");
  assert.equal(red.code, 1, red.out);
  assert.match(red.out, /this fix for #123 adds or changes no test file/);
});

test('a fix/<n> push whose issue is not a bug, or a branch that names no issue, is not held to a test file', () => {
  for (const [branch, gh] of [
    ['fix/123', issueAnswer(['enhancement'])],
    ['feat/no-issue', issueAnswer(['bug'])],
  ]) {
    const p = plant('exit 0', { copy: BUG_TEST, branch, change: { 'src/a.mjs': 'export const a = 1;\n' }, gh });
    try {
      const r = p.push();
      assert.equal(r.code, 0, `${branch}: ${r.out}`);
      assert.doesNotMatch(r.out, /bug test/);
    } finally {
      p.done();
    }
  }
});

test('a push that changes a tooling file runs its own test, and a red one refuses the push, named; the slow rest stays in CI', () => {
  const base = {
    'tooling/ci/rule.test.mjs': "import { RULE } from './rule.mjs';\nif (RULE !== 1) throw new Error('planted: the rule moved');\n",
    'tooling/ci/rule.mjs': 'export const RULE = 1;\n',
    'tooling/ci/other.test.mjs': "console.log('other test ran'); process.exit(1);\n",
  };
  const red = plant('exit 0', {
    copy: ['tooling/scripts/tooling-tests.mjs'],
    base,
    change: { 'tooling/ci/rule.mjs': 'export const RULE = 2;\n' },
  });
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ tooling tests failed — push refused/);
    assert.match(r.out, /planted: the rule moved/);
    assert.match(r.out, /Fix: make each failing test named above pass.*node --test tooling\/ci\/rule\.test\.mjs/);
    assert.doesNotMatch(r.out, /other test ran/);
  } finally {
    red.done();
  }
  const nested = [
    "import { execFileSync } from 'node:child_process';",
    "import { mkdtempSync, realpathSync } from 'node:fs';",
    "import { tmpdir } from 'node:os';",
    "const d = realpathSync(mkdtempSync(tmpdir() + '/nested-'));",
    "execFileSync('git', ['init', '-q', d]);",
    "const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: d, encoding: 'utf8' }).trim();",
    "if (gitDir !== d + '/.git') throw new Error('planted: git in the test reached ' + gitDir);",
    "console.log('nested repo ok');",
  ].join('\n');
  const green = plant('exit 0', {
    copy: ['tooling/scripts/tooling-tests.mjs'],
    base: { ...base, 'tooling/ci/rule.test.mjs': `${nested}\n` },
    change: { 'tooling/ci/rule.mjs': 'export const RULE = 1; // same\n' },
    worktree: true,
  });
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /tooling tests pass/);
  } finally {
    green.done();
  }
});

const VITEST_HEAD = ' RUN  v4.1.12 /work/apps/customer\n\n';
const timedOut = (name) =>
  ` FAIL  src/app/recorded-calls.test.ts > recorded calls > ${name}\nError: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".\n ❯ src/app/recorded-calls.test.ts:3:3\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n`;
const found = (name) =>
  ` FAIL  src/app/recorded-calls.test.ts > recorded calls > ${name}\nAssertionError: expected [ Array(1) ] to deeply equal []\n\n- Expected\n+ Received\n\n- []\n+ [\n+   "src/pay/x.ts names bank spaces.list",\n+ ]\n\n ❯ src/app/recorded-calls.test.ts:4:112\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯\n\n`;
const report = (failed, passed, blocks) =>
  `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯⎯ Failed Tests ${failed} ⎯⎯⎯⎯⎯⎯⎯\n\n${blocks.join('')}\n Test Files  1 failed (1)\n      Tests  ${failed} failed${passed ? ` | ${passed} passed` : ''} (${failed + passed})\n   Duration  247ms\n`;
const NAMES = 'no app source names one by its module and path';
const VITEST_REPORTS = {
  timeout: report(1, 1, [timedOut(NAMES)]),
  twoTimeouts: report(2, 0, [timedOut(NAMES), timedOut('no hand schema')]),
  found: report(1, 0, [found(NAMES)]),
  timeoutAndFound: report(2, 0, [timedOut('slow'), found(NAMES)]),
  thrownTimeoutWords: report(1, 0, [
    ` FAIL  src/app/recorded-calls.test.ts > throws\nError: Test timed out in 5000ms.\n ❯ src/app/recorded-calls.test.ts:2:54\n\n`,
  ]),
  hookTimeout: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/app/recorded-calls.test.ts > recorded calls\nError: Hook timed out in 100ms.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".\n\n Test Files  1 failed (1)\n      Tests  1 skipped (1)\n`,
  loadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/app/recorded-calls.test.ts [ src/app/recorded-calls.test.ts ]\nError: Cannot find module '@intafaced/contracts/procedure-registry'\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  timeoutAndUnhandled: `${report(1, 1, [timedOut(NAMES)])}\n⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯\nTypeError: x is not a function\n`,
  timeoutButMiscounted: report(2, 0, [timedOut(NAMES)]),
  noReport: 'Error: ENOMEM: not enough memory\n',
};

test("a test check that failed only by vitest's per-test timeout found nothing; any other failure is a finding (#13254)", () => {
  const { onlyTimedOut } = prePushChanged;
  assert.equal(typeof onlyTimedOut, 'function', 'pre-push-changed.mjs reads no vitest report for a timeout alone');
  assert.equal(onlyTimedOut(VITEST_REPORTS.timeout), true);
  assert.equal(onlyTimedOut(VITEST_REPORTS.twoTimeouts), true);
  assert.equal(onlyTimedOut(`\u001b[31m${VITEST_REPORTS.timeout}\u001b[39m`), true);
  for (const real of [
    'found',
    'timeoutAndFound',
    'thrownTimeoutWords',
    'hookTimeout',
    'loadFailed',
    'timeoutAndUnhandled',
    'timeoutButMiscounted',
    'noReport',
  ])
    assert.equal(onlyTimedOut(VITEST_REPORTS[real]), false, real);
  assert.equal(onlyTimedOut(''), false);
  assert.equal(onlyTimedOut(undefined), false);
});

test('the recorded-calls check lets a push go when its test only timed out, and still refuses one when it finds a call (#13254)', () => {
  const plantWith = (report) =>
    plant('exit 0', {
      base: { 'apps/customer/src/app/recorded-calls.test.ts': "it('scans', () => {});\n", 'apps/customer/src/x.ts': 'export {};\n' },
      change: { 'apps/customer/src/x.ts': "export const x = 'a comment-only change';\n" },
      bins: {
        'node_modules/.bin/turbo': 'exit 0',
        'apps/customer/node_modules/.bin/vitest': `cat <<'REPORT'\n${report}REPORT\nexit 1`,
      },
    });
  const late = plantWith(VITEST_REPORTS.timeout);
  try {
    const r = late.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /recorded calls TIMEOUT — its only failures were tests past their time limit/);
    assert.doesNotMatch(r.out, /recorded calls failed — push refused/);
    assert.doesNotMatch(r.out, /Fix: make each call named above/);
  } finally {
    late.done();
  }
  for (const name of ['found', 'timeoutAndFound', 'loadFailed']) {
    const red = plantWith(VITEST_REPORTS[name]);
    try {
      const r = red.push();
      assert.equal(r.code, 1, `${name}: ${r.out}`);
      assert.match(r.out, /✖ recorded calls failed — push refused/, name);
      assert.match(r.out, /Fix: make each call named above with api\.call\(RECORD, input\)/, name);
    } finally {
      red.done();
    }
  }
});

test("a push's changed packages are typechecked and the vitest files beside its changed files run, never a database one", () => {
  const workspaces = [
    { dir: 'services/svc-x', json: { name: '@intafaced/svc-x', scripts: { typecheck: 'tsc', test: 'vitest run' } } },
    {
      dir: 'apps/customer',
      json: { name: '@intafaced/customer', scripts: { typecheck: 'tsc', test: 'node ../../tooling/vitest/run-all.mjs vite.config.ts' } },
    },
    { dir: 'packages/untouched', json: { name: '@intafaced/untouched', scripts: { typecheck: 'tsc', test: 'vitest run' } } },
  ];
  const folders = {
    'services/svc-x/src': ['a.ts', 'a.test.ts', 'a.pg.test.ts', 'a.db.test.ts', 'a.sql.test.ts', 'ab.test.ts', 'b.ts'],
    'apps/customer/src/screens': ['Row.tsx', 'Row.render.test.tsx', 'row-copy.ts'],
  };
  const changed = ['services/svc-x/src/a.ts', 'services/svc-x/src/b.ts', 'apps/customer/src/screens/Row.tsx', 'apps/customer/README.md'];
  const checks = plan({
    changed,
    present: changed,
    formatExts: [],
    registries: [],
    has: all,
    workspaces,
    siblings: (d) => folders[d] ?? [],
    jobs: 2,
  });
  const typecheck = checks.find((c) => c.id === 'typecheck');
  assert.deepEqual(typecheck.cmd, [
    'node_modules/.bin/turbo',
    'run',
    'typecheck',
    '--output-logs=errors-only',
    '--concurrency=2',
    '--filter=@intafaced/svc-x',
    '--filter=@intafaced/customer',
  ]);
  assert.match(typecheck.fix, /^fix each type error named above; check again: pnpm turbo run typecheck --filter=@intafaced\/svc-x/);
  const units = checks.filter((c) => c.id.startsWith('unit tests'));
  assert.deepEqual(
    units.map((c) => [c.id, c.cwd, c.build, ...c.cmd]),
    [
      ['unit tests (@intafaced/svc-x)', 'services/svc-x', '@intafaced/svc-x', 'node_modules/.bin/vitest', 'run', 'src/a.test.ts'],
      [
        'unit tests (@intafaced/customer)',
        'apps/customer',
        '@intafaced/customer',
        'node_modules/.bin/vitest',
        'run',
        'src/screens/Row.render.test.tsx',
      ],
    ],
  );
  const only = (files, has = all, jobs = null) =>
    plan({ changed: files, present: files, formatExts: [], registries: [], has, workspaces, siblings: (d) => folders[d] ?? [], jobs });
  assert.deepEqual(
    only(['services/svc-x/src/ab.test.ts'])
      .find((c) => c.id.startsWith('unit tests'))
      .cmd.slice(2),
    ['src/ab.test.ts'],
  );
  assert.ok(!only(['services/svc-x/src/a.pg.test.ts']).some((c) => c.id.startsWith('unit tests')));
  assert.ok(!only(['services/svc-x/src/a.sql.test.ts']).some((c) => c.id.startsWith('unit tests')));
  assert.deepEqual(
    only(['services/svc-x/src/a.ts'], (f) => !f.startsWith('node_modules/') && !f.includes('/node_modules/')).map((c) => c.id),
    ['secrets', 'ceilings', 'conflict keys'],
  );
  assert.ok(
    !only(['services/svc-x/src/a.ts'])
      .find((c) => c.id === 'typecheck')
      .cmd.some((a) => a.startsWith('--concurrency')),
  );
  assert.ok(!only(['apps/customer/README.md']).some((c) => c.id === 'typecheck' || c.id.startsWith('unit tests')));
});

test('a push whose changed package fails its typecheck or a test beside the change is refused, each named with its fix; a clean one goes through', () => {
  const plantWith = (turbo, vitest) =>
    plant('exit 0', {
      base: {
        'services/svc-x/package.json': JSON.stringify({ name: '@intafaced/svc-x', scripts: { typecheck: 'tsc', test: 'vitest run' } }),
        'services/svc-x/src/a.ts': 'export const a = 1;\n',
        'services/svc-x/src/a.test.ts': "it('a', () => {});\n",
      },
      change: { 'services/svc-x/src/a.ts': "export const a = 'one';\n" },
      bins: { 'node_modules/.bin/turbo': turbo, 'services/svc-x/node_modules/.bin/vitest': vitest },
    });
  const red = plantWith(
    'case "$*" in *typecheck*) echo "@intafaced/svc-x:typecheck: src/a.ts(1,14): error TS2322: planted"; exit 1;; esac; exit 0',
    'echo "FAIL  src/a.test.ts > a: planted"; exit 1',
  );
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ typecheck failed — push refused/);
    assert.match(r.out, /error TS2322: planted/);
    assert.match(r.out, /Fix: fix each type error named above; check again: pnpm turbo run typecheck --filter=@intafaced\/svc-x/);
    assert.match(r.out, /✖ unit tests \(@intafaced\/svc-x\) failed — push refused/);
    assert.match(r.out, /FAIL {2}src\/a\.test\.ts > a: planted/);
    assert.match(r.out, /check again: pnpm --filter @intafaced\/svc-x exec vitest run src\/a\.test\.ts/);
  } finally {
    red.done();
  }
  const green = plantWith('exit 0', 'exit 0');
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /typecheck pass/);
    assert.match(r.out, /unit tests \(@intafaced\/svc-x\) pass/);
  } finally {
    green.done();
  }
});

const DATABASE_FILE = [
  'function testDatabaseUrl(): string {',
  '  const raw = process.env.TEST_DATABASE_URL?.trim();',
  "  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');",
  '  return raw;',
  '}',
  "describe('deriveAlgoResult (no database)', () => { it('derives', () => {}); });",
  "describe('algo.result and scheduler honesty (shared test postgres)', () => { beforeAll(() => { testDatabaseUrl(); }); it('sums', () => {}); });",
  '',
].join('\n');
const DATABASE_SUITE = ` FAIL  src/algo/algo-result.test.ts > algo.result and scheduler honesty (shared test postgres)\nError: TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.\n ❯ testDatabaseUrl src/algo/algo-result.test.ts:60:19\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n`;
const DATABASE_REPORTS = {
  noDatabase: `${VITEST_HEAD} ❯ src/algo/algo-result.test.ts (12 tests | 10 skipped) 40ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}\n Test Files  1 failed (1)\n      Tests  2 passed | 10 skipped (12)\n   Duration  27.30s\n`,
  plantedAssertion: `${VITEST_HEAD} ❯ src/algo/algo-result.test.ts (12 tests | 1 failed | 10 skipped) 40ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/algo/algo-result.test.ts > deriveAlgoResult (no database) > a fill without a fee amount makes feesPaid null\nAssertionError: planted: expected null to be 'fee_not_recorded'\n ❯ src/algo/algo-result.test.ts:88:5\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯\n\n Test Files  1 failed (1)\n      Tests  1 failed | 1 passed | 10 skipped (12)\n`,
  loadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/algo/algo-result.test.ts [ src/algo/algo-result.test.ts ]\nError: Cannot find module './algo-result.js'\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  unhandled: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}\n Test Files  1 failed (1)\n\n⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯\nTypeError: x is not a function\n`,
  setupNoDatabase: `${VITEST_HEAD} ❯ src/wire-replay.test.ts (1 test | 1 skipped) 14ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nError: TEST_DATABASE_URL is required (database name must end with _test)\n ❯ src/wire-replay.test.ts:65:19\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n Test Files  1 failed | 4 passed (5)\n      Tests  36 passed | 1 skipped (37)\n`,
  setupTypoNearDatabase: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nReferenceError: seedRows is not defined\n ❯ src/wire-replay.test.ts:64:3\n     62|   await seedRows();\n     63|   const url = process.env.TEST_DATABASE_URL?.trim();\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  setupNoDatabaseAndLoadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 2 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nError: TEST_DATABASE_URL is required (database name must end with _test)\n\n FAIL  src/algo/algo-result.test.ts [ src/algo/algo-result.test.ts ]\nError: Cannot find module './algo-result.js'\n\n Test Files  2 failed (2)\n      Tests  no tests\n`,
};

test('a test check whose only failures are suites that need a missing test database found nothing; a failed test still refuses (#13916)', () => {
  const { databaseSuites, readsTestDatabase } = prePushChanged;
  assert.equal(typeof databaseSuites, 'function', 'pre-push-changed.mjs reads no vitest report for a missing test database');
  assert.equal(readsTestDatabase(DATABASE_FILE), true);
  assert.equal(readsTestDatabase("it('a', () => {});\n"), false);
  const reads = (f) => f === 'src/algo/algo-result.test.ts';
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.noDatabase, reads), { suites: ['src/algo/algo-result.test.ts'], only: true });
  assert.deepEqual(databaseSuites(`\u001b[31m${DATABASE_REPORTS.noDatabase}\u001b[39m`, reads).only, true);
  assert.deepEqual(
    databaseSuites(DATABASE_REPORTS.noDatabase, () => false),
    { suites: [], only: false },
  );
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.plantedAssertion, reads), { suites: ['src/algo/algo-result.test.ts'], only: false });
  for (const real of ['loadFailed', 'unhandled']) assert.equal(databaseSuites(DATABASE_REPORTS[real], reads).only, false, real);
  const replay = (f) => f === 'src/wire-replay.test.ts' || reads(f);
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.setupNoDatabase, replay), { suites: ['src/wire-replay.test.ts'], only: true });
  assert.equal(databaseSuites(DATABASE_REPORTS.setupNoDatabase, () => false).only, false);
  assert.equal(databaseSuites(DATABASE_REPORTS.setupTypoNearDatabase, replay).only, false);
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.setupNoDatabaseAndLoadFailed, replay), {
    suites: ['src/wire-replay.test.ts'],
    only: false,
  });
  assert.equal(databaseSuites(VITEST_REPORTS.hookTimeout, () => true).only, true);
  assert.equal(databaseSuites(VITEST_REPORTS.hookTimeout, () => false).only, false);
  for (const real of Object.keys(VITEST_REPORTS).filter((k) => k !== 'hookTimeout'))
    assert.equal(databaseSuites(VITEST_REPORTS[real], () => true).only, false, real);
  assert.deepEqual(databaseSuites(undefined, reads), { suites: [], only: false });
});

test('a push changing algo-result.ts with no test database goes on; one with a planted failing assertion in its no-database describe is refused (#13916)', () => {
  const plantWith = (report) =>
    plant('exit 0', {
      base: {
        'services/svc-x/package.json': JSON.stringify({ name: '@intafaced/svc-x', scripts: { test: 'vitest run' } }),
        'services/svc-x/src/algo/algo-result.ts': 'export const a = 1;\n',
        'services/svc-x/src/algo/algo-result.test.ts': DATABASE_FILE,
      },
      change: { 'services/svc-x/src/algo/algo-result.ts': "export const a = 'one';\n" },
      bins: {
        'node_modules/.bin/turbo': 'exit 0',
        'services/svc-x/node_modules/.bin/vitest': `cat <<'REPORT'\n${report}REPORT\nexit 1`,
      },
      unset: ['TEST_DATABASE_URL'],
    });
  const noDatabase = plantWith(DATABASE_REPORTS.noDatabase);
  try {
    const r = noDatabase.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /unit tests \(@intafaced\/svc-x\) NO DATABASE — its only failures were suites that need a test database/);
    assert.doesNotMatch(r.out, /push refused/);
  } finally {
    noDatabase.done();
  }
  const planted = plantWith(DATABASE_REPORTS.plantedAssertion);
  try {
    const r = planted.push();
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /✖ unit tests \(@intafaced\/svc-x\) failed — push refused\. CI runs the same check with a test database: the failed suites of src\/algo\/algo-result\.test\.ts need one/,
    );
    assert.doesNotMatch(r.out, /would fail the same way:\n\n.*TEST_DATABASE_URL/);
    assert.match(r.out, /planted: expected null/);
  } finally {
    planted.done();
  }
});

// Catches: route/journey changes or TLA+-covered state-machine edits skipping local Feature Map and formal manifest sync checks before push.
test('plan schedules feature map and formal manifest sync checks when covered files change', () => {
  const has = (p) => p === 'tooling/verify/generate-feature-map.mjs' || p === 'tooling/formal/run-tlc.mjs';
  const mapChecks = plan({
    changed: ['apps/customer/src/app/rooms/money.ts'],
    present: ['apps/customer/src/app/rooms/money.ts'],
    formatExts: [],
    registries: [],
    has,
    base: 'origin/main',
  });
  assert.ok(
    mapChecks.some((c) => c.id === 'feature map'),
    'expected feature map check on room edit',
  );
  const formalChecks = plan({
    changed: ['services/svc-ws/src/private/hub.ts'],
    present: ['services/svc-ws/src/private/hub.ts'],
    formatExts: [],
    registries: [],
    has,
    base: 'origin/main',
  });
  assert.ok(
    formalChecks.some((c) => c.id === 'formal manifest sync'),
    'expected formal manifest sync check on TLA+-covered edit',
  );
});

// Catches: workflow edits skipping local workflow-guard tooling tests (turbo-cache-keys, setup-node-cache, rules-from-main, workflow-writes) and multi-file tooling tests serializing behind one slow suite.
test('workflow edits run workflow-guard tooling tests with bounded concurrency when multiple tests run', () => {
  const guards = [
    'tooling/ci/rules-from-main.test.mjs',
    'tooling/ci/setup-node-cache.test.mjs',
    'tooling/ci/turbo-cache-keys.test.mjs',
    'tooling/ci/workflow-concurrency.test.mjs',
    'tooling/ci/workflow-group-width.test.mjs',
    'tooling/ci/workflow-writes.test.mjs',
  ];
  const has = (p) => guards.includes(p);
  assert.deepEqual(toolingTestsOf(['.github/workflows/ci.yml'], has), guards);
  const dynamicTests = [
    ...guards,
    'tooling/ci/journey-touch.test.mjs',
    'tooling/ci/mention-only.test.mjs',
    'tooling/ci/browser-action.test.mjs',
  ];
  const sources = {
    'tooling/ci/journey-touch.test.mjs': "const wf = readFileSync('.github/workflows/real-app-journeys.yml', 'utf8');",
    'tooling/ci/mention-only.test.mjs': "const name = 'real-app-journeys.yml';",
    'tooling/ci/browser-action.test.mjs': "const a = readFileSync('.github/actions/browser/action.yml', 'utf8');",
  };
  const dynamicPicked = toolingTestsOf(
    ['.github/workflows/real-app-journeys.yml'],
    (p) => dynamicTests.includes(p),
    {},
    {
      toolingTests: dynamicTests,
      readSource: (p) => sources[p] ?? '',
    },
  );
  assert.ok(dynamicPicked.includes('tooling/ci/journey-touch.test.mjs'), 'discovers workflow reader test (e.g. #15997)');
  assert.ok(!dynamicPicked.includes('tooling/ci/mention-only.test.mjs'), 'ignores non-reader string mention');
  const actionPicked = toolingTestsOf(
    ['.github/actions/browser/action.yml'],
    (p) => dynamicTests.includes(p),
    {},
    {
      toolingTests: dynamicTests,
      readSource: (p) => sources[p] ?? '',
    },
  );
  assert.ok(actionPicked.includes('tooling/ci/browser-action.test.mjs'), 'discovers composite action reader test');
  const [check] = plan({
    changed: ['.github/workflows/ci.yml'],
    present: ['.github/workflows/ci.yml'],
    formatExts: [],
    registries: [],
    has,
    jobs: 4,
  });
  assert.equal(check.id, 'tooling tests');
  assert.deepEqual(check.cmd.slice(0, 3), ['node', '--test', '--test-concurrency=4']);
});

// Catches: editing a barrel index.ts failing to trigger unit tests that import its parent directory (e.g. from '../perps') and product edits skipping brand-scan locally.
test('plan catches barrel index imports in besideTests and schedules brand-scan on product/docs edits', () => {
  const present = ['apps/customer/src/features/trade/perps/index.ts'];
  const checks = plan({
    changed: present,
    present,
    formatExts: [],
    registries: [],
    has: (p) => p === 'node_modules/.bin/turbo' || p === 'apps/customer/node_modules/.bin/vitest' || p === 'tooling/ci/brand-scan.mjs',
    workspaces: [{ dir: 'apps/customer', json: { name: '@intafaced/customer', scripts: { test: 'vitest run' } } }],
    packageTestsOf: () => ['apps/customer/src/features/trade/Desk.test.tsx'],
    readSource: () => "import { PerpsDesk } from './perps';\n",
  });
  assert.ok(
    checks.some((c) => c.id === 'brand'),
    'expected brand-scan check on product edit',
  );
  const unit = checks.find((c) => c.id === 'unit tests (@intafaced/customer)');
  assert.ok(unit, 'expected customer unit test check');
  assert.ok(unit.cmd.includes('src/features/trade/Desk.test.tsx'), 'expected barrel-importing test to be included');
});

// Catches: a heavily-imported file's alphabetical importers starving a second changed file's nearby consumer tests past MAX_RELATED_TESTS (e.g. #15866 WalletProvider starving venue.testkit desk tests), and missing portal copy-lint / CSS kit-vars checks locally (e.g. #15838).
test('besideTests allocates related tests round-robin per source and directory proximity, and plan schedules portal copy and kit vars', () => {
  const wpTests = Array.from({ length: 30 }, (_, i) => `apps/customer/src/app/wp-${String(i).padStart(2, '0')}.test.tsx`);
  const accountTests = Array.from(
    { length: 20 },
    (_, i) => `apps/customer/src/features/trade/account/a-${String(i).padStart(2, '0')}.test.tsx`,
  );
  const deskTests = [
    'apps/customer/src/features/trade/screen/desk/cancel-during-confirm.render.test.tsx',
    'apps/customer/src/features/trade/screen/desk/value-ticket.render.test.tsx',
  ];
  const venueTest = 'apps/customer/src/features/trade/venue/venue-local.test.tsx';
  const present = [
    'apps/customer/src/features/protocol/wallet/WalletProvider.tsx',
    'apps/customer/src/features/trade/venue/venue.testkit.tsx',
  ];
  const unit = plan({
    changed: present,
    present,
    formatExts: [],
    registries: [],
    has: (p) => p === 'node_modules/.bin/turbo' || p === 'apps/customer/node_modules/.bin/vitest',
    workspaces: [{ dir: 'apps/customer', json: { name: '@intafaced/customer', scripts: { test: 'vitest run' } } }],
    packageTestsOf: () => [...wpTests, ...accountTests, ...deskTests, venueTest],
    readSource: (f) =>
      f.includes('/wp-')
        ? "import { WalletProvider } from '../features/protocol/wallet/WalletProvider';\n"
        : "import { TestVenueProvider } from '../venue/venue.testkit';\n",
  }).find((c) => c.id === 'unit tests (@intafaced/customer)');
  assert.ok(unit, 'expected customer unit test check');
  assert.ok(unit.cmd.includes('src/features/trade/venue/venue-local.test.tsx'), 'same-directory importer must rank first');
  assert.ok(
    unit.cmd.includes('src/features/trade/screen/desk/cancel-during-confirm.render.test.tsx'),
    'trade/screen/desk importer must not be starved by WalletProvider or trade/account alphabetical importers',
  );
  assert.ok(
    unit.cmd.includes('src/features/trade/screen/desk/value-ticket.render.test.tsx'),
    'second trade/screen/desk importer must be sampled via directory round-robin',
  );

  const portalIds = ids(['apps/customer/src/features/pay/portal/copy.ts']);
  assert.ok(portalIds.includes('portal copy'), 'expected portal copy check on merchant portal edit');
  assert.ok(
    !ids(['apps/customer/src/features/pay/screen/index.tsx']).includes('portal copy'),
    'portal copy must not run on non-portal edit',
  );

  const cssIds = ids(['packages/ui/src/lit/lit.css']);
  assert.ok(cssIds.includes('kit vars'), 'expected kit vars check on UI stylesheet edit');
  assert.ok(!ids(['packages/ui/src/theme/t.ts']).includes('kit vars'), 'kit vars must not run on non-CSS edit');
});

// Catches: workflow-only pushes skipping workflow-reading tooling/ci/*.test.mjs in main() because toolingTests was only walked for tooling/*.mjs edits, and UI/journey pushes skipping the fast volt-keep-ids guard.
test('workflow-only pushes walk and execute workflow-reading tooling tests end-to-end, and volt keep ids runs without duplicating tooling tests', () => {
  assert.equal(needsToolingTestWalk(['.github/workflows/ci-review.yml']), true);
  assert.equal(needsToolingTestWalk(['.github/actions/browser/action.yml']), true);
  assert.equal(needsToolingTestWalk(['tooling/ci/x.mjs']), true);
  assert.equal(needsToolingTestWalk(['docs/readme.md']), false);

  assert.ok(ids(['packages/ui/src/Button.tsx']).includes('volt keep ids'));
  assert.ok(ids(['tooling/design/volt-keep-ids.json']).includes('volt keep ids'));
  assert.ok(!ids(['apps/customer/src/app/Foo.test.tsx']).includes('volt keep ids'), 'unit test edit does not run volt keep ids');
  const ownTool = ids(['tooling/design/volt-keep-ids.mjs']);
  assert.ok(
    ownTool.includes('tooling tests') && !ownTool.includes('volt keep ids'),
    'no duplicate volt-keep-ids run when tooling tests already runs it',
  );

  const planted = plant('exit 0', {
    base: {
      '.github/workflows/ci-review.yml': 'name: CI review\n',
      'tooling/ci/ci-review-wf-guard.test.mjs': [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { readFileSync } from 'node:fs';",
        "test('reads ci-review.yml', () => {",
        "  const wf = readFileSync('.github/workflows/ci-review.yml', 'utf8');",
        '  assert.match(wf, /keep-me/);',
        '});',
        '',
      ].join('\n'),
    },
    change: { '.github/workflows/ci-review.yml': 'name: CI review\n# broken\n' },
  });
  try {
    const r = planted.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ tooling tests failed — push refused/);
    assert.match(r.out, /ci-review-wf-guard\.test\.mjs/);
  } finally {
    planted.done();
  }
});
