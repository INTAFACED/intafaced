import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN } from '../../../tooling/ci/brand-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, '..');
const repoRoot = join(packageRoot, '..', '..');

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage']);
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.md', '.sql', '.yaml', '.yml'];

function forbiddenPatterns(): RegExp[] {
  return FORBIDDEN.map(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')));
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (EXTENSIONS.some((ext) => name.endsWith(ext))) yield full;
  }
}

describe('§7.2 copy-scan — Doctrine §0.7 branding', () => {
  const patterns = forbiddenPatterns();

  it('extracts a non-empty vocabulary from the scanner', () => {
    expect(patterns.length).toBeGreaterThan(5);
  });

  it('contains no forbidden name in any file in this package', () => {
    const violations: string[] = [];

    for (const file of walk(packageRoot)) {
      const content = readFileSync(file, 'utf8');
      for (const pattern of patterns) {
        if (!pattern.test(content)) continue;
        content.split('\n').forEach((line, index) => {
          if (new RegExp(pattern.source, pattern.flags).test(line)) {
            violations.push(`${relative(repoRoot, file)}:${index + 1}`);
          }
        });
      }
    }

    expect(violations).toEqual([]);
  });

  it('scans a meaningful number of files, including the migrations', () => {
    const scanned = [...walk(packageRoot)].map((f) => relative(packageRoot, f));

    expect(scanned.length).toBeGreaterThan(10);
    expect(scanned.some((f) => f.endsWith('.sql'))).toBe(true);
    expect(scanned.some((f) => f === 'README.md')).toBe(true);
  });
});
