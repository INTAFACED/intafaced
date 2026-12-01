import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// The app files a module pulls in through static imports, read from the source the way the build reads it: the speed
// tests (src/data/core-imports.test.ts, src/app/entry-split.test.ts) check what a page's first download carries with it.
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:([^'";]*?)\sfrom\s+)?['"]([^'"]+)['"]/gm;
// A feature's entry (features/<area>/index.ts) only re-exports, and the build treats it as free of side effects
// (vite.config.ts, FEATURE_ENTRY): an import through it brings in only the files its names come from, as here.
const FEATURE_ENTRY = /\/features\/[^/]+\/index\.ts$/;
const REEXPORT = /^\s*export\s+(?!type\b)\{([^}]*)\}\s*from\s+['"]([^'"]+)['"]/gm;

/** The value names in a `{ … }` list, each as read (`a as b` reads a) or as exported (`a as b` exports b); types left out. */
function valueNames(list: string, side: 'read' | 'exported'): string[] {
  return list
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith('type '))
    .map((part) => {
      const [read, as] = part.split(/\s+as\s+/);
      return (side === 'exported' ? (as ?? read) : read) ?? part;
    });
}

/** The value names an import clause reads (`{ a, b as c, type T }` reads a and b), or null for a default or `* as`. */
function namesOf(clause: string): string[] | null {
  const braces = /^\{([^}]*)\}$/.exec(clause.trim());
  return braces ? valueNames(braces[1] ?? '', 'read') : null;
}

/** The files an entry's names come from: every file it re-exports from when `names` is null. */
function throughEntry(entry: string, names: string[] | null): string[] {
  const text = withoutComments(readFileSync(entry, 'utf8'));
  const files: string[] = [];
  for (const [, list, spec] of text.matchAll(REEXPORT)) {
    const exported = valueNames(list ?? '', 'exported');
    if (names && !exported.some((name) => names.includes(name))) continue;
    const next = spec ? resolve(entry, spec) : null;
    if (next) files.push(next);
  }
  return files;
}

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = normalize(join(dirname(from), spec)).replace(/\.js$/, '');
  for (const file of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')])
    if (existsSync(file) && statSync(file).isFile()) return file;
  return null;
}

/** Comments blanked out, so a quote or the word `from` inside one cannot hide an import. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

/** The app files a module (a path under src/) pulls in through static imports (dynamic `import()` excluded), under src/. */
export function reach(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [join(src, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, clause, spec] of withoutComments(readFileSync(file, 'utf8')).matchAll(IMPORT)) {
      const next = spec ? resolve(file, spec) : null;
      if (!next || !/\.tsx?$/.test(next)) continue;
      if (FEATURE_ENTRY.test(next) && clause !== undefined) queue.push(...throughEntry(next, namesOf(clause)));
      else queue.push(next);
    }
  }
  return [...seen].map((file) => file.slice(src.length + 1));
}
