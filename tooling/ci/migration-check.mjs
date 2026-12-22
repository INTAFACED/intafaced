#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function migrationDirs() {
  const dirs = [];
  for (const [root, sub] of [
    ['services', 'drizzle'],
    ['crates', 'migrations'],
  ])
    for (const name of existsSync(root) ? readdirSync(root) : [])
      if (existsSync(join(root, name, sub))) dirs.push(`${root}/${name}/${sub}`);
  return dirs;
}

const DESTRUCTIVE = [
  /\bDROP\s+TABLE\b/i,
  /\bDROP\s+COLUMN\b/i,
  /\bTRUNCATE\b/i,
  /\bDROP\s+SCHEMA\b/i,
  /\bDELETE\s+FROM\b/i,
  /\bDROP\s+(?:NOT\s+NULL|DEFAULT)\b/i,
  /\bDROP\s+(?:VIEW|TYPE|SEQUENCE)\b/i,
];
const ACKNOWLEDGEMENT = /--\s*intafaced:destructive\b/i;

function unrestoredDrops(sql) {
  const names = (re) => [...sql.matchAll(re)].map((m) => m[1].replace(/"/g, '').split('.').pop());
  const restored = new Set([
    ...names(/\bADD\s+CONSTRAINT\s+"?([\w.]+)"?/gi),
    ...names(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w."]+?)"?\s+ON/gi),
  ]);
  return [
    ...names(/\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?"?([\w.]+)"?/gi),
    ...names(/\bDROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?"?([\w."]+?)"?\s*;/gi),
  ].filter((n) => !restored.has(n));
}

function mainMigrations(dir) {
  try {
    const out = execFileSync('git', ['ls-tree', '--name-only', 'origin/main', '--', `${dir}/`], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return new Set(out.split('\n').map((l) => l.split('/').pop()));
  } catch {
    return null;
  }
}

const STAMPED = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_[a-z0-9_]+\.sql$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function namingProblems(ups, onMain, now = Date.now()) {
  if (!onMain) return [];
  const start = ups.find((up) => onMain.has(up));
  const out = [];
  for (const file of ups) {
    if (onMain.has(file)) continue;
    const m = STAMPED.exec(file);
    const at = m && Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]);
    if (!m || new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) !== file.slice(0, 14) || at > now + DAY_MS)
      out.push({ file, problem: 'name a new migration for the UTC time you write it: `$(date -u +%Y%m%d%H%M%S)_<what>.sql`, lower case' });
    else if (start && file < start)
      out.push({
        file,
        problem: `sorts before the starting schema ${start}, so a running database would be refused: stamp it with the time now`,
      });
  }
  return out;
}

function main() {
  const dirs = migrationDirs();
  if (dirs.length === 0) {
    console.error('MIGRATION CHECK FAILED: found no migration folder under services/<svc>/drizzle or crates/<svc>/migrations');
    process.exit(1);
  }
  const problems = [];
  let checked = 0;
  for (const dir of dirs) {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const ups = files.filter((f) => !f.endsWith('.down.sql'));
    checked += ups.length;
    for (const file of files.filter((f) => f.endsWith('.down.sql') && !dir.startsWith('crates/')))
      problems.push({ dir, file, problem: 'a database is never taken back a step, and the runner would run this as a new one: delete it' });
    for (const file of ups.slice(1)) {
      const sql = readFileSync(join(dir, file), 'utf8');
      if (ACKNOWLEDGEMENT.test(sql)) continue;
      if (DESTRUCTIVE.some((p) => p.test(sql)) || unrestoredDrops(sql).length > 0)
        problems.push({ dir, file, problem: 'removes something: add "-- intafaced:destructive <reason>" at the top if this is intended' });
    }
    for (const p of namingProblems(ups, mainMigrations(dir))) problems.push({ dir, ...p });
  }
  if (problems.length > 0) {
    console.error(`\n✖ MIGRATION CHECK FAILED: ${problems.length} problem(s)\n`);
    for (const p of problems) console.error(`  ${p.dir}/${p.file}\n    → ${p.problem}\n`);
    process.exit(1);
  }
  console.log(`✓ migration-check clean: ${checked} migration(s) in ${dirs.length} folder(s)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
