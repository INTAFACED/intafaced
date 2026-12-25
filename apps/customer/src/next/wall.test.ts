// @vitest-environment node
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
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
  name?: string | Syntax | null;
  attributes?: Syntax[];
}
const isType = (one: Syntax) => one.importKind === 'type' || one.exportKind === 'type';

/** Everything a file loads when it runs, now or later: imports, re-exports, `import()` and globs. Pass `includeTypes` to include type-only edges. */
function importsOf(file: string, includeTypes = false): { found: Import[]; globs: Import[] } {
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
      if (includeTypes || (!isType(one) && !(names.length > 0 && names.every(isType)))) add(String(one.source.value), one.start ?? 0);
    }
    if (includeTypes && one.type === 'TSImportType' && typeof one.source?.value === 'string') add(one.source.value, one.start ?? 0);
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
 * Only the door may lead there, and only to the file that opens the app: it asks who this is first.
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

/** Words that make a finished screen read like a trial of one. */
const TRIAL = /play money|\bin practice\b|\btestnet\b|\bpractice (account|build|money|network|trade)\b/i;
/** The same where they stand alone and start a line, a badge or a button. */
const BADGE = /^\W*(Practice|TEST|Sandbox|Preview)\b(?! of)/;
/** Every text a file of the new front can show that has such a word in it. Comments and tests show nothing. */
function trialWords(src: string): string[] {
  const next = join(src, 'next') + sep;
  return (readdirSync(next, { recursive: true }) as string[])
    .filter((one) => /\.tsx?$/.test(one) && !TEST.test(one))
    .flatMap((one) => {
      const found: string[] = [];
      const visit = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (typeof node !== 'object' || node === null) return;
        const { type, value } = node as Syntax;
        const text = type === 'TemplateElement' ? (value as { cooked?: string }).cooked : value;
        if (/^(Literal|StringLiteral|JSXText|TemplateElement)$/.test(type ?? '') && typeof text === 'string')
          if (TRIAL.test(text) || BADGE.test(text)) found.push(`${one}: ${text.trim()}`);
        Object.values(node).forEach(visit);
      };
      visit(parseSync(one, readFileSync(join(next, one), 'utf8')).program);
      return found;
    });
}

/** Production layer direction inside `src/next/`: `plug/` -> `base/` -> `live/` and `ui/` (never backwards, and `ui/` never reads `live/`). */
const LAYER_WALL: Readonly<Record<string, ReadonlySet<string>>> = {
  live: new Set(['ui']),
  base: new Set(['live', 'ui']),
  plug: new Set(['live', 'ui', 'base']),
  ui: new Set(['live']),
};

const layerOf = (rel: string): string | null => {
  const parts = rel.split(/[/\\]/);
  return parts.length > 1 ? (parts[0] ?? null) : null;
};

function layerInversions(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(next, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(one) || TEST.test(one)) continue;
    const file = join(next, one);
    if (!statSync(file).isFile()) continue;
    const fromLayer = layerOf(one);
    const forbidden = fromLayer ? LAYER_WALL[fromLayer] : undefined;
    if (!forbidden) continue;
    for (const { from, line } of importsOf(file, true).found) {
      if (!from.startsWith('.')) continue;
      const raw = join(dirname(file), from.replace(/\?.*$/, ''));
      const target = fileOf(raw) ?? raw;
      if (!target.startsWith(next)) continue;
      const toLayer = layerOf(relative(next, target));
      if (toLayer && forbidden.has(toLayer)) found.push(`${one}:${line} (${fromLayer} -> ${toLayer}) -> ${from}`);
    }
  }
  return found.sort();
}

/** Every `<dialog>` in production TSX must wire `onClose` so native Escape dismissal cannot leave React open state stuck. */
function dialogsWithoutClose(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(next, { recursive: true }) as string[]) {
    if (!one.endsWith('.tsx') || TEST.test(one)) continue;
    const file = join(next, one);
    if (!statSync(file).isFile()) continue;
    const code = readFileSync(file, 'utf8');
    const { program, errors } = parseSync(file, code);
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`);
    const lineAt = (at: number) => code.slice(0, at).split('\n').length;
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node !== 'object' || node === null) return;
      const el = node as Syntax;
      if (
        el.type === 'JSXOpeningElement' &&
        el.name !== null &&
        typeof el.name === 'object' &&
        el.name.type === 'JSXIdentifier' &&
        el.name.name === 'dialog'
      ) {
        const hasClose = (el.attributes ?? []).some(
          (attr) =>
            attr.type === 'JSXAttribute' &&
            attr.name !== null &&
            typeof attr.name === 'object' &&
            attr.name.type === 'JSXIdentifier' &&
            attr.name.name === 'onClose',
        );
        if (!hasClose) found.push(`${one}:${lineAt(el.start ?? 0)}`);
      }
      Object.values(el).forEach(visit);
    };
    visit(program);
  }
  return found.sort();
}

/** Full-width ideographic spaces (`\u3000`) in production JSX render as awkward CJK gaps; use ordinary spacing or CSS instead. */
function fullWidthSpaces(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(next, { recursive: true }) as string[]) {
    if (!one.endsWith('.tsx') || TEST.test(one)) continue;
    const file = join(next, one);
    if (!statSync(file).isFile()) continue;
    const code = readFileSync(file, 'utf8');
    const { program, errors } = parseSync(file, code);
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`);
    const lineAt = (at: number) => code.slice(0, at).split('\n').length;
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node !== 'object' || node === null) return;
      const item = node as Syntax;
      const text = item.type === 'TemplateElement' ? (item.value as { cooked?: string | null } | undefined)?.cooked : item.value;
      if (/^(Literal|StringLiteral|JSXText|TemplateElement)$/.test(item.type ?? '') && typeof text === 'string' && text.includes('\u3000'))
        found.push(`${one}:${lineAt(item.start ?? 0)}`);
      Object.values(item).forEach(visit);
    };
    visit(program);
  }
  return found.sort();
}

const ZOOM_LOCK = /maximum-scale\s*=\s*1(?:\.0+)?(?![.\d])/i;

/** Viewport `maximum-scale=1` blocks pinch-to-zoom accessibility across the app. */
function zoomLocks(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(next, { recursive: true }) as string[]) {
    if (!/\.(tsx?|css|html)$/.test(one) || TEST.test(one)) continue;
    const file = join(next, one);
    if (!statSync(file).isFile()) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) if (ZOOM_LOCK.test(lines[i] ?? '')) found.push(`${one}:${i + 1}`);
  }
  return found.sort();
}

const planted: string[] = [];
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

describe('the words on the screens', () => {
  // Catches: "Play money", "Practice" or "Practice network" back on a screen, as the owner met them on every page of the beta. That the
  // money isn't real is said in plain words where it matters, and `mode` still tells every part of the app.
  it('never call the app a trial', () => {
    expect(trialWords(SRC)).toEqual([]);
  });
});

describe('the clean ground', () => {
  // Catches: an old part, sheet or kit coming back into the new front, above all through a data file that happens to
  // import a drawing file three steps away: the bundle still builds and the page still opens, with old styles in it.
  it('reaches no old drawing, style file or kit, whatever file it comes through', () => {
    expect(oldBehind(SRC)).toEqual([]);
  });

  // Catches: the play-money engine moving in with the screens that were drawn on it. They look the same on both, so a real
  // account would see figures nobody owes.
  // Catches: a screen everybody opens taking a part or a sheet from the unfinished front, so that people who aren't let in
  // see or fetch it. The page still builds and every type is right.
  it('is reached from the rest of the app only through the door', () => {
    expect(newBehind(SRC)).toEqual([]);
  });
});

describe('the layer boundaries', () => {
  // Catches: engine (`live/`), shared helpers (`base/`), or contracts (`plug/`) reaching back into a higher layer such as `ui/`, or a screen
  // bypassing `plug.ts` to import `live/` directly; TypeScript and lint allow any relative import that typechecks, creating hidden coupling and cycles.
  it('keeps prod imports flowing one way through plug, base, live and ui', () => {
    expect(layerInversions(SRC)).toEqual([]);
  });
});

describe('the mechanical DOM and JSX walls', () => {
  // Catches: a `<dialog>` element without `onClose` getting dismissed natively after repeated Escape presses while React state stays open,
  // leaving the page locked behind a stale modal state; TypeScript and lint do not require `onClose` on `<dialog>`.
  it('wires onClose on every production <dialog>', () => {
    expect(dialogsWithoutClose(SRC)).toEqual([]);
  });

  // Catches: stray full-width CJK ideographic spaces (`\u3000`) sneaking into production JSX text or expressions and producing inconsistent
  // layout gaps and screen-reader pauses; TypeScript, Prettier and oxlint treat `\u3000` as ordinary text.
  it('contains no full-width spaces in production JSX', () => {
    expect(fullWidthSpaces(SRC)).toEqual([]);
  });

  // Catches: `maximum-scale=1` disabling browser pinch-to-zoom accessibility in any viewport meta or script under `next/`; TypeScript and lint
  // do not inspect viewport strings.
  it('never disables pinch-to-zoom with maximum-scale=1', () => {
    expect(zoomLocks(SRC)).toEqual([]);
  });
});
