#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASELINE = 'tooling/ci/dead-code-baseline.json';
export const CONFIG = 'knip.jsonc';

export const KEEPERS = [
  'packages/config/src/fiat-currency-honesty.ts',
  'packages/config/src/module-id-honesty.ts',
  'packages/config/src/marketing-language.ts',
  'packages/contracts/src/analytics-metric-honesty.ts',
  'services/svc-identity/src/affiliates/commission-tier-honesty.ts',
  'services/svc-notify/src/channels/refusal-code-honesty.ts',
];

export function findingsOf(report) {
  const out = new Set();
  for (const issue of report.issues ?? []) {
    if ((issue.files ?? []).length) out.add(issue.file);
    for (const e of issue.exports ?? []) out.add(`${issue.file}#${e.name}`);
  }
  return [...out].sort();
}

export function compare(found, baseline) {
  const known = new Set(baseline);
  const now = new Set(found);
  return { added: found.filter((f) => !known.has(f)), gone: baseline.filter((b) => !now.has(b)) };
}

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
  if (run.status !== 0 || /\bERROR\b/.test(run.stderr)) {
    throw new Error(`knip did not finish cleanly (exit ${run.status}):\n${run.stderr.trim()}`);
  }
  return JSON.parse(run.stdout);
}

export const WHOLE_REPO = ['knip.jsonc', 'package.json', 'pnpm-workspace.yaml'];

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

export function workspaceOf(path, dirs) {
  const m = /^([^/]+\/[^/]+)\//.exec(path);
  return m && dirs.has(m[1]) ? m[1] : '.';
}

export function moduleName(file) {
  const own = basename(file).replace(/\.[cm]?[jt]sx?$/, '');
  return own === 'index' ? basename(dirname(file)) : own;
}

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|jsx)$|(?:^|\/)package\.json$/;

const bare = (path) => path.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');

export function refersTo(file, text, target) {
  const want = bare(target);
  for (const rel of text.match(/(?<![\w.$@/-])\.\.?\/[^\s'"`)\],;]+/g) ?? [])
    if (bare(posix.join(posix.dirname(file), rel)) === want) return true;
  return false;
}

const WHOLE_MODULE = /\bimport\s*\(|\bimport\s*\*\s*as\b|\bexport\s*\*\s*from\b/;
const STARTS = /(?:^|\/)package\.json$|\.config\.[cm]?[jt]s$/;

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
