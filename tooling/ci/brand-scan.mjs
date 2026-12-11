#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();

export function isInternalPastePath(relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0) return false;
  const p = relPath.replace(/\\/g, '/');
  if (/^docs\/paste-w\d+(\/|$)/.test(p)) return true;
  if (/^docs\/PASTE-BUILD-WAVE-\d+/.test(p)) return true;
  if (/^docs\/PASTE-W\d+/.test(p)) return true;
  if (p === 'docs/paste' || p.startsWith('docs/paste/')) return true;
  return false;
}

export const FORBIDDEN = [
  { pattern: /\bGMaster\b/i, reason: 'engine vendor name — say "Neural Engine"' },
  { pattern: /\bG-?Master\s*Neural\b/i, reason: 'engine vendor name' },
  {
    pattern: /\bFincept\b/i,
    reason: 'licensed terminal vendor — the desktop client ships fully rebranded (docs/TERMINAL_INTEGRATION.md (removed) §8)',
  },
  { pattern: /\bSettleTX\b/i, reason: 'rail partner name' },
  { pattern: /\bPayKwik\b/i, reason: 'rail partner name' },
  { pattern: /\bNTG\b/, reason: 'rail partner name' },
  { pattern: /\bAnthropic\b/i, reason: 'model provider — agents are "Sovereign Intelligence"' },
  { pattern: /\bClaude\b|(?<!\.)\bclaude\b|(?<=[\w-]\.)claude\b|\bclaude\b(?!\/)/, reason: 'model provider' },
  { pattern: /\bOpenAI\b/i, reason: 'model provider' },
  { pattern: /\bGPT-\d/i, reason: 'model provider' },

  { pattern: /\bbizzan\b/i, reason: 'third-party exchange vendor identity — also covers BizzanExchange, com.bizzan, bizzan.com' },
  { pattern: /\bbitrade\b/i, reason: 'third-party exchange vendor identity (upstream module prefix)' },
  { pattern: /\bcoinexchange\b/i, reason: 'third-party exchange vendor identity' },
  {
    pattern: /\b(?:877070886|837385225|220806216)@qq\.com\b/i,
    reason: 'upstream author contact address — never ours to publish or point users at',
  },
];

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.turbo',
  'coverage',
  'drizzle',
  '.docker-data',
  'vendor',

  '.pnpm-store',
  '.tools',
]);

function isSeparateCheckout(dir) {
  return existsSync(join(dir, '.git'));
}

const ALLOWLIST = [
  { path: join('tooling', 'ci', 'brand-scan.mjs'), reason: 'this file declares the forbidden names' },
  { path: join('tooling', 'agent-protocol'), reason: 'internal agent rules — not user-facing' },
  { path: 'README.md', reason: 'internal repo README' },
  { path: 'CONTRIBUTING.md', reason: 'internal contributor guide — names the agent tools we actually use' },
  { path: 'AGENTS.md', reason: 'internal agent brief — not shipped to users' },
  { path: '.github', reason: 'internal repo templates and workflows' },
  {
    path: join('docs', 'adr'),
    reason: 'internal architecture decision records — must be free to name upstream vendors so quarantine and rebrand scope stay auditable',
  },
  {
    path: join('docs', 'audit'),
    reason: 'internal audit work product; may cite vendor paths when describing CI/brand failures',
  },
  {
    path: join('docs', 'LICENCE-POSITION.md'),
    reason:
      'internal licence audit; must name the exact vendor paths and Maven groupIds an unlicensed component sits at, or an engineer cannot act on it without first asking which path was meant. Same rationale as TERMINAL_INTEGRATION.md (removed) and docs/adr. Not shipped to users. Remove this entry once the vendor directory and Java package root are renamed.',
  },
  {
    path: join('tooling', 'ci', 'secret-scan.mjs'),
    reason:
      'its KNOWN_DISCLOSED register keys each finding by exact tracked path, and the scan FAILS on a register entry that no longer matches — so a paraphrased path would not merely be unhelpful, it would break the rule that stops the register rotting into an exemption list. Seven entries, each a real path plus line and check name, no values. The synthetic paths in secret-scan.mutation.mjs need no such exception and deliberately use none. Remove this entry once the Java package root is renamed.',
  },
  {
    path: 'NOTICE',
    reason:
      'root third-party attribution record; an attribution that omits the upstream it attributes is a false legal statement, so this file must name upstreams verbatim. It has no file extension and so currently falls outside EXTENSIONS below — this entry is deliberate belt-and-braces, so that widening EXTENSIONS later cannot silently fail CI on the one file whose whole job is naming upstreams accurately.',
  },
  {
    path: join('packages', 'venue-hyperliquid', 'recordings'),
    reason:
      "Hyperliquid's own answers, recorded byte for byte from its test network (.github/workflows/hl-venue-daily.yml) and replayed only to the adapter on test stacks. Anyone may list a token on that network under any name (one is called OPENAI), and a replay that renamed it would no longer be the venue's answer. Not copy we write or ship; the adapter and the rooms that show its markets stay under the scan.",
  },
  { path: 'CLAUDE.md', reason: 'internal agent instructions' },
  { path: '.claude', reason: 'internal tooling config' },
];

const EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.json',
  '.md',
  '.mdx',
  '.html',
  '.css',
  '.yaml',
  '.yml',
  '.vue',
  '.properties',
  '.ftl',
  '.xml',
];

function isAllowlisted(relPath) {
  if (isInternalPastePath(relPath)) return true;
  return ALLOWLIST.some((entry) => relPath === entry.path || relPath.startsWith(entry.path + sep));
}

function selfTest() {
  const fails = [];
  const assert = (c, m) => {
    if (!c) fails.push(m);
  };

  assert(isInternalPastePath('docs/paste-w7/L09.md') === true, 'paste-w7 child allowed');
  assert(isInternalPastePath('docs/paste-w6/L15.md') === true, 'paste-w6 child allowed');
  assert(isInternalPastePath('docs/PASTE-BUILD-WAVE-7-2026-08-09.md') === true, 'PASTE-BUILD-WAVE-7 allowed');
  assert(isInternalPastePath('docs/PASTE-W7-AUDIT-2026-08-09.md') === true, 'PASTE-W7 audit allowed');
  assert(isInternalPastePath('docs/paste/w8/L01.md') === true, 'durable docs/paste/ child allowed');
  assert(isInternalPastePath('apps/web/src/page.tsx') === false, 'apps not paste');
  assert(isInternalPastePath('services/svc-pay/src/x.ts') === false, 'services not paste');
  assert(isInternalPastePath('docs/START-HERE.md') === false, 'ordinary docs not paste');
  assert(isInternalPastePath('docs/paste-extra/nope.md') === false, 'paste-extra is not paste-wN');
  assert(isAllowlisted('docs/START-HERE.md') === false, 'ordinary doc not archive');
  assert(isAllowlisted(join('packages', 'venue-hyperliquid', 'recordings', 'x.json')), "the venue's recorded answers");
  for (const f of [join('packages', 'venue-hyperliquid', 'src', 'core.ts'), join('packages', 'venue-hyperliquid', 'recordings.ts')])
    assert(isAllowlisted(f) === false, `only the recordings folder: ${f}`);

  {
    const provider = FORBIDDEN.find((f) => f.reason === 'model provider' && f.pattern.test('Claude'));
    const hits = (text) => provider.pattern.test(text);
    assert(
      hits('Ask Claude anything') && hits('powered by claude') && hits('Claude.') && hits('the claude.ai site'),
      'model name still forbidden',
    );
    for (const t of [
      'providers.claude',
      'this.claude.send(x)',
      'models.claude-3',
      'https://api.claude.ai/v1',
      'status.claude.com',
      '.claude.ai',
    ])
      assert(hits(t), `dotted use still forbidden: ${t}`);
    for (const t of ['see CLAUDE.md', "'.claude/'", '.claude/settings.json', "['.claude/**', 'x']", '`.claude/`', '(.claude/agents)'])
      assert(!hits(t), `a required name, not copy: ${t}`);
  }

  const vendorRoot = join(ROOT, 'vendor');
  {
    const posixPath = (f) => f.split(sep).join('/');
    const walked = [...walk(join(ROOT, 'apps', 'invitation', 'src', 'vendored'))].map(posixPath);
    assert(!SKIP_DIRS.has('vendored'), 'vendored must not be a skipped directory name');
    assert(
      walked.some((f) => f.endsWith('/vendored/assets/js/outreach-intake.js')) &&
        walked.some((f) => f.endsWith('/vendored/config/intafaced.js')),
      'apps/invitation/src/vendored must be walked by the repo-wide scan',
    );
  }
  if (existsSync(vendorRoot)) {
    const productFiles = collectVendorProductFiles();
    assert(productFiles.length > 0, 'vendor product-surface walk returned 0 files');
    const posixPath = (f) => f.split(sep).join('/');
    if (existsSync(join(vendorRoot, 'upstream-exchange', '04_Web_Admin'))) {
      assert(
        productFiles.some((f) => f.endsWith('.vue') && posixPath(f).includes('/04_Web_Admin/')),
        'staff console .vue files must still be walked',
      );
    }
  }

  if (fails.length) {
    console.error('brand-scan --self-test FAIL:');
    for (const f of fails) console.error(`  · ${f}`);
    process.exit(1);
  }
  console.log('brand-scan --self-test OK');
  console.log('  fixture paste-wN / PASTE-BUILD-WAVE-N / docs/paste/** allowed; product surfaces not');
  console.log('  vendor Java resources discoverable; apps/invitation/src/vendored walked');
  process.exit(0);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun && process.argv.includes('--self-test')) selfTest();

function findVendorShellProjectRoots(dir, out = [], depth = 0) {
  if (depth > 6 || !existsSync(dir)) return out;
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  const names = new Set(entries.map((n) => n.toLowerCase()));
  if (names.has('app.vue') && names.has('main.js')) {
    const projectRoot = resolve(dir, '..');
    out.push(projectRoot);
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'target' || name === 'build' || name === '.docker-data') {
      continue;
    }
    const full = join(dir, name);
    try {
      if (statSync(full).isDirectory()) {
        if (isSeparateCheckout(full)) continue;
        findVendorShellProjectRoots(full, out, depth + 1);
      }
    } catch {
    }
  }
  return out;
}

function collectVendorProductFiles() {
  const vendorRoot = join(ROOT, 'vendor');
  if (!existsSync(vendorRoot)) return [];

  const files = new Set();
  const shellSkip = new Set(['node_modules', '.git', 'dist', '.next', '.turbo', 'coverage', 'drizzle', '.docker-data', 'target', 'build']);

  function* walkScoped(dir) {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (shellSkip.has(name)) continue;
      const full = join(dir, name);
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (isSeparateCheckout(full)) continue;
        yield* walkScoped(full);
      } else if (EXTENSIONS.some((ext) => name.endsWith(ext))) {
        yield full;
      }
    }
  }

  for (const projectRoot of new Set(findVendorShellProjectRoots(vendorRoot))) {
    for (const file of walkScoped(projectRoot)) files.add(file);
  }

  const JAVA_COPY_EXT = new Set(['.ftl', '.html', '.htm', '.md', '.mdx', '.json', '.yml', '.yaml', '.txt']);
  function isJavaCopyResource(name) {
    const lower = name.toLowerCase();
    if (/^application(-.+)?\.properties$/.test(lower)) return false;
    if (/^bootstrap(-.+)?\.(properties|ya?ml)$/.test(lower)) return false;
    if (lower.startsWith('logback')) return false;
    if (lower.endsWith('.properties')) return true;
    const dot = lower.lastIndexOf('.');
    if (dot < 0) return false;
    return JAVA_COPY_EXT.has(lower.slice(dot));
  }

  function walkJavaResources(dir, depth = 0) {
    if (depth > 10 || !existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (shellSkip.has(name)) continue;
      const full = join(dir, name);
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (isSeparateCheckout(full)) continue;
        if (name === 'resources' && dir.replace(/\\/g, '/').endsWith('src/main')) {
          for (const file of walkScoped(full)) {
            if (isJavaCopyResource(file.split(/[\\/]/).pop())) files.add(file);
          }
          continue;
        }
        walkJavaResources(full, depth + 1);
      }
    }
  }
  walkJavaResources(vendorRoot);

  return [...files];
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      if (isSeparateCheckout(full)) continue;
      yield* walk(full);
    } else if (EXTENSIONS.some((ext) => name.endsWith(ext))) yield full;
  }
}

function main() {
  const violations = [];
  let scanned = 0;
  let vendorProductScanned = 0;

  const seen = new Set();
  function scanFile(file) {
    const abs = resolve(file);
    if (seen.has(abs)) return;
    seen.add(abs);
    const rel = relative(ROOT, abs);
    if (isAllowlisted(rel)) return;

    scanned++;
    const content = readFileSync(abs, 'utf8');
    const lines = content.split('\n');

    for (const { pattern, reason } of FORBIDDEN) {
      if (!pattern.test(content)) continue;
      lines.forEach((line, i) => {
        if (new RegExp(pattern.source, pattern.flags.replace('g', '')).test(line)) {
          violations.push({ file: rel, line: i + 1, text: line.trim().slice(0, 120), reason });
        }
      });
    }
  }

  for (const file of walk(ROOT)) scanFile(file);

  const vendorProductFiles = collectVendorProductFiles();
  for (const file of vendorProductFiles) {
    const before = scanned;
    scanFile(file);
    if (scanned > before) vendorProductScanned++;
  }

  if (violations.length > 0) {
    console.error(`\n✖ BRAND SCAN FAILED — ${violations.length} occurrence(s) of a forbidden name (Doctrine §0.7)\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}`);
      console.error(`    ${v.text}`);
      console.error(`    → ${v.reason}\n`);
    }
    console.error('  User-facing copy says only: Identity Blueprint · Sovereign Intelligence · Neural Engine.\n');
    process.exit(1);
  }

  if (scanned === 0) {
    console.error('\n✖ BRAND SCAN FAILED — 0 files were read. NOTHING WAS SCANNED.');
    console.error('  This is not a clean repo; it is a scan that opened nothing. Check SKIP_DIRS,');
    console.error('  ALLOWLIST and EXTENSIONS — one of them is now matching everything.\n');
    process.exit(1);
  }

  if (existsSync(join(ROOT, 'vendor')) && vendorProductScanned === 0) {
    console.error('\n✖ BRAND SCAN FAILED — vendor/ is present but 0 vendor product-surface files were read.');
    console.error('  Vue project roots + Java src/main/resources must be in scope (D26-P2-14).');
    console.error('  Check collectVendorProductFiles() / findVendorShellProjectRoots() — discovery is blind.\n');
    process.exit(1);
  }

  // The count is qualified on purpose, and on the SAME line, because `gates.mjs`
  // prints only the last non-empty line as a gate's summary — a caveat on a second
  // line is a caveat nobody reads in CI.
  console.log(
    `✓ brand-scan clean — ${scanned} files (incl. ${vendorProductScanned} vendor product-surface), 0 forbidden names (Doctrine §0.7)`,
  );
}

if (isDirectRun) main();
