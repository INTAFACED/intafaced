import { type Dirent, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('RTL samples', () => {
  it('never reach a product source', () => {
    const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
    // Test, harness and gallery files may use fixtures; anything shipped may not.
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

// Other test runs in the same shard make and remove folders while this walk runs
// (sbe-codec extracts Maven into `.tools/maven.extract-<pid>` and deletes it).
// A folder or file that is gone by the time it is read was never a product source.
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

describe('the product-source walk', () => {
  const tree = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'i18n-walk-'));
    for (const dir of ['apps/a/src', 'services', 'packages/p/src', 'packages/p/vanishing', 'packages/p/.tools/x'])
      mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, 'apps/a/src/one.ts'), '');
    writeFileSync(join(root, 'packages/p/src/two.ts'), '');
    writeFileSync(join(root, 'packages/p/vanishing/three.ts'), '');
    writeFileSync(join(root, 'packages/p/.tools/x/tool.js'), '');
    return root;
  };

  it('passes over a folder removed between listing it and reading it', () => {
    const root = tree();
    try {
      const seen: string[] = [];
      const read: ReadDir = (dir) => {
        const entries = readDir(dir);
        // Another run removes the folder right after its parent was listed.
        if (dir === join(root, 'packages/p')) rmSync(join(root, 'packages/p/vanishing'), { recursive: true });
        return entries;
      };
      walkSources(root, (_path, relative) => seen.push(relative), read);
      expect(seen.sort()).toEqual(['apps/a/src/one.ts', 'packages/p/src/two.ts']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('never enters a tool cache folder', () => {
    const root = tree();
    try {
      const seen: string[] = [];
      walkSources(root, (_path, relative) => seen.push(relative));
      expect(seen).not.toContain('packages/p/.tools/x/tool.js');
      expect(seen).toContain('packages/p/vanishing/three.ts');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('still fails on any error other than a vanished folder', () => {
    const root = tree();
    try {
      const read: ReadDir = (dir) => {
        if (dir.endsWith('apps')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return readDir(dir);
      };
      expect(() => walkSources(root, () => {}, read)).toThrow('EACCES');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reads a file that is gone as nothing to scan', () => {
    expect(readIfPresent(join(tmpdir(), 'i18n-walk-never-made.ts'))).toBeUndefined();
  });
});
