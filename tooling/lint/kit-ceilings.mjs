#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, ruleOf } from '../ci/lint-ratchet.mjs';

export const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
export const CEILINGS = 'apps/customer/kit-ceilings.json';
const RULES = ['garden/no-restyled-kit-part', 'garden/no-raw-control', 'garden/no-raw-type-class'];
const SCOPE = 'apps/customer/src';

function countsOf(diagnostics, rules = RULES) {
  const out = Object.fromEntries(rules.map((r) => [r, {}]));
  for (const d of diagnostics) {
    const rule = ruleOf(d);
    if (!(rule in out)) continue;
    const file = String(d.filename).split('\\').join('/');
    out[rule][file] = (out[rule][file] ?? 0) + 1;
  }
  for (const r of rules) out[r] = Object.fromEntries(Object.entries(out[r]).sort(([a], [b]) => a.localeCompare(b)));
  return out;
}

export function countTree(cwd = ROOT, paths = [SCOPE]) {
  const run = spawnSync(join(ROOT, 'node_modules', '.bin', 'oxlint'), ['-c', CONFIG, '--format', 'json', ...paths], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  let diagnostics;
  try {
    diagnostics = JSON.parse(run.stdout).diagnostics ?? [];
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
  }
  return countsOf(diagnostics);
}

export function renamesSince(ref, cwd = ROOT) {
  const out = {};
  if (!ref) return out;
  const base = spawnSync('git', ['merge-base', ref, 'HEAD'], { cwd, encoding: 'utf8' });
  if (base.status !== 0) return out;
  const diff = spawnSync('git', ['diff', '-M', '--name-status', '--diff-filter=R', '-z', base.stdout.trim(), '--', SCOPE], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (diff.status !== 0) throw new Error(`git diff -M failed: ${diff.stderr}`);
  const parts = diff.stdout.split('\0').filter(Boolean);
  for (let i = 0; i + 2 < parts.length; i += 3) out[parts[i + 2]] = parts[i + 1];
  return out;
}

const inherited = (table, file, renames) => table[file] ?? (renames[file] !== undefined ? table[renames[file]] : undefined);

export function judge(counts, ceilings, base = null, renames = {}) {
  const out = [];
  for (const rule of RULES) {
    const have = counts[rule] ?? {};
    const cap = ceilings[rule] ?? {};
    for (const file of new Set([...Object.keys(have), ...Object.keys(cap)])) {
      const count = have[file] ?? 0;
      const ceiling = cap[file] ?? 0;
      if (count > ceiling) out.push({ kind: 'over', rule, file, count, ceiling });
    }
    if (!base) continue;
    const was = base[rule] ?? {};
    for (const [file, ceiling] of Object.entries(cap)) {
      const before = inherited(was, file, renames) ?? 0;
      if (ceiling > before) out.push({ kind: 'raised', rule, file, ceiling, was: before });
    }
  }
  return out;
}

const FIX = {
  over: (p) => `${p.file}: ${p.rule} ${p.count}, ceiling ${p.ceiling}. Use the kit's part instead (the lint message names it).`,
  raised: (p) => `${p.file}: ${p.rule} ceiling ${p.ceiling}, main's ${p.was}. Never raise a ceiling or add a file: use the kit's part.`,
};
export const describe = (p) => `${p.kind}: ${FIX[p.kind](p)}`;

export function lowered(counts, ceilings, renames = {}) {
  const moved = Object.fromEntries(
    RULES.map((r) => {
      const cap = { ...ceilings[r] };
      for (const file of Object.keys(counts[r] ?? {})) {
        const ceiling = inherited(cap, file, renames);
        if (ceiling !== undefined) cap[file] = ceiling;
      }
      return [r, cap];
    }),
  );
  const up = judge(counts, moved).filter((p) => p.kind === 'over');
  if (up.length) throw new Error(`refused: these would raise a ceiling\n${up.map(describe).join('\n')}`);
  return Object.fromEntries(RULES.map((r) => [r, counts[r] ?? {}]));
}

export function forkPoint(ref, cwd = ROOT) {
  if (!ref) return ref;
  const base = spawnSync('git', ['merge-base', ref, 'HEAD'], { cwd, encoding: 'utf8' });
  return base.status === 0 && base.stdout.trim() ? base.stdout.trim() : ref;
}

export const readCeilings = (root = ROOT) => JSON.parse(readFileSync(join(root, CEILINGS), 'utf8'));
export const formatCeilings = (c) => `${JSON.stringify(c, null, 2)}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const counts = countTree();
  const ceilings = readCeilings();
  for (const r of RULES)
    console.log(`${r}: ${Object.values(counts[r]).reduce((a, b) => a + b, 0)} in ${Object.keys(counts[r]).length} files`);
  const problems = judge(counts, ceilings);
  for (const p of problems) console.log(describe(p));
  process.exitCode = problems.length ? 1 : 0;
}
