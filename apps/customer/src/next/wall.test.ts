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
  end?: number;
  value?: unknown;
  raw?: string;
  regex?: { pattern: string; flags: string };
  source?: Syntax | null;
  arguments?: Syntax[];
  elements?: (Syntax | null)[];
  specifiers?: Syntax[];
  importKind?: string;
  exportKind?: string;
  name?: string | Syntax | null;
  attributes?: Syntax[];
  callee?: Syntax | null;
  object?: Syntax | null;
  property?: Syntax | null;
  computed?: boolean;
  operator?: string;
  left?: Syntax | null;
  right?: Syntax | null;
  argument?: Syntax | null;
  test?: Syntax | null;
  consequent?: Syntax | null;
  alternate?: Syntax | null;
  properties?: Syntax[];
  key?: Syntax | null;
  kind?: string;
  body?: Syntax | Syntax[] | null;
  expression?: Syntax | null;
  expressions?: Syntax[];
  quasis?: Syntax[];
  id?: Syntax | null;
  init?: Syntax | null;
  declarations?: Syntax[];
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

interface ParsedFile {
  readonly rel: string;
  readonly code: string;
  readonly program: unknown;
  lineAt(at: number): number;
}

const nextCache = new Map<string, readonly ParsedFile[]>();

/** Parses every production `.ts`/`.tsx` file under `src/next/` once per root so all AST walls stay sub-second. */
function parsedNext(src: string): readonly ParsedFile[] {
  if (src === SRC) {
    const cached = nextCache.get(src);
    if (cached) return cached;
  }
  const next = join(src, 'next') + sep;
  const out: ParsedFile[] = [];
  if (existsSync(next)) {
    for (const one of (readdirSync(next, { recursive: true }) as string[]).sort()) {
      if (!/\.tsx?$/.test(one) || TEST.test(one)) continue;
      const file = join(next, one);
      if (!statSync(file).isFile()) continue;
      const code = readFileSync(file, 'utf8');
      const { program, errors } = parseSync(file, code);
      if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
      const rel = one.replace(/\\/g, '/');
      out.push({
        rel,
        code,
        program,
        lineAt: (at: number) => code.slice(0, at).split('\n').length,
      });
    }
  }
  if (src === SRC) nextCache.set(src, out);
  return out;
}

function plant(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), 'next-wall-'));
  planted.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, 'next', rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function unwrap(node: Syntax | null | undefined): Syntax | null {
  let cur = node ?? null;
  while (
    cur &&
    (cur.type === 'ParenthesizedExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion' ||
      cur.type === 'ChainExpression')
  ) {
    cur = cur.expression ?? null;
  }
  return cur;
}

function identName(node: Syntax | null | undefined): string | null {
  const n = unwrap(node);
  return n?.type === 'Identifier' && typeof n.name === 'string' ? n.name : null;
}

function stringValue(node: Syntax | null | undefined): string | null {
  const n = unwrap(node);
  if (!n) return null;
  return (n.type === 'Literal' || n.type === 'StringLiteral') && typeof n.value === 'string' ? n.value : null;
}

function propKey(prop: Syntax): string | null {
  if (prop.type !== 'Property' || prop.computed) return null;
  return identName(prop.key) ?? stringValue(prop.key);
}

function memberProp(node: Syntax | null | undefined): { readonly object: Syntax; readonly prop: string } | null {
  const n = unwrap(node);
  if (!n || n.type !== 'MemberExpression' || n.computed || !n.object) return null;
  const prop = identName(n.property);
  return prop ? { object: n.object, prop } : null;
}

function walkAst(node: unknown, visit: (one: Syntax, ancestors: readonly Syntax[]) => void, ancestors: Syntax[] = []): void {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit, ancestors);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const one = node as Syntax;
  if (typeof one.type === 'string') {
    visit(one, ancestors);
    ancestors.push(one);
    for (const val of Object.values(one)) walkAst(val, visit, ancestors);
    ancestors.pop();
    return;
  }
  for (const val of Object.values(one)) walkAst(val, visit, ancestors);
}

function containsAst(root: unknown, pred: (one: Syntax) => boolean): boolean {
  let hit = false;
  const scan = (node: unknown): void => {
    if (hit || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    const one = node as Syntax;
    if (typeof one.type === 'string' && pred(one)) {
      hit = true;
      return;
    }
    for (const val of Object.values(one)) scan(val);
  };
  scan(root);
  return hit;
}

const UNMASKED_KNOWN = new Set(['known', 'unknown', 'old']);

/** No inline fresh-object `Live<T>` stand-ins returning non-loading `Known<T>` literals anywhere in `next/`; must use `still(...)`. */
function freshLiveStandIns(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    walkAst(program, (one) => {
      if (one.type !== 'ObjectExpression') return;
      const props = one.properties ?? [];
      const readProp = props.find((p) => propKey(p) === 'read');
      const hasWatch = props.some((p) => propKey(p) === 'watch');
      if (!readProp || !hasWatch) return;
      const fn = unwrap(readProp.value as Syntax | null | undefined);
      if (!fn || (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression')) return;
      let ret: Syntax | null = null;
      if (fn.body && !Array.isArray(fn.body) && fn.body.type === 'BlockStatement') {
        const stmts = Array.isArray(fn.body.body) ? fn.body.body : [];
        if (stmts.length === 1 && stmts[0]?.type === 'ReturnStatement') ret = unwrap(stmts[0].argument);
      } else if (fn.body && !Array.isArray(fn.body)) {
        ret = unwrap(fn.body);
      }
      if (!ret || ret.type !== 'ObjectExpression') return;
      const isProp = (ret.properties ?? []).find((p) => propKey(p) === 'is');
      const tag = stringValue(isProp?.value as Syntax | null | undefined);
      if (tag && UNMASKED_KNOWN.has(tag)) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No `JSON.stringify` in `Known` equality modules (`live/cell.ts`, `ui/desk/chart/stage.ts`); must use `sameKnown`. */
function jsonStringifyInKnownEquality(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (rel !== 'live/cell.ts' && rel !== 'ui/desk/chart/stage.ts') continue;
    walkAst(program, (one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'stringify' && identName(m.object) === 'JSON') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const RAW_ORDER_STATUSES = new Set(['open', 'partially_filled']);

/** No raw `.status === 'open'` / `'partially_filled'` comparisons in `next/`; must use `isVenueOrderWorking` / `isVenueOrderFinal`. */
function rawVenueOrderStatus(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    walkAst(program, (one) => {
      if (one.type !== 'BinaryExpression' || !['===', '!==', '==', '!='].includes(one.operator ?? '')) return;
      const leftStatus = memberProp(one.left)?.prop === 'status' ? stringValue(one.right) : null;
      const rightStatus = memberProp(one.right)?.prop === 'status' ? stringValue(one.left) : null;
      const hit = leftStatus ?? rightStatus;
      if (hit && RAW_ORDER_STATUSES.has(hit)) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No raw `.replace(/,/g, ...)` in `next/base/` or `next/ui/desk/`; must use `plainly()` / `base/command/numbers.ts`. */
function rawCommaStrip(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('base/') && !rel.startsWith('ui/desk/')) continue;
    walkAst(program, (one) => {
      if (one.type !== 'CallExpression') return;
      if (memberProp(one.callee)?.prop !== 'replace') return;
      const arg = unwrap(one.arguments?.[0]);
      const isCommaRegex =
        arg?.type === 'Literal' &&
        ((arg.regex?.pattern === ',' && arg.regex.flags.includes('g')) ||
          (typeof arg.raw === 'string' && /^\/,\/[a-z]*g[a-z]*$/.test(arg.raw)));
      if (isCommaRegex) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const NONE_WORD = /\bnone\b/i;

/** No unguarded `*.liquidation ? ... : ...none...` in `next/ui/` without checking `noLiquidation` or using `liquidationOf`. */
function unguardedLiquidationNone(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('ui/')) continue;
    walkAst(program, (one) => {
      if (one.type !== 'ConditionalExpression') return;
      const checksLiq = containsAst(one.test, (n) => memberProp(n)?.prop === 'liquidation');
      if (!checksLiq) return;
      const saysNone = containsAst(one.alternate, (n) => {
        const text =
          n.type === 'TemplateElement'
            ? (n.value as { cooked?: string | null } | undefined)?.cooked
            : /^(Literal|StringLiteral|JSXText)$/.test(n.type ?? '')
              ? n.value
              : null;
        return typeof text === 'string' && NONE_WORD.test(text);
      });
      if (!saysNone) return;
      const guarded = containsAst(
        one.alternate,
        (n) => memberProp(n)?.prop === 'noLiquidation' || identName(n) === 'noLiquidation' || identName(n) === 'liquidationOf',
      );
      if (!guarded) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const isGuardsReadCompare = (one: Syntax, target: string): boolean => {
  if (one.type !== 'BinaryExpression' || !['===', '!==', '==', '!='].includes(one.operator ?? '')) return false;
  const isGuards = (n: Syntax | null | undefined) => identName(n) === 'guardsRead' || memberProp(n)?.prop === 'guardsRead';
  return (isGuards(one.left) && stringValue(one.right) === target) || (isGuards(one.right) && stringValue(one.left) === target);
};

/** No `guardsRead === 'unknown'` / `!== 'unknown'` omitting `'old'` anywhere in `next/`. */
function guardsReadOmittingOld(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    walkAst(program, (one, ancestors) => {
      if (!isGuardsReadCompare(one, 'unknown')) return;
      if (
        rel === 'ui/desk/protection.ts' &&
        ancestors.some((a) => a.type === 'VariableDeclarator' && (identName(a.id) === 'aged' || identName(a.id) === 'asRead'))
      )
        return;
      let scope: Syntax = one;
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        const parent = ancestors[i]!;
        if (parent.type === 'LogicalExpression' || parent.type === 'ParenthesizedExpression') scope = parent;
        else break;
      }
      if (!containsAst(scope, (n) => isGuardsReadCompare(n, 'old'))) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const isNegatedNumber = (node: Syntax | null | undefined): boolean => {
  const n = unwrap(node);
  if (!n || n.type !== 'UnaryExpression' || n.operator !== '-') return false;
  const arg = unwrap(n.argument);
  return arg?.type === 'CallExpression' && identName(arg.callee) === 'Number';
};

/** TRUTH WINS Family #4: no `String(-Number(...))` or `` `${-Number(...)}` `` float negation coerced to string anywhere in `next/`. */
function floatCarryNegation(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    walkAst(program, (one) => {
      if (one.type === 'CallExpression' && identName(one.callee) === 'String' && isNegatedNumber(one.arguments?.[0]))
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      if (one.type === 'TemplateLiteral' && (one.expressions ?? []).some(isNegatedNumber)) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const EXACT_DECIMAL_MODULES = new Set(['base/made.ts', 'live/trades-of.ts', 'live/orders/so-far.ts']);
const NO_FLOAT_MONEY_UI = new Set(['ui/glass/stage-told.ts', 'ui/columns/coin.tsx', 'ui/glass/markets.tsx']);

/** TRUTH WINS Family #4: no `Number(...).toFixed(...)` on money in audited UI files, and no `Number`/`parseFloat`/`.toFixed` in exact-decimal modules. */
function floatMoneyMath(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (EXACT_DECIMAL_MODULES.has(rel)) {
      walkAst(program, (one) => {
        if (one.type !== 'CallExpression') return;
        const name = identName(one.callee);
        if (name === 'Number' || name === 'parseFloat' || memberProp(one.callee)?.prop === 'toFixed')
          found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      });
    }
    if (NO_FLOAT_MONEY_UI.has(rel)) {
      walkAst(program, (one) => {
        if (one.type !== 'CallExpression') return;
        const m = memberProp(one.callee);
        if (m?.prop !== 'toFixed') return;
        const obj = unwrap(m.object);
        if (obj?.type !== 'CallExpression' || identName(obj.callee) !== 'Number') return;
        if (rel !== 'ui/glass/stage-told.ts' && memberProp(obj.arguments?.[0])?.prop === 'times') return;
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      });
    }
  }
  return found.sort();
}

/** A fee can be less than a cent and can be in a coin. Use its asset or the explicit booked or estimated cost. */
function feeAsCash(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('ui/')) continue;
    walkAst(program, (one) => {
      if (one.type === 'CallExpression' && identName(one.callee) === 'cash' && memberProp(one.arguments?.[0])?.prop === 'fee')
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** TRUTH WINS PR #4: Desk Activity tab in `ui/desk/parts/History.tsx` must render net `effect` (`e.effect ?? e.amount`), never raw `e.amount`. */
function grossEventAmountInDeskActivity(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (rel !== 'ui/desk/parts/History.tsx') continue;
    let readsEffect = false;
    walkAst(program, (one) => {
      if (memberProp(one)?.prop === 'effect') readsEffect = true;
      if (one.type === 'CallExpression' && identName(one.callee) === 'listed' && memberProp(one.arguments?.[1])?.prop === 'amount')
        found.push(`${rel}:${lineAt(one.start ?? 0)} (raw .amount passed to listed)`);
    });
    if (!readsEffect) found.push(`${rel}:1 (missing .effect read)`);
  }
  return found.sort();
}

/** No `Date.now()` in `next/live/deal/` (catches `openedAt ?? Date.now()` bypassing historical fill settlement checks). */
function dateNowInDealHistory(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('live/deal/')) continue;
    walkAst(program, (one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'now' && identName(m.object) === 'Date') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No direct `localStorage` or `sessionStorage` in `next/ui/desk/` outside `ui/desk/core.tsx`, which must keep `'receipt'` in `ACCOUNT_SCOPED`. */
function unscopedDeskStorage(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('ui/desk/')) continue;
    if (rel === 'ui/desk/core.tsx') {
      let receiptScoped = false;
      walkAst(program, (one) => {
        if (one.type === 'VariableDeclarator' && identName(one.id) === 'ACCOUNT_SCOPED') {
          if (containsAst(one.init, (n) => stringValue(n) === 'receipt')) receiptScoped = true;
        }
      });
      if (!receiptScoped) found.push(`${rel}:1 (ACCOUNT_SCOPED missing 'receipt')`);
      continue;
    }
    walkAst(program, (one, ancestors) => {
      if (one.type !== 'Identifier') return;
      if (one.name !== 'localStorage' && one.name !== 'sessionStorage') return;
      const parent = ancestors.at(-1);
      if (parent?.type === 'Property' && parent.key === one && !parent.computed) return;
      found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No `Math.random()` in `next/base/` or `next/live/` (idempotency keys and money paths must be deterministic business keys). */
function randomInBaseOrLive(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('base/') && !rel.startsWith('live/')) continue;
    walkAst(program, (one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'random' && identName(m.object) === 'Math') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No binary alert state collapse (`on ? '' : 'rang'` or `state === 'watching' ? ... : 'rang'`) in `next/ui/`. */
function binaryAlertStateCollapse(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (!rel.startsWith('ui/')) continue;
    walkAst(program, (one) => {
      if (one.type !== 'ConditionalExpression' || stringValue(one.alternate) !== 'rang') return;
      const blankConsequent = stringValue(one.consequent) === '';
      const watchingTest = containsAst(
        one.test,
        (n) =>
          n.type === 'BinaryExpression' &&
          ((memberProp(n.left)?.prop === 'state' && stringValue(n.right) === 'watching') ||
            (memberProp(n.right)?.prop === 'state' && stringValue(n.left) === 'watching')),
      );
      if (blankConsequent || watchingTest) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

/** No `dangerouslySetInnerHTML`, `eval()`, or `new Function()` anywhere in `next/`. */
function unsafeDomExecution(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    walkAst(program, (one) => {
      if (
        one.type === 'JSXAttribute' &&
        one.name !== null &&
        typeof one.name === 'object' &&
        one.name.type === 'JSXIdentifier' &&
        one.name.name === 'dangerouslySetInnerHTML'
      )
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      if (one.type === 'CallExpression' && identName(one.callee) === 'eval') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      if (one.type === 'NewExpression' && identName(one.callee) === 'Function') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  }
  return found.sort();
}

const FEE_ASSET_GUARDED_FILES = new Set(['live/trades-of.ts', 'live/orders/so-far.ts', 'live/orders/record.ts', 'live/deal/tell.ts']);

/** `places.ts` must keep exhaustive `ROOM_AUTH` policy and route `isOwn` through it (no bare `OWN = new Set(...)` bypass). */
function placesRoomAuthBypass(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program, lineAt } of parsedNext(src)) {
    if (rel !== 'places.ts') continue;
    let hasRoomAuth = false;
    let isOwnUsesPolicy = false;
    walkAst(program, (one) => {
      if (one.type !== 'VariableDeclarator') return;
      const name = identName(one.id);
      if (name === 'ROOM_AUTH' && unwrap(one.init)?.type === 'ObjectExpression') hasRoomAuth = true;
      if (name === 'OWN' && containsAst(one.init, (n) => n.type === 'NewExpression' && identName(n.callee) === 'Set'))
        found.push(`${rel}:${lineAt(one.start ?? 0)} (bare OWN Set bypass)`);
      if (name === 'isOwn' && containsAst(one.init, (n) => identName(n) === 'isPrivateRoom' || identName(n) === 'ROOM_AUTH'))
        isOwnUsesPolicy = true;
    });
    if (!hasRoomAuth) found.push(`${rel}:1 (missing ROOM_AUTH policy)`);
    if (!isOwnUsesPolicy) found.push(`${rel}:1 (isOwn does not use ROOM_AUTH / isPrivateRoom)`);
  }
  return found.sort();
}

/** TRUTH WINS Family #3 + #17822: fee-summing live modules keep `feeAsset`/`dollarFee` guards and `live/market.ts` keeps public `state.priceSignificantFigures`. */
function missingCoreLiveGuards(src: string): string[] {
  const found: string[] = [];
  for (const { rel, program } of parsedNext(src)) {
    if (FEE_ASSET_GUARDED_FILES.has(rel)) {
      const guarded = containsAst(
        program,
        (n) => identName(n) === 'dollarFee' || identName(n) === 'feeAsset' || memberProp(n)?.prop === 'feeAsset',
      );
      if (!guarded) found.push(`${rel}:1 (missing feeAsset/dollarFee guard)`);
    }
    if (rel === 'live/market.ts') {
      const keepsPublicSigFigs = containsAst(program, (n) => {
        const m = memberProp(n);
        return m?.prop === 'priceSignificantFigures' && identName(m.object) === 'state';
      });
      if (!keepsPublicSigFigs) found.push(`${rel}:1 (missing state.priceSignificantFigures fallback)`);
    }
  }
  return found.sort();
}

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

describe('the law enforcement fortress AST walls (project-state#5644)', () => {
  // Catches: inline fresh-object Live<T> stand-ins (`read: () => ({ is: 'known' | 'unknown' | 'old' })`) triggering React #185 infinite re-render loops (#18238).
  it('forbids inline fresh-object non-loading Live<T> stand-ins outside still()', () => {
    expect(freshLiveStandIns(SRC)).toEqual([]);
    const fault = plant({
      'ui/glass/bad.tsx': `export const X = { read: () => ({ is: 'known', value: 1, at: 0 }), watch: () => () => {} };\n`,
    });
    expect(freshLiveStandIns(fault)).toEqual(['ui/glass/bad.tsx:1']);
  });

  // Catches: JSON.stringify equality in cell.ts or stage.ts dropping `at`/`why` freshness updates and crashing on `bigint` (#18238).
  it('forbids JSON.stringify in Known equality modules', () => {
    expect(jsonStringifyInKnownEquality(SRC)).toEqual([]);
    const fault = plant({
      'live/cell.ts': `export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);\n`,
    });
    expect(jsonStringifyInKnownEquality(fault)).toEqual(['live/cell.ts:1', 'live/cell.ts:1']);
  });

  // Catches: raw `.status === 'open'` or `'partially_filled'` checks hiding partially-filled orders from open-order tracking (#18227).
  it('forbids raw venue order status comparisons against open or partially_filled', () => {
    expect(rawVenueOrderStatus(SRC)).toEqual([]);
    const fault = plant({
      'live/orders/bad.ts': `export const working = (o: { status: string }) => o.status === 'open' || o.status !== 'partially_filled';\n`,
    });
    expect(rawVenueOrderStatus(fault)).toEqual(['live/orders/bad.ts:1', 'live/orders/bad.ts:1']);
  });

  // Catches: raw `.replace(/,/g, '')` turning European decimal comma `"0,5"` into `"05"` (10x/100x sizing bug) in commands and Desk inputs (#18160, #18223).
  it('forbids raw comma-stripping regexes in base/ and ui/desk/', () => {
    expect(rawCommaStrip(SRC)).toEqual([]);
    const fault = plant({
      'base/command/bad.ts': `export const n = (s: string) => s.replace(/,/g, '');\n`,
      'ui/desk/bad.tsx': `export const k = (s: string) => s.replace(/,/g, '');\n`,
    });
    expect(rawCommaStrip(fault)).toEqual(['base/command/bad.ts:1', 'ui/desk/bad.tsx:1']);
  });

  // Catches: `p.liquidation ? ... : 'none'` rendering an unread/unknown liquidation price as "none" without checking `noLiquidation` (#18227).
  it('forbids unguarded liquidation ternaries that fall back to "none" without checking noLiquidation', () => {
    expect(unguardedLiquidationNone(SRC)).toEqual([]);
    const fault = plant({
      'ui/columns/bad.tsx': `export const View = (p: { liquidation: string | null }) => (p.liquidation ? p.liquidation : <span>none</span>);\n`,
    });
    expect(unguardedLiquidationNone(fault)).toEqual(['ui/columns/bad.tsx:1']);
  });

  // Catches: `guardsRead === 'unknown'` checks omitting `'old'` and treating stale stop-guard snapshots as known (#18247).
  it('requires guardsRead === unknown checks in base, live, and audited UI layers to handle old guards too', () => {
    expect(guardsReadOmittingOld(SRC)).toEqual([]);
    const fault = plant({
      'base/bad.ts': `export const blind = (p: { guardsRead: string }) => p.guardsRead === 'unknown';\n`,
    });
    expect(guardsReadOmittingOld(fault)).toEqual(['base/bad.ts:1']);
  });

  // Catches: TRUTH WINS Family #4 `String(-Number(carry))` / `` `${-Number(carry)}` `` producing scientific notation `"-2.4e-7"` (#18290).
  it('forbids String(-Number(...)) and template negation of Number(...) anywhere in next/', () => {
    expect(floatCarryNegation(SRC)).toEqual([]);
    const fault = plant({
      'ui/glass/bad.tsx': `export const a = (c: string) => String(-Number(c));\nexport const b = (c: string) => \`\${-Number(c)}\`;\n`,
    });
    expect(floatCarryNegation(fault)).toEqual(['ui/glass/bad.tsx:1', 'ui/glass/bad.tsx:2']);
  });

  // Catches: TRUTH WINS Family #4 IEEE-754 `Number(v).toFixed(2)` rounding (`1.005` -> `$1.00`) and float drift in exact-decimal modules (#18290, #18253, #18266).
  it('forbids float rounding in audited money UI and float conversions in exact-decimal modules', () => {
    expect(floatMoneyMath(SRC)).toEqual([]);
    const fault = plant({
      'ui/glass/stage-told.ts': `export const usd = (v: string) => Number(v).toFixed(2);\n`,
      'base/made.ts': `export const s = (v: string) => Number(v);\n`,
    });
    expect(floatMoneyMath(fault)).toEqual(['base/made.ts:1', 'ui/glass/stage-told.ts:1']);
  });

  // Catches: a 0.001 fee printed as $0.00 on the route or receipt, or a coin fee labelled in dollars.
  it('keeps raw fees out of the ordinary cash formatter', () => {
    expect(feeAsCash(SRC)).toEqual([]);
    const fault = plant({ 'ui/phone/route.tsx': 'const fee = (way: Way) => cash(way.fee);' });
    expect(feeAsCash(fault)).toEqual(['ui/phone/route.tsx:1']);
  });

  // Catches: TRUTH WINS PR #4 Desk Activity tab displaying gross pre-fee `e.amount` instead of net `e.effect ?? e.amount` (#18264).
  it('requires Desk History Activity tab to render net effect rather than gross e.amount', () => {
    expect(grossEventAmountInDeskActivity(SRC)).toEqual([]);
    const fault = plant({
      'ui/desk/parts/History.tsx': `declare function listed(w: string, v: string, s: boolean): string;\nexport const r = (e: { what: string; amount: string }) => listed(e.what, e.amount, true);\n`,
    });
    expect(grossEventAmountInDeskActivity(fault)).toEqual([
      'ui/desk/parts/History.tsx:1 (missing .effect read)',
      'ui/desk/parts/History.tsx:2 (raw .amount passed to listed)',
    ]);
  });

  // Catches: `openedAt ?? Date.now()` in `live/deal/` bypassing historical fill settlement checks (#18238).
  it('forbids Date.now() in live/deal/', () => {
    expect(dateNowInDealHistory(SRC)).toEqual([]);
    const fault = plant({
      'live/deal/index.ts': `export const at = (openedAt: number | null) => openedAt ?? Date.now();\n`,
    });
    expect(dateNowInDealHistory(fault)).toEqual(['live/deal/index.ts:1']);
  });

  // Catches: cross-account leaks from unscoped localStorage/sessionStorage in Desk or dropping `'receipt'` from `ACCOUNT_SCOPED` (#18255).
  it('forbids unscoped browser storage in ui/desk/ and keeps receipt in ACCOUNT_SCOPED', () => {
    expect(unscopedDeskStorage(SRC)).toEqual([]);
    const fault = plant({
      'ui/desk/parts/Ledger.tsx': `export const save = (v: string) => localStorage.setItem('ledger', v);\n`,
      'ui/desk/core.tsx': `const ACCOUNT_SCOPED = new Set<string>([]);\nexport { ACCOUNT_SCOPED };\n`,
    });
    expect(unscopedDeskStorage(fault)).toEqual(["ui/desk/core.tsx:1 (ACCOUNT_SCOPED missing 'receipt')", 'ui/desk/parts/Ledger.tsx:1']);
  });

  // Catches: non-deterministic Math.random() sneaking into idempotency keys or money logic in base/ or live/ (AGENTS.md Floor #3).
  it('forbids Math.random() in base/ and live/', () => {
    expect(randomInBaseOrLive(SRC)).toEqual([]);
    const fault = plant({
      'live/orders/bad.ts': `export const key = () => String(Math.random());\n`,
    });
    expect(randomInBaseOrLive(fault)).toEqual(['live/orders/bad.ts:1']);
  });

  // Catches: binary alert state collapse (`on ? '' : 'rang'`) showing blind/paused/stopped/ended alerts as `'rang'` (#18227).
  it('forbids binary alert state collapse to "rang" in ui/', () => {
    expect(binaryAlertStateCollapse(SRC)).toEqual([]);
    const fault = plant({
      'ui/columns/below.tsx': `export const word = (on: boolean) => (on ? '' : 'rang');\n`,
    });
    expect(binaryAlertStateCollapse(fault)).toEqual(['ui/columns/below.tsx:1']);
  });

  // Catches: dangerouslySetInnerHTML, eval(), or new Function() introducing XSS/code-injection vectors in the public customer app.
  it('forbids dangerouslySetInnerHTML, eval(), and new Function() in next/', () => {
    expect(unsafeDomExecution(SRC)).toEqual([]);
    const fault = plant({
      'ui/glass/bad.tsx': `export const View = () => <div dangerouslySetInnerHTML={{ __html: 'x' }} />;\n`,
      'base/bad.ts': `export const run = (s: string) => eval(s);\n`,
    });
    expect(unsafeDomExecution(fault)).toEqual(['base/bad.ts:1', 'ui/glass/bad.tsx:1']);
  });

  // Catches: stripping feeAsset/dollarFee guards in trades/orders/deal (#18266, #18286) or dropping public priceSignificantFigures fallback (#17822).
  it('preserves feeAsset guards in live fee modules and public priceSignificantFigures fallback in live/market.ts', () => {
    expect(missingCoreLiveGuards(SRC)).toEqual([]);
    const fault = plant({
      'live/trades-of.ts': `export const walked = () => [];\n`,
      'live/market.ts': `export const step = (own: { priceSignificantFigures?: number | null }) => own.priceSignificantFigures ?? null;\n`,
    });
    expect(missingCoreLiveGuards(fault)).toEqual([
      'live/market.ts:1 (missing state.priceSignificantFigures fallback)',
      'live/trades-of.ts:1 (missing feeAsset/dollarFee guard)',
    ]);
  });

  // Catches: reverting places.ts from exhaustive ROOM_AUTH policy back to a partial `OWN = new Set(['account', ...])` allowlist (#18316).
  it('keeps exhaustive ROOM_AUTH policy in places.ts without a bare OWN Set bypass', () => {
    expect(placesRoomAuthBypass(SRC)).toEqual([]);
    const fault = plant({
      'places.ts': `const OWN = new Set(['account', 'money', 'activity']);\nexport const isOwn = (to: { room: string }) => OWN.has(to.room);\n`,
    });
    expect(placesRoomAuthBypass(fault)).toEqual([
      'places.ts:1 (bare OWN Set bypass)',
      'places.ts:1 (isOwn does not use ROOM_AUTH / isPrivateRoom)',
      'places.ts:1 (missing ROOM_AUTH policy)',
    ]);
  });
});
