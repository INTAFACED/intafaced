
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
const W = process.argv[2], P = process.argv[3];
const require = createRequire(W + '/package.json');
const { parseSync } = require('oxc-parser');
const { prune } = await import(W + '/tooling/ci/test-snap.mjs');
const A = JSON.parse(readFileSync(P + '/attr.json'));
const parse = (f, s) => parseSync(f, s, { sourceType: 'module' });
const FN = (x) => x && (x.type === 'ArrowFunctionExpression' || x.type === 'FunctionExpression');
let removed = 0, files = 0, gone = [], failed = [];
const kids = (n) => Object.entries(n).filter(([k,v]) => k !== 'parent' && v && typeof v === 'object').map(([,v]) => v);
for (const [f, list] of Object.entries(A.main)) {
  if (A.whole[f]) continue;
  const free = new Set(list.filter((c) => !c.why || c.why.endsWith('-touched')).map((c) => c.start + ':' + c.end));
  if (!free.size) continue;
  const src = readFileSync(W + '/' + f, 'utf8');
  if (src.includes('\0')) continue;
  const prog = parse(f, src).program;
  const caseKeys = new Set(list.map((c) => c.start + ':' + c.end));
  const edits = [];
  // returns {had, left}: cases seen and kept under node
  const visit = (n) => {
    if (!n || typeof n !== 'object') return { had: 0, left: 0 };
    if (Array.isArray(n)) return n.reduce((s, c) => { const r = visit(c); return { had: s.had + r.had, left: s.left + r.left }; }, { had: 0, left: 0 });
    if (n.type === 'ExpressionStatement' && n.expression.type === 'CallExpression') {
      const call = n.expression, key = call.start + ':' + call.end;
      if (caseKeys.has(key)) {
        if (!free.has(key)) return { had: 1, left: 1 };
        edits.push({ start: n.start, end: n.end }); removed++; return { had: 1, left: 0 };
      }
      const before = edits.length;
      const r = visit(kids(call));
      const a = call.arguments[0];
      if (r.had && !r.left && call.arguments.some(FN) && a && (a.type === 'Literal' || a.type === 'TemplateLiteral' || a.type === 'Identifier' || a.type === 'MemberExpression')) { edits.length = before; edits.push({ start: n.start, end: n.end }); }
      return r;
    }
    if (n.type === 'CallExpression' && caseKeys.has(n.start + ':' + n.end)) return { had: 1, left: 1 };
    return visit(kids(n));
  };
  visit(prog.body);
  if (!edits.length) continue;
  let out = src;
  for (const e of edits.sort((a,b) => b.start - a.start)) { let s = e.start; while (s > 0 && (out[s-1] === ' ' || out[s-1] === '\t')) s--; let end = e.end; const nl = /^[ \t]*\r?\n/.exec(out.slice(end)); if (nl) end += nl[0].length; out = out.slice(0, s) + out.slice(end); }
  try {
    const p = parse(f, out); if (p.errors.length) throw new Error(p.errors[0].message);
    let still = false;
    const look = (n) => { if (still || !n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(look);
      if (n.type === 'CallExpression') { const a = n.arguments[0]; let c = n.callee; while (c.type === 'MemberExpression' || c.type === 'CallExpression') c = c.object ?? c.callee;
        if (c.type === 'Identifier' && /^(it|test|describe)$|^(it|test|describe)[A-Z]|Suite$|Contract$|Conformance$/.test(c.name) && n.arguments.length) { still = true; return; }
        if (a && (a.type === 'Literal' && typeof a.value === 'string' || a.type === 'TemplateLiteral') && n.arguments.some(FN) && !(c.type === 'Identifier' && c.name === 'vi') && !(n.callee.object?.name === 'vi')) { still = true; return; } }
      kids(n).forEach(look); };
    look(p.program.body);
    if (!still) { rmSync(W + '/' + f); gone.push(f); files++; continue; }
    const names = p.program.body.flatMap((s) => s.type.startsWith('Export') ? [] : s.type === 'VariableDeclaration' ? (s.declarations.every((d) => d.id.type === 'Identifier') ? s.declarations.map((d) => d.id.name) : []) : s.id?.name ? [s.id.name] : []);
    out = prune(f, prune(f, out, names), []);
    writeFileSync(W + '/' + f, out); files++;
  } catch (e) { failed.push([f, e.message]); }
}
writeFileSync(P + '/gone.json', JSON.stringify(gone));
console.log({ removed, files, deleted: gone.length, failed: failed.slice(0,5), nfailed: failed.length });
