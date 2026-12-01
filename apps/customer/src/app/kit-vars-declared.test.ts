import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A room that reads a kit token name (`--if-*`, `--lit-*`) the kit never declares gets the inherited or initial value
// instead of the colour it meant, and nothing else notices. Every kit name a customer file reads must be declared by a
// sheet the app loads (packages/ui's theme and lit sheets, or the app's own) or set by code (`'--if-x': ...` in a style
// object, or `setProperty('--if-x', ...)`). `packages/ui/src/tokens.css` is not one: the customer app does not import it.
const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const ui = join(here, '../../../../packages/ui/src');
const NOT_LOADED = new Set([join(ui, 'tokens.css')]);

const KIT_NAME = /--(?:if|lit)-[\w-]+/;
const DECLARED = new RegExp(`(${KIT_NAME.source})['"]?\\s*:|setProperty\\(\\s*['"](${KIT_NAME.source})['"]`, 'g');
const READ = new RegExp(`(?:var\\(\\s*|\\()(${KIT_NAME.source})\\s*[,)]`, 'g');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : files(path);
    return /\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !NOT_LOADED.has(path) ? [path] : [];
  });
}

function undeclaredKitReads(sources: Record<string, string>, declaredIn: string[]): string[] {
  const declared = new Set(declaredIn.flatMap((text) => [...text.matchAll(DECLARED)].map((m) => (m[1] ?? m[2])!)));
  return Object.entries(sources).flatMap(([file, text]) =>
    text
      .split('\n')
      .flatMap((line, i) => [...line.matchAll(READ)].filter((m) => !declared.has(m[1]!)).map((m) => `${file}:${i + 1} ${m[1]}`)),
  );
}

describe('kit token names the customer app reads', () => {
  it('finds a read of a name nobody declares, and passes a declared or code-set one', () => {
    const declaredIn = [
      ':root { --if-fg-2: #aaa; }',
      "style={{ '--lit-row': 3 }}",
      "root.style.setProperty(\n  '--if-banner-offset',\n  '28px',\n)",
    ];
    expect(
      undeclaredKitReads(
        {
          'a.css': '.x { color: var(--if-fg-2); background: var(--if-bg-1, #000); top: var(--if-banner-offset); }',
          'b.tsx': '<p className="text-(--if-text-secondary)" style={{ height: \'var(--lit-row)\' }} />',
        },
        declaredIn,
      ),
    ).toEqual(['a.css:1 --if-bg-1', 'b.tsx:1 --if-text-secondary']);
  });

  it('are each declared by a sheet the app loads or set by code', () => {
    const appFiles = files(app);
    const declaredIn = [...appFiles, ...files(ui)].map((path) => readFileSync(path, 'utf8'));
    const sources = Object.fromEntries(appFiles.map((path) => [relative(app, path), readFileSync(path, 'utf8')]));
    expect(undeclaredKitReads(sources, declaredIn)).toEqual([]);
  });
});
import { readFileSync } from 'fs';
import { join } from 'path';

describe('Kit token usage validation', () => {
  const forbiddenColorPatterns = [
    /rgb\([^)]+\)/,
    /oklab\([^)]+\)/,
    /#([0-9a-fA-F]{3,6})/
  ];

  const customerAppFiles = [
    'apps/customer/src/**/*.{css,scss,tsx}',
    'apps/customer/src/**/*.{ts,js}'
  ];

  test('No raw color values in customer app', () => {
    for (const pattern of forbiddenColorPatterns) {
      const matches = customerAppFiles.flatMap(file => {
        const content = readFileSync(join(__dirname, '..', '..', file), 'utf-8');
        return content.match(pattern) || [];
      });

      expect(matches).toEqual([]);
    }
  });
});
import { readFileSync } from 'fs';
import { join } from 'path';

describe('Kit token usage validation', () => {
  const forbiddenColorPatterns = [
    /rgb\([^)]+\)/,
    /oklab\([^)]+\)/,
    /#([0-9a-fA-F]{3,6})/
  ];

  const customerAppFiles = [
    'apps/customer/src/**/*.{css,scss,tsx}',
    'apps/customer/src/**/*.{ts,js}'
  ];

  test('No raw color values in customer app', () => {
    for (const pattern of forbiddenColorPatterns) {
      const matches = customerAppFiles.flatMap(file => {
        const content = readFileSync(join(__dirname, '..', '..', file), 'utf-8');
        return content.match(pattern) || [];
      });

      expect(matches).toEqual([]);
    }
  });
});
