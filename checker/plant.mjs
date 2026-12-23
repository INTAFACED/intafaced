// Every one-token mistake in a file, as a switch in the code itself: __m("id") is true for the one that is planted.
import { createHash } from 'node:crypto';
const FLIP = {
  '<': '<=',
  '<=': '<',
  '>': '>=',
  '>=': '>',
  '===': '!==',
  '!==': '===',
  '==': '!=',
  '!=': '==',
  '+': '-',
  '-': '+',
  '*': '/',
  '/': '*',
  '%': '*',
};
const TYPES_OK = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSParameterProperty']);
const SKIP = new Set([
  'type',
  'start',
  'end',
  'range',
  'loc',
  'typeAnnotation',
  'returnType',
  'typeParameters',
  'typeArguments',
  'superTypeArguments',
  'implements',
]);
export function plan(parseAst, rel, code) {
  const ast = parseAst(code, { lang: 'ts' });
  const found = [];
  const seen = new Map();
  const src = (n) => code.slice(n.start, n.end);
  const add = (n, to, kind, stmt = false) => {
    const from = code.lastIndexOf('\n', n.start - 1) + 1;
    const end = code.indexOf('\n', n.start);
    const text = code.slice(from, end < 0 ? undefined : end);
    const base = [rel, text.trim(), n.start - from - (text.length - text.trimStart().length), kind, to, src(n)].join('|');
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    found.push({
      id: createHash('sha1')
        .update(base + '|' + nth)
        .digest('hex')
        .slice(0, 12),
      file: rel,
      line: code.slice(0, n.start).split('\n').length,
      kind,
      was: src(n).replace(/\s+/g, ' ').slice(0, 120),
      s: n.start,
      e: n.end,
      to,
      stmt,
    });
  };
  const visit = (n, slot) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x, slot);
      return;
    }
    if (typeof n.type !== 'string') return;
    if (
      (n.type.startsWith('TS') && !TYPES_OK.has(n.type)) ||
      /^(Import|ExportAll)/.test(n.type) ||
      (n.type === 'ExportNamedDeclaration' && n.source)
    )
      return;
    if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
      const w = n.type === 'IfStatement' ? 'if' : '?';
      add(n.test, 'false', `${w} never`);
      add(n.test, 'true', `${w} always`);
    }
    if (n.type === 'LogicalExpression') {
      const at = n.left.end + code.slice(n.left.end, n.right.start).indexOf(n.operator);
      add(n, code.slice(n.start, at), `${n.operator} left only`);
      add(n, code.slice(at + n.operator.length, n.end), `${n.operator} right only`);
    }
    if (n.type === 'BinaryExpression' && FLIP[n.operator])
      add(
        n,
        code.slice(n.start, n.left.end) +
          code.slice(n.left.end, n.right.start).replace(n.operator, FLIP[n.operator]) +
          code.slice(n.right.start, n.end),
        `${n.operator} to ${FLIP[n.operator]}`,
      );
    if (n.type === 'Literal') {
      if (typeof n.value === 'string' && n.value && slot !== 'key') add(n, JSON.stringify(`${n.value}_X`), 'text');
      if (typeof n.value === 'number' && slot !== 'key') add(n, `${n.raw}+1`, 'number');
      if (typeof n.bigint === 'string') add(n, `${n.raw}+1n`, 'number');
      if (typeof n.value === 'boolean') add(n, String(!n.value), 'flag');
    }
    if (n.type === 'ThrowStatement') add(n, '', 'no throw', true);
    if (n.type === 'ReturnStatement' && n.argument) add(n.argument, 'undefined', 'returns nothing');
    if (
      n.type === 'ExpressionStatement' &&
      !n.directive &&
      ['CallExpression', 'AwaitExpression', 'AssignmentExpression'].includes(n.expression.type) &&
      !/^super\b/.test(src(n))
    )
      add(n, '', 'line gone', true);
    for (const k of Object.keys(n))
      if (!SKIP.has(k))
        visit(
          n[k],
          n.type === 'Property' && k === 'key' && !n.computed ? 'key' : n.type === 'PropertyDefinition' && k === 'key' ? 'key' : k,
        );
  };
  visit(ast.body);
  return found;
}
const HEAD = `const __mfs = process.getBuiltinModule('node:fs'); const __m = (i) => { const g = globalThis; g.__mid ??= __mfs.readFileSync(process.env.PLANT_FILE, 'utf8').trim(); if (g.__mid === 'REACH') { (g.__reach ??= new Set()).add(i); return false; } return g.__mid === i; };`;
export function instrument(parseAst, rel, code, only) {
  const list = plan(parseAst, rel, code).filter((p) => !only || only.has(p.id));
  const ins = [];
  list.forEach((p, i) => {
    ins.push({ p: p.s, i, open: true, len: p.e - p.s, t: p.stmt ? `if(!__m("${p.id}")){` : `(__m("${p.id}")?(${p.to}):(` });
    ins.push({ p: p.e, i, open: false, len: p.e - p.s, t: p.stmt ? '}' : '))' });
  });
  // At one place: what ends there closes first (short ones, then long), then what starts there opens (long ones, then short).
  ins.sort((a, b) => a.p - b.p || Number(a.open) - Number(b.open) || (a.open ? b.len - a.len || a.i - b.i : a.len - b.len || b.i - a.i));
  let out = HEAD;
  let at = 0;
  for (const x of ins) {
    out += code.slice(at, x.p) + x.t;
    at = x.p;
  }
  return out + code.slice(at);
}
