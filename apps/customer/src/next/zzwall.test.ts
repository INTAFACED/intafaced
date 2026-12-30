// @vitest-environment node
import { Session as PS } from 'node:inspector';
import { afterAll as PA, beforeAll as PB } from 'vitest';
const ps=new PS();const post=(m:string,p?:object)=>{let o:any;ps.post(m as any,p as any,(e:any,r:any)=>{if(e)throw e;o=r});return o};const pnow=performance.now.bind(performance);let pt=0,pc:any;
PB(()=>{pt=pnow();pc=process.cpuUsage();ps.connect();post('Profiler.enable');post('Profiler.setSamplingInterval',{interval:200});post('Profiler.start');});
PA(()=>{const c=process.cpuUsage(pc),w=pnow()-pt;let out='RESULT wall wall '+w.toFixed(0)+' cpu '+((c.user+c.system)/1000).toFixed(0)+'';
if(true){const p=post('Profiler.stop').profile;const by=new Map<any,any>(p.nodes.map((n:any)=>[n.id,n])),par=new Map<any,any>();for(const n of p.nodes)for(const c of n.children??[])par.set(c,n.id);
const nm=(n:any)=>n.callFrame.functionName+' '+n.callFrame.url.replace(/.*\/(node_modules|src)\//,'')+':'+n.callFrame.lineNumber;const S:any={},T:any={};
p.samples.forEach((s:any,i:number)=>{const t=p.timeDeltas[i];const k=nm(by.get(s));S[k]=(S[k]??0)+t;const seen=new Set();for(let x=s;x;x=par.get(x)){const q=nm(by.get(x));if(!seen.has(q)){seen.add(q);T[q]=(T[q]??0)+t}}});
const top=(o:any,n:number)=>Object.entries(o).sort((a:any,b:any)=>b[1]-a[1]).slice(0,n).map(([k,v]:any)=>'RESULT wall   '+(v/1000).toFixed(0)+' '+k).join('\n');out+='\n self\n'+top(S,28)+'\n total\n'+top(T,60)}
console.log(out)});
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
  const code = readFileSync(file, 'utf8');
  return readImports(code, (visit) => walkAst(parsed(file, code).program, visit), includeTypes);
}

type Parsed = ReturnType<typeof parseSync>;
function parsed(file: string, code: string, result: Parsed = parseSync(file, code)): Parsed {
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
  if (/^\s*(?:import\b|export\b[^=\n]*\bfrom\b).*\\/m.test(text)) return null;
  const paths = (code: string) => [...code.matchAll(/\b(?:from|import)\s*\(?\s*(['"])((?:(?!\1).)*)\1/g)].map((one) => one[2]!);
  return { runtime: paths(text.replace(/^(?:import|export) type (?!from\b).* from (['"]).*\1;$/gm, '')), all: paths(text) };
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
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile())
    .map((one) => join(one.parentPath, one.name));
const own = () => (ownFiles ??= new Set(listed(SRC)));
const filesIn = (dir: string) =>
  dir.startsWith(SRC)
    ? [...own()].filter((one) => one.startsWith(dir)).map((one) => one.slice(dir.length))
    : listed(dir).map((one) => relative(dir, one));
const isFile = (path: string) => (path.startsWith(SRC) ? own().has(path) : existsSync(path) && statSync(path).isFile());
const fileOf = (path: string) => ['', '.ts', '.tsx', `${sep}index.ts`, `${sep}index.tsx`].map((end) => path + end).find(isFile);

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
  const name = (file: string) => relative(src, file);
  const all = filesIn(next).map((one) => join(next, one));
  // the door runs in the same page, before the new front is fetched
  const start = [...all, join(src, 'app/next-door.ts')].filter((one) => /\.tsx?$/.test(one) && !TEST.test(one) && isFile(one));
  const found = all.filter((one) => PLAY.test(name(one))).map((one) => `${name(one)} (play money)`);
  const seen = new Set(start);
  const queue = start.map((file) => ({ file, way: name(file) }));
  for (let at = queue.shift(); at; at = queue.shift()) {
    const { found: loads, globs } = reads(at.file);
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
    for (const { from, line } of reads(file, true).found) {
      if (!from.startsWith('.')) continue;
      const raw = join(dirname(file), from.replace(/\?.*$/, ''));
      const target = fileOf(raw) ?? raw;
      if (!target.startsWith(next)) continue;
      const toLayer = layerOf(relative(next, target));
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
    const code = readFileSync(join(next, one), 'utf8');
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
    const code = readFileSync(file, 'utf8');
    const text = printed(file, await minify(file, code, PRINT));
    const loads = linksIn(text);
    links.set(file, loads);
    if (rel !== undefined) all.judge(rel, code, text);
    const behind = (loads?.runtime ?? []).filter((from) => from.startsWith('.')).map((from) => fileOf(join(dirname(file), from)));
    await Promise.all(behind.map((one) => (one && /\.[cm]?[jt]sx?$/.test(one) ? read(one, relOf(one)) : undefined)));
  };
  const next = join(SRC, 'next') + sep;
  const sources = new Set(sourcesOf(SRC));
  const relOf = (file: string) => {
    const rel = file.startsWith(next) ? file.slice(next.length) : '';
    return sources.has(rel) ? rel : undefined;
  };
  await Promise.all([...sources].map((one) => read(join(next, one), one)));
  await read(join(SRC, 'app/next-door.ts'));
  production = { findings: all.findings, links };
});
function productionScan(): Scan {
  if (!production) throw new Error('The production files were not read');
  return production;
}

/** The text a `May` reads: the printed code, and what an escape still hides in a template (`\x50ractice`) once more in plain letters below it. */
function lookedAt(text: string): string {
  if (!/\\(?:[ac-eg-mo-qsuw-z A-Z\r\n]|[bfnrtv0][a-z])/i.test(text)) return text;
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
  const next = join(src, 'next') + sep;
  const files = (readdirSync(next, { recursive: true }) as string[]).filter((one) => /\.tsx?$/.test(one) && !TEST.test(one)).sort();
  for (const one of files) if (!isFile(join(next, one))) throw new Error('Expected a source file at ' + join(next, one));
  return files;
}

function scan(src: string, checks: ReadonlyMap<Rule, May>): Scan['findings'] {
  const all = scanOf(checks);
  for (const one of sourcesOf(src)) {
    const file = join(src, 'next', one);
    const code = readFileSync(file, 'utf8');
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
    for (const part of text.split(/\n(?=[A-Za-z_$])/)) {
      const some = may(
        part,
        due.filter((check) => !broken.has(check)),
      );
      if (some.length === 0) continue;
      const read = parseSync(one, part);
      // Cut inside a text or a tag: it isn't a statement, so nothing is known.
      const known = read.errors.length === 0;
      const file = known ? fileOfTree(one, rel, part, read) : undefined;
      for (const check of some) if (!file || finds(check, file).length > 0) broken.add(check);
    }
    if (broken.size === 0) return;
    const whole = fileOfTree(one, rel, code, parsed(one, code));
    for (const check of broken) finds(check, whole, findings.get(check)!);
  };
  return { findings, judge };
}

const fileOfTree = (fileName: string, rel: string, code: string, { program }: Parsed): ParsedFile => ({
  fileName,
  rel,
  program,
  lineAt: (at) => code.slice(0, at).split('\n').length,
  walk: fileWalk(program),
});

/** Record preorder once per file. Each synchronous visitor sees the same parent stack as walkAst. */
function fileWalk(program: unknown) {
  const nodes: Syntax[] = [];
  const depths: number[] = [];
  walkAst(program, (one, ancestors) => {
    nodes.push(one);
    depths.push(ancestors.length);
  });
  return (visit: Visitor) => {
    const ancestors: Syntax[] = [];
    for (let i = 0; i < nodes.length; i += 1) {
      ancestors.length = depths[i]!;
      const one = nodes[i]!;
      visit(one, ancestors);
      ancestors.push(one);
    }
  };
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
/** Each pattern needs one of its words, and looking for a plain word is many times quicker. */
const mayBeTrial: May = (text) => {
  const small = text.toLowerCase();
  if (['play money', 'practice', 'testnet'].some((word) => small.includes(word)) && TRIAL.test(text)) return true;
  return ['Practice', 'TEST', 'Sandbox', 'Preview'].some((word) => text.includes(word)) && BADGE_IN_CODE.test(text);
};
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
  (text) => /<\s*dialog\b/.test(text),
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
      /:(?!\s*(?!function\b|async\b|\w+\s*=>)[\w'"`![{])(?!\s*\([^()]*\)\s*=>[\s(]*(?:[\w'"`![]|\{\s*is:\s*'loading'\s*\}))/.source,
      /\((?:[^;]|;(?=[^{}]*\}))*?\)\s*(?:\{\s*return\b[\s(]*[{<]|:(?!\s*[\w.<>[\]| ]+;))/.source,
    ].join('|')})`,
);
const SAYS_KNOWN = /\bis\b['"]?\s*:[\s(]*(?:<|(['"])(?:known|unknown|old)\1)/;
/** No inline fresh-object `Live<T>` stand-ins returning non-loading `Known<T>` literals anywhere in `next/`; must use `still(...)`. */
const freshLiveStandIns = wall(
  (text) => /\bwatch\b/.test(text) && SAYS_KNOWN.test(text) && READS_FRESH.test(text),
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
  (_, rel) => rel === 'live/cell.ts' || rel === 'ui/desk/chart/stage.ts',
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
  (text) => ORDER_COMPARED.test(text),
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
  (text, rel) => rel.startsWith('ui/') && LIQUIDATION_ASKED.test(text) && NONE_TEXT.test(text),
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
/** No `guardsRead === 'unknown'` / `!== 'unknown'` omitting `'old'` anywhere in `next/`. */
const guardsReadOmittingOld = wall(
  (text) => /\bguardsRead\b/.test(text) && GUARDS_COMPARED.test(text),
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
  (text) => /\bNumber\b/.test(text) && NEGATED_FIRST.test(text),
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
  (_, rel) => EXACT_DECIMAL_MODULES.has(rel) || NO_FLOAT_MONEY_UI.has(rel),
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

/** `cash(` or `usd(` and then a `.fee` that ends an argument, in one statement. */
const FEE_GIVEN = /\b(?:cash|usd)\b(?:[^;]|;(?=[^{}]*\}))*?\.\s*fee\s*(?:[,)!]|as\b|satisfies\b)/;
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
  (text) => /\b(?:dangerouslySetInnerHTML|eval|Function)\b/.test(text),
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
