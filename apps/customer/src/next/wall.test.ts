// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify, minifySync, parseSync } from 'vite';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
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
function importsOf(file: string, includeTypes = false): Imports {
  const code = codeOf(file);
  return readImports(code, (visit) => walkAst(parsed(file, code).program, visit), includeTypes);
}

type Parsed = ReturnType<typeof parseSync>;
function parsed(file: string, code: string): Parsed {
  const result = parseSync(file, code);
  if (result.errors.length > 0) throw new Error(`${file}: ${result.errors[0]!.message}`);
  return result;
}

/**
 * The code as the parser's own printer writes it: the same program without its comments, and with every escape in a string or a name in plain
 * letters. The parser refuses here what it refuses in `parse`, for a fifth of the time, because nobody writes out the syntax tree.
 */
const PRINT = { compress: false, mangle: false, codegen: { removeWhitespace: false } } as const;
function printed(file: string, { code, errors }: ReturnType<typeof minifySync>): string {
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  return code;
}

/** What a file loads, when it runs and with its types, without the lines. It may name too much, never too little: `importsOf` says exactly. */
interface Links {
  readonly runtime: readonly string[];
  readonly all: readonly string[];
}

/** Read from the printed code, where each import stands on one line. Null where a path can't be read from it: globs, escapes, built paths. */
function linksIn(text: string): Links | null {
  if (/\bglob\b|\bimport\s*(?:\.(?!\s*meta\b)|\((?!\s*(['"])[^'"\\\n]*\1\s*[),]))/.test(text)) return null;
  if (text.includes('\\') && /^\s*(?:import\b|export\b[^=\n]*\bfrom\b).*\\/m.test(text)) return null;
  const runtime: string[] = [];
  const all: string[] = [];
  for (const { index, 1: word, 3: from } of text.matchAll(/\b(from|import)\s*\(?\s*(['"])((?:(?!\2).)*)\2/g)) {
    all.push(from!);
    const line = text.slice(text.lastIndexOf('\n', index) + 1, index);
    if (word === 'import' || !/^(?:import|export) type (?!from\b)/.test(`${line}from`)) runtime.push(from!);
  }
  return { runtime, all };
}

interface Imports {
  found: Import[];
  globs: Import[];
}

function readImports(code: string, walk: ParsedFile['walk'], includeTypes: boolean): Imports {
  const found: Import[] = [];
  const globs: Import[] = [];
  const lineAt = (at: number) => code.slice(0, at).split('\n').length;
  const add = (from: string, at: number) => found.push({ from, line: lineAt(at) });
  walk((one) => {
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
  });
  return { found, globs };
}

/** The files of a folder and of those below it. The app's own are listed once, instead of asked for one by one. */
let ownFiles: ReadonlySet<string> | undefined;
const listed = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((one) => {
    const file = join(one.parentPath, one.name);
    if (one.isFile()) return file;
    // A folder or a link by such a name would be passed over in silence.
    if (/\.tsx?$/.test(one.name)) throw new Error('Expected a source file at ' + file);
    return [];
  });
const own = () => (ownFiles ??= new Set(listed(SRC)));
/** `file` as it is seen from `dir`, which it stands in. */
const within = (dir: string, file: string) => file.slice(dir.endsWith(sep) ? dir.length : dir.length + 1);
const filesIn = (dir: string) =>
  (dir.startsWith(SRC) ? [...own()].filter((one) => one.startsWith(dir)) : listed(dir)).map((one) => within(dir, one));
const isFile = (path: string) => (path.startsWith(SRC) ? own().has(path) : existsSync(path) && statSync(path).isFile());
/** One of the app's own files, read once for all who ask. A planted one is read each time. */
const texts = new Map<string, string>();
function codeOf(file: string): string {
  let code = texts.get(file);
  if (code === undefined) {
    code = readFileSync(file, 'utf8');
    if (file.startsWith(SRC)) texts.set(file, code);
  }
  return code;
}

const ENDS = ['', '.ts', '.tsx', `${sep}index.ts`, `${sep}index.tsx`];
const fileOf = (path: string) => {
  const end = ENDS.find((one) => isFile(path + one));
  return end === undefined ? undefined : path + end;
};
/** Where `from` leads from a file in `dir`, and the file that stands there. Neighbours name the same ones, so each is worked out once. */
const targets = new Map<string, { path: string; file: string | undefined }>();
function targetOf(dir: string, from: string): { path: string; file: string | undefined } {
  const key = `${dir}\n${from}`;
  let target = targets.get(key);
  if (!target) {
    const path = join(dir, from.replace(/\?.*$/, ''));
    targets.set(key, (target = { path, file: fileOf(path) }));
  }
  return target;
}

type Reads = (file: string, includeTypes?: boolean) => Imports;
/** The links that were read with the production files. A file whose links can't be read that way is read exactly. */
const linksOf: Reads = (file, includeTypes = false) => {
  const links = productionScan().links.get(file);
  if (!links) return importsOf(file, includeTypes);
  return { found: links[includeTypes ? 'all' : 'runtime'].map((from) => ({ from, line: 0 })), globs: [] };
};
/** The quick reading names every fault there is. Only when it names one are the files read exactly, which also says on which line it stands. */
const exactly = (find: (src: string, reads: Reads) => string[]) => (src: string) =>
  find(src, linksOf).length === 0 ? [] : find(src, importsOf);

/** Every way from `src/next/` to something old, as the chain of files that leads to it. */
const oldBehind = exactly((src, reads) => {
  const next = join(src, 'next') + sep;
  const name = (file: string) => (file.startsWith(src) ? within(src, file) : relative(src, file));
  const all = filesIn(next).map((one) => join(next, one));
  // the door runs in the same page, before the new front is fetched
  const start = [...all, join(src, 'app/next-door.ts')].filter((one) => /\.tsx?$/.test(one) && !TEST.test(one) && isFile(one));
  const found = all.filter((one) => PLAY.test(name(one))).map((one) => `${name(one)} (play money)`);
  const seen = new Set(start);
  const queue = start.map((file) => ({ file, way: name(file) }));
  for (let at = queue.shift(); at; at = queue.shift()) {
    const { found: loads, globs } = reads(at.file);
    const dir = dirname(at.file);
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
      const { file } = targetOf(dir, from);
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
});

/**
 * Every way from the rest of the app into `src/next/`: imports, re-exports, `import()`, globs and `@import` in a sheet.
 * Only the door may lead there, and only to the file that opens the app: it asks who this is first.
 */
function newBehind(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of filesIn(src)) {
    const file = join(src, one);
    if (file.startsWith(next) || TEST.test(one) || !/\.([cm]?[jt]sx?|css)$/.test(one)) continue;
    const code = codeOf(file);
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

const layerInversions = exactly((src, reads) => {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of filesIn(next)) {
    if (!/\.tsx?$/.test(one) || TEST.test(one)) continue;
    const file = join(next, one);
    const fromLayer = layerOf(one);
    const forbidden = fromLayer ? LAYER_WALL[fromLayer] : undefined;
    if (!forbidden) continue;
    const dir = dirname(file);
    for (const { from, line } of reads(file, true).found) {
      if (!from.startsWith('.')) continue;
      const { path, file: there } = targetOf(dir, from);
      const target = there ?? path;
      if (!target.startsWith(next)) continue;
      const toLayer = layerOf(within(next, target));
      if (toLayer && forbidden.has(toLayer)) found.push(`${one}:${line} (${fromLayer} -> ${toLayer}) -> ${from}`);
    }
  }
  return found.sort();
});

const ZOOM_LOCK = /maximum-scale\s*=\s*1(?:\.0+)?(?![.\d])/i;

/** Viewport `maximum-scale=1` blocks pinch-to-zoom accessibility across the app. */
function zoomLocks(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of filesIn(next)) {
    if (!/\.(tsx?|css|html)$/.test(one) || TEST.test(one)) continue;
    const code = codeOf(join(next, one));
    if (!ZOOM_LOCK.test(code)) continue;
    const lines = code.split('\n');
    for (let i = 0; i < lines.length; i++) if (ZOOM_LOCK.test(lines[i] ?? '')) found.push(`${one}:${i + 1}`);
  }
  return found.sort();
}

const planted: string[] = [];
afterEach(() => planted.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

type Visitor = (one: Syntax, ancestors: readonly Syntax[]) => void;
interface ParsedFile {
  readonly fileName: string;
  readonly rel: string;
  readonly program: unknown;
  lineAt(at: number): number;
  walk(visit: Visitor): void;
}

type Rule = (file: ParsedFile, found: string[]) => void;
/**
 * Whether a file's text could break the rule at all. Only then is its syntax tree made and walked, which is nearly all of the time.
 * It may say yes too often, never no wrongly: it names only what the rule can't fire without. `text` is the file as `lookedAt` gives it.
 */
type May = (text: string, rel: string) => boolean;
const rules = new Map<Rule, May>();
let production: Scan | undefined;
/**
 * All production files, read once for every rule: the parser's own threads take them side by side, and each is judged as soon as it is back.
 * What they load outside `next/` is read on the way, only for its links.
 */
beforeAll(async () => {
  const all = scanOf(rules);
  const links = new Map<string, Links | null>();
  const read = async (file: string, rel?: string): Promise<void> => {
    if (links.has(file)) return;
    links.set(file, null);
    const code = codeOf(file);
    const text = printed(file, await minify(file, code, PRINT));
    const loads = linksIn(text);
    links.set(file, loads);
    if (rel !== undefined) all.judge(rel, code, text);
    const behind = (loads?.runtime ?? []).filter((from) => from.startsWith('.')).map((from) => targetOf(dirname(file), from).file);
    await Promise.all(behind.map((one) => (one && /\.[cm]?[jt]sx?$/.test(one) ? read(one) : undefined)));
  };
  const next = join(SRC, 'next') + sep;
  // Every production file is taken here at once, so what is met on the way is another one.
  await Promise.all(sourcesOf(SRC).map((one) => read(join(next, one), one)));
  await read(join(SRC, 'app/next-door.ts'));
  production = { findings: all.findings, links };
});
function productionScan(): Scan {
  if (!production) throw new Error('The production files were not read');
  return production;
}

/** The text a `May` reads: the printed code, and what an escape still hides in a template (`\x50ractice`) once more in plain letters below it. */
function lookedAt(text: string): string {
  if (!text.includes('\\') || !/\\(?:[ac-eg-mo-qsuw-z A-Z\r\n]|[bfnrtv0][a-z])/i.test(text)) return text;
  const plain = text.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|\r?\n|([^]))/gi, (_, long, four, two, one) => {
    const hex = long ?? four ?? two;
    if (hex) return parseInt(hex, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(hex, 16)) : ' ';
    return one === undefined ? '' : /[bfnrtv0]/.test(one) ? '\n' : one;
  });
  return `${text}\n${plain}`;
}

/** `x.name === 'word'`, either way round. What is written in an unusual way, with a type or brackets, counts too. */
const compared = (name: string, words: string) =>
  new RegExp(
    `\\b${name}\\b[\\s)!]*(?:as\\b|satisfies\\b|[=!]==?[\\s(]*(?:<|(['"])(?:${words})\\1))|` +
      `(['"])(?:${words})\\2[\\s)]*(?:[=!]|as\\b|satisfies\\b)`,
  );

/** Register at module load. Only completed findings and links survive the scan, never the production trees or planted roots. */
function wall(may: May, rule: Rule) {
  rules.set(rule, may);
  return (src: string): string[] => {
    const findings = src === SRC ? productionScan().findings : scan(src, new Map([[rule, may]]));
    return findings.get(rule)!.sort();
  };
}

interface Scan {
  readonly findings: ReadonlyMap<Rule, string[]>;
  readonly links: ReadonlyMap<string, Links | null>;
}

function sourcesOf(src: string): string[] {
  return filesIn(join(src, 'next') + sep)
    .filter((one) => /\.tsx?$/.test(one) && !TEST.test(one))
    .sort();
}

function scan(src: string, checks: ReadonlyMap<Rule, May>): Scan['findings'] {
  const all = scanOf(checks);
  for (const one of sourcesOf(src)) {
    const file = join(src, 'next', one);
    const code = codeOf(file);
    all.judge(one, code, printed(file, minifySync(file, code, PRINT)));
  }
  return all.findings;
}

function scanOf(checks: ReadonlyMap<Rule, May>) {
  const findings = new Map<Rule, string[]>([...checks.keys()].map((check) => [check, []]));
  const judge = (one: string, code: string, text: string) => {
    const rel = one.replace(/\\/g, '/');
    const may = (part: string, some: readonly Rule[]) => {
      const looked = lookedAt(part);
      return some.filter((check) => checks.get(check)!(looked, rel));
    };
    const finds = (check: Rule, file: ParsedFile, into: string[] = []) => (check(file, into), into);
    const due = may(text, [...checks.keys()]);
    if (due.length === 0) return;
    // Most of a file with a suspicious word is other statements. So each statement is judged alone first, and the whole file only where one
    // of them breaks a rule. A rule about a file by its name is about the whole of it.
    const broken = new Set(due.filter((check) => checks.get(check)!('', rel)));
    const alone = due.filter((check) => !broken.has(check));
    for (const part of alone.length > 0 ? statementsOf(one, text) : []) {
      const some = may(part, alone);
      if (some.length === 0) continue;
      const file = fileOfTree(one, rel, part, parsed(one, part));
      for (const check of some) if (finds(check, file).length > 0) broken.add(check);
    }
    if (broken.size === 0) return;
    const whole = fileOfTree(one, rel, code, parsed(one, code));
    for (const check of broken) finds(check, whole, findings.get(check)!);
  };
  return { findings, judge };
}

/**
 * The statements of a printed file, which each start at the edge of the page. So can a line of a long text: a cut there leaves a piece that
 * doesn't end what it opened, the parser refuses it, and the file stays whole.
 */
function statementsOf(file: string, text: string): readonly string[] {
  const parts = text.split(/\n(?=[A-Za-z_$])/);
  return parts.every((part) => minifySync(file, part, PRINT).errors.length === 0) ? parts : [text];
}

const fileOfTree = (fileName: string, rel: string, code: string, { program }: Parsed): ParsedFile => ({
  fileName,
  rel,
  program,
  lineAt: (at) => code.slice(0, at).split('\n').length,
  walk: (visit) => walkAst(program, visit),
});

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

function walkAst(node: unknown, visit: Visitor, ancestors: Syntax[] = []): void {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit, ancestors);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const one = node as Syntax;
  if (typeof one.type === 'string') {
    visit(one, ancestors);
    ancestors.push(one);
    for (const val of Object.values(one)) if (typeof val === 'object') walkAst(val, visit, ancestors);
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

/** Words that make a finished screen read like a trial of one. */
const TRIAL = /play money|\bin practice\b|\btestnet\b|\bpractice (account|build|money|network|trade)\b/i;
/** The same where they stand alone and start a line, a badge or a button. */
const BADGE = /^\W*(Practice|TEST|Sandbox|Preview)\b(?! of)/;
/** A badge has to start its text, so a quote, a tag (never the `>` of `=>`) or a value stands before it. */
const BADGE_IN_CODE = /(?:['"`}]|(?<!=)>)\W*(?:Practice|TEST|Sandbox|Preview)\b(?! of)/;
/** The bare words come first: looking for them is several times quicker. */
const mayBeTrial: May = (text) =>
  (/play money|practice|testnet/i.test(text) && TRIAL.test(text)) ||
  (/Practice|TEST|Sandbox|Preview/.test(text) && BADGE_IN_CODE.test(text));
/** Every text a file of the new front can show that has such a word in it. Comments and tests show nothing. */
const trialWords = wall(mayBeTrial, ({ fileName, walk }, found) => {
  walk(({ type, value }) => {
    const text = type === 'TemplateElement' ? (value as { cooked?: string }).cooked : value;
    if (/^(Literal|StringLiteral|JSXText|TemplateElement)$/.test(type ?? '') && typeof text === 'string')
      if (TRIAL.test(text) || BADGE.test(text)) found.push(`${fileName}: ${text.trim()}`);
  });
});

/** Every `<dialog>` in production TSX must wire `onClose` so native Escape dismissal cannot leave React open state stuck. */
const dialogsWithoutClose = wall(
  (text) => text.includes('dialog') && /<\s*dialog\b/.test(text),
  ({ fileName, walk, lineAt }, found) => {
    if (!fileName.endsWith('.tsx')) return;
    walk((el) => {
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
        if (!hasClose) found.push(`${fileName}:${lineAt(el.start ?? 0)}`);
      }
    });
  },
);

/** Full-width ideographic spaces (`\u3000`) in production JSX render as awkward CJK gaps; use ordinary spacing or CSS instead. */
const fullWidthSpaces = wall(
  (text) => text.includes('\u3000'),
  ({ fileName, walk, lineAt }, found) => {
    if (!fileName.endsWith('.tsx')) return;
    walk((item) => {
      const text = item.type === 'TemplateElement' ? (item.value as { cooked?: string | null } | undefined)?.cooked : item.value;
      if (/^(Literal|StringLiteral|JSXText|TemplateElement)$/.test(item.type ?? '') && typeof text === 'string' && text.includes('\u3000'))
        found.push(`${fileName}:${lineAt(item.start ?? 0)}`);
    });
  },
);

const UNMASKED_KNOWN = new Set(['known', 'unknown', 'old']);

/**
 * A `read` that could give a new object. Every other one is told by how its value starts: a name or a call, or an arrow to something that
 * isn't an object, or only `{ is: 'loading' }`. A method counts when it only returns something in braces or brackets, or says its type.
 */
const READS_FRESH = new RegExp(
  /(?<!\.\s*)\bread\b['"]?\s*/.source +
    `(?:${[
      /:(?!\s*(?!function\b|async\b|\w+\s*=>)[\w'"`![{])(?!\s*\([^()]*\)\s*=>[\s(]*(?:[\w'"`![]|\{\s*is:\s*(?:'loading'|"loading")\s*\}))/
        .source,
      /\((?:[^;]|;(?=[^{}]*\}))*?\)\s*(?:\{\s*return\b[\s(]*[{<]|:(?!\s*[\w.<>[\]| ]+;))/.source,
    ].join('|')})`,
);
const SAYS_KNOWN = /\bis\b['"]?\s*:[\s(]*(?:<|(['"])(?:known|unknown|old)\1)/;
/** No inline fresh-object `Live<T>` stand-ins returning non-loading `Known<T>` literals anywhere in `next/`; must use `still(...)`. */
const freshLiveStandIns = wall(
  (text) => text.includes('watch') && SAYS_KNOWN.test(text) && READS_FRESH.test(text),
  ({ rel, walk, lineAt }, found) => {
    walk((one) => {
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
  },
);

/** No `JSON.stringify` in `Known` equality modules (`live/cell.ts`, `ui/desk/chart/stage.ts`); must use `sameKnown`. */
const jsonStringifyInKnownEquality = wall(
  (text, rel) => (rel === 'live/cell.ts' || rel === 'ui/desk/chart/stage.ts') && /\bstringify\b/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (rel !== 'live/cell.ts' && rel !== 'ui/desk/chart/stage.ts') return;
    walk((one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'stringify' && identName(m.object) === 'JSON') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

const RAW_ORDER_STATUSES = new Set(['open', 'partially_filled']);

const ORDER_COMPARED = compared('status', 'open|partially_filled');
/** No raw `.status === 'open'` / `'partially_filled'` comparisons in `next/`; must use `isVenueOrderWorking` / `isVenueOrderFinal`. */
const rawVenueOrderStatus = wall(
  (text) =>
    text.includes('status') && ['partially_filled', '"open"', "'open'"].some((word) => text.includes(word)) && ORDER_COMPARED.test(text),
  ({ rel, walk, lineAt }, found) => {
    walk((one) => {
      if (one.type !== 'BinaryExpression' || !['===', '!==', '==', '!='].includes(one.operator ?? '')) return;
      const leftStatus = memberProp(one.left)?.prop === 'status' ? stringValue(one.right) : null;
      const rightStatus = memberProp(one.right)?.prop === 'status' ? stringValue(one.left) : null;
      const hit = leftStatus ?? rightStatus;
      if (hit && RAW_ORDER_STATUSES.has(hit)) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

/** No raw `.replace(/,/g, ...)` in `next/base/` or `next/ui/desk/`; must use `plainly()` / `base/command/numbers.ts`. */
const rawCommaStrip = wall(
  (text, rel) => (rel.startsWith('base/') || rel.startsWith('ui/desk/')) && /\/,\/[a-z]*g/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('base/') && !rel.startsWith('ui/desk/')) return;
    walk((one) => {
      if (one.type !== 'CallExpression') return;
      if (memberProp(one.callee)?.prop !== 'replace') return;
      const arg = unwrap(one.arguments?.[0]);
      const isCommaRegex =
        arg?.type === 'Literal' &&
        ((arg.regex?.pattern === ',' && arg.regex.flags.includes('g')) ||
          (typeof arg.raw === 'string' && /^\/,\/[a-z]*g[a-z]*$/.test(arg.raw)));
      if (isCommaRegex) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

const NONE_WORD = /\bnone\b/i;
/** The same inside a text: behind a quote, a tag or a value, with no other of them between. */
const NONE_TEXT = /['"`>}][^'"`>}]*\bnone\b/i;

/**
 * `.liquidation` and then the `?` of a choice, with no end of the expression between. A brace, a template or a pattern in it counts too,
 * and so does a function that ends inside brackets before such a `?`.
 */
const LIQUIDATION_ASKED =
  /\.\s*liquidation\b(?:(?:[^{};'"`?]|\?(?:\.(?!\d)|[?:])|'[^'\n]*'|"[^"\n]*")*(?:[{`]|\(\s*\/|\?(?!\.(?!\d)|[?:]))|[^]*?\}[\s)\]]*\)[^;{}]*\?(?!\.(?!\d)|[?:]))/;
/** No unguarded `*.liquidation ? ... : ...none...` in `next/ui/` without checking `noLiquidation` or using `liquidationOf`. */
const unguardedLiquidationNone = wall(
  (text, rel) => rel.startsWith('ui/') && text.includes('liquidation') && LIQUIDATION_ASKED.test(text) && NONE_TEXT.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('ui/')) return;
    walk((one) => {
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
  },
);

const isGuardsReadCompare = (one: Syntax, target: string): boolean => {
  if (one.type !== 'BinaryExpression' || !['===', '!==', '==', '!='].includes(one.operator ?? '')) return false;
  const isGuards = (n: Syntax | null | undefined) => identName(n) === 'guardsRead' || memberProp(n)?.prop === 'guardsRead';
  return (isGuards(one.left) && stringValue(one.right) === target) || (isGuards(one.right) && stringValue(one.left) === target);
};

const GUARDS_COMPARED = compared('guardsRead', 'unknown');
/** `x.guardsRead === 'unknown' || x.guardsRead === 'old'`: both stand in the same `||` or `&&`, so this one is right. */
const GUARDS_BOTH = /guardsRead [=!]== "unknown" (?:\|\||&&) (?:[\w$]+\??\.)*guardsRead [=!]== "old"/g;
/** What stands before it is the start of an operand, so it isn't part of a longer sum. */
const OPERAND = /(?:[({?:]|=>?|\|\||&&|\breturn)\s*(?:[\w$]+\??\.)*$/;
const withoutBoth = (text: string) =>
  text.replace(GUARDS_BOTH, (both, at: number) => (OPERAND.test(text.slice(Math.max(0, at - 80), at)) ? '' : both));
/** No `guardsRead === 'unknown'` / `!== 'unknown'` omitting `'old'` anywhere in `next/`. */
const guardsReadOmittingOld = wall(
  (text) => text.includes('guardsRead') && GUARDS_COMPARED.test(text) && GUARDS_COMPARED.test(withoutBoth(text)),
  ({ rel, walk, lineAt }, found) => {
    walk((one, ancestors) => {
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
  },
);

const isNegatedNumber = (node: Syntax | null | undefined): boolean => {
  const n = unwrap(node);
  if (!n || n.type !== 'UnaryExpression' || n.operator !== '-') return false;
  const arg = unwrap(n.argument);
  return arg?.type === 'CallExpression' && identName(arg.callee) === 'Number';
};

/** `String(` or `${` with a minus or a type first, or `String` called in a way that is written otherwise. */
const NEGATED_FIRST =
  /(?:\bString\s*(?:\?\.\s*)?\(|\$\{)[\s(]*[-<]|\bString\s*(?:[!<]|as\b|satisfies\b|\)[\s)]*(?:[(!<]|\?\.|as\b|satisfies\b))/;
/** TRUTH WINS Family #4: no `String(-Number(...))` or `` `${-Number(...)}` `` float negation coerced to string anywhere in `next/`. */
const floatCarryNegation = wall(
  (text) => text.includes('Number') && NEGATED_FIRST.test(text),
  ({ rel, walk, lineAt }, found) => {
    walk((one) => {
      if (one.type === 'CallExpression' && identName(one.callee) === 'String' && isNegatedNumber(one.arguments?.[0]))
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      if (one.type === 'TemplateLiteral' && (one.expressions ?? []).some(isNegatedNumber)) found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

const EXACT_DECIMAL_MODULES = new Set(['base/made.ts', 'live/trades-of.ts', 'live/orders/so-far.ts']);
const NO_FLOAT_MONEY_UI = new Set(['ui/glass/stage-told.ts', 'ui/columns/coin.tsx', 'ui/glass/markets.tsx']);

/** TRUTH WINS Family #4: no `Number(...).toFixed(...)` on money in audited UI files, and no `Number`/`parseFloat`/`.toFixed` in exact-decimal modules. */
const floatMoneyMath = wall(
  (text, rel) => (EXACT_DECIMAL_MODULES.has(rel) || NO_FLOAT_MONEY_UI.has(rel)) && /\b(?:Number|parseFloat|toFixed)\b/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (EXACT_DECIMAL_MODULES.has(rel)) {
      walk((one) => {
        if (one.type !== 'CallExpression') return;
        const name = identName(one.callee);
        if (name === 'Number' || name === 'parseFloat' || memberProp(one.callee)?.prop === 'toFixed')
          found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      });
    }
    if (NO_FLOAT_MONEY_UI.has(rel)) {
      walk((one) => {
        if (one.type !== 'CallExpression') return;
        const m = memberProp(one.callee);
        if (m?.prop !== 'toFixed') return;
        const obj = unwrap(m.object);
        if (obj?.type !== 'CallExpression' || identName(obj.callee) !== 'Number') return;
        if (rel !== 'ui/glass/stage-told.ts' && memberProp(obj.arguments?.[0])?.prop === 'times') return;
        found.push(`${rel}:${lineAt(one.start ?? 0)}`);
      });
    }
  },
);

/**
 * `cash(` or `usd(` whose first argument ends in `.fee`. What has brackets, quotes or tags in that argument, or calls it in another way than by
 * its plain name, counts with any `.fee` that ends an argument later in the statement.
 */
const FEE_GIVEN =
  /(?<![^.]\.)\b(?:cash|usd)\b(?:\s*\([^,()[\]{}'"`<>/;]*\.\s*fee\b|(?:\s*\([^,()]*[([\]{}'"`<>/;]|\s*(?:\?\.|[!<)]|as\b|satisfies\b))(?:[^;]|;(?=[^{}]*\}))*?\.\s*fee\s*(?:[,)!]|as\b|satisfies\b))/;
/** A fee can be less than a cent and can be in a coin. Use its asset or the explicit booked or estimated cost. */
const feeAsCash = wall(
  (text, rel) => rel.startsWith('ui/') && FEE_GIVEN.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('ui/')) return;
    walk((one) => {
      if (one.type !== 'CallExpression' || memberProp(one.arguments?.[0])?.prop !== 'fee') return;
      const name = identName(one.callee);
      if (name === 'cash' || name === 'usd') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

/** TRUTH WINS PR #4: Desk Activity tab in `ui/desk/parts/History.tsx` must render net `effect` (`e.effect ?? e.amount`), never raw `e.amount`. */
const grossEventAmountInDeskActivity = wall(
  (_, rel) => rel === 'ui/desk/parts/History.tsx',
  ({ rel, walk, lineAt }, found) => {
    if (rel !== 'ui/desk/parts/History.tsx') return;
    let readsEffect = false;
    walk((one) => {
      if (memberProp(one)?.prop === 'effect') readsEffect = true;
      if (one.type === 'CallExpression' && identName(one.callee) === 'listed' && memberProp(one.arguments?.[1])?.prop === 'amount')
        found.push(`${rel}:${lineAt(one.start ?? 0)} (raw .amount passed to listed)`);
    });
    if (!readsEffect) found.push(`${rel}:1 (missing .effect read)`);
  },
);

/** No `Date.now()` in `next/live/deal/` (catches `openedAt ?? Date.now()` bypassing historical fill settlement checks). */
const dateNowInDealHistory = wall(
  (text, rel) => rel.startsWith('live/deal/') && /\bnow\b/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('live/deal/')) return;
    walk((one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'now' && identName(m.object) === 'Date') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

/** No direct `localStorage` or `sessionStorage` in `next/ui/desk/` outside `ui/desk/core.tsx`, which must keep `'receipt'` in `ACCOUNT_SCOPED`. */
const unscopedDeskStorage = wall(
  (text, rel) => rel === 'ui/desk/core.tsx' || (rel.startsWith('ui/desk/') && /\b(?:localStorage|sessionStorage)\b/.test(text)),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('ui/desk/')) return;
    if (rel === 'ui/desk/core.tsx') {
      let receiptScoped = false;
      walk((one) => {
        if (one.type === 'VariableDeclarator' && identName(one.id) === 'ACCOUNT_SCOPED') {
          if (containsAst(one.init, (n) => stringValue(n) === 'receipt')) receiptScoped = true;
        }
      });
      if (!receiptScoped) found.push(`${rel}:1 (ACCOUNT_SCOPED missing 'receipt')`);
      return;
    }
    walk((one, ancestors) => {
      if (one.type !== 'Identifier') return;
      if (one.name !== 'localStorage' && one.name !== 'sessionStorage') return;
      const parent = ancestors.at(-1);
      if (parent?.type === 'Property' && parent.key === one && !parent.computed) return;
      found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

/** No `Math.random()` in `next/base/` or `next/live/` (idempotency keys and money paths must be deterministic business keys). */
const randomInBaseOrLive = wall(
  (text, rel) => /^(?:base|live)\//.test(rel) && /\brandom\b/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('base/') && !rel.startsWith('live/')) return;
    walk((one) => {
      if (one.type !== 'CallExpression') return;
      const m = memberProp(one.callee);
      if (m?.prop === 'random' && identName(m.object) === 'Math') found.push(`${rel}:${lineAt(one.start ?? 0)}`);
    });
  },
);

/** Every operand of one chain of `&&` or `||`, through brackets and `!`. What stands in the other kind of chain is a question of its own. */
function operands(one: Syntax, operator = one.operator): Syntax[] {
  const n = unwrap(one);
  if (!n) return [];
  if (n.type === 'LogicalExpression' && n.operator === operator) return [n.left, n.right].flatMap((x) => (x ? operands(x, operator) : []));
  return n.type === 'UnaryExpression' && n.operator === '!' && n.argument ? [unwrap(n.argument) ?? n] : [n];
}
const STOP_NAME = /stop|trigger/i;
const named = (node: Syntax | null | undefined): string => memberProp(node)?.prop ?? identName(node) ?? '';
const anyNamed = (parts: readonly Syntax[], prop: string): boolean =>
  parts.some((x) => named(x) === prop || (x.type === 'BinaryExpression' && [x.left, x.right].some((y) => named(y) === prop)));
/**
 * Whether a trade is protected is worked out once: on the screens by `coverOf` (with `forAll`, `bareOf`, `comesLate` and `behindEnd`) in `base/cover.ts`,
 * over the orders by `coverOfStops` and `standsAsExit` in `@intafaced/venue-contracts/cover`. A second sum beside them disagrees with them one day
 * (project-state#6079). `base/cover.ts` is the only exception.
 */
const ownProtection = wall(
  (text, rel) =>
    rel !== 'base/cover.ts' &&
    (/\bcovers\b[^;]{0,40}['"]1['"]/.test(text) ||
      (/\.fired\b/.test(text) && /\.stop\b/.test(text)) ||
      /\bcmp\([^;]{0,80}liq/i.test(text) ||
      (text.includes('waitsForEntry') && /\bwaiting\b/.test(text))),
  ({ rel, walk, lineAt }, found) => {
    if (rel === 'base/cover.ts') return;
    walk((one, ancestors) => {
      const at = (use: string) => found.push(`${rel}:${lineAt(one.start ?? 0)} ask ${use}`);
      if (one.type === 'CallExpression' && identName(one.callee) === 'cmp') {
        const [a, b] = one.arguments ?? [];
        if (named(a) === 'covers' && stringValue(b) === '1') at('forAll');
        if ([a, b].some((x) => /^liq/i.test(named(x))) && [a, b].some((x) => STOP_NAME.test(named(x)))) at('comesLate or behindEnd');
        return;
      }
      if (one.type !== 'LogicalExpression') return;
      // Only the whole chain, not each link of it once more.
      const above = ancestors.findLast((x) => x.type !== 'ParenthesizedExpression');
      if (above?.type === 'LogicalExpression' && above.operator === one.operator) return;
      const parts = operands(one);
      const ofWhom = (prop: string) =>
        parts.flatMap((x) => {
          const of = memberProp(x);
          return of?.prop === prop ? [identName(of.object) ?? ''] : [];
        });
      const fired = ofWhom('fired');
      if (ofWhom('stop').some((x) => x && fired.includes(x))) at('coverOf');
      const waitsNot = anyNamed(parts, 'waitsForEntry');
      if (
        waitsNot &&
        parts.some(
          (x) =>
            x.type === 'BinaryExpression' &&
            [x.left, x.right].some((y) => named(y) === 'state') &&
            /^waiting$/.test(stringValue(x.left) ?? stringValue(x.right) ?? ''),
        )
      )
        at('standsAsExit');
    });
  },
);
/** No binary alert state collapse (`on ? '' : 'rang'` or `state === 'watching' ? ... : 'rang'`) in `next/ui/`. */
const binaryAlertStateCollapse = wall(
  (text, rel) => rel.startsWith('ui/') && /(['"])rang\1/.test(text),
  ({ rel, walk, lineAt }, found) => {
    if (!rel.startsWith('ui/')) return;
    walk((one) => {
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
  },
);

/** No `dangerouslySetInnerHTML`, `eval()`, or `new Function()` anywhere in `next/`. */
const unsafeDomExecution = wall(
  (text) =>
    ['dangerouslySetInnerHTML', 'eval', 'Function'].some((word) => text.includes(word)) &&
    /\b(?:dangerouslySetInnerHTML|eval|Function)\b/.test(text),
  ({ rel, walk, lineAt }, found) => {
    walk((one) => {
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
  },
);

const FEE_ASSET_GUARDED_FILES = new Set(['live/trades-of.ts', 'live/orders/so-far.ts', 'live/orders/record.ts', 'live/deal/tell.ts']);

/** `places.ts` must keep exhaustive `ROOM_AUTH` policy and route `isOwn` through it (no bare `OWN = new Set(...)` bypass). */
const placesRoomAuthBypass = wall(
  (_, rel) => rel === 'places.ts',
  ({ rel, walk, lineAt }, found) => {
    if (rel !== 'places.ts') return;
    let hasRoomAuth = false;
    let isOwnUsesPolicy = false;
    walk((one) => {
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
  },
);

/** TRUTH WINS Family #3 + #17822: fee-summing live modules keep `feeAsset`/`dollarFee` guards and `live/market.ts` keeps public `state.priceSignificantFigures`. */
const missingCoreLiveGuards = wall(
  (_, rel) => FEE_ASSET_GUARDED_FILES.has(rel) || rel === 'live/market.ts',
  ({ rel, program }, found) => {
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
  },
);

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

  // Catches: "Every open trade has a stop for the full size" beside a risk list that says the opposite, because each worked it out itself (project-state#6079).
  it('leaves the question whether a trade is protected to the one place that answers it', () => {
    expect(ownProtection(SRC)).toEqual([]);
    const fault = plant({
      'base/cover.ts': `export const whole = (x: { covers: string }) => cmp(x.covers, '1') >= 0;\n`,
      'ui/part.ts': `export const part = (p: P) => p.stop?.covers !== undefined && cmp(p.stop.covers, '1') < 0;\n`,
      'ui/bare.ts': `export const bare = (all: P[]) => all.filter((p) => !p.stop && p.guardsRead === 'known' && !p.fired);\n`,
      'ui/held.ts': `export const held = (p: P) => Boolean(p.stop || p.fired);\n`,
      'live/late.ts': `export const late = (p: P) => (p.side === 'long' ? cmp(p.stop.trigger, p.liquidation) <= 0 : cmp(p.liquidation!, stop) <= 0);\n`,
      'live/stands.ts': `export const stands = (o: O) => o.reduceOnly && !o.waitsForEntry && o.trigger?.state === 'waiting';\n`,
      'live/stands-too.ts': `export const stands = (o: O) => o.waitsForEntry !== true && (o.trigger.state === 'waiting' && o.reduceOnly);\n`,
      // Other questions: what else could close it, and where the liquidation lies.
      'live/fine.ts': `export const any = (o: O) => !o.waitsForEntry && (!o.trigger || o.trigger.state === 'waiting') && cmp(o.price, o.liquidation) > 0;\n`,
    });
    expect(ownProtection(fault)).toEqual([
      'live/late.ts:1 ask comesLate or behindEnd',
      'live/late.ts:1 ask comesLate or behindEnd',
      'live/stands-too.ts:1 ask standsAsExit',
      'live/stands.ts:1 ask standsAsExit',
      'ui/bare.ts:1 ask coverOf',
      'ui/held.ts:1 ask coverOf',
      'ui/part.ts:1 ask forAll',
    ]);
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
    const fault = plant({
      'ui/phone/route.tsx': 'const fee = (way: Way) => cash(way.fee);',
      'ui/glass/answer.ts': 'const cost = (way: Way) => usd(way.fee, false);',
    });
    expect(feeAsCash(fault)).toEqual(['ui/glass/answer.ts:1', 'ui/phone/route.tsx:1']);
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
