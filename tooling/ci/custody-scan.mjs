#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { runCustodyLayerCheck } from './custody-layer-check.mjs';

const ROOT = process.cwd();
const SERVICES = join(ROOT, 'services');
const VENDOR = join(ROOT, 'vendor');
const MODULES_TS = join(ROOT, 'packages', 'config', 'src', 'modules.ts');

function deriveProtocolPlaneServices() {
  if (!existsSync(MODULES_TS)) {
    console.error(`\n✖ CUSTODY SCAN FAILED — cannot read the module registry at ${relative(ROOT, MODULES_TS)}\n`);
    console.error('  The Protocol Plane service list is derived from it. Without it this gate does not know what to walk.\n');
    process.exit(1);
  }

  const source = readFileSync(MODULES_TS, 'utf8');
  const entry = /service:\s*'([^']+)'[^}]*?planes:\s*\[([^\]]*)\][^}]*?custodial:\s*(true|false)/g;
  const derived = [];
  let match;
  while ((match = entry.exec(source)) !== null) {
    const [, service, planesRaw, custodial] = match;
    const planes = [...planesRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (planes.length === 1 && planes[0] === 'protocol' && custodial === 'false') derived.push(service);
  }

  if (derived.length === 0) {
    console.error(`\n✖ CUSTODY SCAN FAILED — parsed ${relative(ROOT, MODULES_TS)} and found no Protocol Plane module\n`);
    console.error('  Either the registry changed shape or every protocol module became custodial. Both need a human.\n');
    console.error('  This is a fail-closed guard: scanning an empty set and printing ✓ is the bug it exists to prevent.\n');
    process.exit(1);
  }

  return derived.sort();
}

const PROTOCOL_PLANE_SERVICES = deriveProtocolPlaneServices();

const WRITE_SURFACE = [
  { pattern: /\bledger\s*\.\s*post\s*\(/, reason: 'calls ledger.post() — that is custody' },
  { pattern: /from\s+['"]@intafaced\/ledger-client\/recipes['"]/, reason: 'imports ledger write recipes' },
  { pattern: /from\s+['"]@intafaced\/ledger-client\/post-recipe['"]/, reason: 'imports the postRecipe door client — that posts' },
  { pattern: /\bpostRecipe\s*\(/, reason: 'calls postRecipe() — that is custody' },
  {
    pattern:
      /import\s*\{[^}]*\b(recipes|deposit|withdrawHold|withdrawSettle|tradeFill|escrowLock|escrowRelease|stake|feeCharge|rewardPay|mintEmission|loanCollateralLock|loanCollateralRelease|loanDraw|loanRepay|loanLiquidate|loanBadDebt|loanReserveFund)\b[^}]*\}\s*from\s*['"]@intafaced\/ledger-client['"]/s,
    reason: 'imports a ledger write recipe',
  },
  {
    pattern: /import\s*\{[^}]*\bLedgerClient\b[^}]*\}\s*from\s*['"]@intafaced\/ledger-client['"]/s,
    reason: 'imports the writable LedgerClient — use ReadOnlyLedgerClient on this plane',
  },
];

const RUST_WRITE_SURFACE = [
  { pattern: /\.post_recipe\s*\(/, reason: 'sends a ledger recipe (.post_recipe) — that is custody' },
  { pattern: /"[^"\n]*\b(postRecipe|ledger\.post)\b[^"\n]*"/, reason: 'names a ledger posting door — that posts' },
  {
    pattern: /"INTERNAL_SERVICE_SECRET"|\binternal_service\s*\(|\bs2s::/,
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
const sourcesOf = (service) => [
  ...walk(join(SERVICES, service), ['.ts', '.tsx']).map((file) => [file, WRITE_SURFACE]),
  ...walk(join(CRATES, service, 'src'), ['.rs']).map((file) => [file, RUST_WRITE_SURFACE]),
];
const built = (service) => existsSync(join(SERVICES, service)) || existsSync(join(CRATES, service, 'src'));
for (const service of PROTOCOL_PLANE_SERVICES) {
  for (const [file, surface] of sourcesOf(service)) {
    filesScanned++;
    const content = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file);

    for (const { pattern, reason } of surface) {
      if (pattern.test(content)) {
        violations.push({
          check: 'ledger-write-on-protocol-plane',
          file: rel,
          reason,
          detail: `${service} is a Protocol Plane service — it must never hold or move user value (§16.9, §22)`,
        });
      }
    }
  }
}

const contractDirs = [...PROTOCOL_PLANE_SERVICES.map((s) => join(SERVICES, s)), join(ROOT, 'contracts')];
for (const dir of contractDirs) {
  for (const file of walk(dir, ['.sol'])) {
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

let custodyLayer;
try {
  custodyLayer = runCustodyLayerCheck(ROOT);
} catch (err) {
  custodyLayer = {
    violations: [
      {
        check: 'custody-layer-inventory',
        file: 'tooling/ci/custody-layer-inventory.json',
        reason: err.message,
        detail: 'Check 4 cannot run without it',
      },
    ],
    notices: [],
    summary: '',
  };
}
violations.push(...custodyLayer.violations);
for (const n of custodyLayer.notices) console.log(`  notice: ${n}`);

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
  `✓ custody-scan clean — ${filesScanned} files across ${scanned.length} Protocol Plane service(s) derived from modules.ts` +
    `${scanned.length === 0 ? ' (none built yet — check re-arms automatically when the first one lands)' : ''}` +
    `${pending.length > 0 ? `; ${pending.join(', ')} registered but not built yet — arms automatically` : ''}` +
    '; no vendor/ tree' +
    `; ${custodyLayer.summary}`,
);
