import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluateClosure,
  isMainCiCode,
  isMetaGateInput,
  isMovedGlobalForCommit,
  isPrRunGreenForReuse,
  parseMergedWithMain,
  targetedInfra,
  targetedShards,
} from './closure-reuse.mjs';
import { sliceShard } from './run-targeted-tests.mjs';
import { affectedToolingTests, buildRepoImportGraph, loadWorkspace, reachTests, scopeFilesForGraph } from './workspace-graph.mjs';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ws = loadWorkspace(ROOT);

// Catches: compositional closure reuse falsely skipping colliding concurrent PRs, edited squash blobs, CI-code changes, or daily full runs, or failing to reuse disjoint exact-input closures.
test('compositional closure reuse: disjoint PRs reuse, colliding PRs run exact interaction tests, and planted faults fail closed', () => {
  const files = [
    'apps/customer/package.json',
    'apps/customer/src/a.ts',
    'apps/customer/src/a.test.ts',
    'apps/customer/src/b.ts',
    'apps/customer/src/b.test.ts',
    'apps/customer/src/shared.ts',
    'apps/customer/src/ab.test.ts',
    'apps/customer/tests/real-app/J-home-ia-01.pw.mjs',
    'apps/customer/tests/real-app/cited-paths.test.mjs',
    'apps/customer/scripts/futures-selectors.test.mjs',
  ];
  const content = {
    'apps/customer/package.json': JSON.stringify({ name: '@intafaced/customer', scripts: { test: 'vitest', typecheck: 'tsc' } }),
    'apps/customer/src/a.ts': "import './shared'; export const a = 1;",
    'apps/customer/src/a.test.ts': "import './a';",
    'apps/customer/src/b.ts': 'export const b = 2;',
    'apps/customer/src/b.test.ts': "import './b';",
    'apps/customer/src/shared.ts': 'export const s = 0;',
    'apps/customer/src/ab.test.ts': "import './a'; import './b';",
    'apps/customer/tests/real-app/J-home-ia-01.pw.mjs': 'export {};',
    'apps/customer/tests/real-app/cited-paths.test.mjs': "import { readdirSync } from 'node:fs'; readdirSync('.');",
    'apps/customer/scripts/futures-selectors.test.mjs': 'export {};',
  };
  const graph = buildRepoImportGraph({ files, read: (f) => content[f] ?? '' });
  const okPr = { ok: true, pr: { number: 42 }, runId: 999, testsBase: 'b0' };

  const disjoint = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h1',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(disjoint.testsMode, 'reuse');
  assert.equal(disjoint.buildMode, 'reuse');

  const colliding = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2',
        parent: 'p0',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/b.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(colliding.testsMode, 'targeted');
  assert.deepEqual(colliding.targetedTests, ['apps/customer/src/ab.test.ts']);
  assert.equal(colliding.buildMode, 'targeted');
  assert.deepEqual(colliding.targetedBuildDirs, ['apps/customer']);

  const sameFileConflict = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2b',
        parent: 'p0',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/a.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(sameFileConflict.testsMode, 'targeted');
  assert.deepEqual(sameFileConflict.targetedTests, ['apps/customer/src/a.test.ts', 'apps/customer/src/ab.test.ts']);

  const tamperedBlob = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2c',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.notEqual(tamperedBlob.testsMode, 'reuse');

  const pwOnly = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2d',
        parent: 'p0',
        files: ['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'],
        prInfo: { ok: false, why: 'no PR run' },
        movedFiles: null,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(pwOnly.testsMode, 'targeted');
  assert.equal(pwOnly.buildMode, 'none');
  assert.deepEqual(pwOnly.targetedTests, [
    'apps/customer/scripts/futures-selectors.test.mjs',
    'apps/customer/tests/real-app/cited-paths.test.mjs',
  ]);

  const ciEdit = evaluateClosure({
    baseSha: 'p0',
    commits: [{ sha: 'h3', parent: 'p0', files: ['tooling/ci/gates.mjs'], prInfo: okPr, movedFiles: [], exactTreeMatch: true }],
    diffFromBase: ['tooling/ci/gates.mjs'],
    classification: { full: false, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(ciEdit.testsMode, 'fallback');

  const daily = evaluateClosure({
    baseSha: null,
    commits: [],
    diffFromBase: [],
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(daily.testsMode, 'full');

  const manualHit = reachTests(graph, ['services/svc-pay/src/x.ts'], {
    crossReads: [{ readerPkg: 'apps/customer', readerFile: null, targetPkg: 'services/svc-pay', targetPrefix: 'services/svc-pay' }],
  });
  assert.equal(manualHit.tests.includes('apps/customer/src/a.test.ts'), true);

  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['apps/customer/src/a.ts']), false);
  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['crates/svc-ledger/src/lib.rs']), true);
  assert.equal(isMainCiCode('tooling/ci/proven-steps.json'), false);
  assert.equal(isMainCiCode('.github/workflows/ci.yml'), true);
  assert.equal(isMetaGateInput('tooling/ci/proven-steps.json'), false);
  assert.equal(isMetaGateInput('tooling/ci/ceilings.json'), false);
  assert.equal(isMetaGateInput('tooling/ci/gates.mjs'), true);

  const okToolingPr = { ok: true, pr: { number: 43 }, runId: 1000, testsBase: 'b0', gatesBase: 'b0', gatesOk: true, toolingOk: true };
  const provenPlusProduct = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h4a',
        parent: 'p0',
        files: ['tooling/ci/proven-steps.json'],
        prInfo: okToolingPr,
        movedFiles: ['apps/customer/src/a.ts'],
        toolingMovedFiles: ['apps/customer/src/a.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
      {
        sha: 'h4b',
        parent: 'h4a',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['tooling/ci/proven-steps.json'],
        toolingMovedFiles: ['tooling/ci/proven-steps.json'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/proven-steps.json', 'apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'targeted', files: ['tooling/ci/journey-verdict.test.mjs'] },
  });
  assert.equal(provenPlusProduct.testsMode, 'reuse');
  assert.equal(provenPlusProduct.buildMode, 'reuse');
  assert.equal(provenPlusProduct.gatesMode, 'fast');
  assert.equal(provenPlusProduct.toolingMode, 'skip');

  const gardenAllowlistPr = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h4c',
        parent: 'p0',
        files: ['tooling/lint/oxlint-plugin-garden/legacy-inline-schema-compile-allowlist.json', 'apps/customer/src/a.ts'],
        prInfo: okToolingPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        toolingMovedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/lint/oxlint-plugin-garden/legacy-inline-schema-compile-allowlist.json', 'apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'targeted', files: ['tooling/lint/oxlint-plugin-garden/theo-rules.test.mjs'] },
  });
  assert.equal(gardenAllowlistPr.testsMode, 'reuse');
  assert.equal(gardenAllowlistPr.buildMode, 'reuse');
  assert.equal(gardenAllowlistPr.gatesMode, 'fast');
  assert.equal(gardenAllowlistPr.toolingMode, 'skip');

  const lintRuleEdit = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h4d',
        parent: 'p0',
        files: ['tooling/lint/oxlint-plugin-garden/copy-rules.js'],
        prInfo: okToolingPr,
        movedFiles: [],
        toolingMovedFiles: [],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/lint/oxlint-plugin-garden/copy-rules.js'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(lintRuleEdit.testsMode, 'fallback');

  const twoToolingPrs = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h5a',
        parent: 'p0',
        files: ['tooling/ci/proven-steps.json'],
        prInfo: okToolingPr,
        movedFiles: ['tooling/ci/ceilings.json'],
        toolingMovedFiles: ['tooling/ci/ceilings.json'],
        prBlobsVerified: true,
      },
      {
        sha: 'h5b',
        parent: 'h5a',
        files: ['tooling/ci/ceilings.json'],
        prInfo: okToolingPr,
        movedFiles: ['tooling/ci/proven-steps.json'],
        toolingMovedFiles: ['tooling/ci/proven-steps.json'],
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/proven-steps.json', 'tooling/ci/ceilings.json'],
    classification: { full: false, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'targeted', files: ['tooling/ci/journey-verdict.test.mjs'] },
  });
  assert.equal(twoToolingPrs.toolingMode, 'targeted');

  const unverifiedToolingPr = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h5c',
        parent: 'p0',
        files: ['tooling/ci/proven-steps.json'],
        prInfo: { ...okToolingPr, toolingOk: false },
        movedFiles: [],
        toolingMovedFiles: [],
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/proven-steps.json'],
    classification: { full: false, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'targeted', files: ['tooling/ci/journey-verdict.test.mjs'] },
  });
  assert.equal(unverifiedToolingPr.toolingMode, 'targeted');

  const movedRust = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h6',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['crates/svc-bank/src/lib.rs'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(movedRust.testsMode, 'reuse');
  assert.equal(movedRust.buildMode, 'reuse');

  const fullTriggerDisjoint = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h7a',
        parent: 'p0',
        files: ['packages/config/src/x.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/b.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['packages/config/src/x.ts'],
    classification: { full: true, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(fullTriggerDisjoint.testsMode, 'reuse');

  const fullTriggerUnverified = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h7b',
        parent: 'p0',
        files: ['packages/config/src/x.ts'],
        prInfo: { ok: false, why: 'no PR run' },
        movedFiles: null,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['packages/config/src/x.ts'],
    classification: { full: true, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(fullTriggerUnverified.testsMode, 'fallback');

  const aheadEdit = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h8',
        parent: 'p0',
        files: ['tooling/ci/clock-ahead.sh'],
        prInfo: okPr,
        movedFiles: [],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/clock-ahead.sh'],
    classification: { full: true, affected: false, rust: true },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(aheadEdit.testsMode, 'fallback');

  assert.equal(disjoint.gatesMode, 'fast');
  assert.equal(ciEdit.gatesMode, 'full');
  assert.equal(daily.gatesMode, 'full');
  assert.equal(daily.toolingMode, 'full');
  assert.deepEqual(affectedToolingTests(['apps/customer/src/app/shell.css'], ROOT), { mode: 'skip', files: [] });
  assert.equal(affectedToolingTests(['tooling/ci/gates.mjs'], ROOT).mode, 'full');
  const ceilTool = affectedToolingTests(['tooling/ci/ceilings.json'], ROOT);
  assert.equal(ceilTool.mode, 'targeted');
  assert.ok(ceilTool.files.length > 0 && ceilTool.files.length <= 80);
  const realAppTool = affectedToolingTests(['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'], ROOT);
  assert.equal(realAppTool.mode, 'targeted');
  assert.ok(realAppTool.files.length > 0, 'journey-file edit runs journey-scan tooling tests');

  assert.deepEqual(targetedInfra(['packages/i18n/src/display.test.ts', 'apps/admin/src/lib/admin-bff-gate.test.ts']), {
    evm: false,
    java: false,
  });
  assert.deepEqual(targetedInfra(['packages/i18n/src/display.test.ts', 'services/svc-pay/src/a.test.ts']), { evm: true, java: false });
  assert.deepEqual(targetedInfra(['packages/sbe-codec/src/a.test.ts']), { evm: false, java: true });
  assert.deepEqual(targetedInfra(['packages/i18n/src/display.test.ts'], '/nonexistent/'), { evm: true, java: true });

  const buildStep = parse(readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')).jobs.build.steps.find(
    (s) => s.name === 'Build & typecheck',
  ).run;
  const turboRuns = (env) => {
    const dir = mkdtempSync(join(tmpdir(), 'build-step-'));
    writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\necho "$*" >> "$PNPM_LOG"\n');
    chmodSync(join(dir, 'pnpm'), 0o755);
    writeFileSync(join(dir, 'pnpm.log'), '');
    execFileSync('bash', ['-c', buildStep], {
      cwd: ROOT,
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        PNPM_LOG: join(dir, 'pnpm.log'),
        RUNNER_TEMP: dir,
        FULL: '',
        AFFECTED: '',
        BUILD_MODE: '',
        EVENT: 'push',
        ...env,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    return readFileSync(join(dir, 'pnpm.log'), 'utf8').trim().split('\n').filter(Boolean);
  };
  const warm = 'turbo run build typecheck --filter=./packages/* --filter=./services/* --filter=./tooling/* --filter=@intafaced/customer';
  assert.deepEqual(turboRuns({ BUILD_MODE: 'fallback' }), ['turbo run typecheck', warm]);
  assert.deepEqual(turboRuns({}), [warm]);
  assert.deepEqual(turboRuns({ FULL: 'true', BUILD_MODE: 'fallback' }), ['turbo run build typecheck', warm]);
  assert.deepEqual(turboRuns({ FULL: 'true', EVENT: 'pull_request' }), ['turbo run build typecheck']);
  {
    const runAffected = (buildList, tcList, diffFiles) => {
      const dir = mkdtempSync(join(tmpdir(), 'build-step-aff-'));
      writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\necho "$*" >> "$PNPM_LOG"\n');
      chmodSync(join(dir, 'pnpm'), 0o755);
      writeFileSync(
        join(dir, 'node'),
        `#!/bin/sh\nif [ "$1" = "tooling/ci/ci-affected.mjs" ] && [ "$2" = "--build-filters" ]; then printf '%s\\n' ${buildList.map((x) => `'${x}'`).join(' ')}; exit 0; fi\nif [ "$1" = "tooling/ci/ci-affected.mjs" ] && [ "$2" = "--filters" ]; then printf '%s\\n' ${tcList.map((x) => `'${x}'`).join(' ')}; exit 0; fi\nexec "${process.execPath}" "$@"\n`,
      );
      chmodSync(join(dir, 'node'), 0o755);
      writeFileSync(
        join(dir, 'git'),
        `#!/bin/sh\nif [ "$1" = "diff" ]; then printf '%s\\n' ${diffFiles.map((x) => `'${x}'`).join(' ')}; exit 0; fi\nexec /usr/bin/git "$@"\n`,
      );
      chmodSync(join(dir, 'git'), 0o755);
      writeFileSync(join(dir, 'pnpm.log'), '');
      execFileSync('bash', ['-c', buildStep], {
        cwd: ROOT,
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          PNPM_LOG: join(dir, 'pnpm.log'),
          RUNNER_TEMP: dir,
          FULL: '',
          AFFECTED: 'true',
          BUILD_MODE: '',
          MAIN_BASE: 'deadbeef',
          EVENT: 'pull_request',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      return readFileSync(join(dir, 'pnpm.log'), 'utf8').trim().split('\n').filter(Boolean);
    };
    assert.deepEqual(
      runAffected(['...[deadbeef]', './packages/ui', './apps/customer'], ['...[deadbeef]', './packages/ui'], ['apps/customer/src/a.tsx']),
      ['turbo run build typecheck --filter=...[deadbeef] --filter=./packages/ui'],
    );
    assert.deepEqual(
      runAffected(
        ['...[deadbeef]', './apps/admin', './services/svc-trade', './services/svc-edge', './apps/customer'],
        ['...[deadbeef]', './apps/admin'],
        ['services/svc-trade/src/a.ts'],
      ),
      ['turbo run build --filter=./services/svc-edge', 'turbo run build typecheck --filter=...[deadbeef] --filter=./apps/admin'],
    );
  }
  const dry = (filters) =>
    JSON.parse(
      execFileSync('pnpm', ['turbo', 'run', 'build', ...filters, '--dry=json'], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    )
      .packages.filter((p) => p !== '//')
      .sort();
  assert.deepEqual(dry(warm.split(' ').slice(4)), [...dry(['--filter=!./apps/*']), '@intafaced/customer'].sort());
  assert.deepEqual(dry(['--filter=!./apps/*', '--filter=@intafaced/customer']), []);

  const ciJobs = parse(readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')).jobs;
  const stepOf = (name, job) => ciJobs[job].steps.find((s) => s.name === name).run;
  const realNode = process.execPath;
  const runStep = (name, env, dir, job = 'changes') => {
    const out = join(dir, `out-${name.length}`);
    writeFileSync(out, '');
    let status = 0;
    let stdout = '';
    try {
      stdout = execFileSync('bash', ['-e', '-c', stepOf(name, job)], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, GITHUB_OUTPUT: out, REAL_NODE: realNode, ...env },
        stdio: ['ignore', name.startsWith('Start the') ? 'ignore' : 'pipe', 'ignore'],
        timeout: 60_000,
      });
    } catch (e) {
      status = e.status;
      stdout = e.stdout ?? '';
    }
    return { status, stdout, out: readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).sort() };
  };
  const stubDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'changes-steps-'));
    writeFileSync(
      join(dir, 'node'),
      [
        '#!/bin/bash',
        'case "$*" in',
        '  *closure-reuse.mjs*) echo "decided $*"; echo tests_mode=targeted >> "$GITHUB_OUTPUT"; exit "${DECIDE:-0}" ;;',
        '  *tooling-tests.mjs*) echo "tooling $*"; exit "${TOOLING_EXIT:-0}" ;;',
        '  *run-targeted-tests.mjs*) echo "vitest $REQUIRE_POSTGRES"; exit "${VITEST_EXIT:-0}" ;;',
        '  *) exec "$REAL_NODE" "$@" ;;',
        'esac',
      ].join('\n'),
    );
    chmodSync(join(dir, 'node'), 0o755);
    return dir;
  };
  for (const [job, start, wait, mode] of [
    ['changes', 'Start the closure decision', 'Compositional exact-input closure & base', /closure-reuse\.mjs$/m],
    ['gates', 'Start the gates reuse decision', "A pull request's Doctrine gates passed this exact tree", /closure-reuse\.mjs gates$/m],
  ]) {
    for (const decide of ['0', '3']) {
      const dir = stubDir();
      runStep(start, { DECIDE: decide }, dir, job);
      const waited = runStep(wait, {}, dir, job);
      assert.equal(waited.status, Number(decide), `${job}: the waiting step ends with the decision exit code`);
      assert.match(waited.stdout, mode, `${job}: the waiting step prints the decision log`);
      assert.deepEqual(waited.out, ['tests_mode=targeted'], `${job}: the waiting step hands on the decision outputs`);
    }
  }
  const expr = (src, ctx) => {
    const js = String(src)
      .replace(/^\s*\$\{\{|\}\}\s*$/g, '')
      .replace(/'[^']*'|[A-Za-z_][\w.-]*(?=\s*\()|[A-Za-z_][\w.-]*|==|!=/g, (tok) => {
        if (tok.startsWith("'")) return JSON.stringify(tok.slice(1, -1));
        if (tok === '==' || tok === '!=') return `${tok}=`;
        if (tok === 'always') return '(() => true)';
        if (tok === 'cancelled') return '(() => false)';
        if (tok === 'startsWith') return '((a, b) => String(a).startsWith(b))';
        return `(ctx[${JSON.stringify(tok)}] ?? '')`;
      });
    return new Function('ctx', `return (${js});`)(ctx);
  };
  const modes = (keys) => keys.reduce((all, [k, vals]) => all.flatMap((m) => vals.map((v) => ({ ...m, [k]: v }))), [{}]);
  const scenarios = modes([
    ['reused', ['', '123']],
    ['build_mode', ['reuse', 'none', 'targeted', 'fallback']],
    ['tests_mode', ['targeted', 'reuse', 'none']],
    ['targeted_bare', ['true', 'false']],
    ['targeted_split', ['true', 'false']],
    ['tooling_mode', ['targeted', 'full', 'skip']],
  ]);
  const inlineStep = ciJobs.changes.steps.find((s) => s.id === 'inline');
  for (const out of scenarios) {
    const ctx = { 'github.event_name': 'push', 'github.ref': 'refs/heads/main' };
    for (const [k, v] of Object.entries(out)) ctx[`steps.reuse.outputs.${k}`] = v;
    const inlineOut = String(expr(ciJobs.changes.outputs.inline, ctx));
    for (const [k, v] of Object.entries(out)) ctx[`needs.changes.outputs.${k}`] = v;
    ctx['needs.changes.outputs.inline'] = inlineOut;
    const inlineRuns = expr(inlineStep.if, ctx);
    const runs = Object.entries(ciJobs)
      .filter(([, j]) => [].concat(j.needs ?? []).includes('changes') && expr(j.if ?? 'true', ctx))
      .map(([name]) => name);
    const what = JSON.stringify(out);
    if (inlineRuns)
      assert.deepEqual(
        runs.filter((j) => !['merge-seal', 'seal-start'].includes(j)),
        [],
        `${what}: tests in Affected tests hold back no job that waits on it`,
      );
    const vitestInline = inlineRuns && expr(inlineStep.env.VITEST, ctx);
    const toolingInline = inlineRuns && expr(inlineStep.env.TOOLING, ctx);
    if (out.tests_mode === 'targeted')
      assert.equal(Number(vitestInline) + Number(runs.includes('test-targeted')), 1, `${what}: targeted tests run exactly once`);
    else assert(!vitestInline && !runs.includes('test-targeted'), `${what}: no targeted tests`);
    if (out.tooling_mode === 'targeted')
      assert.equal(
        Number(toolingInline) + Number(runs.includes('tooling-targeted')),
        1,
        `${what}: targeted tooling tests run exactly once`,
      );
    else assert(!toolingInline && !runs.includes('tooling-targeted'), `${what}: no targeted tooling tests`);
    if (out.reused === '' && out.build_mode === 'targeted')
      assert(runs.includes('build-targeted') && !runs.includes('build'), `${what}: targeted build runs build-targeted alone`);
    if (out.reused === '' && out.build_mode === 'fallback')
      assert(runs.includes('build') && !runs.includes('build-targeted'), `${what}: fallback build runs build alone`);
  }
  for (const jobName of ['gates', 'changes']) {
    for (const gitExit of ['0', '4']) {
      const dir = stubDir();
      writeFileSync(join(dir, 'git'), '#!/bin/bash\necho "git $*"; exit "${GIT_EXIT:-0}"\n');
      chmodSync(join(dir, 'git'), 0o755);
      runStep('Fill in the working tree', { GIT_EXIT: gitExit }, dir, jobName);
      const filled = runStep('The working tree is filled in', {}, dir, jobName);
      assert.equal(filled.status, Number(gitExit), `${jobName}: the install waits for the tree and fails with it`);
      assert.match(filled.stdout, /git sparse-checkout disable/, `${jobName}: the whole working tree is filled in`);
    }
  }
  const gateSteps = ciJobs.gates.steps.map((s) => s.name ?? s.run ?? s.uses);
  assert(
    gateSteps.indexOf('The working tree is filled in') < gateSteps.indexOf('pnpm install --frozen-lockfile'),
    'gates: the install runs on the filled-in tree',
  );
  const inline = (env) =>
    runStep('Targeted tests', { TOOLING: 'true', VITEST: 'true', TOOLING_FILES: '["tooling/a.test.mjs"]', ...env }, stubDir());
  const both = inline({});
  assert.deepEqual([both.status, both.out], [0, ['tooling=true', 'vitest=true']], 'both parts pass');
  assert.match(both.stdout, /tooling-tests\.mjs --files tooling\/a\.test\.mjs/, 'the tooling part runs the named files');
  assert.match(both.stdout, /vitest 1/, 'the Vitest part runs with the test environment');
  assert.deepEqual(
    Object.values(inline({ VITEST_EXIT: '1' })).filter((v) => typeof v !== 'string'),
    [1, ['tooling=true']],
  );
  assert.deepEqual(
    Object.values(inline({ TOOLING_EXIT: '1' })).filter((v) => typeof v !== 'string'),
    [1, ['vitest=true']],
  );
  const alone = inline({ TOOLING: 'false' });
  assert.deepEqual([alone.status, alone.out], [0, ['vitest=true']], 'the Vitest part alone');
  assert.doesNotMatch(alone.stdout, /tooling-tests\.mjs/, 'no tooling tests when none are targeted');
});

// Catches: docs/agent prose, journey CI scripts, look-pr, desk-perf, or pre-push edits falling back to 46-shard full runs on main, or failing to run a Vitest test that reads a narrowed tooling file.
test('narrowed tooling and docs resolve to exact Vitest readers instead of full fallback, and fail closed on planted readers', () => {
  const files = [
    'apps/customer/package.json',
    'apps/customer/src/perps.ts',
    'apps/customer/src/perps.test.ts',
    'apps/customer/src/other.ts',
    'apps/customer/src/other.test.ts',
  ];
  const content = {
    'apps/customer/package.json': JSON.stringify({ name: '@intafaced/customer', scripts: { test: 'vitest', typecheck: 'tsc' } }),
    'apps/customer/src/perps.ts': 'export const p = 1;',
    'apps/customer/src/perps.test.ts': "import './perps';",
    'apps/customer/src/other.ts': 'export const o = 1;',
    'apps/customer/src/other.test.ts': "import './other';",
  };
  const graph = buildRepoImportGraph({ files, read: (f) => content[f] ?? '' });
  const okPr = { ok: true, pr: { number: 77 }, runId: 1777, testsBase: 'b0' };
  const readerFiles = { 'tooling/ci/desk-perf/desk-perf.mjs': ['apps/customer/src/perps.test.ts'] };
  const nonVitestIgnored = new Set(['.github/workflows/look-pr.yml', 'tooling/ci/desk-perf/desk-perf.test.mjs']);

  const disjointDesk = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h1',
        parent: 'p0',
        files: ['.github/workflows/look-pr.yml', 'tooling/ci/desk-perf/desk-perf.mjs', 'tooling/ci/desk-perf/desk-perf.test.mjs'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/other.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['.github/workflows/look-pr.yml', 'tooling/ci/desk-perf/desk-perf.mjs', 'tooling/ci/desk-perf/desk-perf.test.mjs'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
    nonVitestIgnored,
    readerFiles,
  });
  assert.equal(disjointDesk.testsMode, 'reuse');
  assert.equal(disjointDesk.buildMode, 'targeted');
  assert.deepEqual(disjointDesk.targetedBuildDirs, ['apps/customer']);

  const collidingDesk = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2',
        parent: 'p0',
        files: ['tooling/ci/desk-perf/desk-perf.mjs'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/perps.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/desk-perf/desk-perf.mjs'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
    nonVitestIgnored,
    readerFiles,
  });
  assert.equal(collidingDesk.testsMode, 'targeted');
  assert.deepEqual(collidingDesk.targetedTests, ['apps/customer/src/perps.test.ts']);

  const directDesk = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h3',
        parent: 'p0',
        files: ['.github/workflows/look-pr.yml', 'tooling/ci/desk-perf/desk-perf.mjs'],
        prInfo: { ok: false, why: 'no PR run' },
        movedFiles: null,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['.github/workflows/look-pr.yml', 'tooling/ci/desk-perf/desk-perf.mjs'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
    nonVitestIgnored,
    readerFiles,
  });
  assert.equal(directDesk.testsMode, 'targeted');
  assert.deepEqual(directDesk.targetedTests, ['apps/customer/src/perps.test.ts']);

  const agentTooling = affectedToolingTests(['AGENTS.md', 'docs/agents/testing.md', '.claude/agents/explore.md'], ROOT);
  assert.equal(agentTooling.mode, 'targeted');
  assert.ok(agentTooling.files.includes('tooling/scripts/truth-check.test.mjs'), 'AGENTS.md still runs truth-check.test.mjs');
  assert.ok(agentTooling.files.includes('tooling/scripts/agent-models.test.mjs'), '.claude/agents/* still runs agent-models.test.mjs');

  const directZeroTests = evaluateClosure({
    baseSha: 'b0',
    commits: [
      { sha: 'h4', parent: 'p0', files: ['apps/customer/src/other.ts'], prInfo: { ok: false }, movedFiles: null, prBlobsVerified: false },
    ],
    diffFromBase: ['apps/customer/src/other.ts'],
    classification: { full: false, affected: true, rust: false },
    graph: buildRepoImportGraph({ files: ['apps/customer/package.json', 'apps/customer/src/other.ts'], read: (f) => content[f] ?? '' }),
    ws,
    crossReads: [],
    nonVitestIgnored: new Set(),
    readerFiles: {},
  });
  assert.equal(directZeroTests.testsMode, 'none');
  assert.equal(directZeroTests.buildMode, 'targeted');
  assert.deepEqual(directZeroTests.targetedBuildDirs, ['apps/customer']);

  assert.deepEqual(targetedShards(Array.from({ length: 24 }, (_, i) => `t${i}.test.ts`)), ['1/1']);
  assert.deepEqual(targetedShards(Array.from({ length: 25 }, (_, i) => `t${i}.test.ts`)), ['1/2', '2/2']);
  assert.deepEqual(targetedShards(Array.from({ length: 73 }, (_, i) => `t${i}.test.ts`)), ['1/3', '2/3', '3/3']);
  for (const n of [1, 25, 48, 75]) {
    const items = Array.from({ length: n }, (_, i) => `apps/customer/src/f${String(i).padStart(3, '0')}.test.ts`);
    const shards = targetedShards(items);
    const covered = shards.flatMap((s) => sliceShard(items, s)).sort();
    assert.deepEqual(covered, [...items].sort(), `all ${n} files covered exactly once across ${shards.length} shard(s)`);
  }
  assert.throws(() => sliceShard(['a.test.ts'], '3/2'), /out-of-range/);

  const scopedList = scopeFilesForGraph(
    ['apps/customer/package.json', 'apps/customer/src/a.ts', 'services/svc-tax/package.json', 'services/svc-tax/src/x.ts'],
    ['apps/customer'],
  );
  assert.deepEqual(scopedList, ['apps/customer/package.json', 'apps/customer/src/a.ts', 'services/svc-tax/package.json']);

  const trulyDisjointTooling = evaluateClosure({
    baseSha: 'b0',
    commits: [
      {
        sha: 'h5a',
        parent: 'p1',
        files: ['tooling/ci/a.mjs'],
        prInfo: { ok: true, runId: 499, pr: { number: 15869 }, testsBase: 'p0', gatesOk: true, gatesBase: 'p0', toolingOk: true },
        movedFiles: ['tooling/ci/b.mjs'],
        toolingMovedFiles: ['tooling/ci/b.mjs'],
        exactTreeMatch: false,
        exactGatesTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/a.mjs'],
    classification: { full: false, affected: false, rust: false },
    graph: null,
    ws: null,
    crossReads: [],
    toolingTarget: { mode: 'full', files: [] },
    toolingTargetsOf: (fs) => ({
      mode: 'targeted',
      files: fs.includes('tooling/ci/a.mjs') ? ['tooling/ci/a.test.mjs'] : ['tooling/ci/b.test.mjs'],
    }),
  });
  assert.equal(trulyDisjointTooling.toolingMode, 'skip', 'disjoint tooling changes skip tooling tests');
  const toolingTargetsOf = (fs) => affectedToolingTests(fs, ROOT, { maxTargeted: Number.POSITIVE_INFINITY });
  const narrowTooling = evaluateClosure({
    baseSha: 'b0',
    commits: [
      {
        sha: 'h5',
        parent: 'p1',
        files: ['tooling/ci/proven-steps.json'],
        prInfo: { ok: true, runId: 500, pr: { number: 15869 }, testsBase: 'p0', gatesOk: true, gatesBase: 'p0', toolingOk: true },
        movedFiles: ['tooling/ci/look-gate/look-gate.mjs'],
        toolingMovedFiles: ['tooling/ci/look-gate/look-gate.mjs'],
        exactTreeMatch: false,
        exactGatesTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/proven-steps.json'],
    classification: { full: false, affected: false, rust: false },
    graph: null,
    ws: null,
    crossReads: [],
    toolingTarget: { mode: 'full', files: [] },
    toolingTargetsOf,
  });
  assert.equal(narrowTooling.toolingMode, 'targeted', 'proven-steps.json moved past look-gate.mjs narrows instead of full 4-shard tooling');
  assert.ok(narrowTooling.toolingFiles.length <= 5, `expected <= 5 intersecting tooling tests, got ${narrowTooling.toolingFiles.length}`);
  assert.ok(!narrowTooling.toolingFiles.includes('tooling/ci/look-gate/look-gate.test.mjs'));
  const collidingTooling = evaluateClosure({
    baseSha: 'b0',
    commits: [
      {
        sha: 'h6',
        parent: 'p1',
        files: ['tooling/ci/look-gate/look-gate.mjs'],
        prInfo: { ok: true, runId: 501, pr: { number: 15870 }, testsBase: 'p0', gatesOk: true, gatesBase: 'p0', toolingOk: true },
        movedFiles: ['tooling/ci/look-gate/look-gate.test.mjs'],
        toolingMovedFiles: ['tooling/ci/look-gate/look-gate.test.mjs'],
        exactTreeMatch: false,
        exactGatesTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['tooling/ci/look-gate/look-gate.mjs'],
    classification: { full: false, affected: false, rust: false },
    graph: null,
    ws: null,
    crossReads: [],
    toolingTarget: { mode: 'full', files: [] },
    toolingTargetsOf,
  });
  assert.equal(collidingTooling.toolingMode, 'targeted', 'colliding look-gate edits still run their overlapping tooling test');
  assert.ok(collidingTooling.toolingFiles.includes('tooling/ci/look-gate/look-gate.test.mjs'));

  assert.equal(isPrRunGreenForReuse({ status: 'completed', conclusion: 'success' }, []), true);
  assert.equal(
    isPrRunGreenForReuse({ status: 'in_progress', conclusion: null }, [
      { name: 'Affected tests', status: 'completed', conclusion: 'success' },
      { name: 'Merged with main', status: 'completed', conclusion: 'success' },
      { name: 'CI jobs', status: 'completed', conclusion: 'success' },
      { name: 'Start the seal', status: 'in_progress', conclusion: null },
    ]),
    true,
    'in-progress PR run whose only remaining job is Start the seal with CI jobs green is reusable',
  );
  assert.equal(
    isPrRunGreenForReuse({ status: 'in_progress', conclusion: null }, [
      { name: 'Tests (12/46)', status: 'in_progress', conclusion: null },
      { name: 'CI jobs', status: 'completed', conclusion: 'success' },
      { name: 'Start the seal', status: 'in_progress', conclusion: null },
    ]),
    false,
    'planted fault: in-progress test job must never be reused',
  );
  assert.equal(
    isPrRunGreenForReuse({ status: 'in_progress', conclusion: null }, [
      { name: 'Tests (12/46)', status: 'completed', conclusion: 'failure' },
      { name: 'CI jobs', status: 'completed', conclusion: 'success' },
      { name: 'Start the seal', status: 'in_progress', conclusion: null },
    ]),
    false,
    'planted fault: failed test job must never be reused',
  );
  assert.equal(
    isPrRunGreenForReuse({ status: 'in_progress', conclusion: null }, [
      { name: 'Affected tests', status: 'completed', conclusion: 'success' },
      { name: 'Start the seal', status: 'in_progress', conclusion: null },
    ]),
    false,
    'planted fault: missing completed CI jobs must never be reused',
  );

  const aSha = 'a'.repeat(40);
  const bSha = 'b'.repeat(40);
  assert.deepEqual(
    parseMergedWithMain(
      `main moved from ${aSha} to ${bSha} since this change was tested\nthe change and main as it is now pass together\n`,
    ),
    { from: aSha, base: bSha },
  );
  assert.deepEqual(
    parseMergedWithMain(
      `main moved from ${aSha} to ${bSha} since this change was tested\nboth reach 0 test files, 0 browser specs and the types of nothing\n`,
    ),
    { from: aSha, base: bSha },
  );
  assert.equal(
    parseMergedWithMain(
      `main moved from ${aSha} to ${bSha} since this change was tested\n::notice title=Main fails this alone::x\nthe change and main as it is now pass together\n`,
    ),
    null,
    'planted fault: excused Merged with main failures must not advance testsBase',
  );
  assert.equal(
    parseMergedWithMain(`main moved from ${aSha} to ${bSha} since this change was tested\n2 failed together\n`),
    null,
    'planted fault: failed Merged with main must not advance testsBase',
  );

  const mergedContent = {
    'apps/customer/package.json': JSON.stringify({ name: '@intafaced/customer', dependencies: { '@intafaced/ui': 'workspace:*' } }),
    'apps/customer/src/perps.ts': 'export const perps = 1;',
    'apps/customer/src/perps.test.ts': "import { perps } from './perps'; export const t = perps;",
    'services/svc-ledger/package.json': JSON.stringify({ name: '@intafaced/svc-ledger', dependencies: {} }),
    'services/svc-ledger/src/ledger.ts': 'export const ledger = 1;',
    'services/svc-ledger/src/ledger.test.ts': "import { ledger } from './ledger'; export const t = ledger;",
  };
  const mergedGraph = buildRepoImportGraph({ files: Object.keys(mergedContent), read: (f) => mergedContent[f] ?? '' });
  const mergedCovered = new Set(['apps/customer', 'packages/ui']);

  const mergedReuse = evaluateClosure({
    baseSha: 'p1',
    commits: [
      {
        sha: 'h7',
        parent: 'p1',
        files: ['apps/customer/src/perps.test.ts'],
        prInfo: {
          ok: true,
          runId: 601,
          pr: { number: 15877 },
          testsBase: 'p0',
          mergedBase: 'p1',
          gatesOk: true,
          gatesBase: 'p0',
          toolingOk: true,
        },
        movedFiles: ['apps/customer/src/perps.ts'],
        mergedCoveredDelta: ['apps/customer/src/perps.ts'],
        postMergedMovedFiles: [],
        mergedBlobsVerified: true,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/perps.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph: mergedGraph,
    ws,
    crossReads: [],
    nonVitestIgnored: new Set(),
    readerFiles: {},
    mergedCoveredPkgs: mergedCovered,
  });
  assert.equal(mergedReuse.testsMode, 'reuse', 'Merged with main clean pass on apps/customer reuses without re-running');
  assert.equal(mergedReuse.buildMode, 'reuse');

  const mergedOutsideService = evaluateClosure({
    baseSha: 'p1',
    commits: [
      {
        sha: 'h8',
        parent: 'p1',
        files: ['services/svc-ledger/src/ledger.test.ts'],
        prInfo: {
          ok: true,
          runId: 602,
          pr: { number: 15878 },
          testsBase: 'p0',
          mergedBase: 'p1',
          gatesOk: true,
          gatesBase: 'p0',
          toolingOk: true,
        },
        movedFiles: ['services/svc-ledger/src/ledger.ts'],
        mergedCoveredDelta: ['services/svc-ledger/src/ledger.ts'],
        postMergedMovedFiles: [],
        mergedBlobsVerified: true,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['services/svc-ledger/src/ledger.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph: mergedGraph,
    ws,
    crossReads: [],
    nonVitestIgnored: new Set(),
    readerFiles: {},
    mergedCoveredPkgs: mergedCovered,
  });
  assert.equal(mergedOutsideService.testsMode, 'targeted', 'planted fault: service outside merged-tests coverage still runs interaction');
  assert.deepEqual(mergedOutsideService.targetedTests, ['services/svc-ledger/src/ledger.test.ts']);

  const mergedConfigDelta = evaluateClosure({
    baseSha: 'p1',
    commits: [
      {
        sha: 'h9',
        parent: 'p1',
        files: ['apps/customer/src/perps.test.ts'],
        prInfo: {
          ok: true,
          runId: 603,
          pr: { number: 15879 },
          testsBase: 'p0',
          mergedBase: 'p1',
          gatesOk: true,
          gatesBase: 'p0',
          toolingOk: true,
        },
        movedFiles: ['apps/customer/package.json'],
        mergedCoveredDelta: ['apps/customer/package.json'],
        postMergedMovedFiles: [],
        mergedBlobsVerified: true,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/perps.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph: mergedGraph,
    ws,
    crossReads: [],
    nonVitestIgnored: new Set(),
    readerFiles: {},
    mergedCoveredPkgs: mergedCovered,
  });
  assert.equal(mergedConfigDelta.testsMode, 'targeted', 'planted fault: package config in mergedCoveredDelta must not be skipped');

  const mergedUnverified = evaluateClosure({
    baseSha: 'p1',
    commits: [
      {
        sha: 'h10',
        parent: 'p1',
        files: ['apps/customer/src/perps.test.ts'],
        prInfo: {
          ok: true,
          runId: 604,
          pr: { number: 15880 },
          testsBase: 'p0',
          mergedBase: 'p1',
          gatesOk: true,
          gatesBase: 'p0',
          toolingOk: true,
        },
        movedFiles: ['apps/customer/src/perps.ts'],
        mergedCoveredDelta: ['apps/customer/src/perps.ts'],
        postMergedMovedFiles: [],
        mergedBlobsVerified: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/perps.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph: mergedGraph,
    ws,
    crossReads: [],
    nonVitestIgnored: new Set(),
    readerFiles: {},
    mergedCoveredPkgs: mergedCovered,
  });
  assert.equal(mergedUnverified.testsMode, 'targeted', 'planted fault: unverified merged tree must not skip interaction');
});
