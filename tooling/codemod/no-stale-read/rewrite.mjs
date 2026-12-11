#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REAL_APP = join('apps', 'customer', 'tests', 'real-app');
const SCREEN_READS = new Set(['innerText', 'textContent', 'inputValue', 'getAttribute', 'allInnerTexts', 'allTextContents']);
const READS = new Set([...SCREEN_READS, 'count', 'isVisible', 'isHidden', 'isChecked', 'isEnabled', 'isDisabled', 'isEditable']);
const STAYED = /\b(?:leaves?|unchanged|stays?|stayed|still|never|kept|as it was|changed nothing|changes nothing|nothing changed)\b/iu;
const FUNCTIONS = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration']);

const method = (n) =>
  n?.type === 'CallExpression' && n.callee?.type === 'MemberExpression' && !n.callee.computed ? n.callee.property?.name : undefined;

function walk(node, visit, parent = null, intoFunctions = true) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  if (!intoFunctions && FUNCTIONS.has(node.type)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'type' || !value || typeof value !== 'object') continue;
    if (Array.isArray(value)) for (const v of value) walk(v, visit, node, intoFunctions);
    else walk(value, visit, node, intoFunctions);
  }
}
const some = (node, pred, intoFunctions = true) => {
  let hit = false;
  walk(node, (n) => (hit ||= pred(n)), null, intoFunctions);
  return hit;
};

function expectKind(n) {
  const c = n.callee;
  if (c?.type === 'Identifier' && c.name === 'expect') return 'plain';
  if (c?.type === 'MemberExpression' && c.object?.type === 'Identifier' && c.object.name === 'expect' && c.property?.name === 'soft')
    return 'soft';
  return undefined;
}

const screenRead = (value) => {
  let read;
  walk(
    value,
    (n) => {
      if (n.type === 'AwaitExpression' && SCREEN_READS.has(method(n.argument))) read ??= method(n.argument);
    },
    null,
    false,
  );
  return read;
};

function whyLeft(kind, call, parents, src, screenNames) {
  if (kind === 'soft') return 'soft assertion';
  for (let a = parents.get(call); a; a = parents.get(a))
    if (
      FUNCTIONS.has(a.type) &&
      parents.get(a)?.type === 'CallExpression' &&
      expectKind(parents.get(a)) &&
      parents.get(a).arguments[0] === a
    )
      return 'already inside a retried block (`expect(async () => …).toPass()`), which reads the page and its other values again together';
  const [value, message, ...rest] = call.arguments;
  if (rest.length || value.type === 'SpreadElement') return 'unusual expect arguments';
  if (message && message.type !== 'Literal' && message.type !== 'TemplateLiteral') return 'expect has an options argument';
  if (message?.type === 'Literal' && typeof message.value !== 'string') return 'expect has an options argument';
  let n = call;
  const props = [];
  for (;;) {
    const p = parents.get(n);
    if (p?.type === 'MemberExpression' && p.object === n && !p.computed) {
      props.push(p.property.name);
      n = p;
      continue;
    }
    if (p?.type === 'CallExpression' && p.callee === n && props.length) {
      n = p;
      break;
    }
    return 'not a matcher call';
  }
  if (props.includes('not')) return 'negated: the one read must already differ';
  if (props.includes('resolves') || props.includes('rejects')) return 'resolves/rejects';
  const stmt = parents.get(n);
  if (stmt?.type !== 'ExpressionStatement' || stmt.expression !== n) return 'not a statement of its own';
  if (some({ type: 'X', a: n.arguments }, (x) => x.type === 'AwaitExpression')) return 'the matcher awaits its own argument';
  const expected = n.arguments.map((a) => src.slice(a.start, a.end)).join(' ');
  const said = message ? src.slice(message.start, message.end) : '';
  const equal = ['toBe', 'toEqual', 'toStrictEqual'].includes(n.callee.property.name);
  const earlier = n.arguments.length === 1 && n.arguments[0].type === 'Identifier' && screenNames.has(n.arguments[0].name);
  if ((equal && (earlier || /^[\w.$]*before[\w.$]*$/iu.test(expected))) || STAYED.test(said))
    return 'equals what the screen showed earlier, or says it stayed: must hold from the first read';
  if (some(value, (x) => x.type === 'AwaitExpression' && !READS.has(method(x.argument))))
    return 'the value awaits something other than a screen read';
  if (some(value, (x) => x.type === 'AssignmentExpression' || x.type === 'UpdateExpression')) return 'the value assigns';
  if (some(value, (x) => ['exec', 'test'].includes(method(x)) && x.callee.object.type !== 'Literal'))
    return 'the value runs a shared regex';
  return { matcher: n };
}

export function rewrite(src, file = 'x.mjs') {
  const { program, errors } = parseSync(file, src);
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const parents = new Map();
  const found = [];
  const screenNames = new Set();
  walk(program, (n, parent) => {
    parents.set(n, parent);
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init &&
      some(n.init, (x) => x.type === 'AwaitExpression' && SCREEN_READS.has(method(x.argument)))
    )
      screenNames.add(n.id.name);
    if (n.type === 'CallExpression' && expectKind(n) && n.arguments[0] && screenRead(n.arguments[0])) found.push(n);
  });
  const lineOf = (pos) => src.slice(0, pos).split('\n').length;
  const edits = [];
  const done = [];
  const left = [];
  for (const call of found) {
    const why = whyLeft(expectKind(call), call, parents, src, screenNames);
    if (typeof why === 'string') {
      left.push({ line: lineOf(call.start), reason: why });
      continue;
    }
    const [value, message] = call.arguments;
    let body = src.slice(value.start, value.end);
    if (value.type === 'ObjectExpression' || value.type === 'SequenceExpression') body = `(${body})`;
    const msg = message ? `, ${src.slice(message.start, message.end)}` : '';
    edits.push({ start: why.matcher.start, end: why.matcher.start, text: 'await ' });
    edits.push({ start: call.start, end: call.end, text: `expect.poll(async () => ${body}${msg})` });
    done.push({ line: lineOf(call.start) });
  }
  let out = src;
  for (const e of edits.sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { out, done, left };
}

function journeyFiles() {
  const dir = join(REPO, REAL_APP);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.pw.mjs'))
    .sort()
    .map((f) => join(REAL_APP, f));
}

function main(argv) {
  const check = argv.includes('--check');
  const named = argv.filter((a) => !a.startsWith('--'));
  const files = named.length ? named.map((f) => relative(REPO, join(process.cwd(), f))) : journeyFiles();
  const changed = [];
  let nDone = 0;
  const leftLines = [];
  for (const file of files) {
    const src = readFileSync(join(REPO, file), 'utf8');
    const { out, done, left } = rewrite(src, file);
    for (const l of left) leftLines.push(`${file}:${l.line}  left: ${l.reason}`);
    if (!done.length) continue;
    nDone += done.length;
    changed.push(file);
    for (const d of done) console.log(`${file}:${d.line}  ${check ? 'would rewrite' : 'rewritten'}`);
    if (!check) writeFileSync(join(REPO, file), out);
  }
  for (const l of leftLines) console.log(l);
  console.log(`${nDone} rewritten in ${changed.length} files; ${leftLines.length} left`);
  if (check) process.exit(changed.length ? 1 : 0);
  if (changed.length) execFileSync(join(REPO, 'node_modules', '.bin', 'prettier'), ['--write', ...changed], { cwd: REPO, stdio: 'ignore' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
