#!/usr/bin/env node
// Finds code of Raycast's that stands here under other names. The knowledge repository's clean.py finds unchanged text.
//   node apps/customer/src/proto/box/copy-check.mjs [--raycast <folder>] [--least <tokens>] [--top <n>] [files or folders]
// Both sides go through the same minifier, and then every name and every literal counts as the same token.
// Entries of one list that have the same shape count once, so a plain table of words isn't called a copy.
// It prints places and lengths only: Raycast's own code stays in the lab.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire, SourceMap } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const { minifySync, transformSync } = createRequire(createRequire(import.meta.url).resolve('vite'))('rolldown/utils');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    raycast: { type: 'string', default: '/home/nino/raycast-lab/window/frontend/' },
    least: { type: 'string', default: '48' },
    top: { type: 'string', default: '0' },
  },
});
const LEAST = Number(values.least);
const TOP = Number(values.top);
const SEED = Math.min(LEAST, 24);

const KEYWORDS = new Set(
  (
    'async await break case catch class const continue default delete do else export extends finally for function if import in ' +
    'instanceof let new return static super switch this throw try typeof var void while yield'
  ).split(' '),
);
const OPERATORS =
  /^(?:>>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|>>>|&&=|\|\|=|\?\?=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|\*\*|[{}()[\];,<>+\-*/%&|^!~?:=.@#])/;
const NAME = /[\p{ID_Start}$_\\][\p{ID_Continue}$\u200c\u200d\\]*/uy;
const NUMBER = /(?:0[xob][\da-f_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:e[+-]?\d+)?)n?/iy;

function readTokens(code, name) {
  const kinds = [];
  const places = [];
  const open = [];
  const afterHead = new Set();
  let i = 0;
  const add = (kind, at) => {
    kinds.push(kind);
    places.push(at);
  };
  const regexMayStart = () => {
    const last = kinds.at(-1);
    if (last === undefined) return true;
    if (last === ')') return afterHead.has(kinds.length - 1);
    return !['I', 'L', ']', '}', 'this', 'super'].includes(last);
  };
  const template = () => {
    while (i < code.length) {
      if (code[i] === '\\') i += 2;
      else if (code[i] === '`') return void (i += 1);
      else if (code[i] === '$' && code[i + 1] === '{') {
        add('${', i);
        open.push('${');
        i += 2;
        return;
      } else i += 1;
    }
  };
  while (i < code.length) {
    const c = code[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      i = code.indexOf('*/', i) + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      add('L', i);
      for (i += 1; code[i] !== c; i += 1) if (code[i] === '\\') i += 1;
      i += 1;
      continue;
    }
    if (c === '`') {
      add('L', i);
      i += 1;
      template();
      continue;
    }
    if (c === '/' && regexMayStart()) {
      add('L', i);
      let set = false;
      for (i += 1; code[i] !== '/' || set; i += 1) {
        if (code[i] === '\\') i += 1;
        else if (code[i] === '[') set = true;
        else if (code[i] === ']') set = false;
      }
      i += 1;
      while (/[a-z]/.test(code[i] ?? '')) i += 1;
      continue;
    }
    NUMBER.lastIndex = i;
    const number = /[\d.]/.test(c) && NUMBER.exec(code);
    if (number && /\d/.test(number[0])) {
      add('L', i);
      i = NUMBER.lastIndex;
      continue;
    }
    NAME.lastIndex = i;
    const word = NAME.exec(code)?.[0];
    if (word) {
      const property = kinds.at(-1) === '.' || kinds.at(-1) === '?.';
      const kind = property || !KEYWORDS.has(word) ? 'I' : word;
      if (property && /^use[A-Z]/.test(word) && kinds.at(-2) === 'I') {
        kinds.splice(-2);
        places.splice(-2);
      }
      add(kind === 'const' || kind === 'let' ? 'var' : kind, i);
      i += word.length;
      continue;
    }
    const sign = OPERATORS.exec(code.slice(i, i + 4))?.[0];
    if (!sign) throw new Error(`${name}: can't read character ${i}`);
    if (sign === '(' || sign === '[' || sign === '{') {
      open.push(sign === '(' && ['if', 'while', 'for'].includes(kinds.at(-1)) ? 'head' : sign);
      add(sign, i);
    } else if (sign === ')' || sign === ']' || sign === '}') {
      const was = open.pop();
      const fits = { ')': ['(', 'head'], ']': ['['], '}': ['{', '${'] }[sign];
      if (!fits.includes(was)) throw new Error(`${name}: brackets don't match at character ${i}`);
      add(sign, i);
      if (was === 'head') afterHead.add(kinds.length - 1);
      if (was === '${') {
        i += 1;
        template();
        continue;
      }
    } else add(sign, i);
    i += sign.length;
  }
  if (open.length) throw new Error(`${name}: ${open.length} brackets stay open`);
  return { kinds, places };
}

function callsAlike({ kinds, places }) {
  const out = { kinds: [], places: [] };
  for (let i = 0; i < kinds.length; i += 1) {
    const library = ['(', 'L', ',', 'I', '.', 'I', ')', '('].every((kind, k) => kinds[i + k] === kind);
    out.kinds.push(library ? 'I' : kinds[i]);
    out.places.push(places[i]);
    if (library) i += 6;
  }
  return out;
}

const LONGEST_ENTRY = 24;
function listsOnce({ kinds, places }) {
  const out = { kinds: [], places: [] };
  for (let i = 0; i < kinds.length; i += 1) {
    out.kinds.push(kinds[i]);
    out.places.push(places[i]);
    if (kinds[i] !== ',') continue;
    const end = out.kinds.length;
    for (let size = 2; size <= LONGEST_ENTRY && size * 2 <= end; size += 1) {
      if (out.kinds[end - 1 - size] !== ',') continue;
      let same = 0;
      while (same < size && out.kinds[end - 1 - same] === out.kinds[end - 1 - same - size]) same += 1;
      if (same < size) continue;
      out.kinds.length = end - size;
      out.places.length = end - size;
      break;
    }
  }
  return out;
}

function tokensOf(file, withLines) {
  const source = readFileSync(file, 'utf8');
  const plain = /\.tsx?$/.test(file)
    ? transformSync(file, source, { jsx: { runtime: 'automatic', development: false }, sourcemap: true })
    : { code: source, errors: [] };
  const small = minifySync(file.replace(/\.tsx?$/, '.js'), plain.code, {
    compress: true,
    mangle: false,
    codegen: { removeWhitespace: true },
    sourcemap: withLines,
  });
  const errors = [...plain.errors, ...(small.errors ?? [])];
  if (errors.length) throw new Error(`${file}: ${errors[0].message ?? errors[0]}`);
  const { kinds, places } = listsOnce(callsAlike(readTokens(small.code, file)));
  const starts = [0];
  if (withLines) for (let i = 0; i < small.code.length; i += 1) if (small.code[i] === '\n') starts.push(i + 1);
  const lineOf = (token) => {
    let at = places[token];
    const line = starts.findLastIndex((start) => start <= at);
    at = new SourceMap(small.map).findEntry(line, at - starts[line]);
    if (plain.map) at = new SourceMap(plain.map).findEntry(at.originalLine, at.originalColumn);
    return at.originalLine + 1;
  };
  return { file, kinds, lineOf };
}

function filesIn(root, wanted) {
  if (statSync(root).isFile()) return [root];
  return readdirSync(root, { recursive: true })
    .map((name) => join(root, String(name)))
    .filter((path) => wanted.test(path) && statSync(path).isFile())
    .sort();
}

const numbers = new Map();
const numberOf = (kind) => {
  if (!numbers.has(kind)) numbers.set(kind, numbers.size + 1);
  return numbers.get(kind);
};
const PRIME = 1_000_003;
let lead = 1;
for (let i = 1; i < SEED; i += 1) lead = Math.imul(lead, PRIME);

function eachSeed(ids, visit) {
  let hash = 0;
  for (let i = 0; i < ids.length; i += 1) {
    if (i >= SEED) hash = (hash - Math.imul(ids[i - SEED], lead)) | 0;
    hash = (Math.imul(hash, PRIME) + ids[i]) | 0;
    if (i >= SEED - 1) visit(hash, i - SEED + 1);
  }
}

const ours = (positionals.length ? positionals : [HERE])
  .flatMap((path) => filesIn(path, /\.(tsx?|mjs|js)$/))
  .filter((path) => !/\.test\.tsx?$/.test(path) && path !== fileURLToPath(import.meta.url))
  .map((path) => {
    const own = tokensOf(path, true);
    return { ...own, ids: Int32Array.from(own.kinds, numberOf), longest: new Int32Array(own.kinds.length) };
  });
const seeds = new Map();
for (const [which, own] of ours.entries())
  eachSeed(own.ids, (hash, at) => {
    if (!seeds.has(hash)) seeds.set(hash, []);
    seeds.get(hash).push([which, at]);
  });

const theirs = filesIn(values.raycast, /\.js$/);
if (!ours.length || !theirs.length) throw new Error('Nothing to compare: check the folders.');
let read = 0;
for (const path of theirs) {
  const ids = Int32Array.from(tokensOf(path, false).kinds, numberOf);
  read += ids.length;
  eachSeed(ids, (hash, at) => {
    for (const [which, own] of seeds.get(hash) ?? []) {
      const { ids: mine, longest } = ours[which];
      if (own > 0 && at > 0 && mine[own - 1] === ids[at - 1]) continue;
      let length = 0;
      while (own + length < mine.length && at + length < ids.length && mine[own + length] === ids[at + length]) length += 1;
      if (length > longest[own]) longest[own] = length;
    }
  });
}

const runs = ours
  .flatMap((own) => [...own.longest].map((length, at) => ({ own, at, length })).filter((run) => run.length >= SEED))
  .sort((a, b) => b.length - a.length);
const found = runs.filter((run) => run.length >= LEAST);
const tell = (run) => {
  const from = run.own.lineOf(run.at);
  const to = run.own.lineOf(run.at + run.length - 1);
  return `${relative(process.cwd(), run.own.file)}:${from}-${to}  ${run.length} tokens`;
};
for (const run of TOP ? runs.slice(0, TOP) : found) console.log(tell(run));
console.log(
  `${ours.length} of our files against ${theirs.length} of Raycast's (${read} tokens). ` +
    `Longest run alike: ${runs[0]?.length ?? `under ${SEED}`}. ${found.length} runs of ${LEAST} tokens or more.`,
);
process.exitCode = found.length ? 1 : 0;
