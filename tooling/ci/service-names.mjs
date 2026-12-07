#!/usr/bin/env node
/**
 * SERVICE NAMES. Every `svc-*` named in code is a service that exists.
 *
 *   node tooling/ci/service-names.mjs   (from the repo root) list each gone name and where it is; exit 1 when there is one
 *
 * CI's check is service-names.test.mjs, which tooling-tests runs on every pull request.
 *
 * A name exists when it is a folder in `services/` or `crates/`, or the service a module in the module registry
 * (`packages/config/src/modules.ts`) is declared to have. A registered service with no folder yet (svc-chain, say)
 * stays a name on purpose: custody-scan reads the registry and arms itself on that folder the day it lands. A name
 * may carry a suffix after an existing one (`svc-pay-test-secret-…`, `svc-ledger-migrate`, `svc-ops-intake`): that
 * is a thing of that service. A one-letter name (`svc-x`) is a placeholder in an example, and `svc-unknown` is the caller
 * a check plants because it is no service.
 *
 * It reads tracked files outside tests, fixtures, recorded replies, docs and generated history: those record what
 * was, or plant a name on purpose. Names of 11 removed or never-built services stood in 95 files when it was written,
 * `svc-fix` in 24 though its folder left in #13694 (#14332).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A service name as written: `svc-` then lower-case words joined by single dashes. */
const NAME = /(?<![A-Za-z0-9_])svc-[a-z0-9]+(?:-[a-z0-9]+)*/g;

/**
 * Tracked paths this check does not read, each with why. A test, fixture or recorded reply plants a name on purpose
 * (a placeholder service, a gone service a check must refuse); docs and generated history record what was.
 */
export const OUTSIDE = [
  [/(^|\/)(tests?|__tests__|fixtures?|e2e)\//, 'a test or its fixtures'],
  [/\.(test|spec|render\.test|pw|e2e)\.[cm]?[jt]sx?$/, 'a test'],
  [/(^|\/)[^/]*\.(test|spec)\.[a-z]+$/, 'a test'],
  [/_test\.rs$|(^|\/)tests\.rs$/, 'a Rust test'],
  [/\.golden(\/|\.)|wire-replay\.golden\//, 'a recorded reply'],
  [/\.fixtures?\.[cm]?[jt]s$/, 'a fixture'],
  [/^docs\//, 'docs record what was decided and built'],
  [/\.md$/, 'docs'],
  [/^pnpm-lock\.yaml$|^Cargo\.lock$/, 'a lockfile'],
  [/^tooling\/ci\/journey-reach-map\.json$/, 'which services past journey runs reached, written by the journeys workflow'],
  [/^tooling\/ci\/service-names\.mjs$/, 'this file names the gone service it was written for'],
];

/** Why `path` is outside this check, or null when it is read. */
export function outside(path) {
  for (const [re, why] of OUTSIDE) if (re.test(path)) return why;
  return null;
}

/** Folder names starting `svc-` directly under `root/<area>`. */
function serviceFolders(root, area) {
  const dir = join(root, area);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.startsWith('svc-') && statSync(join(dir, n)).isDirectory());
}

/** Each service a module in `modules.ts` source declares (`service: 'svc-x'`). */
export function registeredServices(modulesSource) {
  return [...modulesSource.matchAll(/\bservice:\s*'(svc-[a-z0-9-]+)'/g)].map((m) => m[1]);
}

/** Every name that exists in `root`: service folders and the registry's declared services. */
export function existingNames(root = ROOT) {
  const modules = join(root, 'packages/config/src/modules.ts');
  const registered = existsSync(modules) ? registeredServices(readFileSync(modules, 'utf8')) : [];
  return new Set([...serviceFolders(root, 'services'), ...serviceFolders(root, 'crates'), ...registered]);
}

/** True when `name` is an existing service, a thing of one (`svc-pay-…`), or a placeholder. */
export function known(name, names) {
  if (/^svc-(?:[a-z]|unknown)$/.test(name)) return true;
  if (names.has(name)) return true;
  for (const n of names) if (name.startsWith(`${n}-`)) return true;
  return false;
}

/** Each `{ path, line, name }` in `text` naming no service. */
export function goneIn(path, text, names) {
  const found = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    for (const m of lines[i].matchAll(NAME)) if (!known(m[0], names)) found.push({ path, line: i + 1, name: m[0] });
  }
  return found;
}

/** Tracked files of `root` this check reads. */
export function filesRead(root = ROOT) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  return out.split('\0').filter((p) => p && !outside(p));
}

/** Every gone name in `root`'s tracked files, and how many files were read. */
export function scan(root = ROOT) {
  const names = existingNames(root);
  const files = filesRead(root);
  const found = [];
  for (const path of files) {
    const full = join(root, path);
    if (!existsSync(full) || !statSync(full).isFile()) continue;
    const buf = readFileSync(full);
    if (buf.includes(0)) continue;
    const text = buf.toString('utf8');
    if (!text.includes('svc-')) continue;
    found.push(...goneIn(path, text, names));
  }
  return { found, read: files.length, names };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { found, read, names } = scan(process.cwd());
  if (read === 0 || names.size === 0) {
    console.error('✖ service-names read no files or found no services: nothing was checked');
    process.exit(1);
  }
  if (found.length === 0) {
    console.log(`✓ service-names: every svc-* in ${read} files is one of ${names.size} services`);
    process.exit(0);
  }
  console.error(`✖ service-names: ${found.length} name(s) of no service in services/, crates/ or the module registry`);
  for (const f of found) console.error(`  ${f.path}:${f.line} ${f.name}`);
  console.error('  Remove the gone name, or name the service that does this work now.');
  process.exit(1);
}
