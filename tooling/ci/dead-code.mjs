#!/usr/bin/env node
/**
 * DEAD CODE: no change adds a file or an export that nothing uses (project-state#2848).
 *
 * An agent copies the nearest example, and dead code reads as live. knip (configured in knip.jsonc) lists every file no
 * entry reaches and every export no other file imports, across every workspace. What it lists on main today is
 * tooling/ci/dead-code-baseline.json, which may only shrink: a finding missing from it fails and is named with its fix.
 * A baseline row knip no longer finds is printed for deletion (`--write` deletes it) and never fails: a fix never fails
 * the build.
 *
 * It also holds KEEPERS, the modules a dead-code sweep must never remove: before this gate the reachability scan held
 * them, and a missing keeper fails here.
 *
 * Usage (from the repo root):
 *   node tooling/ci/dead-code.mjs           run knip, compare with the baseline, exit 1 on a new finding
 *   node tooling/ci/dead-code.mjs --write   also delete the baseline rows knip no longer finds (never adds one)
 *   node tooling/ci/dead-code.mjs --changed [--base <commit>]
 *                                           the pre-push run (tooling/scripts/pre-push-changed.mjs): knip reads only the
 *                                           workspaces the change touches since <commit> (default: its merge base with
 *                                           origin/main) and judges the findings in them. CI runs the whole repo.
 *
 * Why --changed: knip spends most of a run parsing every file (13,997 on 2 Dec, 45 of 58 s), and on the box beside eight
 * other builders the whole-repo run passed the hook's 90 s limit, so the push went on unrefused and CI's gate refused it
 * a round later (12 PR runs in a week). knip's own `--workspace` reads the chosen workspaces, the root, what they depend
 * on and what depends on them directly, with no cache, so its verdict is the same on every run. Every whole-repo finding
 * in the chosen workspaces is found here too, as this run reads fewer importers, never more. A finding here that the
 * whole-repo run lacks needs an importer in a workspace knip did not read, reaching the module by a relative path: a
 * static import, or a dynamic one of a URL, which makes every export used (a Customer app test loads svc-market's signal
 * publisher so). Such a finding is left to CI, with the file
 * that keeps it named: a code file of an unread workspace whose relative path resolves to the finding's file and, for an
 * export, names it, loads the whole module (`import(`, `import * as`, `export * from`) or starts the file (a package.json
 * script or a config). On main on 2 Dec, each workspace read alone this way left no finding the whole-repo run lacks.
 * A change to knip.jsonc or the root's package.json or workspace list runs the whole repo.
 * Its test, dead-code.test.mjs, plants each fault.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASELINE = 'tooling/ci/dead-code-baseline.json';
export const CONFIG = 'knip.jsonc';

/**
 * KEEPERS: each imports a live source and asserts against it. The agent money-tool deny lists they once guarded are held
 * in Rust now (`crates/svc-agents/tests/money_deny.rs`). A sweep by filename pattern (`*-honesty.ts`) would take them.
 * To retire one, delete its line here in the same PR and say why in the body.
 */
export const KEEPERS = [
  'packages/config/src/fiat-currency-honesty.ts',
  'packages/config/src/module-id-honesty.ts',
  'packages/config/src/marketing-language.ts',
  'packages/contracts/src/analytics-metric-honesty.ts',
  'services/svc-identity/src/affiliates/commission-tier-honesty.ts',
  'services/svc-notify/src/channels/refusal-code-honesty.ts',
];

/** knip's JSON report as findings: `file` for a dead file, `file#name` for a dead export, sorted. */
export function findingsOf(report) {
  const out = new Set();
  for (const issue of report.issues ?? []) {
    if ((issue.files ?? []).length) out.add(issue.file);
    for (const e of issue.exports ?? []) out.add(`${issue.file}#${e.name}`);
  }
  return [...out].sort();
}

/** What changed against the baseline: `added` fails, `gone` is printed for deletion. */
export function compare(found, baseline) {
  const known = new Set(baseline);
  const now = new Set(found);
  return { added: found.filter((f) => !known.has(f)), gone: baseline.filter((b) => !now.has(b)) };
}

/** One line per new finding, with its fix. */
export function explain(finding) {
  const [file, name] = finding.split('#');
  if (!name)
    return `${file}: no entry reaches this file (no test, runner, gate or start file imports it). Delete it, or import it from what should use it.`;
  return `${file}: export ${name} is imported by no other file. Drop \`export\` if this file uses it, else delete it.`;
}

export function runKnip(root, workspaces = []) {
  const bin = join(root, 'node_modules', 'knip', 'bin', 'knip.js');
  if (!existsSync(bin)) throw new Error(`knip is not installed at ${bin}: run pnpm install.`);
  const args = [bin, '--include', 'files,exports', '--reporter', 'json', '--no-progress', '--no-exit-code'];
  for (const w of workspaces) args.push('--workspace', w);
  const run = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  // A plugin that cannot load its config drops that workspace's entries, so every file behind them would read as dead.
  if (run.status !== 0 || /\bERROR\b/.test(run.stderr)) {
    throw new Error(`knip did not finish cleanly (exit ${run.status}):\n${run.stderr.trim()}`);
  }
  return JSON.parse(run.stdout);
}

/** The files whose change only a whole-repo run can judge: knip's config, the root's manifest and its workspace list. */
export const WHOLE_REPO = ['knip.jsonc', 'package.json', 'pnpm-workspace.yaml'];

/** Each workspace folder knip reads (`<apps|services|packages|tooling|sites>/<name>` holding a package.json): its manifest. */
function workspaceManifests(root) {
  const out = new Map();
  for (const top of ['apps', 'services', 'packages', 'tooling', 'sites']) {
    if (!existsSync(join(root, top))) continue;
    for (const d of readdirSync(join(root, top)))
      if (existsSync(join(root, top, d, 'package.json')))
        out.set(`${top}/${d}`, JSON.parse(readFileSync(join(root, top, d, 'package.json'), 'utf8')));
  }
  return out;
}

/**
 * The workspaces knip's `--workspace` reads for `chosen`, as its ConfigurationChief.getIncludedWorkspaces does: those,
 * what they depend on (any kind of dependency, on and on) and what depends on one of them directly. The root also.
 */
export function readBy(chosen, manifests) {
  const dirOf = new Map([...manifests].map(([dir, m]) => [m.name, dir]));
  const kinds = ['peerDependencies', 'devDependencies', 'optionalDependencies', 'dependencies'];
  const deps = (dir) =>
    kinds.flatMap((k) => Object.keys(manifests.get(dir)?.[k] ?? {})).flatMap((n) => (dirOf.has(n) ? [dirOf.get(n)] : []));
  const first = new Set([...chosen, '.']);
  const read = [...first];
  for (let i = 0; i < read.length; i++) for (const d of deps(read[i])) if (!read.includes(d)) read.push(d);
  for (const dir of manifests.keys()) if (deps(dir).some((d) => first.has(d))) read.push(dir);
  return new Set(read);
}

/** The workspace a path belongs to: the workspace folder it sits in, else the root ('.'). */
export function workspaceOf(path, dirs) {
  const m = /^([^/]+\/[^/]+)\//.exec(path);
  return m && dirs.has(m[1]) ? m[1] : '.';
}

/** The name an importer writes to reach a file: its own without the extension, or its folder's for an index file. */
export function moduleName(file) {
  const own = basename(file).replace(/\.[cm]?[jt]sx?$/, '');
  return own === 'index' ? basename(dirname(file)) : own;
}

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|jsx)$|(?:^|\/)package\.json$/;

/** A module path without its extension or a trailing `/index`: what an import of it may write. */
const bare = (path) => path.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');

/**
 * Whether a file reaches `target` by a relative path: an import, a `new URL(...)`, or a script in a package.json, each
 * read from the file's own folder (a package.json's scripts run there too).
 */
export function refersTo(file, text, target) {
  const want = bare(target);
  for (const rel of text.match(/(?<![\w.$@/-])\.\.?\/[^\s'"`)\],;]+/g) ?? [])
    if (bare(posix.join(posix.dirname(file), rel)) === want) return true;
  return false;
}

/** A load of a whole module, which makes every export used: `import(`, `import * as`, `export * from`. */
const WHOLE_MODULE = /\bimport\s*\(|\bimport\s*\*\s*as\b|\bexport\s*\*\s*from\b/;
/** A file knip reads for its entries: a package.json's scripts start a file, a config names one. */
const STARTS = /(?:^|\/)package\.json$|\.config\.[cm]?[jt]s$/;

/**
 * The finding a code file of an unread workspace (not in `read`, which holds the root) may keep, as finding -> file: one
 * that reaches the finding's file by a relative path and, for an export, names it, loads the whole module, or starts the
 * file (a package.json or a config). knip read none of them, so the whole-repo run may count that import; CI judges it.
 */
export function keptOutside(findings, read, { grep, readFile, dirs }) {
  const out = new Map();
  for (const f of findings) {
    const [file, name] = f.split('#');
    for (const hit of grep(moduleName(file))) {
      if (read.has(workspaceOf(hit, dirs)) || hit === file || !CODE.test(hit)) continue;
      const text = readFile(hit);
      if (!refersTo(hit, text, file)) continue;
      const named = new RegExp(`(?<![\\w$])${name?.replace(/\$/g, '\\$')}(?![\\w$])`);
      if (name && !STARTS.test(hit) && !WHOLE_MODULE.test(text) && !named.test(text)) continue;
      out.set(f, hit);
      break;
    }
  }
  return out;
}

/** The --changed run: the findings in the changed workspaces that the baseline lacks, judged as the top comment says. */
function changedFindings(root, base, baseline, log) {
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD').stdout.split('\n').filter(Boolean);
  if (changed.some((f) => WHOLE_REPO.includes(f))) {
    log(`  dead code: the change touches ${changed.filter((f) => WHOLE_REPO.includes(f)).join(', ')}: the whole repo is read`);
    return compare(findingsOf(runKnip(root)), baseline).added;
  }
  const manifests = workspaceManifests(root);
  const dirs = new Set(manifests.keys());
  const mine = [...new Set(changed.filter((f) => CODE.test(f)).map((f) => workspaceOf(f, dirs)))].sort();
  if (!mine.length) return [];
  const inMine = (f) => mine.includes(workspaceOf(f.split('#')[0], dirs));
  log(`  dead code: reading the changed workspaces: ${mine.join(', ')}`);
  const added = compare(findingsOf(runKnip(root, mine)), baseline).added.filter(inMine);
  const grep = (text) => git('grep', '-l', '-F', '-e', text, '--', '.').stdout.split('\n').filter(Boolean);
  const read = readBy(mine, manifests);
  const kept = keptOutside(added, read, { grep, readFile: (f) => readFileSync(join(root, f), 'utf8'), dirs });
  for (const [f, by] of kept) log(`  dead code: ${f} left to CI: ${by}, in a workspace not read, may import it`);
  return added.filter((f) => !kept.has(f));
}

/** Names each new finding with its fix, and fails. */
function refuse(added) {
  console.error(`\n  x DEAD CODE - ${added.length} new finding(s) knip lists that ${BASELINE} does not:\n`);
  for (const a of added) console.error(`      ${explain(a)}`);
  console.error(
    [
      '',
      '  The baseline may only shrink. A file or export moved or renamed keeps its finding under the new name: fix it',
      '  rather than adding a row. If a runner starts the file by a path knip cannot read, name it as an entry in knip.jsonc.',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

function main() {
  const root = process.cwd();
  const missing = KEEPERS.filter((k) => !existsSync(join(root, k)));
  if (missing.length) {
    console.error(`\n  x DEAD CODE - ${missing.length} protected module(s) were deleted:\n`);
    for (const k of missing) console.error(`      ${k}`);
    console.error('\n  Each imports a live source and asserts against it; four guard agent money-tool deny lists.');
    console.error('  Restore them, or retire one by deleting its KEEPERS line in tooling/ci/dead-code.mjs with the reason in the PR.\n');
    process.exit(1);
  }
  if (!existsSync(join(root, CONFIG)) || !existsSync(join(root, BASELINE))) {
    console.error(`\n  x DEAD CODE FAILED - ${CONFIG} or ${BASELINE} is missing. NOTHING WAS SCANNED.\n`);
    process.exit(1);
  }

  const baseline = JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
  if (process.argv.includes('--changed')) {
    const at = process.argv.indexOf('--base');
    const base =
      at >= 0
        ? process.argv[at + 1]
        : spawnSync('git', ['merge-base', 'origin/main', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    if (!base) {
      console.error('\n  x DEAD CODE FAILED - no base to compare with (git merge-base origin/main HEAD). NOTHING WAS SCANNED.\n');
      process.exit(1);
    }
    const added = changedFindings(root, base, baseline, (l) => console.log(l));
    if (added.length) refuse(added);
    console.log('  dead code: no new finding in the changed workspaces');
    return;
  }
  const found = findingsOf(runKnip(root));
  const { added, gone } = compare(found, baseline);

  if (gone.length) {
    const msg = `${gone.length} row(s) in ${BASELINE} are no longer dead or no longer exist. Good: delete them (node tooling/ci/dead-code.mjs --write).`;
    console.log(process.env.GITHUB_ACTIONS ? `::warning title=Dead code::${msg}` : `  ! ${msg}`);
    for (const g of gone.slice(0, 50)) console.log(`      ${g}`);
    if (process.argv.includes('--write')) {
      const drop = new Set(gone);
      writeFileSync(
        join(root, BASELINE),
        `${JSON.stringify(
          baseline.filter((b) => !drop.has(b)),
          null,
          2,
        )}\n`,
      );
      console.log(`  wrote ${BASELINE}: ${baseline.length - gone.length} rows`);
    }
  }
  if (added.length) refuse(added);
  console.log(`  dead code: ${found.length} known finding(s), none new (baseline ${baseline.length})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
