import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs'; import { execSync } from 'node:child_process';
export const app = `${process.env.REPO ?? '/home/nino/.t3/worktrees/intafaced/t3-dfedece8-0ad163fdf08f8ecc'}/apps/customer`;
const { parseSync } = await import(createRequire(app + '/package.json').resolve('vite'));
export const files = execSync(`git ls-files src/next/ui src/next/live src/next/base`, { cwd: app, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit|\/recorded\//.test(f));
const FMT = /^(cash|money|pct|percent|price|priced|many|size|makes|gets|costs|usd|exact|booked|dollars|short|exactly|listed|signed|num|fmt\w*)$/;
export const vocab = new Set(); for (const f of execSync(`git ls-files src/next`, { cwd: app, encoding: 'utf8' }).split('\n').filter((f) => /\.ts$|\.tsx$/.test(f) && !/\.test\./.test(f))) for (const m of readFileSync(`${app}/${f}`, 'utf8').matchAll(/\b(\w+)\??: (?:null \| )?Dec\b/g)) if (m[1].length > 1) vocab.add(m[1]);
const kids = (n) => { const out = []; for (const k in n) { if (k === 'type' || k === 'parent' || k === 'typeAnnotation' || k === 'typeArguments' || k === 'typeParameters') continue; const v = n[k]; if (Array.isArray(v)) { for (const x of v) if (x?.type) out.push(x); } else if (v?.type) out.push(v); } return out; };
const strip = (m) => { while (/^(Parenthesized|TSNonNull|TSAs|Chain|TSSatisfies)Expression$/.test(m?.type)) m = m.expression; return m; };
export function sig(n) { const m = strip(n); if (!m) return '';
  if (m.type === 'MemberExpression' && !m.computed) { const own = m.property.name; if (!vocab.has(own)) return ''; const o = strip(m.object); const up = o?.type === 'MemberExpression' && !o.computed ? o.property.name : ''; return up ? `${up}.${own}` : own; }
  if (m.type === 'Identifier') return vocab.has(m.name) ? m.name : '';
  if (m.type === 'LogicalExpression') return [sig(m.left), sig(m.right)].filter(Boolean).join('/');
  if (m.type === 'ConditionalExpression') return [sig(m.consequent), sig(m.alternate)].filter(Boolean).join('/');
  if (m.type === 'CallExpression' && m.callee.type === 'Identifier') { const f = m.callee.name; const a = m.arguments.map((x) => (x.type === 'SpreadElement' ? '' : sig(x))); if (f === 'neg') return a[0] ? `−(${a[0]})` : ''; if (f === 'sub') return a[0] || a[1] ? `${a[0] || '?'} − ${a[1] || '?'}` : ''; if (f === 'add') return a.some(Boolean) ? a.map((x) => x || '?').join(' + ') : ''; return a.filter(Boolean).join(','); }
  return ''; }
const parsed = (file, code) => { const r = parseSync(file, code); return r.errors.length ? null : r.program; };
export function pairs(file, code, how = {}) { const program = parsed(file, code); if (!program) return null; const out = [];
  const text = (n) => { let t = ''; const w = (m) => { if (!m) return; if (m.type === 'Literal' && typeof m.value === 'string') t += ' ' + m.value; else if (m.type === 'JSXText') t += ' ' + m.value; else if (m.type === 'TemplateElement') t += m.value.cooked + '#'; else if (m.type === 'CallExpression' || m.type === 'JSXAttribute') return; else kids(m).forEach(w); }; w(n); return t.replace(/\s+/g, ' ').trim(); };
  const words = /[A-Za-z]{2}/;
  const label = (n, up) => { let c = n, attr = ''; for (let i = up.length - 1; i >= 0; i--) { const p = up[i];
      if (p.type === 'TemplateLiteral') { const k = p.expressions.indexOf(c); if (k >= 0) { const t = `${p.quasis[k].value.cooked.slice(-40)}#${p.quasis[k + 1].value.cooked.slice(0, 25)}`.replace(/\s+/g, ' ').trim(); if (words.test(t)) return attr + t; } }
      if (p.type === 'JSXAttribute') attr = `${p.name.name}=`;
      if (p.type === 'ArrayExpression') { const k = p.elements.indexOf(c); for (let j = k - 1; j >= 0; j--) { const t = p.elements[j] ? text(p.elements[j]) : ''; if (words.test(t)) return attr + t.slice(0, 60); } }
      if (p.type === 'ObjectExpression') { const own = c.key?.name ?? ''; for (const q of p.properties) if (q !== c && /^(name|words|label|title|k|text|what|head)$/.test(q.key?.name ?? '')) { const t = text(q.value); if (words.test(t)) return `${attr}${t.slice(0, 60)} .${own}`; } if (own) return `${attr}.${own}`; }
      if (p.type === 'JSXElement') { const kk = p.children.indexOf(c); for (let j = kk - 1; j >= 0; j--) { const t = text(p.children[j]); if (words.test(t)) return attr + t.slice(-60); } for (const a of p.openingElement.attributes) if (/^(name|label|words|title|k|aria-label|head|what)$/.test(a.name?.name ?? '')) { const t = a.value ? text(a.value) : ''; if (words.test(t)) return attr + t.slice(0, 60); } for (let j = kk + 1; j > 0 && j < p.children.length; j++) { const t = text(p.children[j]); if (words.test(t)) return `${attr}…${t.slice(0, 60)}`; } if (attr) return `${attr}<${p.openingElement.name.name ?? ''}`; }
      if (p.type === 'VariableDeclarator' && p.id.name) return `=${p.id.name}`;
      if (p.type === 'FunctionDeclaration') return `${p.id?.name}()`;
      c = p; } return null; };
  const w = (n, up) => {
    const test = up.length && (up.at(-1).type === 'IfStatement' || up.at(-1).type === 'ConditionalExpression') && up.at(-1).test === n; if (test) return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && (FMT.test(n.callee.name) || (how.sums && /^(sub|add|neg)$/.test(n.callee.name)))) { const s = n.arguments.map((a) => (a.type === 'SpreadElement' ? '' : sig(a))).filter(Boolean).join(',') ; if (s) { const l = label(n, up); if (l) out.push([l, (how.fmt ? n.callee.name + ' ' : '') + (/^(sub|add|neg)$/.test(n.callee.name) ? sig(n) : s)]); } }
    else if (how.attrs && n.type === 'MemberExpression' && !n.computed && vocab.has(n.property.name) && /^(JSXExpressionContainer|Property|LogicalExpression|ConditionalExpression|VariableDeclarator|TSNonNullExpression)$/.test(up.at(-1)?.type)) { const l = label(n, up); if (l) out.push([l, sig(n)]); }
    up.push(n); for (const k of kids(n)) w(k, up); up.pop(); };
  w(program, []); return out; }
export const asMap = (list) => { const m = new Map(); for (const [l, s] of list ?? []) (m.get(l) ?? m.set(l, new Set()).get(l)).add(s); return m; };
export const strange = (was, list) => { const m = asMap(was); return (list ?? []).filter(([l, s]) => m.has(l) && !m.get(l).has(s)); };
// second: every figure of the account that is told, reckoned with or handed on, under the words or the name it goes by
export function pairs2(file, code) { const program = parsed(file, code); if (!program) return null; const out = [];
  const text = (n) => { let t = ''; const w = (m) => { if (!m) return; if (m.type === 'Literal' && typeof m.value === 'string') t += ' ' + m.value; else if (m.type === 'JSXText') t += ' ' + m.value; else if (m.type === 'TemplateElement') t += m.value.cooked + '#'; else if (m.type === 'CallExpression' || m.type === 'JSXAttribute') return; else kids(m).forEach(w); }; w(n); return t.replace(/\s+/g, ' ').trim(); };
  const words = /[A-Za-z]{2}/, NAMES = /^(name|words|label|title|k|text|what|head|aria-label)$/;
  const put = (n, own, up) => { let c = n, hand = null, attr = ''; const say = (l) => void out.push([l, (hand ? `${hand}:` : '') + own]);
    for (let i = up.length - 1; i >= 0; i--) { const p = up[i];
      if (p.type === 'CallExpression' && p.callee !== c) { if (hand === null) { const f = p.callee.name ?? p.callee.property?.name ?? '?'; hand = `${f}#${p.arguments.indexOf(c)}`; } }
      else if (p.type === 'CallExpression' && p.callee === c && c === n) return;
      if ((p.type === 'IfStatement' || p.type === 'ConditionalExpression') && p.test === c) return;
      if (p.type === 'TemplateLiteral') { const k = p.expressions.indexOf(c); const t = `${p.quasis[k].value.cooked.slice(-40)}#${p.quasis[k + 1].value.cooked.slice(0, 25)}`.replace(/\s+/g, ' ').trim(); if (words.test(t)) return say(attr + t); }
      if (p.type === 'JSXAttribute') attr = `${p.name.name}=`;
      if (p.type === 'ArrayExpression') { const k = p.elements.indexOf(c); for (let j = k - 1; j >= 0; j--) { const t = p.elements[j] ? text(p.elements[j]) : ''; if (words.test(t)) return say(attr + t.slice(0, 60)); } }
      if (p.type === 'ObjectExpression') { const key = c.key?.name ?? ''; for (const q of p.properties) if (q !== c && NAMES.test(q.key?.name ?? '')) { const t = text(q.value); if (words.test(t)) return say(`${attr}${t.slice(0, 60)} .${key}`); } if (key) return say(`${attr}.${key}`); }
      if (p.type === 'JSXElement') { const kk = p.children.indexOf(c); for (let j = kk - 1; j >= 0; j--) { const t = text(p.children[j]); if (words.test(t)) return say(attr + t.slice(-60)); } for (const a of p.openingElement.attributes) if (NAMES.test(a.name?.name ?? '')) { const t = a.value ? text(a.value) : ''; if (words.test(t)) return say(attr + t.slice(0, 60)); } for (let j = kk + 1; j > 0 && j < p.children.length; j++) { const t = text(p.children[j]); if (words.test(t)) return say(`${attr}…${t.slice(0, 60)}`); } if (attr) return say(`${attr}<${p.openingElement.name.name ?? ''}`); }
      if (p.type === 'VariableDeclarator' && p.id.name) return say(`=${p.id.name}`);
      if (p.type === 'AssignmentExpression' && p.right === c) return say(`=${(p.left.name ?? p.left.property?.name) || ''}`);
      if (p.type === 'FunctionDeclaration') return say(`${p.id?.name}() ${hand ?? ''}`);
      c = p; } say(`() ${hand ?? ''}`); };
  const w = (n, up) => { if (n.type === 'MemberExpression' && !n.computed && vocab.has(n.property.name)) { const o = strip(n.object); const u = o?.type === 'MemberExpression' && !o.computed ? `${o.property.name}.` : ''; put(n, u + n.property.name, up); }
    up.push(n); for (const k of kids(n)) w(k, up); up.pop(); };
  w(program, []); return out; }
