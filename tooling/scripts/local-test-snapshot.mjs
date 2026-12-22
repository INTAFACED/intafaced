#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const SEED_ENTRIES = [
  'tooling/scripts/local-test-stack.mjs',
  'tooling/scripts/local-test-gates.mjs',
  'tooling/scripts/local-test-market.mjs',
  'services/svc-protocol/scripts/seed-test-chain.ts',
];

export const SEED_INPUT_GLOBS = [
  'pnpm-lock.yaml',
  '.node-version',
  '.github/workflows/real-app-journeys.yml',
  '.github/workflows/journeys-snapshot.yml',
  '.github/actions/stack-seed/**',
  '.github/actions/nats-server/**',
  'tooling/scripts/local-stack-fixtures/**',
  'services/*/drizzle/**',
  'services/*/scripts/migrate.*',
  'services/svc-ops/src/db/migrate.ts',
  'crates/*/migrations/**',
  'services/svc-protocol/contracts/**',
  'services/svc-trade/fixtures/**',
];

// External: `packages/ui` is out: only svc-blueprint's share cards read it, the seed draws none, and every shard starts that service on its own commit's code.
const SEED_CODE_PATHS = ['services', 'crates', 'packages', 'tooling/scripts/local-stack-services', ':(exclude)packages/ui'];

export const MAX_AGE_HOURS = 2;

export const REFRESH_AFTER_MINUTES = 60;

export const snapshotPrefix = (key) => `real-app-journeys-snapshot-${key}-`;

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;

export function resolveImport(fromFile, spec, exists) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const tries = [base];
  if (/\.(m?js)$/.test(base)) tries.push(base.replace(/\.(m?)js$/, '.$1ts'));
  if (!/\.[a-z]+$/.test(base)) tries.push(`${base}.ts`, `${base}.mjs`, `${base}.js`, `${base}/index.ts`, `${base}/index.mjs`);
  return tries.find((t) => !t.startsWith('..') && exists(t));
}

export function importClosure(entries, { read, exists }) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !exists(file)) continue;
    seen.add(file);
    for (const m of read(file).matchAll(IMPORT)) {
      const hit = resolveImport(file, m[1], exists);
      if (hit && !seen.has(hit)) queue.push(hit);
    }
  }
  return [...seen];
}

export function gitListed(root, globs) {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...globs.map((g) => `:(glob)${g}`)], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${root}: ${r.stderr.trim()}`);
  return r.stdout.split('\0').filter(Boolean);
}

export function snapshotInputs({ root = REPO, list = (g) => gitListed(root, g) } = {}) {
  const exists = (f) => fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile();
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  return [...new Set([...importClosure(SEED_ENTRIES, { read, exists }), ...list(SEED_INPUT_GLOBS)])].sort();
}

export function snapshotKey(opts = {}) {
  const root = opts.root ?? REPO;
  const hash = crypto.createHash('sha256');
  for (const f of snapshotInputs(opts))
    hash
      .update(f)
      .update('\0')
      .update(fs.readFileSync(path.join(root, f)))
      .update('\0');
  return hash.digest('hex').slice(0, 24);
}

function seedCode(root = REPO) {
  const r = spawnSync('git', ['ls-files', '-s', '-z', '--', ...SEED_CODE_PATHS], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0 || !r.stdout) throw new Error(`git ls-files failed in ${root}: ${r.stderr.trim()}`);
  return crypto.createHash('sha256').update(r.stdout).digest('hex').slice(0, 16);
}

export function snapshotFresh(seededAt, now = Date.now()) {
  const t = Date.parse(String(seededAt).trim());
  if (!Number.isFinite(t)) return { fresh: false, why: `its seeding time "${String(seededAt).trim()}" can't be read` };
  const minutes = Math.round((now - t) / 60000);
  if (minutes < -5) return { fresh: false, why: `it says it was seeded ${-minutes} minutes in the future` };
  if (minutes > MAX_AGE_HOURS * 60) return { fresh: false, why: `it was seeded ${minutes} minutes ago, over ${MAX_AGE_HOURS} hours` };
  return { fresh: true, why: `it was seeded ${minutes} minutes ago` };
}

export function snapshotDue(caches, key, now = Date.now()) {
  const times = caches
    .filter((c) => String(c.key).startsWith(snapshotPrefix(key)))
    .map((c) => Date.parse(c.created_at))
    .filter(Number.isFinite);
  if (!times.length) return { due: true, why: `no snapshot of ${key} yet` };
  const minutes = Math.round((now - Math.max(...times)) / 60000);
  if (minutes >= REFRESH_AFTER_MINUTES) return { due: true, why: `the newest of ${key} was kept ${minutes} minutes ago` };
  return { due: false, why: `the newest of ${key} was kept ${minutes} minutes ago` };
}

export function snapshotsToDrop(caches, kept, now = Date.now()) {
  const sameKey = kept.replace(/-\d+-\d+$/, '-');
  return caches
    .filter((c) => String(c.key).startsWith('real-app-journeys-snapshot-') && c.key !== kept)
    .filter((c) => c.key.startsWith(sameKey) || !(now - Date.parse(c.created_at) < MAX_AGE_HOURS * 3600000))
    .map((c) => c.id);
}

const readCaches = (file) =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg, file] = process.argv.slice(2);
  if (cmd === 'key') process.stdout.write(`${snapshotKey()}\n`);
  else if (cmd === 'code') process.stdout.write(`${seedCode()}\n`);
  else if (cmd === 'files') process.stdout.write(`${snapshotInputs().join('\n')}\n`);
  else if (cmd === 'fresh' && arg) {
    const { fresh, why } = snapshotFresh(fs.existsSync(arg) ? fs.readFileSync(arg, 'utf8') : '');
    process.stdout.write(`snapshot ${fresh ? 'fresh' : 'stale'}: ${why}\n`);
    process.exit(fresh ? 0 : 1);
  } else if (cmd === 'due' && arg && file) {
    const { due, why } = snapshotDue(readCaches(file), arg);
    process.stdout.write(`snapshot ${due ? 'due' : 'not due'}: ${why}\n`);
    process.exit(due ? 0 : 1);
  } else if (cmd === 'drop' && arg && file) {
    for (const id of snapshotsToDrop(readCaches(file), arg)) process.stdout.write(`${id}\n`);
  } else {
    process.stderr.write(
      'usage: local-test-snapshot.mjs key | code | files | fresh <seeded-at file> | due <key> <caches> | drop <kept> <caches>\n',
    );
    process.exit(2);
  }
}
