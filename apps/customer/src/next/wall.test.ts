// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { readerIn } from '../../vite.config';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const TEST = /\.(test|testkit|fixtures)\.tsx?$/;
/** Packages that draw the old look or bring its icons and its style engine. */
const OLD_PACKAGE = /^(@intafaced\/ui|lucide-react|tailwindcss|@tailwindcss\/[\w-]+)(\/|$)/;
/** The play-money engine the screens were drawn on, and the page that showed them. Real accounts never meet either. */
const PLAY = /^next[/\\](practice|house)[/\\]/;

interface Import {
  from: string;
  line: number;
}

interface Syntax {
  type?: string;
  start?: number;
  value?: unknown;
  source?: Syntax | null;
  arguments?: Syntax[];
  elements?: Syntax[];
  specifiers?: Syntax[];
  importKind?: string;
  exportKind?: string;
}
const isType = (one: Syntax) => one.importKind === 'type' || one.exportKind === 'type';

/** Everything a file loads when it runs, now or later: imports, re-exports, `import()` and globs. Types load nothing. */
function importsOf(file: string): { found: Import[]; globs: Import[] } {
  const code = readFileSync(file, 'utf8');
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  const found: Import[] = [];
  const globs: Import[] = [];
  const lineAt = (at: number) => code.slice(0, at).split('\n').length;
  const add = (from: string, at: number) => found.push({ from, line: lineAt(at) });
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== 'object' || node === null) return;
    const one = node as Syntax;
    if (/^(Import|ExportNamed|ExportAll)Declaration$/.test(one.type ?? '') && one.source) {
      const names = one.specifiers ?? [];
      if (!isType(one) && !(names.length > 0 && names.every(isType))) add(String(one.source.value), one.start ?? 0);
    }
    if (one.type === 'ImportExpression')
      add(typeof one.source?.value === 'string' ? one.source.value : '(a path built from values)', one.start ?? 0);
    // import.meta.glob takes in whole folders by a pattern
    if (one.type === 'CallExpression' && /^import\.meta\.glob\b/.test(code.slice(one.start ?? 0))) {
      const pattern = one.arguments?.[0];
      for (const each of pattern?.type === 'ArrayExpression' ? (pattern.elements ?? []) : [pattern])
        globs.push({ from: typeof each?.value === 'string' ? each.value : '(a pattern built from values)', line: lineAt(one.start ?? 0) });
    }
    Object.values(one).forEach(visit);
  };
  visit(program);
  return { found, globs };
}

const fileOf = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts'), join(path, 'index.tsx')].find(
    (one) => existsSync(one) && statSync(one).isFile(),
  );

/** Every way from `src/next/` to something old, as the chain of files that leads to it. */
function oldBehind(src: string): string[] {
  const next = join(src, 'next') + sep;
  const name = (file: string) => relative(src, file);
  const all = (readdirSync(next, { recursive: true }) as string[]).map((one) => join(next, one));
  // the door runs in the same page, before the new front is fetched
  const start = [...all, join(src, 'app/next-door.ts')].filter((one) => /\.tsx?$/.test(one) && !TEST.test(one) && existsSync(one));
  const found = all.filter((one) => PLAY.test(name(one)) && statSync(one).isFile()).map((one) => `${name(one)} (play money)`);
  const seen = new Set(start);
  const queue = start.map((file) => ({ file, way: name(file) }));
  for (let at = queue.shift(); at; at = queue.shift()) {
    const { found: loads, globs } = importsOf(at.file);
    for (const { from, line } of globs) {
      // from the new front it may only reach the new front, which is walked whole; from any other file nothing is known
      const inside = from.startsWith('.') && at.file.startsWith(next) && join(dirname(at.file), from).startsWith(next);
      if (!inside) found.push(`${at.way}:${line} -> glob ${from}`);
    }
    for (const { from, line } of loads) {
      const way = `${at.way}:${line} -> `;
      if (!from.startsWith('.')) {
        if (OLD_PACKAGE.test(from) || from.startsWith('(')) found.push(way + from);
        continue;
      }
      const file = fileOf(join(dirname(at.file), from.replace(/\?.*$/, '')));
      if (!file) {
        found.push(`${way}${from} (no such file)`);
        continue;
      }
      if (seen.has(file)) continue;
      seen.add(file);
      const own = file.startsWith(next);
      if (!own && !/\.[cm]?[jt]s$/.test(file)) found.push(way + name(file));
      else if (/\.[cm]?[jt]sx?$/.test(file)) queue.push({ file, way: way + name(file) });
    }
  }
  return found;
}

/**
 * Every way from the rest of the app into `src/next/`: imports, re-exports, `import()`, globs and `@import` in a sheet.
 * Only the door may lead there, and only to the file that opens the new front: it asks the server first.
 */
function newBehind(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(src, { recursive: true }) as string[]) {
    const file = join(src, one);
    if (file.startsWith(next) || TEST.test(one) || !/\.([cm]?[jt]sx?|css)$/.test(one)) continue;
    const code = readFileSync(file, 'utf8');
    if (!/\/next\b|import\.meta\.glob/.test(code)) continue;
    const target = (from: string) => (from.startsWith('/src/') ? join(src, from.slice(5)) : join(dirname(file), from));
    const inNext = (from: string) => /^[./]/.test(from) && `${target(from)}${sep}`.startsWith(next);
    if (one.endsWith('.css')) {
      for (const [, from] of code.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s]+)/g)) if (inNext(from!)) found.push(`${one} -> ${from}`);
      continue;
    }
    const { found: loads, globs } = importsOf(file);
    for (const { from, line } of loads) {
      const door = one === join('app', 'next-door.ts') && target(from) === join(src, 'next/boot');
      if (!door && (inNext(from) || from.startsWith('('))) found.push(`${one}:${line} -> ${from}`);
    }
    for (const { from, line } of globs) {
      // the folder it starts in, and whether it goes on into the folders below
      const [, start, rest] = /^([^*?{[]*\/)(.*)$/.exec(from) ?? [];
      const reaches = start && (inNext(start) || (rest!.includes('/') && next.startsWith(join(target(start), sep))));
      if (!from.startsWith('!') && (reaches || from.startsWith('('))) found.push(`${one}:${line} -> glob ${from}`);
    }
  }
  return found.sort();
}

const planted: string[] = [];
function ground(files: Record<string, string>): string {
  const src = mkdtempSync(join(tmpdir(), 'wall-'));
  planted.push(src);
  for (const [name, code] of Object.entries(files)) {
    mkdirSync(dirname(join(src, name)), { recursive: true });
    writeFileSync(join(src, name), code);
  }
  return src;
}
afterEach(() => planted.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

describe('the reader of public accounts', () => {
  // Catches: the app that can sign getting a line to the real exchange, by whatever way the file came in.
  it('is found among the files of a build, also behind the page that may use it', () => {
    const at = (...names: string[]) => ['/repo', ...names].join('/');
    const app = [at('apps', 'customer', 'src', 'next', 'boot.tsx'), at('packages', 'market-reader', 'dist', 'index.js')];
    expect(readerIn(app)).toBeUndefined();
    for (const id of [at('packages', 'account-reader', 'dist', 'index.js'), at('apps', 'customer', 'src', 'next', 'public', 'exchange.ts')])
      expect(readerIn([...app, id])).toBe(id);
  });
});

describe('the clean ground', () => {
  // Catches: an old part, sheet or kit coming back into the new front, above all through a data file that happens to
  // import a drawing file three steps away: the bundle still builds and the page still opens, with old styles in it.
  it('reaches no old drawing, style file or kit, whatever file it comes through', () => {
    expect(oldBehind(SRC)).toEqual([]);
  });

  it('refuses each kind of old thing, also through a third file or a later import()', () => {
    const old = {
      'shared/ui.tsx': 'export const Button = () => null;',
      'app/redesign.css': '',
      'data/plain.ts': 'export const a = 1;',
      'data/drags.ts': "import { Button } from '../shared/ui';\nexport const b = Button;",
      'data/index.ts': "export * from './plain';\nexport * from './drags';",
    };
    const chains = (code: string) => oldBehind(ground({ ...old, 'next/live/a.ts': code }));
    expect(chains("import { Button } from '../../shared/ui';")).toEqual(['next/live/a.ts:1 -> shared/ui.tsx']);
    expect(chains("import '../../app/redesign.css';")).toEqual(['next/live/a.ts:1 -> app/redesign.css']);
    expect(chains("import { Badge } from '@intafaced/ui';")).toEqual(['next/live/a.ts:1 -> @intafaced/ui']);
    expect(chains("import '@intafaced/ui/lit/lit.css';")).toEqual(['next/live/a.ts:1 -> @intafaced/ui/lit/lit.css']);
    expect(chains("import { X } from 'lucide-react';")).toEqual(['next/live/a.ts:1 -> lucide-react']);
    expect(chains("import { b } from '../../data/drags';")).toEqual(['next/live/a.ts:1 -> data/drags.ts:1 -> shared/ui.tsx']);
    expect(chains("\nexport const c = () => import('../../data');")).toEqual([
      'next/live/a.ts:2 -> data/index.ts:2 -> data/drags.ts:1 -> shared/ui.tsx',
    ]);
    expect(chains("export const e = import.meta.glob('../../shared/*.tsx');")).toEqual(['next/live/a.ts:1 -> glob ../../shared/*.tsx']);
    expect(oldBehind(ground({ ...old, 'next/a.ts': '', 'app/next-door.ts': "import './redesign.css';" }))).toEqual([
      'app/next-door.ts:1 -> app/redesign.css',
    ]);
    expect(chains('export const d = (x: string) => import(x);')).toEqual(['next/live/a.ts:1 -> (a path built from values)']);
  });

  // Catches: the play-money engine moving in with the screens that were drawn on it. They look the same on both, so a real
  // account would see figures nobody owes.
  it('refuses the play-money engine and its page, whether a screen loads them or not', () => {
    const src = ground({
      'next/live/a.ts': "import { market } from '../practice/market';\nexport const b = market;",
      'next/practice/market.ts': 'export const market = 1;',
      'next/practice/recording.json': '{}',
      'next/house/index.tsx': 'export const House = () => null;',
      'next/base/house.ts': 'export type Room = 1;',
    });
    expect(oldBehind(src).sort()).toEqual([
      'next/house/index.tsx (play money)',
      'next/practice/market.ts (play money)',
      'next/practice/recording.json (play money)',
    ]);
  });

  it('lets in plain files, types from anywhere, and its own drawing and sheets', () => {
    const src = ground({
      'shared/ui.tsx': 'export type Tone = 1;\nexport const Button = () => null;',
      'data/plain.ts': "import { useMemo } from 'react';\nexport const a = useMemo;",
      'next/ui/Desk.tsx':
        "import './desk.css';\nexport const more = import.meta.glob('./other/index.tsx');\nimport { a } from '../../data/plain';\nexport const Desk = () => <p>{String(a)}</p>;",
      'next/ui/desk.css': '',
      'next/plug.ts':
        "import type { Tone } from '../shared/ui';\nimport { type Tone as T } from '../shared/ui';\nexport type P = Tone | T;",
    });
    expect(oldBehind(src)).toEqual([]);
  });

  // Catches: a screen everybody opens taking a part or a sheet from the unfinished front, so that people who aren't let in
  // see or fetch it. The page still builds and every type is right.
  it('is reached from the rest of the app only through the door that asks the server', () => {
    expect(newBehind(SRC)).toEqual([]);
  });

  it('names each other way in', () => {
    const src = ground({
      'next/boot.tsx': 'export const open = () => () => undefined;',
      'next/ui/desk.css': '',
      'next/plug.ts': 'export type P = 1;\nexport const p = 1;',
      'app/next-door.ts': "import '../next/ui/desk.css';\nexport const go = () => import('../next/boot');",
      'app/one.ts': "import { p } from '../next/plug';\nexport const a = p;",
      'app/two.ts': "export * from '../next/plug';",
      'app/three.ts': "export const b = () => import('/src/next/plug.ts');",
      'app/four.ts': 'export const c = (x: string) => import(`../next/${x}.ts`);',
      'app/five.ts': "export const d = import.meta.glob('../next/ui/*.css');",
      'app/six.ts': "export const e = import.meta.glob('../**/*.css');",
      'app/seven.css': "@import '../next/ui/desk.css';",
      'app/types.ts': "import type { P } from '../next/plug';\nexport type Q = P;",
      'app/near.ts': "export const f = import.meta.glob('./*/index.ts');\nexport const g = '/next/';",
    });
    expect(newBehind(src)).toEqual([
      'app/five.ts:1 -> glob ../next/ui/*.css',
      'app/four.ts:1 -> (a path built from values)',
      'app/next-door.ts:1 -> ../next/ui/desk.css',
      'app/one.ts:1 -> ../next/plug',
      'app/seven.css -> ../next/ui/desk.css',
      'app/six.ts:1 -> glob ../**/*.css',
      'app/three.ts:1 -> /src/next/plug.ts',
      'app/two.ts:1 -> ../next/plug',
    ]);
  });
});
