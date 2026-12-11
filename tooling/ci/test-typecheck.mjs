#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';

const PINNED = {
  'packages/contracts': [
    [
      1,
      "src/contracts.test.ts | TS2741 | Property 'service' is missing in type '{ principal: null; region: string; requestId: string; }' but required in type 'Context'.",
    ],
    [
      1,
      "src/contracts.test.ts | TS2741 | Property 'service' is missing in type '{ principal: Principal; region: string; requestId: string; }' but required in type 'Context'.",
    ],
    [3, "src/raw-body.test.ts | TS2339 | Property 'bytes' does not exist on type 'ServiceRawBody'."],
  ],

  'packages/db': [[1, "src/db.test.ts | TS2339 | Property 'dbCredentials' does not exist on type 'Config'."]],

  'services/svc-dex': [],

  'services/svc-identity': [],

  'services/svc-indexer': [
    [
      1,
      "src/chain/evm/abi.test.ts | TS6059 | File '<repo>/services/svc-indexer/scripts/dev-venue.ts' is not under 'rootDir' '<repo>/services/svc-indexer/src'. 'rootDir' is expected to contain all source files.",
    ],
    [
      1,
      "src/chain/evm/abi.test.ts | TS7016 | Could not find a declaration file for module '../../../scripts/contract-sources.mjs'. '<repo>/services/svc-indexer/scripts/contract-sources.mjs' implicitly has an 'any' type.",
    ],
  ],

  'services/svc-notify': [],

  'services/svc-p2p': [],

  'services/svc-pay': [
    [1, "src/ledger-client.test.ts | TS2552 | Cannot find name 'RequestInfo'. Did you mean 'RequestInit'?"],
    [
      1,
      "src/router.test.ts | TS2741 | Property 'service' is missing in type '{ principal: null; region: string; requestId: string; }' but required in type 'Context'.",
    ],
    [
      1,
      "src/router.test.ts | TS2741 | Property 'service' is missing in type '{ principal: Principal; region: string; requestId: string; }' but required in type 'Context'.",
    ],
  ],

  'services/svc-protocol': [
    [
      1,
      "src/chain/artifacts.test.ts | TS7016 | Could not find a declaration file for module '../../scripts/contract-sources.mjs'. '<repo>/services/svc-protocol/scripts/contract-sources.mjs' implicitly has an 'any' type.",
    ],
    [
      1,
      "src/launch/token-factory-onchain.test.ts | TS2352 | Conversion of type '{ eventName: string; args: readonly unknown[] | undefined; }' to type '{ eventName: string; args: Record<string, unknown>; }' may be a mistake because neither type sufficiently overlaps with the other. If this was intentional, convert the expression to 'unknown' first.",
    ],
    [
      1,
      "src/router.live-chain.test.ts | TS6059 | File '<repo>/services/svc-protocol/scripts/dev-chain.ts' is not under 'rootDir' '<repo>/services/svc-protocol/src'. 'rootDir' is expected to contain all source files.",
    ],
  ],

  'services/svc-trade': [],

  'services/svc-ws': [],
};

const REPORT_ONLY = process.argv.includes('--report');

function repoRoot(from) {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error('not inside the INTAFACED workspace');
    dir = up;
  }
}

const ROOT = repoRoot(process.cwd());
const TSC = join(ROOT, 'tooling', 'scripts', 'tsc.mjs');

function keyFor(dir) {
  return resolve(dir)
    .slice(ROOT.length + 1)
    .split(sep)
    .join('/');
}

/**
 * One tsc diagnostic as `file | code | message`.
 *
 * The line and column are dropped on purpose (see the header), and an absolute
 * path inside the message becomes `<repo>` so the pin is portable.
 */
function normalise(line) {
  const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line.trim());
  if (!m) return null;
  const [, file, , , code, message] = m;
  const forward = message.split('\\').join('/');
  const portable = forward.split(ROOT.split('\\').join('/')).join('<repo>');
  return `${file.split('\\').join('/')} | ${code} | ${portable}`;
}

function run(dir) {
  const res = spawnSync(process.execPath, [TSC, '-p', 'tsconfig.test.json', '--noEmit'], { cwd: dir, encoding: 'utf8' });
  const out = ((res.stdout ?? '') + (res.stderr ?? '')).trim();

  const found = new Map();
  const unparsed = [];
  for (const raw of out.split('\n')) {
    if (!/error TS\d+/.test(raw)) continue;
    const key = normalise(raw);
    if (key === null) unparsed.push(raw.trim());
    else found.set(key, (found.get(key) ?? 0) + 1);
  }
  return { found, unparsed };
}

function coveredWithoutTestConfig(dir) {
  const raw = readFileSync(join(dir, 'tsconfig.json'), 'utf8');
  const excludes = raw.match(/"exclude"\s*:\s*\[([^\]]*)\]/)?.[1] ?? '';
  return !/\.test\.tsx?/.test(excludes) && !/\.spec\.tsx?/.test(excludes);
}

function hasTests(dir) {
  const stack = [join(dir, 'src')];
  while (stack.length > 0) {
    const at = stack.pop();
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      if (entry.isDirectory()) stack.push(join(at, entry.name));
      else if (/\.(test|spec)\.tsx?$/.test(entry.name)) return true;
    }
  }
  return false;
}

/** @returns {string[]} problems */
function check(dir) {
  const key = keyFor(dir);
  const problems = [];

  if (!existsSync(join(dir, 'tsconfig.test.json'))) {
    if (!hasTests(dir)) return problems;
    if (coveredWithoutTestConfig(dir)) {
      console.log(`  ✓ ${key.padEnd(28)} tests covered by tsconfig.json itself`);
      return problems;
    }
    problems.push(
      `${key} has test files, no tsconfig.test.json, and a tsconfig.json that excludes tests.\n` +
        '      Nothing type-checks them. Add tsconfig.test.json (see any sibling package).',
    );
    return problems;
  }

  const { found, unparsed } = run(dir);
  for (const line of unparsed) problems.push(`${key}: tsc printed a diagnostic this scan could not parse:\n      ${line}`);

  const pinned = new Map((PINNED[key] ?? []).map(([count, sig]) => [sig, count]));

  for (const [sig, count] of found) {
    const allowed = pinned.get(sig) ?? 0;
    if (count > allowed) {
      problems.push(
        `${key} — ${count - allowed} NEW type error(s) in tests:\n` +
          `      ${sig}\n` +
          `      (seen ${count}×, pinned ${allowed}×)\n` +
          '      Fix the test or the type. Do NOT add a row to PINNED.',
      );
    }
  }

  for (const [sig, count] of pinned) {
    const actual = found.get(sig) ?? 0;
    if (actual < count) {
      fixedPins.push(
        `${key} — a PINNED error no longer reproduces (good, the queue shrank):\n` +
          `      ${sig}\n` +
          `      (pinned ${count}×, now ${actual}×)\n` +
          `      Update that row in tooling/ci/test-typecheck.mjs — ${actual === 0 ? 'delete it' : `lower the count to ${actual}`}.`,
      );
    }
  }

  const total = [...found.values()].reduce((n, c) => n + c, 0);
  console.log(`  ${problems.length === 0 ? '✓' : '✖'} ${key.padEnd(28)} ${total === 0 ? 'clean' : `${total} pinned`}`);
  return problems;
}

const fixedPins = [];

const targets = [];
if (process.argv.includes('--all')) {
  for (const area of ['packages', 'services', 'apps']) {
    const dir = join(ROOT, area);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (existsSync(join(dir, name, 'tsconfig.json'))) targets.push(join(dir, name));
    }
  }
  console.log(`\n══ TEST TYPECHECK (${targets.length} packages) ══\n`);
} else {
  targets.push(process.cwd());
}

const problems = targets.flatMap(check);
for (const f of fixedPins) {
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=Test typecheck::${f.replace(/\s+/g, ' ')}` : `  ! ${f}\n`);
}

const frozenTotal = Object.values(PINNED).reduce((n, rows) => n + rows.reduce((m, [c]) => m + c, 0), 0);

if (problems.length > 0) {
  console.error('\n✖ TEST TYPECHECK\n');
  for (const p of problems) console.error(`  · ${p}\n`);
  console.error(
    `  ${frozenTotal} pre-existing test type error(s) are pinned in tooling/ci/test-typecheck.mjs.\n` +
      '  That list may only shrink. A red line above is a new error.\n',
  );
  if (!REPORT_ONLY) process.exit(1);
} else if (process.argv.includes('--all')) {
  console.log(`\n✓ no new test type errors — ${frozenTotal} pre-existing pinned, and the list can only shrink\n`);
}
