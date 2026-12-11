import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHELLS = new Set(['app/Shell.tsx', 'app/Web3Shell.tsx', 'features/public/PublicRoutes.tsx']);
const UI_PAGE = /import\s*\{([^}]*)\}\s*from\s*['"]@intafaced\/ui['"]/g;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'harness' || entry.name === '__gallery__' ? [] : sources(path);
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : [];
  });
}

function pageNames(text: string): string[] {
  return [...text.matchAll(UI_PAGE)].flatMap(([, names]) =>
    names!
      .split(',')
      .map((name) => name.trim().match(/^Page(?:\s+as\s+(\w+))?$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => m[1] ?? 'Page'),
  );
}

function openingTags(text: string, name: string): string[] {
  return [...text.matchAll(new RegExp(`<${name}\\b(?:[^>{]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*>`, 'g'))].map(([tag]) => tag);
}

describe('one main landmark per customer page', () => {
  const files = sources(src).map((path) => ({ file: relative(src, path), text: readFileSync(path, 'utf8') }));

  it('rooms draw no <main> of their own; only the shells do', () => {
    const extra = files.filter(({ file, text }) => !SHELLS.has(file) && /(^|[^`])<main[\s>]/m.test(text)).map(({ file }) => file);
    expect(extra).toEqual([]);
  });

  it('every @intafaced/ui Page in a room is landmark={false}', () => {
    const bad = files.flatMap(({ file, text }) =>
      pageNames(text).flatMap((name) =>
        openingTags(text, name)
          .filter((tag) => !/\blandmark=\{false\}/.test(tag))
          .map((tag) => `${file}: ${tag}`),
      ),
    );
    expect(bad).toEqual([]);
  });
});
