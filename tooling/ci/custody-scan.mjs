#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SERVICES = join(ROOT, 'services');
const VENDOR = join(ROOT, 'vendor');
const MODULES_TS = join(ROOT, 'packages', 'config', 'src', 'modules.ts');

/** Every service the registry calls not custodial. `alone`: on the Protocol Plane and no other, where our ledger has no business at all. */
function notCustodial() {
  if (!existsSync(MODULES_TS)) {
    console.error(`\n✖ CUSTODY SCAN FAILED — cannot read the module registry at ${relative(ROOT, MODULES_TS)}\n`);
    console.error('  The list of services is derived from it. Without it this gate does not know what to walk.\n');
    process.exit(1);
  }

  const source = readFileSync(MODULES_TS, 'utf8');
  const entry = /service:\s*'([^']+)'[^}]*?planes:\s*\[([^\]]*)\][^}]*?custodial:\s*(true|false)/g;
  const derived = [];
  for (const [, service, planesRaw, custodial] of source.matchAll(entry)) {
    const planes = [...planesRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (custodial === 'false') derived.push({ service, alone: planes.length === 1 && planes[0] === 'protocol' });
  }

  if (!derived.some((one) => one.alone)) {
    console.error(`\n✖ CUSTODY SCAN FAILED — parsed ${relative(ROOT, MODULES_TS)} and found no Protocol Plane module\n`);
    console.error('  Either the registry changed shape or every protocol module became custodial. Both need a human.\n');
    console.error('  This is a fail-closed guard: scanning an empty set and printing ✓ is the bug it exists to prevent.\n');
    process.exit(1);
  }

  return derived.sort((one, other) => one.service.localeCompare(other.service));
}

const SCANNED = notCustodial();
const PROTOCOL_PLANE_SERVICES = SCANNED.filter((one) => one.alone).map((one) => one.service);

// What these services may take from the ledger's package, and nothing else: sums. A list of what is forbidden would miss the next recipe.
// It is read from the text, so a namespace, a default or a dynamic import, `require` and a re-export all count. A service could still ask the
// ledger over the network without any of this: the ledger itself refuses that, because only a key it knows may post there.
const MAY_TAKE = /^@intafaced\/ledger-client\/money$/;
const FROM_THE_LEDGER = /@intafaced\/ledger-client(?:\/[\w./-]*)?/g;
const WRITE_SURFACE = [
  {
    test: (content) => [...content.matchAll(FROM_THE_LEDGER)].some(([name]) => !MAY_TAKE.test(name)),
    reason: 'takes more than sums (/money) from @intafaced/ledger-client — what posts lies there',
  },
  { test: (content) => /ledger-client\/(?:src|dist)\//.test(content), reason: "reaches into the ledger client's files" },
  {
    test: (content) => /\bpostRecipe\b|\bledger\s*(?:\?\.|\.)\s*post\b|\bledger\.post\b/.test(content),
    reason: 'names a door that posts to the ledger — that is custody',
  },
];

const RUST_WRITE_SURFACE = [
  { test: (content) => /\.post_recipe\s*\(/.test(content), reason: 'sends a ledger recipe (.post_recipe) — that is custody' },
  { test: (content) => /"[^"\n]*\b(postRecipe|ledger\.post)\b[^"\n]*"/.test(content), reason: 'names a ledger posting door — that posts' },
  {
    alone: true,
    test: (content) => /"INTERNAL_SERVICE_SECRET"|\binternal_service\s*\(|\bs2s::/.test(content),
    reason: 'loads the internal service secret, the one that reaches ledger.post',
  },
];

const CONTRACT_RISKS = [
  {
    pattern: /function\s+\w*(withdraw|sweep|drain|rescue|emergencyWithdraw)\w*\s*\([^)]*\)[^{]*\bonlyOwner\b/i,
    reason: 'owner-callable withdrawal',
  },
  { pattern: /function\s+\w*(withdraw|sweep|drain|rescue)\w*\s*\([^)]*\)[^{]*\bonlyAdmin\b/i, reason: 'admin-callable withdrawal' },
  { pattern: /\btransferFrom\s*\([^)]*\bmsg\.sender\s*!=/i, reason: 'transferFrom on behalf of a non-caller' },
  { pattern: /\bselfdestruct\s*\(/i, reason: 'selfdestruct can strand or redirect user funds' },
];

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.next', 'coverage', 'drizzle', 'target', '.git']);

function* walk(dir, extensions) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full, extensions);
    else if (extensions.some((ext) => name.endsWith(ext))) yield full;
  }
}

const violations = [];
let filesScanned = 0;

const CRATES = join(ROOT, 'crates');
const PACKAGES = join(ROOT, 'packages');
const CODE = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
// One desk of ours takes a wrong post back, each time with the yes of both founders, through a door the ledger has for that alone.
const EXCUSED = /^services\/svc-ops\/src\/ledger-reversals\/[\w.-]+\.ts$/;
const isTest = (file) => /\.(?:test|spec)\.\w+$|[/\\](?:tests?|__tests__)[/\\]/.test(file);
const built = (service) => existsSync(join(SERVICES, service)) || existsSync(join(CRATES, service, 'src'));
function look(dir, extensions, surface, { alone = true, who, skip = () => false }) {
  for (const file of walk(dir, extensions)) {
    if (skip(file) || EXCUSED.test(relative(ROOT, file).split(sep).join('/'))) continue;
    filesScanned++;
    const content = readFileSync(file, 'utf8');
    for (const one of surface)
      if ((alone || !one.alone) && one.test(content))
        violations.push({
          check: 'ledger-write-outside-custody',
          file: relative(ROOT, file),
          reason: one.reason,
          detail: `${who} — it must never hold or move user value (§16.9, §22)`,
        });
  }
}

const ours = new Map(
  (existsSync(PACKAGES) ? readdirSync(PACKAGES) : [])
    .map((name) => join(PACKAGES, name))
    .filter((dir) => existsSync(join(dir, 'package.json')))
    .map((dir) => [JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name, dir]),
);
/** Our own packages that a folder is built with, and theirs. The ledger's own client is what everything here is measured against. */
function builtWith(dir, all = new Map()) {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return all;
  for (const name of Object.keys(JSON.parse(readFileSync(file, 'utf8')).dependencies ?? {})) {
    if (!ours.has(name) || all.has(name) || name === '@intafaced/ledger-client') continue;
    all.set(name, ours.get(name));
    builtWith(ours.get(name), all);
  }
  return all;
}

const beneath = new Map();
for (const { service, alone } of SCANNED) {
  const who = `${service} is not custodial${alone ? ' and on the Protocol Plane alone' : ''}`;
  look(join(SERVICES, service), CODE, WRITE_SURFACE, { alone, who });
  look(join(CRATES, service, 'src'), ['.rs'], RUST_WRITE_SURFACE, { alone, who });
  for (const [name, dir] of builtWith(join(SERVICES, service))) beneath.set(name, { dir, by: [...(beneath.get(name)?.by ?? []), service] });
}
// A package could hand on what its service may not take itself.
for (const [name, { dir, by }] of beneath)
  look(join(dir, 'src'), CODE, WRITE_SURFACE, { who: `${name} is built into ${by.join(', ')}, which are not custodial`, skip: isTest });

const contractDirs = [...PROTOCOL_PLANE_SERVICES.map((s) => join(SERVICES, s)), join(ROOT, 'contracts'), PACKAGES];
for (const dir of contractDirs) {
  for (const file of walk(dir, ['.sol'])) {
    if (/^packages\/[^/]+\/lib\//.test(relative(ROOT, file))) continue; // somebody else's, fetched beside ours
    filesScanned++;
    const content = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file);

    for (const { pattern, reason } of CONTRACT_RISKS) {
      if (pattern.test(content)) {
        violations.push({
          check: 'platform-withdrawal-power',
          file: rel,
          reason,
          detail: 'No contract may grant platform keys withdrawal power over user funds (§16.10)',
        });
      }
    }
  }
}

if (existsSync(VENDOR)) {
  violations.push({
    check: 'vendored-tree-returned',
    file: 'vendor/',
    reason: 'the vendored Java exchange and wallet tree was deleted on 2026-10-19 and must not return',
    detail: 'It carried a second money book and plaintext-key wallet code. Re-adding it needs a reviewed change to this check',
  });
}

if (violations.length > 0) {
  console.error(`\n✖ CUSTODY SCAN FAILED — ${violations.length} boundary violation(s)\n`);
  for (const v of violations) {
    console.error(`  [${v.check}] ${v.file}`);
    console.error(`    → ${v.reason}`);
    console.error(`      ${v.detail}\n`);
  }
  console.error('  Provably non-custodial or it does not merge (Doctrine §16.10).\n');
  process.exit(1);
}

const scanned = PROTOCOL_PLANE_SERVICES.filter(built);
const pending = PROTOCOL_PLANE_SERVICES.filter((s) => !built(s));
console.log(
  `✓ custody-scan clean — ${filesScanned} files across ${SCANNED.filter((one) => built(one.service)).length} services that are not custodial (${scanned.length} on the Protocol Plane alone) and ${beneath.size} packages they are built with, derived from modules.ts` +
    `${scanned.length === 0 ? ' (none built yet — check re-arms automatically when the first one lands)' : ''}` +
    `${pending.length > 0 ? `; ${pending.join(', ')} registered but not built yet — arms automatically` : ''}` +
    '; no vendor/ tree',
);
