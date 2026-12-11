import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const I18N = '@intafaced/i18n';
const IMPORT_RE = /['"]@intafaced\/i18n(?:\/[^'"]*)?['"]/;

const PRODUCT_ROOTS = ['apps', 'services'] as const;
const ALLOWED_APP_DIRS = new Set(['admin', 'customer']);
const ALLOWED_SERVICE_DIRS = new Set([
  'svc-notify',
  'svc-pay',
  'svc-ws',
  'svc-p2p',
  'svc-bank',
  'svc-market',
  'svc-academy',
  'svc-identity',
  'svc-token',
  'svc-ledger',
  'svc-matching',
  'svc-edge',
  'svc-support',
  'svc-indexer',
]);

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage', '.git']);
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|vue|json)$/;

function listDirs(parent: string): string[] {
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function walkFiles(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (SOURCE_EXT.test(entry.name)) out.push(full);
  }
}

function productWorkspaces(): { name: string; dir: string }[] {
  const rows: { name: string; dir: string }[] = [];
  for (const root of PRODUCT_ROOTS) {
    const parent = join(REPO_ROOT, root);
    for (const name of listDirs(parent)) {
      if (root === 'apps' && ALLOWED_APP_DIRS.has(name)) continue;
      if (root === 'services' && ALLOWED_SERVICE_DIRS.has(name)) continue;
      const dir = join(parent, name);
      try {
        if (statSync(join(dir, 'package.json')).isFile()) rows.push({ name: `${root}/${name}`, dir });
      } catch {
      }
    }
  }
  return rows;
}

const WORKSPACES = productWorkspaces();

describe('@intafaced/i18n — zero product consumers until surfaces key it', () => {
  it('has no product package.json depending on the package', () => {
    const hits: string[] = [];
    for (const ws of WORKSPACES) {
      const pkg = JSON.parse(readFileSync(join(ws.dir, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.dependencies?.[I18N] || pkg.devDependencies?.[I18N]) hits.push(ws.name);
    }
    expect(hits, hits.join(', ')).toEqual([]);
  });

  it('has no product source importing the package', () => {
    const hits: string[] = [];
    for (const ws of WORKSPACES) {
      const files: string[] = [];
      walkFiles(ws.dir, files);
      for (const file of files) {
        if (file.endsWith(`${join('')}package.json`.replace(join(''), 'package.json')) && file.endsWith('package.json')) {
          continue;
        }
        const text = readFileSync(file, 'utf8');
        if (IMPORT_RE.test(text)) hits.push(file.slice(REPO_ROOT.length));
      }
    }
    expect(hits, hits.join('\n')).toEqual([]);
  });
});
