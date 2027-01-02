#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SERVICES = join(ROOT, 'services');
const BASELINE = join(ROOT, 'tooling', 'ci', 's2s-ratchet.json');

export const PATTERNS = {
  sign: [/\bserviceAuthHeaders(?:ForBody)?\s*\(/g, /\bsignServiceCall\w*\s*\(/g],
  caller: [/\bctx\.service\b/g],
};

export function countSource(text) {
  const counts = { sign: 0, caller: 0 };
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
    for (const [kind, patterns] of Object.entries(PATTERNS)) {
      for (const pattern of patterns) counts[kind] += (line.match(pattern) ?? []).length;
    }
  }
  return counts;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && /\.(?:ts|tsx|mts)$/.test(entry.name) && !/\.(?:test|spec)\.(?:ts|tsx|mts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function scanTree(services = SERVICES, root = ROOT) {
  const found = {};
  for (const file of walk(services).sort()) {
    const counts = countSource(readFileSync(file, 'utf8'));
    if (counts.sign === 0 && counts.caller === 0) continue;
    found[relative(root, file).split(sep).join('/')] = counts;
  }
  return found;
}

export function compare(found, baseline) {
  const problems = [];
  for (const file of new Set([...Object.keys(found), ...Object.keys(baseline)])) {
    const have = found[file] ?? { sign: 0, caller: 0 };
    const allowed = baseline[file] ?? { sign: 0, caller: 0 };
    for (const kind of ['sign', 'caller']) {
      const label = kind === 'sign' ? 'hand-signed service call (serviceAuthHeaders*)' : 'ctx.service comparison';
      if (have[kind] > allowed[kind]) {
        problems.push(
          `${file}: ${have[kind]} ${label} above the baseline of ${allowed[kind]}. ` +
            (kind === 'sign'
              ? 'Sign with the service key (s2sFetch / s2sRequestHeaders) instead of adding shared-secret signing.'
              : 'Declare the allowed callers with serviceProcedureFor instead of comparing a name.'),
        );
      }
    }
  }
  return problems;
}

/**
 * Where a call goes out without the key of the service that makes it. The other service then refuses it wherever keys are all it takes, and nobody
 * notices before that. Tests and what stands below `#[cfg(test)]` may do it.
 */
export function keyless(file, text) {
  if (file.endsWith('.rs')) {
    const code = text.split(/^\s*#\[cfg\(test\)\]/m)[0];
    const inner = /\([^()]*\)/g;
    // From the innermost brackets outwards, so that only what a call is given itself is left between its own.
    const bare = (text) => /\b(?:CallSigner|IdentityClient)::new\([^()]*\bNone,?\s*\)/.test(text);
    let flat = code;
    while (!bare(flat) && inner.test(flat)) flat = flat.replace(inner, '');
    const old = !KEYLESS_KNOWN.includes(file) && /\blegacy_headers\(/.test(code);
    return bare(flat) || old;
  }
  return /\bs2s:\s*undefined\b(?!\s*[=;)|])/.test(text);
}
/** The one that makes the old signature, the two that fall back to it, and the tax service, which nobody calls and which is leaving. */
const KEYLESS_KNOWN = ['crates/service-kit/src/s2s.rs', 'crates/service-kit/src/approvals.rs', 'crates/svc-tax/src/clients/bank.rs'];
const KEYLESS_ROOTS = ['services', 'packages', 'crates'];

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'target', 'test', 'tests'].includes(entry.name) || entry.name.endsWith('-judge')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(full);
    else if (/\.(?:rs|[cm]?tsx?)$/.test(entry.name) && !/\.(?:test|spec)\.|\.d\.ts$/.test(entry.name)) yield full;
  }
}

function main() {
  if (!existsSync(SERVICES)) {
    console.error('✖ S2S SCAN FAILED: cannot find services/. It scans nothing without it.');
    process.exit(1);
  }
  const found = scanTree();
  if (process.argv.includes('--write-baseline')) {
    writeFileSync(BASELINE, `${JSON.stringify({ files: found }, null, 2)}\n`);
    console.log(`wrote ${relative(ROOT, BASELINE)} (${Object.keys(found).length} files)`);
    return;
  }
  if (!existsSync(BASELINE)) {
    console.error('✖ S2S SCAN FAILED: tooling/ci/s2s-ratchet.json is missing. Without it nothing is held to a baseline.');
    process.exit(1);
  }
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).files;
  const problems = compare(found, baseline);
  for (const file of KEYLESS_ROOTS.flatMap((root) => [...sources(join(ROOT, root))])) {
    const name = relative(ROOT, file).split(sep).join('/');
    if (keyless(name, readFileSync(file, 'utf8')))
      problems.push(
        `${name}: a call to another service goes out without the key of its own. Give it callerKey(env, '<service>') (Rust: own_key).`,
      );
  }
  if (problems.length > 0) {
    console.error('\n✖ S2S SCAN FAILED\n');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error('\n  The baseline may only shrink. docs/adr and status/service-auth.md say where the shared secret is going.\n');
    process.exit(1);
  }
  const total = Object.values(found).reduce((n, c) => n + c.sign + c.caller, 0);
  console.log(`✓ s2s scan: ${Object.keys(found).length} files, ${total} hand-signed calls or name checks, none above the baseline`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
