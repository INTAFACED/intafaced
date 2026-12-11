import { type Dirent, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('RTL samples', () => {
  it('never reach a product source', () => {
    const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
    const exempt = /(\.(test|spec|pw)\.|playwright|\/harness\/|\/gallery\/|^packages\/i18n\/)/;
    const importsFixtures = /@intafaced\/i18n\/(src\/)?fixtures|i18n\/src\/fixtures/;
    const hits: string[] = [];
    let scanned = 0;
    walkSources(root, (path, relative) => {
      if (exempt.test(relative)) return;
      const text = readIfPresent(path);
      if (text === undefined) return;
      scanned += 1;
      if (importsFixtures.test(text)) hits.push(relative);
    });
    expect(scanned).toBeGreaterThan(1000);
    expect(hits).toEqual([]);
  });
});

const SKIP = new Set(['node_modules', 'dist', '.turbo', 'coverage', '.git', '.next', '.tools']);
type ReadDir = (dir: string) => Dirent[];
const readDir: ReadDir = (dir) => readdirSync(dir, { withFileTypes: true });

function isGone(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (isGone(error)) return undefined;
    throw error;
  }
}

function walkSources(root: string, visit: (path: string, relative: string) => void, read: ReadDir = readDir): void {
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = read(dir);
    } catch (error) {
      if (isGone(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.[cm]?[jt]sx?$/.test(entry.name)) visit(path, path.slice(root.length + 1));
    }
  };
  for (const top of ['apps', 'services', 'packages']) walk(join(root, top));
}
