#!/usr/bin/env node
/**
 * DEFINITION OF DONE GATE — §14, enforced.
 *
 *   "Never half done. A module ships when its Definition of Done passes — not
 *    before, and nothing 'temporary' survives to the next phase." (§0.1)
 *
 * Run: `pnpm gate [service-name]`
 *
 * Checks, per service:
 *   1. README with API contract, event subjects, and ledger recipes used
 *   2. Zero TODOs referencing "later" without a §13 socket entry
 *   3. Tests exist for every money path (a file that posts to the ledger or
 *      builds a recipe is reachable from some test in the service)
 *   4. Observability wired — the service registers a tracer
 *   5. Admin controls — the module has a kill-switch the operator can reach
 *
 * REPO-WIDE doctrine scans (brand, custody, secrets, dual-book, migrations,
 * kill-switch reachability, …) are NOT here. They live in one list —
 * `tooling/ci/gates.mjs` — which `pnpm verify` and CI's `gates` job both run.
 * Run them with `pnpm gates`. See the note in the run section below for why
 * they moved.
 *
 * Checks 1–6 are mechanical. The DoD items that cannot be automated (SLO
 * dashboard panel, e2e failure paths) are printed as a manual checklist so the
 * reviewer signs them explicitly rather than by silence.
 */
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, basename, resolve } from 'node:path';

const ROOT = process.cwd();
const SERVICES = join(ROOT, 'services');
const target = process.argv[2];

const REQUIRED_README_SECTIONS = [
  { heading: /##\s*API/i, name: 'API contract' },
  { heading: /##\s*Events/i, name: 'Event subjects' },
  { heading: /##\s*Ledger/i, name: 'Ledger recipes used' },
];

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage', 'drizzle', '.next']);

function* walk(dir, extensions) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full, extensions);
    else if (extensions.some((e) => name.endsWith(e))) yield full;
  }
}

function checkService(serviceDir) {
  const service = basename(serviceDir);
  const failures = [];

  const readme = join(serviceDir, 'README.md');
  if (!existsSync(readme)) {
    failures.push('README.md is missing (§14: "Docs: service README with API contract, event subjects, ledger recipes used")');
  } else {
    const content = readFileSync(readme, 'utf8');
    for (const { heading, name } of REQUIRED_README_SECTIONS) {
      if (!heading.test(content)) failures.push(`README.md has no "${name}" section`);
    }
  }

  for (const file of walk(join(serviceDir, 'src'), ['.ts', '.tsx'])) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/\b(TODO|FIXME|HACK|XXX)\b/i.test(line)) return;
      if (!/\blater\b|\bfor now\b|\btemporar/i.test(line)) return;
      if (/§13|Section 13|SOCKET:/i.test(line)) return;
      failures.push(`${relative(ROOT, file)}:${i + 1} — deferred work with no §13 socket entry: "${line.trim().slice(0, 90)}"`);
    });
  }

  const srcDir = join(serviceDir, 'src');
  const moneyFiles = [];
  for (const file of walk(srcDir, ['.ts'])) {
    if (file.includes('.test.')) continue;
    const content = readFileSync(file, 'utf8');
    if (/ledger\.post\(|recipes\.[a-zA-Z]|\bpostRecipe\(/.test(content)) moneyFiles.push(file);
  }
  const testFiles = [...walk(srcDir, ['.test.ts'])];

  function importsOf(sourceFile) {
    if (!existsSync(sourceFile)) return [];
    const source = readFileSync(sourceFile, 'utf8');
    const dir = join(sourceFile, '..');
    return [...source.matchAll(/from\s+'(\.[^']+)'/g)].map((m) => resolve(dir, m[1].replace(/\.js$/, '.ts')));
  }

  /**
   * Everything reachable from the tests, following imports transitively.
   *
   * Transitive on purpose. A test that drives `bank-service.ts`, which delegates
   * to `earn/earn-service.ts`, genuinely exercises the earn money paths — and
   * requiring a direct import would be checking the shape of the call graph
   * rather than whether the code is covered.
   */
  const reachable = new Set();
  const queue = [...testFiles];
  while (queue.length > 0) {
    const current = queue.pop();
    for (const imported of importsOf(current)) {
      if (reachable.has(imported)) continue;
      reachable.add(imported);
      queue.push(imported);
    }
  }

  for (const file of moneyFiles) {
    const covered = reachable.has(file);

    if (!covered) {
      failures.push(
        `${relative(ROOT, file)} moves value but no test in this service imports it ` +
          `(§14: money paths ≥ 95% coverage). Import it from a test, or add ${basename(file, '.ts')}.test.ts.`,
      );
    }
  }

  const hasTracing = [...walk(srcDir, ['.ts'])].some((f) => /@opentelemetry|initTracing|withSpan/.test(readFileSync(f, 'utf8')));
  if (existsSync(srcDir) && !hasTracing) {
    failures.push('no OpenTelemetry instrumentation found (§14: traces + one SLO dashboard panel)');
  }

  const flagsFile = join(ROOT, 'packages', 'config', 'src', 'flags.ts');
  if (existsSync(flagsFile)) {
    const moduleId = service.replace(/^svc-/, '');
    const flags = readFileSync(flagsFile, 'utf8');

    const declared = new Set([...flags.matchAll(/\bdef\(\s*'[^']+'\s*,\s*'([^']+)'/g)].map((m) => m[1]));

    if (!declared.has(moduleId)) {
      failures.push(
        `module "${moduleId}" has no flag declared against it in FLAG_REGISTRY — ` + `the operator has no kill-switch (§14 admin controls)`,
      );
    }
  }

  return { service, failures };
}

const services = existsSync(SERVICES)
  ? readdirSync(SERVICES)
      .map((s) => join(SERVICES, s))
      .filter((d) => statSync(d).isDirectory())
      .filter((d) => !target || basename(d) === target || basename(d) === `svc-${target}`)
  : [];

if (target && services.length === 0) {
  console.error(`✖ no service matching "${target}" under services/`);
  process.exit(1);
}

console.log('\n══ DEFINITION OF DONE GATE (§14) ══\n');

console.log('  Repo-wide doctrine gates run separately — `pnpm gates` (tooling/ci/gates.mjs).');
console.log('  `pnpm verify` runs those FIRST; this gate is the per-service §14 DoD.\n');

let serviceFailed = false;
for (const dir of services) {
  const { service, failures } = checkService(dir);
  if (failures.length === 0) {
    console.log(`  ✓ ${service}`);
  } else {
    serviceFailed = true;
    console.log(`  ✖ ${service} — ${failures.length} DoD failure(s)`);
    for (const f of failures) console.log(`      · ${f}`);
  }
}

if (services.length === 0) {
  console.log('  (no services built yet — Phase 0 is foundations; the gate re-arms as each service lands)');
}

console.log('\n── Manual sign-off required (not automatable) ──');
console.log('  □ e2e happy path + top-3 failure paths green in CI');
console.log('  □ Every user-facing string i18n-keyed');
console.log('  □ At least one SLO dashboard panel exists in Grafana');
console.log('  □ Kill-switch verified reachable from apps/admin');
console.log('');

if (serviceFailed) {
  console.error('✖ DoD GATE FAILED — the module does not ship (Doctrine §0.1: never half done)\n');
  process.exit(1);
}

console.log('✓ DoD gate passed\n');
