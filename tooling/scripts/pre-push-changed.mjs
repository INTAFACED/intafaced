#!/usr/bin/env node
import { spawn, execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localJobs } from './local-jobs.mjs';
import { stopTree, toolCommand } from './tool-spawn.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIMIT_SECONDS = 90;
const TOTAL_SECONDS = 300;
export function lineRank(c) {
  if (c.id.startsWith('unit tests')) return 0;
  if (c.id === 'typecheck') return 1;
  return 2;
}
const MAX_PARTS = 8;
const RENDER_DIR = 'apps/customer/render-record';
const PACKAGE_DIR = { '@intafaced/customer': 'apps/customer', '@intafaced/ui': 'packages/ui', '@intafaced/admin': 'apps/admin' };
const VITEST = ['node_modules/.bin/vitest'];

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|jsx)$/;
const SECRET_SCAN_FILE =
  /(?:^|\/)(?:\.env(?:\.[^/]+)?|Dockerfile|docker-compose\.ya?ml)$|\.(?:properties|ya?ml|env|conf|cfg|ini|toml|json|java|kt|[cm]?[jt]sx?|vue|go|py|rb|sh|bash|xml|gradle)$/i;
const TEST = /\.(?:test|spec|node-test|compare)\.[cm]?[jt]sx?$/;
const VITEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const DATABASE_TEST = /\.(?:pg|db|sql)\.(?:test|spec)\./;
const GENERIC_STEM = /^(?:index|types|constants|utils|helpers)$/;
const MAX_RELATED_TESTS = 32;
const MAX_TOOLING_TESTS = 36;
const WORKFLOW_READER = /\b(?:readFileSync|readWorkflow|WORKFLOWS)\b|\bread\s*\(/;
const WORKFLOW_GUARD_TESTS = [
  'tooling/ci/rules-from-main.test.mjs',
  'tooling/ci/setup-node-cache.test.mjs',
  'tooling/ci/turbo-cache-keys.test.mjs',
  'tooling/ci/workflow-concurrency.test.mjs',
  'tooling/ci/workflow-group-width.test.mjs',
  'tooling/ci/workflow-writes.test.mjs',
];
const SHARED_RENDER_SOURCES = /^(?:apps\/customer\/src\/(?:app|shared|styles|theme)\/|packages\/ui\/src\/)/;
const VOLT_KEEP_ID_INPUT =
  /^(?:(?:apps|packages)\/[^/]+\/src\/(?!.*\.(?:test|spec)\.).+\.(?:tsx?|jsx?|mjs)$|apps\/customer\/tests\/real-app\/.+\.mjs$|tooling\/design\/volt-keep-ids\.(?:json|mjs|test\.mjs)$)/;
export const needsToolingTestWalk = (changed) =>
  changed.some((f) => /^tooling\/.*\.mjs$|^\.github\/(?:workflows\/[^/]+\.ya?ml|actions\/)/.test(f));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/#-]/g, '\\$&');

function sharedPrefixSegments(a, b) {
  const pa = a.split('/');
  const pb = b.split('/');
  let n = 0;
  while (n < pa.length && n < pb.length && pa[n] === pb[n]) n++;
  return n;
}

function besideTests(dir, present, siblings, { packageTests = [], readSource = () => '' } = {}) {
  const out = new Set();
  const sources = [];
  for (const f of present) {
    if (!f.startsWith(`${dir}/`) || !CODE.test(f)) continue;
    if (VITEST_FILE.test(f)) out.add(f);
    else {
      const stem = basename(f).replace(/\.[^.]+$/, '');
      const prefix = `${stem}.`;
      for (const e of siblings(dirname(f))) if (e.startsWith(prefix) && VITEST_FILE.test(e)) out.add(`${dirname(f)}/${e}`);
      if (!TEST.test(f)) {
        const parent = basename(dirname(f));
        const token = GENERIC_STEM.test(stem) ? `${parent}/${stem}` : stem;
        const patterns = [
          new RegExp(`(?:from\\s+|import\\s*\\(|vi\\.mock\\s*\\()\\s*['"][^'"\\n]*\\/${escapeRe(token)}(?:\\.[cm]?[jt]sx?)?['"]`),
        ];
        if (stem === 'index' && parent && parent !== 'src') {
          patterns.push(new RegExp(`(?:from\\s+|import\\s*\\(|vi\\.mock\\s*\\()\\s*['"][^'"\\n]*\\/${escapeRe(parent)}['"]`));
        }
        sources.push({ dir: dirname(f), patterns });
      }
    }
  }
  if (sources.length && packageTests.length) {
    const candidates = packageTests.filter((t) => !out.has(t) && !DATABASE_TEST.test(t) && !/\.compare\.[cm]?[jt]sx?$/.test(t));
    const textOf = new Map();
    const read = (t) => {
      if (!textOf.has(t)) textOf.set(t, readSource(t));
      return textOf.get(t);
    };
    const queues = sources.map(({ dir: srcDir, patterns }) => {
      const byDir = new Map();
      for (const t of candidates) {
        const src = read(t);
        if (!patterns.some((re) => re.test(src))) continue;
        const d = dirname(t);
        const list = byDir.get(d);
        if (list) list.push(t);
        else byDir.set(d, [t]);
      }
      const groups = [...byDir.entries()]
        .sort(([a], [b]) => sharedPrefixSegments(srcDir, b) - sharedPrefixSegments(srcDir, a) || a.localeCompare(b))
        .map(([, list]) => list);
      const flat = [];
      for (let i = 0; ; i++) {
        let progressed = false;
        for (const g of groups) {
          if (i < g.length) {
            flat.push(g[i]);
            progressed = true;
          }
        }
        if (!progressed) break;
      }
      return flat;
    });
    const pos = queues.map(() => 0);
    let added = 0;
    for (let progressed = true; added < MAX_RELATED_TESTS && progressed;) {
      progressed = false;
      for (let qi = 0; qi < queues.length && added < MAX_RELATED_TESTS; qi++) {
        const q = queues[qi];
        while (pos[qi] < q.length && out.has(q[pos[qi]])) pos[qi]++;
        if (pos[qi] < q.length) {
          out.add(q[pos[qi]++]);
          added++;
          progressed = true;
        }
      }
    }
  }
  return [...out]
    .filter((f) => !DATABASE_TEST.test(f))
    .map((f) => f.slice(dir.length + 1))
    .sort();
}

export function formatExtensions(script) {
  const m = /\{([^}]+)\}/.exec(script ?? '');
  return m ? m[1].split(',') : [];
}

export function registriesOf(packages) {
  const out = [];
  for (const { dir, json } of packages) {
    const write = json.scripts?.['procedures:write'];
    const m = write && /node (\S*procedure-registry\.mjs) (\S+) (\S+) (\S+)/.exec(write);
    if (m) out.push({ dir, name: json.name, script: m[1], args: [m[2], m[3], m[4]] });
  }
  return out;
}

const under = (files, re) => files.some((f) => re.test(f));

export function plan({
  changed,
  present,
  formatExts,
  registries,
  has,
  base,
  needsBuild = {},
  runsAlone = () => false,
  workspaces = [],
  siblings = () => [],
  packageTestsOf = () => [],
  toolingTests = [],
  readSource = () => '',
  jobs = null,
  changesFuturesList = () => false,
}) {
  const checks = [];
  const fmt = new RegExp(`\\.(?:${formatExts.join('|')})$`);
  const toFormat = present.filter((f) => fmt.test(f));
  if (formatExts.length && toFormat.length && has('node_modules/.bin/prettier'))
    checks.push({
      id: 'format',
      cmd: ['node_modules/.bin/prettier', '--check', ...toFormat],
      fix: `pnpm exec prettier --write ${toFormat.length <= 6 ? toFormat.join(' ') : '<the files above>'}`,
    });
  const toSecretScan = present.filter((f) => SECRET_SCAN_FILE.test(f));
  if (has('tooling/ci/secret-scan.mjs') && toSecretScan.length)
    checks.push({
      id: 'secrets',
      cmd:
        toSecretScan.length <= 200
          ? ['node', 'tooling/ci/secret-scan.mjs', '--files', ...toSecretScan]
          : ['node', 'tooling/ci/secret-scan.mjs'],
      fix: 'replace each credential-shaped literal or :-fallback named above with an env var or step output; check again: node tooling/ci/secret-scan.mjs',
    });
  if (
    has('tooling/ci/dead-code.mjs') &&
    has('node_modules/knip/bin/knip.js') &&
    (under(changed, CODE) || changed.some((f) => /(?:^|\/)(?:package\.json|knip\.jsonc)$/.test(f)))
  )
    checks.push({
      id: 'dead-code',
      cmd: ['node', 'tooling/ci/dead-code.mjs', '--changed', ...(base ? ['--base', base] : [])],
      fix: 'delete each file or export named above, or drop its `export` (its line says which); check again: node tooling/ci/dead-code.mjs --changed',
    });
  if (has('tooling/ci/test-delta.mjs') && under(present, /\.(?:test|spec)\.[cm]?[jt]sx?$|\.(?:rs|t\.sol)$/))
    checks.push({
      id: 'test keep bar',
      cmd: ['node', 'tooling/ci/test-delta.mjs', 'guard', ...(base ? [base] : [])],
      fix: `add a \`Catches:\` comment above each added test case named above, or delete it if it does not clear docs/agents/testing.md; check again: node tooling/ci/test-delta.mjs guard ${base ?? 'origin/main'}`,
    });
  if (
    has('tooling/ci/ceilings.mjs') &&
    has('tooling/ci/ceilings.json') &&
    (under(present, /\.(?:[cm]?[jt]sx?|rs)$/) || changed.includes('tooling/ci/ceilings.json'))
  )
    checks.push({
      id: 'ceilings',
      cmd: ['node', 'tooling/ci/ceilings.mjs', ...(base ? ['--base', base] : [])],
      fix: 'bring each count named above under its ceiling in tooling/ci/ceilings.json (ceilings never rise); check again: node tooling/ci/ceilings.mjs',
    });
  if (
    has('tooling/ci/brand-scan.mjs') &&
    under(present, /^(?:apps\/(?:customer|admin|invitation)\/(?:src\/|index\.html$|public\/)|packages\/(?:ui|i18n)\/src\/|docs\/)/)
  )
    checks.push({
      id: 'brand',
      cmd: ['node', 'tooling/ci/brand-scan.mjs'],
      fix: 'remove each partner or model-vendor name named above from user-facing copy (Doctrine §0.7); check again: node tooling/ci/brand-scan.mjs',
    });
  if (has('tooling/ci/look-drift.mjs') && under(present, /^(?:apps\/customer\/|packages\/ui\/src\/lit\/).+\.(?:css|tsx?|mjs)$/))
    checks.push({
      id: 'look drift',
      cmd: ['node', 'tooling/ci/look-drift.mjs'],
      env: base ? { GUARD_BASE: base } : undefined,
      fix: 'replace each raw colour, pixel size, physical side or old token named above with its role token; check again: node tooling/ci/look-drift.mjs',
    });
  if (
    has('tooling/ci/app-values.mjs') &&
    under(present, /^(?:apps\/customer\/(?:src\/|index\.html$)|packages\/ui\/(?:src\/|app-screens\/))/)
  )
    checks.push({
      id: 'app values',
      cmd: ['node', 'tooling/ci/app-values.mjs'],
      fix: 'replace each raw colour, font size, radius or shadow named above with an APP token; check again: node tooling/ci/app-values.mjs',
    });
  if (has('tooling/ci/conflict-keys.mjs') && under(present, /^(?:services\/|crates\/|tooling\/ci\/conflict-keys)/))
    checks.push({
      id: 'conflict keys',
      cmd: ['node', 'tooling/ci/conflict-keys.mjs'],
      fix: 'absorb every unique key on each INSERT ... ON CONFLICT named above (or comment conflict-keys-ok); check again: node tooling/ci/conflict-keys.mjs',
    });
  if (
    has('tooling/ci/published-routes.mjs') &&
    under(changed, /^(?:services\/svc-trade\/src\/|apps\/customer\/src\/features\/developers\/served-routes\.generated\.ts$)/)
  )
    checks.push({
      id: 'published routes',
      cmd: ['node', 'tooling/ci/published-routes.mjs'],
      fix: 'node tooling/ci/published-routes.mjs --write, then commit the generated routes file',
    });
  if (
    has('tooling/ci/cross-package-reads.mjs') &&
    (under(present, VITEST_FILE) ||
      changed.includes('turbo.json') ||
      changed.includes('tooling/ci/test-read-edges.json') ||
      changed.some((f) => /(?:^|\/)package\.json$/.test(f)))
  )
    checks.push({
      id: 'cross-package reads',
      cmd: ['node', 'tooling/ci/cross-package-reads.mjs'],
      fix: 'node tooling/ci/cross-package-reads.mjs --write-turbo && pnpm exec prettier --write turbo.json (or update tooling/ci/test-read-edges.json)',
    });
  if (
    has('tooling/verify/generate-feature-map.mjs') &&
    under(
      changed,
      /^(?:apps\/customer\/src\/app\/(?:beta-screens\.json|rooms\/)|docs\/roadmap\/journeys\.json$|tooling\/verify\/(?:generate-feature-map\.mjs|features\/))/,
    )
  )
    checks.push({
      id: 'feature map',
      cmd: ['node', 'tooling/verify/generate-feature-map.mjs', '--check'],
      fix: 'pnpm verify:map, then commit tooling/verify/features/feature-map.json and README.md',
    });
  if (
    has('tooling/formal/run-tlc.mjs') &&
    under(
      changed,
      /^(?:tooling\/formal\/|services\/[^/]+\/model\/|services\/svc-trade\/src\/spot\/trade-service\/|services\/svc-pay\/src\/|services\/svc-identity\/src\/(?:router\.ts|auth\/)|services\/svc-ws\/src\/private\/|services\/svc-p2p\/src\/p2p-service\.ts$)/,
    )
  )
    checks.push({
      id: 'formal manifest sync',
      cmd: ['node', 'tooling/formal/run-tlc.mjs', '--check-sync'],
      fix: 'update tooling/formal/manifest.json, the TLA+ model, or its Mermaid statechart; verify with pnpm formal:check',
    });
  for (const r of registries)
    if (has('node_modules/.bin/prettier') && changed.some((f) => f.startsWith(`${r.dir}/src/`)))
      checks.push({
        id: `procedure registry (${r.name})`,
        cmd: ['node', r.script, ...r.args, '--check'],
        cwd: r.dir,
        fix: `pnpm --filter ${r.name} procedures:write`,
      });
  const tests = has('node_modules/.bin/turbo');
  const customer = tests && under(changed, /^apps\/customer\/(?!tests\/real-app\/[^/]+\.pw\.mjs$)/);
  const ui = tests && under(changed, /^packages\/ui\//);
  const contracts = tests && under(changed, /^packages\/contracts\/src\//);
  const vitest = (id, pkg, file, fix, extra = []) => ({
    id,
    vitest: true,
    build: pkg,
    cwd: PACKAGE_DIR[pkg],
    cmd: VITEST.concat('run', file, ...extra),
    fix: `${fix}; check again: pnpm --filter ${pkg} exec vitest run ${file}`,
  });
  if ((customer || contracts) && has('apps/customer/src/app/recorded-calls.test.ts'))
    checks.push(
      vitest(
        'recorded calls',
        '@intafaced/customer',
        'src/app/recorded-calls.test.ts',
        'make each call named above with api.call(RECORD, input) from its record, not by its module and path strings',
      ),
    );
  if (
    tests &&
    under(changed, /^(?:packages\/ui\/src\/|apps\/customer\/src\/(?:screens|app|features\/[^/]+\/screen)\/)/) &&
    has('packages/ui/src/theme/tokens.test.ts')
  )
    checks.push(
      vitest(
        'ui tokens',
        '@intafaced/ui',
        'src/theme/tokens.test.ts',
        'use a colour token from packages/ui/src/theme/tokens.ts in place of each hex in the files named above',
      ),
    );
  const catalogReads =
    tests &&
    (under(changed, /^apps\/admin\/src\/lib\//) ||
      contracts ||
      under(changed, /^services\/[^/]+\/src\/(?:router\.ts|router\/|routes\/|wire-replay\.golden\/)/));
  if (catalogReads && has('apps/admin/src/lib/ops-desk/catalog.test.ts'))
    checks.push(
      vitest(
        'ops-desk catalog',
        '@intafaced/admin',
        'src/lib/ops-desk/catalog.test.ts',
        "point each read named above at a query its service's router has, or add the query",
      ),
    );
  if (tests && changed.some(changesFuturesList) && has('apps/customer/scripts/futures-selectors.test.mjs'))
    checks.push(
      vitest(
        'futures selectors',
        '@intafaced/customer',
        'scripts/futures-selectors.test.mjs',
        'node apps/customer/scripts/futures-selectors.mjs --write, then commit the list it writes',
      ),
    );
  if (
    tests &&
    under(changed, /^(?:apps\/customer\/src\/features\/pay\/portal\/|packages\/contracts\/src\/customer-pay-portal-)/) &&
    has('apps/customer/src/features/pay/portal/copy-lint.test.ts')
  )
    checks.push(
      vitest(
        'portal copy',
        '@intafaced/customer',
        'src/features/pay/portal/copy-lint.test.ts',
        'remove each unused merchant portal copy key named above (or restore its reference)',
      ),
    );
  if (tests && under(changed, /^(?:apps\/customer|packages\/ui)\/src\/.+\.css$/) && has('apps/customer/src/app/kit-vars-declared.test.ts'))
    checks.push(
      vitest(
        'kit vars',
        '@intafaced/customer',
        'src/app/kit-vars-declared.test.ts',
        'declare each --if-* or --lit-* custom property read by apps/customer in a loaded sheet or remove the dead read',
      ),
    );
  if ((customer || ui) && has('apps/customer/src/app/render-record/compare-parts.tsx'))
    checks.push({
      id: 'render record',
      build: '@intafaced/customer',
      vitest: true,
      render: true,
      fix: 'pnpm --filter @intafaced/customer render:record, then commit the recordings it changes (they are the change in what people see)',
    });
  const touched = workspaces.filter((w) => changed.some((f) => f.startsWith(`${w.dir}/`) && CODE.test(f)));
  const typed = touched.filter((w) => w.json.scripts?.typecheck);
  if (tests && typed.length) {
    const filters = typed.map((w) => `--filter=${w.json.name}`);
    checks.push({
      id: 'typecheck',
      heavy: true,
      cmd: [
        'node_modules/.bin/turbo',
        'run',
        'typecheck',
        '--output-logs=errors-only',
        ...(jobs ? [`--concurrency=${jobs}`] : []),
        ...filters,
      ],
      fix: `fix each type error named above; check again: pnpm turbo run typecheck ${filters.join(' ')}`,
    });
  }
  for (const w of touched) {
    if (!/\bvitest\b|run-all\.mjs/.test(w.json.scripts?.test ?? '') || !has(`${w.dir}/node_modules/.bin/vitest`)) continue;
    const files = besideTests(w.dir, present, siblings, { packageTests: packageTestsOf(w.dir), readSource });
    if (tests && files.length)
      checks.push({
        id: `unit tests (${w.json.name})`,
        vitest: true,
        build: w.json.name,
        cwd: w.dir,
        cmd: VITEST.concat('run', ...files),
        fix: `make each failing test named above pass (fix the code it checks, or the test if the test is wrong); check again: pnpm --filter ${w.json.name} exec vitest run ${files.join(' ')}`,
      });
  }
  const tooling = toolingTestsOf(changed, has, needsBuild, { toolingTests, readSource }).filter((f) => !runsAlone(f));
  if (
    has('tooling/design/volt-keep-ids.test.mjs') &&
    has('tooling/design/volt-keep-ids.mjs') &&
    has('tooling/design/volt-keep-ids.json') &&
    under(changed, VOLT_KEEP_ID_INPUT) &&
    !tooling.includes('tooling/design/volt-keep-ids.test.mjs')
  )
    checks.push({
      id: 'volt keep ids',
      cmd: ['node', '--test', 'tooling/design/volt-keep-ids.test.mjs'],
      fix: 'restore any removed data-testid/data-cell/data-col used by a journey test, or run node tooling/design/volt-keep-ids.mjs --write if an allowlisted id is now held or unused; check again: node --test tooling/design/volt-keep-ids.test.mjs',
    });
  if (tooling.length) {
    const concurrency = tooling.length > 1 && jobs ? Math.min(Math.max(jobs, 1), 4) : 1;
    checks.push({
      id: 'tooling tests',
      cmd: ['node', '--test', `--test-concurrency=${concurrency}`, ...tooling],
      fix: `make each failing test named above pass (fix the code it checks, or the test if the test is wrong); check again: node --test ${tooling.join(' ')}`,
    });
  }
  return checks;
}

export function toolingTestsOf(changed, has, needsBuild = {}, { toolingTests = [], readSource = () => '' } = {}) {
  const out = new Set();
  const stems = [];
  const workflowStems = [];
  if (changed.some((f) => /^\.github\/(?:workflows\/[^/]+\.ya?ml|actions\/)/.test(f))) {
    for (const t of WORKFLOW_GUARD_TESTS) if (has(t) && !(t in needsBuild)) out.add(t);
  }
  for (const f of changed) {
    const wf = /^\.github\/workflows\/([^/]+\.ya?ml)$/.exec(f);
    if (wf) {
      workflowStems.push(new RegExp(`['"][^'"\\n]*${escapeRe(wf[1])}['"]`));
      continue;
    }
    const act = /^\.github\/actions\/([^/]+)\//.exec(f);
    if (act) {
      workflowStems.push(new RegExp(`['"][^'"\\n]*\\.github\\/actions\\/${escapeRe(act[1])}(?:['"/])`));
      continue;
    }
    if (!/^tooling\/.*\.mjs$/.test(f) || /(?:^|\/)(?:node_modules|dist|\.turbo)\//.test(f)) continue;
    const own = f.endsWith('.test.mjs') ? [f] : [f.replace(/\.mjs$/, '.test.mjs'), `${dirname(f)}.test.mjs`];
    for (const t of own) if (has(t) && !(t in needsBuild)) out.add(t);
    if (!f.endsWith('.test.mjs')) {
      const name = basename(f);
      const stem = name.replace(/\.mjs$/, '');
      const parent = basename(dirname(f));
      const token = GENERIC_STEM.test(stem) ? `${parent}/${name}` : name;
      stems.push(new RegExp(`['"][^'"\\n]*\\/${escapeRe(token)}['"]`));
    }
  }
  if ((stems.length || workflowStems.length) && toolingTests.length) {
    for (const t of toolingTests) {
      if (out.size >= MAX_TOOLING_TESTS) break;
      if (out.has(t) || !has(t) || t in needsBuild) continue;
      const src = readSource(t);
      if (
        stems.some((re) => re.test(src)) ||
        (workflowStems.length && WORKFLOW_READER.test(src) && workflowStems.some((re) => re.test(src)))
      )
        out.add(t);
    }
  }
  return [...out].sort();
}

export function bugTestRefusal({ issue, changedStatus, isTestPath, kindOf, generatedProof = () => null }) {
  if (generatedProof(changedStatus)) return null;
  const tests = changedStatus.filter((c) => c.status !== 'D' && isTestPath(c.path) && kindOf(c.path, '', {}) !== null);
  if (tests.length) return null;
  return `this fix for #${issue} adds or changes no test file: CI's Bug test on the base fails it with "this fix for #${issue} adds or changes no test file, so nothing shows it catches the bug".`;
}

const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

export function onlyTimedOut(out) {
  const text = String(out ?? '').replace(COLOUR, '');
  if (/Failed Suites|Unhandled (?:Errors?|Rejection)|Type Errors/.test(text)) return false;
  const header = /⎯ Failed Tests (\d+) ⎯/.exec(text);
  if (!header) return false;
  const summary = /^\s*Tests\s+(\d+) failed\b/m.exec(text);
  if (!summary || summary[1] !== header[1]) return false;
  const reports = [];
  for (const line of text.slice(header.index + header[0].length).split('\n')) {
    const last = reports.at(-1);
    if (/^\s*FAIL\s/.test(line)) {
      if (last && !last.error.length) last.tests++;
      else reports.push({ tests: 1, error: [] });
    } else if (last && last.error.length < 2 && line.trim()) last.error.push(line.trim());
  }
  return (
    reports.length > 0 &&
    reports.reduce((n, r) => n + r.tests, 0) === Number(header[1]) &&
    reports.every(
      ({ error: [message, hint] }) =>
        /^Error: Test timed out in \d+ms\.?$/.test(message ?? '') && (hint ?? '').startsWith('If this is a long-running test, '),
    )
  );
}

export function databaseSuites(out, readsDatabase) {
  const text = String(out ?? '').replace(COLOUR, '');
  const header = /⎯ Failed Suites (\d+) ⎯/.exec(text);
  if (!header) return { suites: [], only: false };
  const rest = text.slice(header.index + header[0].length);
  const end = rest.search(/⎯ Failed Tests \d+ ⎯|^\s*Test Files\s/m);
  const block = end < 0 ? rest : rest.slice(0, end);
  const heads = [...block.matchAll(/^[ \t]*FAIL[ \t]+(\S+)[ \t]*(.*)$/gm)];
  const fails = heads.map((m, i) => ({
    file: m[1],
    whole: m[2].trim().startsWith('['),
    named: m[2].trim().startsWith('>'),
    error:
      block
        .slice(m.index + m[0].length, heads[i + 1]?.index ?? block.length)
        .split('\n')
        .find((line) => line.trim()) ?? '',
  }));
  const asksForDatabase = (f) => f.named || (f.whole && readsTestDatabase(f.error));
  const suites = fails.filter((f) => asksForDatabase(f) && readsDatabase(f.file)).map((f) => f.file);
  const only =
    fails.length > 0 && suites.length === fails.length && !/⎯ Failed Tests \d+ ⎯|Unhandled (?:Errors?|Rejection)|Type Errors/.test(text);
  return { suites, only };
}

export const readsTestDatabase = (source) => /\bTEST_DATABASE_URL\b/.test(source);

const unescape = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;|&#xa0;/g, ' ')
    .replace(/&amp;/g, '&');

export function piecesOfRecording(html) {
  const out = new Set();
  for (const m of html.matchAll(/\s[\w:-]+="([^"]*)"/g)) {
    const v = unescape(m[1]).trim();
    if (v) out.add(v);
    for (const word of v.split(/\s+/)) if (word) out.add(word);
  }
  for (const m of html.matchAll(/>([^<]+)</g)) {
    const t = unescape(m[1]).trim();
    if (t) out.add(t);
  }
  return out;
}

export function piecesOfSource(text) {
  const out = new Set();
  const add = (s) => {
    const t = s.trim();
    if (t.length >= 4 && /[A-Za-z]/.test(t) && !/^[./@]/.test(t)) out.add(t);
  };
  for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\\\n]){3,160})\1/g)) {
    const lit = m[2];
    for (const part of lit.split(/\$\{[^}]*\}/)) add(part);
    for (const word of lit.split(/\s+/)) if (/-/.test(word) || word.length >= 8) add(word);
  }
  for (const m of text.matchAll(/>\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*?)\s*</g)) add(m[1]);
  for (const m of text.matchAll(/\.([A-Za-z][\w-]{2,})/g)) add(m[1]);
  return out;
}

export function partOfFile(file) {
  const [base, state] = file.replace(/\.html$/, '').split('--');
  const route = base === 'root' ? '/' : `/${base.replaceAll('__', '/')}`;
  return state ? `${route}#${state}` : route;
}

export function pickRecordings({ recordings, changedPieces, filePieces }, max = MAX_PARTS) {
  const df = new Map();
  for (const pieces of recordings.values()) for (const p of pieces) df.set(p, (df.get(p) ?? 0) + 1);
  const common = recordings.size / 2;
  const score = new Map();
  const credit = (pieces, weight) => {
    for (const p of pieces) {
      const n = df.get(p);
      if (!n || n > common) continue;
      for (const [file, has] of recordings) if (has.has(p)) score.set(file, (score.get(file) ?? 0) + weight / n);
    }
  };
  credit(changedPieces, 3);
  credit(filePieces, 1);
  return [...score]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([file]) => file);
}

export const renderPattern = (parts) => `part by part (?:${parts.map(escapeRe).join('|')})$|records no part that no longer exists`;

function renderPlan(git, base, changed) {
  const sources = changed.filter(
    (f) => /^(?:apps\/customer\/src|packages\/ui\/src)\//.test(f) && /\.(?:tsx?|css|json)$/.test(f) && !TEST.test(f),
  );
  const recordings = new Map();
  for (const f of readdirSync(join(ROOT, RENDER_DIR)).filter((n) => n.endsWith('.html')))
    recordings.set(f, piecesOfRecording(readFileSync(join(ROOT, RENDER_DIR, f), 'utf8')));
  const changedPieces = new Set();
  const filePieces = new Set();
  for (const f of sources) {
    const hunks = git('diff', '-U0', '--no-color', base, 'HEAD', '--', f)
      .split('\n')
      .filter((l) => /^[+-](?![+-]{2})/.test(l))
      .join('\n');
    for (const p of piecesOfSource(hunks)) changedPieces.add(p);
    for (const at of [base, 'HEAD']) {
      let text = '';
      try {
        text = git('show', `${at}:${f}`);
      } catch {}
      for (const p of piecesOfSource(text)) filePieces.add(p);
    }
  }
  let picked = pickRecordings({ recordings, changedPieces, filePieces });
  if (!picked.length && sources.some((f) => SHARED_RENDER_SOURCES.test(f))) {
    picked = [...recordings.keys()].sort().slice(0, MAX_PARTS);
  }
  let unrecorded = [];
  try {
    const routes = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import { sweepRoutes } from './tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
        ],
        { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    );
    const known = new Set([...recordings.keys()].map(partOfFile));
    unrecorded = routes.filter((r) => !known.has(r));
  } catch {}
  const direct = changed
    .filter((f) => f.startsWith(`${RENDER_DIR}/`) && f.endsWith('.html'))
    .map((f) => f.slice(RENDER_DIR.length + 1))
    .filter((f) => recordings.has(f))
    .slice(0, MAX_PARTS);
  return [...new Set([...unrecorded, ...direct.map(partOfFile), ...picked.map(partOfFile)])];
}

export function ownLimit(ms) {
  const limit = Math.max(5_000, Math.floor(ms));
  return [`--testTimeout=${limit}`, `--hookTimeout=${limit}`];
}

function run([bin, ...args], { cwd = ROOT, deadline, env }) {
  return new Promise((resolve) => {
    const left = deadline - Date.now();
    if (left <= 0) return resolve({ verdict: 'timeout', out: '' });
    let out = '';
    const c = toolCommand(bin, args);
    const child = spawn(c.file, c.args, {
      cwd: join(ROOT, cwd === ROOT ? '' : cwd),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: c.detached,
      shell: c.shell,
    });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => {
      stopTree(child);
      resolve({ verdict: 'timeout', out });
    }, left);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ verdict: code === 0 ? 'pass' : 'fail', out });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ verdict: 'fail', out: `${out}${e.message}\n` });
    });
  });
}

function repoOf(git) {
  try {
    const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(git('remote', 'get-url', 'origin').trim());
    if (m) return m[1];
  } catch {}
  return 'INTAFACED/intafaced';
}

const ghIssue = (repo) => (n) =>
  new Promise((resolve, reject) =>
    execFile('gh', ['api', `repos/${repo}/issues/${n}`], { timeout: 15_000, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err)
        return reject(
          new Error(
            String(stderr || err.message)
              .trim()
              .split('\n')[0],
          ),
        );
      resolve({ ok: true, status: 200, json: async () => JSON.parse(stdout) });
    }),
  );

async function importsCheck({ git, has, from, changedStatus, candidates, base }) {
  if (!has('tooling/scripts/pre-push-bug-imports.mjs')) return null;
  const { refusal } = await import('./pre-push-bug-imports.mjs');
  let main;
  try {
    main = git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}').trim();
  } catch {
    main = from;
  }
  const texts = new Map();
  const read = (rev, path) => {
    const key = `${rev}:${path}`;
    if (!texts.has(key)) {
      let text = null;
      try {
        text = git('show', key);
      } catch {}
      texts.set(key, text);
    }
    return texts.get(key);
  };
  const packages = new Map();
  for (const top of ['apps', 'services', 'packages'])
    if (has(top))
      for (const d of readdirSync(join(ROOT, top))) {
        try {
          const name = JSON.parse(readFileSync(join(ROOT, top, d, 'package.json'), 'utf8')).name;
          if (name) packages.set(name, `${top}/${d}`);
        } catch {}
      }
  const packageOf = (path) => {
    for (let dir = dirname(path); dir !== '.' && dir !== '/'; dir = dirname(dir))
      if (has(`${dir}/package.json`)) return JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
    return null;
  };
  const found = (issue) => refusal({ issue, changedStatus, read, base: main, head: 'HEAD', packages, packageOf });
  if (!found(candidates[0])) return null;
  const issue = await base.bugOf(candidates, ghIssue(repoOf(git)), (line) =>
    console.log(`changed-file checks: bug test: ${line} (as CI's Bug test on the base does)`),
  );
  if (!issue) return null;
  return {
    id: 'bug test',
    refused: found(issue),
    fix: `at least one changed test must load on main and fail there by its own expect or assert: in it, import only modules and exports main already has and reach the fix through them, so the Bug test on the base can run it. Check again: node tooling/scripts/pre-push-changed.mjs`,
  };
}

async function bugCheck({ git, has, from, changedStatus, branches }) {
  if (!has('tooling/ci/bug-test-base.mjs')) return null;
  let names = String(branches ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (!names.length)
    try {
      names = [git('symbolic-ref', '--short', 'HEAD').trim()];
    } catch {}
  const base = await import('../ci/bug-test-base.mjs');
  const candidates = [...new Set(names.flatMap((b) => base.bugCandidates({ headRef: b })))];
  if (!candidates.length) return null;
  const seen = bugTestRefusal({
    issue: candidates[0],
    changedStatus,
    isTestPath: base.isTestPath,
    kindOf: base.kindOf,
    generatedProof: base.generatedProof,
  });
  if (!seen) return importsCheck({ git, has, from, changedStatus, candidates, base });
  if (base.commentOnly(from, changedStatus)) {
    console.log('changed-file checks: bug test: this push changes only comments or blank space, so no test can show it and none is needed');
    return null;
  }
  const issue = await base.bugOf(candidates, ghIssue(repoOf(git)), (line) =>
    console.log(`changed-file checks: bug test: ${line} (as CI's Bug test on the base does)`),
  );
  if (!issue) return null;
  return {
    id: 'bug test',
    refused: bugTestRefusal({
      issue,
      changedStatus,
      isTestPath: base.isTestPath,
      kindOf: base.kindOf,
      generatedProof: base.generatedProof,
    }),
    fix: `add the test that fails on the code before this fix, beside the code it checks (a *.test.* file, a journey or a Rust test), in this push; the Bug test on the base runs it there. Check again: node tooling/scripts/pre-push-changed.mjs`,
  };
}

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.git', 'real-app', 'e2e']);
function walkTests(absDir, relPrefix, match) {
  const out = [];
  const visit = (abs, rel) => {
    let ents;
    try {
      ents = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (SKIP_DIRS.has(e.name)) continue;
      const nextAbs = join(abs, e.name);
      const nextRel = `${rel}/${e.name}`;
      if (e.isDirectory()) visit(nextAbs, nextRel);
      else if (match(nextRel)) out.push(nextRel);
    }
  };
  visit(absDir, relPrefix);
  return out.sort();
}

async function main() {
  const flag = (name) => {
    const at = process.argv.indexOf(name);
    return at >= 0 ? process.argv[at + 1] : undefined;
  };
  const limitSeconds = Number(flag('--limit') ?? LIMIT_SECONDS);
  const git = (...a) =>
    execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  let base;
  let changed;
  let present;
  let changedStatus;
  try {
    base = flag('--base') ?? git('merge-base', 'origin/main', 'HEAD').trim();
    changed = git('diff', '--name-only', '--no-renames', base, 'HEAD').split('\n').filter(Boolean);
    present = git('diff', '--name-only', '--no-renames', '--diff-filter=ACMR', base, 'HEAD').split('\n').filter(Boolean);
    changedStatus = git('diff', '--name-status', '--no-renames', base, 'HEAD')
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t'))
      .map(([status, path]) => ({ status: status[0], path }));
  } catch {
    console.log('changed-file checks: git cannot say what this push changes; left to CI');
    return 0;
  }
  if (!changed.length) return 0;
  const has = (f) => existsSync(join(ROOT, f));
  const readJson = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
  const toolingGate = has('tooling/scripts/tooling-tests.mjs') ? await import('./tooling-tests.mjs') : null;
  const packages = has('packages') ? readdirSync(join(ROOT, 'packages')).filter((d) => has(`packages/${d}/package.json`)) : [];
  const checks = plan({
    changed,
    present,
    formatExts: has('package.json') ? formatExtensions(readJson('package.json').scripts?.['format:check']) : [],
    registries: registriesOf(packages.map((d) => ({ dir: `packages/${d}`, json: readJson(`packages/${d}/package.json`) }))),
    has,
    base,
    needsBuild: toolingGate?.NEEDS_BUILD ?? {},
    runsAlone: (f) => Boolean(toolingGate?.runsAlone(readFileSync(join(ROOT, f), 'utf8'))),
    workspaces: ['apps', 'services', 'packages'].flatMap((top) =>
      has(top)
        ? readdirSync(join(ROOT, top))
            .filter((d) => has(`${top}/${d}/package.json`))
            .map((d) => ({ dir: `${top}/${d}`, json: readJson(`${top}/${d}/package.json`) }))
        : [],
    ),
    siblings: (dir) => {
      try {
        return readdirSync(join(ROOT, dir));
      } catch {
        return [];
      }
    },
    packageTestsOf: (dir) => walkTests(join(ROOT, dir), dir, (p) => VITEST_FILE.test(p) && !DATABASE_TEST.test(p)),
    toolingTests: needsToolingTestWalk(changed) ? walkTests(join(ROOT, 'tooling'), 'tooling', (p) => p.endsWith('.test.mjs')) : [],
    readSource: (f) => {
      try {
        return readFileSync(join(ROOT, f), 'utf8');
      } catch {
        return '';
      }
    },
    jobs: localJobs(),
    changesFuturesList: has('apps/customer/scripts/futures-selectors-reads.mjs')
      ? (await import('../../apps/customer/scripts/futures-selectors-reads.mjs')).changesTheList
      : undefined,
  });
  const bug = await bugCheck({ git, has, from: base, changedStatus, branches: flag('--branches') });
  if (bug) checks.push(bug);
  if (!checks.length) return 0;

  const started = Date.now();
  const deadline = started + limitSeconds * 1000;
  const env = { ...process.env };
  for (const k of ['WIRE_REPLAY_WRITE', 'RENDER_RECORD', 'NODE_TEST_CONTEXT']) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith('GIT_') && k !== 'GIT_EXEC_PATH') delete env[k];
  console.log(`changed-file checks: ${checks.map((c) => c.id).join(', ')}; limit ${limitSeconds}s`);

  const builds = [...new Set(checks.map((c) => c.build).filter(Boolean))];
  const gate = flag('--build-after');
  let buildDeadline = deadline;
  const opened = checks.some((c) => c.build || c.heavy)
    ? (async () => {
        while (gate && !existsSync(gate) && Date.now() < deadline + 60_000) await new Promise((r) => setTimeout(r, 200));
        buildDeadline = Date.now() + limitSeconds * 1000;
      })()
    : Promise.resolve();
  const built = builds.length
    ? opened.then(() =>
        run(['pnpm', 'turbo', 'run', 'build', '--output-logs=errors-only', ...builds.map((p) => `--filter=${p}^...`)], {
          deadline: buildDeadline,
          env,
        }),
      )
    : Promise.resolve({ verdict: 'pass', out: '' });
  const total = started + Math.max(limitSeconds, TOTAL_SECONDS) * 1000;
  const turns = new Map();
  let previous = Promise.resolve();
  for (const c of checks.filter((x) => (x.build || x.heavy) && !x.refused).sort((a, b) => lineRank(a) - lineRank(b))) {
    let release;
    const done = new Promise((resolve) => (release = resolve));
    turns.set(c, { after: previous, release });
    previous = done;
  }
  const results = await Promise.all(
    checks.map(async (c) => {
      const turn = turns.get(c);
      if (turn) await turn.after;
      try {
        return await runCheck(c);
      } finally {
        turn?.release();
      }
    }),
  );

  async function runCheck(c) {
    const t0 = Date.now();
    if (c.refused) return { c, verdict: 'fail', out: c.refused, took: 0 };
    if (c.heavy) await Promise.all([opened, built]);
    if (c.build) {
      const b = await built;
      if (b.verdict !== 'pass') return { c, ...b, out: `the packages its test reads did not build:\n${b.out}`, took: 0 };
    }
    let cmd = c.cmd;
    if (c.render) {
      const parts = renderPlan(git, base, changed);
      c.name = c.id;
      c.id = `render record (${parts.length ? parts.join(' ') : 'stale recordings only'})`;
      c.cwd = PACKAGE_DIR['@intafaced/customer'];
      cmd = VITEST.concat('run', '--config', 'vitest.render.config.ts', '-t', renderPattern(parts));
    }
    const until = Math.min(Date.now() + limitSeconds * 1000, total);
    const checkEnv = c.env ? { ...env, ...c.env } : env;
    const r = await run(c.vitest ? cmd.concat(ownLimit(until - Date.now())) : cmd, { cwd: c.cwd, deadline: until, env: checkEnv });
    if (c.vitest && r.verdict === 'fail' && onlyTimedOut(r.out)) Object.assign(r, { verdict: 'timeout', testLimit: true });
    if (c.vitest && r.verdict === 'fail' && !env.TEST_DATABASE_URL?.trim()) {
      const db = databaseSuites(r.out, (f) => {
        try {
          return readsTestDatabase(readFileSync(join(ROOT, c.cwd ?? '', f), 'utf8'));
        } catch {
          return false;
        }
      });
      if (db.only) Object.assign(r, { verdict: 'no database' });
      else if (db.suites.length) r.noDatabase = db.suites;
    }
    return { c, ...r, took: Math.round((Date.now() - t0) / 1000) };
  }

  const took = Math.round((Date.now() - started) / 1000);
  const red = results.filter((r) => r.verdict === 'fail');
  const late = results.filter((r) => r.verdict === 'timeout');
  for (const r of red) {
    console.error(
      r.noDatabase
        ? `\n  ✖ ${r.c.id} failed — push refused. CI runs the same check with a test database: the failed suites of ${[...new Set(r.noDatabase)].join(', ')} need one (TEST_DATABASE_URL is unset here) and are not counted; the other failures below would fail there the same way:\n`
        : `\n  ✖ ${r.c.id} failed — push refused. CI runs the same check and would fail the same way:\n`,
    );
    console.error(
      r.out
        .trimEnd()
        .split('\n')
        .slice(-60)
        .map((l) => `    ${l}`)
        .join('\n'),
    );
    console.error(`\n    Fix: ${r.c.fix}\n`);
  }
  for (const r of results.filter((x) => x.verdict === 'no database'))
    console.log(
      `changed-file checks: ${r.c.id} NO DATABASE — its only failures were suites that need a test database (TEST_DATABASE_URL is unset here), not a finding; the push goes on and CI's Tests job runs them with one`,
    );
  for (const r of late)
    console.log(
      r.testLimit
        ? `changed-file checks: ${r.c.id} TIMEOUT — its only failures were tests past their time limit (a busy machine), not a finding; the push goes on and CI judges it`
        : `changed-file checks: ${r.c.id} TIMEOUT after ${limitSeconds}s — stopped; the push goes on and CI judges it`,
    );
  console.log(`changed-file checks: ${results.map((r) => `${r.c.id} ${r.verdict}${r.took ? ` ${r.took}s` : ''}`).join(', ')} (${took}s)`);
  const refusals = flag('--refusals');
  if (refusals && red.length) writeFileSync(refusals, red.map((r) => `${r.c.name ?? r.c.id}\n`).join(''));
  return red.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exit(await main());
