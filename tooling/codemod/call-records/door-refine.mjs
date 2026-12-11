import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { keyOf, literal, load, walk } from './ast.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);

export const squash = (s) =>
  s
    .replace(/\s+/g, '')
    .replace(/^(async)?\(([A-Za-z_$][\w$]*)\)=>/, '$1$2=>')
    .replace(/;}/g, '}')
    .replace(/\bvoid0\b/g, 'undefined');

export function doorRefines(crateDir, root = REPO) {
  const out = new Map();
  const file = join(root, crateDir, 'scripts/record-door.mjs');
  if (!existsSync(file)) return out;
  walk(load(file).program, (n) => {
    if (n.type !== 'VariableDeclarator' || n.id.type !== 'Identifier' || n.id.name !== 'REFINES') return;
    if (n.init?.type !== 'ObjectExpression') return;
    for (const pr of n.init.properties) {
      if (pr.type !== 'Property') continue;
      const src = keyOf(pr);
      const name = literal(pr.value);
      if (typeof src === 'string' && typeof name === 'string') out.set(squash(src), name);
    }
  });
  return out;
}

export const wordsOf = (name) => name.replace(/_/g, ' ');

function wrapped(s, depth = 0) {
  const out = [];
  for (let i = 0; s && i < 20; i++) {
    out.push(s);
    const d = s._zod.def;
    if (d.type === 'union' && depth < 5) for (const o of d.options) out.push(...wrapped(o, depth + 1));
    s = ['optional', 'nullable', 'default', 'readonly'].includes(d.type) ? d.innerType : d.type === 'lazy' ? d.getter() : undefined;
  }
  return out;
}

export function quietRefineAt(schema, steps) {
  let here = wrapped(schema);
  for (const step of steps) {
    const next = [];
    for (const s of here) {
      const d = s._zod.def;
      if (step === '[]' && d.type === 'array') next.push(...wrapped(d.element));
      else if (step !== '[]' && d.type === 'object' && d.shape[step]) next.push(...wrapped(d.shape[step]));
    }
    here = next;
  }
  return here.some((s) => (s._zod.def.checks ?? []).some((c) => c._zod.def.check === 'custom' && c._zod.def.error === undefined));
}

export const quietIssue = (issue, steps, quiet) =>
  issue.message === quiet && JSON.stringify(issue.path) === JSON.stringify(steps.map((s) => (s === '[]' ? 0 : s)));

export const KEY_MAPS = [2, 3, 5, 9, 17, 33, 65].map((n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i + 1}`, 'x'])));
