#!/usr/bin/env node
import { createHash } from 'node:crypto';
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

// Names we may not publish, and this repository is public: so only their hashes stand here, and the names in project-state#4246.
// A name written in capitals only is hashed that way and met only that way; every other one in any case, also when a hyphen or a space splits it.
const hashOf = (word) => createHash('sha256').update(`intafaced brand-scan ${word}`).digest('hex').slice(0, 24);
const PRIVATE_NAMES = new Set([
  '089912f4aee237bacdfdb352',
  '25b55717249dfd25763c1772',
  '4f9a244aaf3dd75797196457',
  '7199375915d5b5b894efc6ca',
  '8cb6a3fc0c39c5ab958e1af5',
  'b0fd15326b0a77a75eed2198',
  'b885ec4afea880e97e1c5bfd',
  'bf5872a9becefcee2b1a126f',
  'f65c75059446ec9aa638aa0c',
]);
const PRIVATE_LENGTHS = new Set([3, 7, 8, 9, 13]);
const hashed = new Map();
const isPrivate = (word, names, lengths) => {
  if (!lengths.has(word.length)) return false;
  if (!hashed.has(word)) hashed.set(word, hashOf(word));
  return names.has(hashed.get(word));
};

/** Whether a text holds a private name: as one word, or as two or three that only spaces or hyphens part. */
export function holdsPrivateName(text, names = PRIVATE_NAMES, lengths = PRIVATE_LENGTHS) {
  const longest = Math.max(...lengths);
  const found = (word) => isPrivate(word, names, lengths) || isPrivate(word.toLowerCase(), names, lengths);
  let open = []; // what the words just before this one, parted by nothing but spaces or hyphens, spell together
  let end = 0;
  for (const { 0: word, index } of text.matchAll(/[A-Za-z0-9_]+/g)) {
    if (open.length && !/^[-\s]+$/.test(text.slice(end, index))) open = [];
    end = index + word.length;
    if (word.length > longest) {
      open = [];
      continue;
    }
    open = [...open.map((before) => before + word), word].filter((spelt) => spelt.length <= longest);
    if (open.some(found)) return true;
  }
  return false;
}

export const FORBIDDEN = [
  { pattern: /\bAnthropic\b/i, reason: 'model provider — agents are "Sovereign Intelligence"' },
  { pattern: /\bClaude\b|(?<!\.)\bclaude\b|(?<=[\w-]\.)claude\b|\bclaude\b(?!\/)/, reason: 'model provider' },
  { pattern: /\bOpenAI\b/i, reason: 'model provider' },
  { pattern: /\bGPT-\d/i, reason: 'model provider' },

  { pattern: /\bbizzan\b/i, reason: 'third-party exchange vendor identity — also covers BizzanExchange, com.bizzan, bizzan.com' },
  { pattern: /\bbitrade\b/i, reason: 'third-party exchange vendor identity (upstream module prefix)' },
  { pattern: /\bcoinexchange\b/i, reason: 'third-party exchange vendor identity' },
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
  { path: 'tooling', reason: 'the factory’s own code, never shipped to a user' },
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

const TEST_FILE = /\.(?:test|spec|test-util)\.[cm]?[jt]sx?$|\.pw\.[cm]?[jt]s$/u;

function isAllowlisted(relPath) {
  if (isInternalPastePath(relPath) || TEST_FILE.test(relPath)) return true;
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
  assert(isAllowlisted(join('tooling', 'ci', 'merge-seal.mjs')), 'factory code is not customer copy');
  assert(isAllowlisted(join('services', 'svc-pay', 'src', 'x.pg.test.ts')), 'a test file is not customer copy');
  for (const f of [
    join('apps', 'customer', 'src', 'x.tsx'),
    join('services', 'svc-pay', 'src', 'x.ts'),
    join('packages', 'i18n', 'src', 'en.ts'),
  ])
    assert(isAllowlisted(f) === false, `product code is still scanned: ${f}`);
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

  {
    const names = new Set(['acmepay', 'ACM', 'acmepayrail'].map(hashOf));
    const lengths = new Set([7, 3, 11]);
    const hits = (line) => holdsPrivateName(line, names, lengths);
    for (const t of ['through AcmePay.', "from 'acmepay'", 'acmepay.com', 'ACM settles', 'Acme-Pay Rail', 'ACMEPAYRAIL', 'acme pay rail'])
      assert(hits(t), `a private name is found: ${t}`);
    for (const t of ['acmepays', 'my_acmepay', 'acm', 'acme, pay', 'rail']) assert(!hits(t), `another word is let through: ${t}`);
  }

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

  if (fails.length) {
    console.error('brand-scan --self-test FAIL:');
    for (const f of fails) console.error(`  · ${f}`);
    process.exit(1);
  }
  console.log('brand-scan --self-test OK');
  console.log('  fixture paste-wN / PASTE-BUILD-WAVE-N / docs/paste/** allowed; product surfaces not');
  console.log('  apps/invitation/src/vendored walked');
  process.exit(0);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun && process.argv.includes('--self-test')) selfTest();

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      if (isSeparateCheckout(full) || isAllowlisted(relative(ROOT, full))) continue;
      yield* walk(full);
    } else if (EXTENSIONS.some((ext) => name.endsWith(ext))) yield full;
  }
}

function main() {
  const violations = [];
  let scanned = 0;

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

    (holdsPrivateName(content) ? lines : []).forEach((line, i) => {
      if (holdsPrivateName(line))
        violations.push({
          file: rel,
          line: i + 1,
          text: '(not shown: this log is public)',
          reason: 'the name of a vendor, a partner or a stranger that stays private',
        });
    });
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

  console.log(`✓ brand-scan clean — ${scanned} files, 0 forbidden names (Doctrine §0.7)`);
}

if (isDirectRun) main();
