import { readFileSync } from 'node:fs'; import { createRequire } from 'node:module';
import { app, pairs, pairs2, asMap } from './told.mjs'; import { judge as units } from './units.mjs';
const { parseSync } = await import(createRequire(app + '/package.json').resolve('vite'));
const how = { sums: 1, attrs: 1 };
export const NONE = /^(No(ne|thing|body)?\b(?! longer)|Set (one|an?)\b|Never\b|0$|[+−]?\$0(\.00)?$|Add (one|an?)\b|You have no|All (of it|is)|Every(thing)?\b|Safe\b|Protected\b|Covered\b)|\bhas no\b|\byou have no\b|\bnothing\b|\bno (open|auto|stop|target|orders?|trades?|coins?)\b/i;
export const UNREAD = /\b(un)?read\b|\breading\b|\bunknown\b|not known|isn’t known|couldn|can’t (be|say|tell)|not checked|\bchecking\b|unconfirmed|^[–…]$|loading|\bwaiting for\b|try again|isn’t here yet|a moment/i;
const TEST = /(Read|\.is|\bis) (===|!==) '\w+'|\bunread\b|\bhas\(|\bknown\(|(===|!==|==|!=) (null|undefined)/;
const ASK = /(Read|\.is|\bis) (===|!==) '\w+'|\bunread\b|\bhas\(/g;
const kids = (n) => { const out = []; for (const k in n) { if (k === 'type' || k === 'parent' || k.startsWith('type')) continue; const v = n[k]; if (Array.isArray(v)) { for (const x of v) if (x?.type) out.push(x); } else if (v?.type) out.push(v); } return out; };
const lit = (n) => n.type === 'Literal' && typeof n.value === 'string' ? n.value.trim() : n.type === 'JSXText' ? n.value.trim() : n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked).join('#').trim() : '';
/** The branch taken while the thing isn't read: 'consequent', 'alternate' or null. */
const unreadSide = (t) => { const s = t.replace(/\s+/g, ' ').trim(); if (/&&/.test(s) && /\|\|/.test(s)) return null;
  const one = (x) => /(Read|\.is|\bis) === '(loading|unknown|unread|missing)'|(?<![!\w.])[\w.]*\bunread\b(?!\?*\.?includes)|^!has\(/.test(x) && !/^!.*unread/.test(x) ? 'c' : /(Read|\.is|\bis) !== 'known'/.test(x) ? 'c' : /(Read|\.is|\bis) === 'known'|(Read|\.is|\bis) !== '(loading|unknown|unread|missing)'|^!.*\bunread\b|^has\(/.test(x) ? 'a' : null;
  if (/\|\|/.test(s)) { const p = s.split('||').map((x) => one(x.trim())); return p.every((x) => x === 'c') ? 'consequent' : p.some((x) => x === 'a') && p.length === 1 ? 'alternate' : null; }
  const p = s.split('&&').map((x) => one(x.trim())); return p.length === 1 ? (p[0] === 'c' ? 'consequent' : p[0] === 'a' ? 'alternate' : null) : p.every((x) => x === 'c') ? 'consequent' : p.every((x) => x === 'a') ? null : p.some((x) => x === 'c') ? 'consequent' : null; };
export function states(file, code) { const r = parseSync(file, code); if (r.errors.length) return null; const early = [], bare = []; let says = 0;
  const src = (n) => code.slice(n.start, n.end);
  const texts = (n, f) => { const t = lit(n); if (t) f(t, n); if (n.type === 'JSXAttribute' && /^(className|id|key|style)$/.test(n.name.name)) return; kids(n).forEach((k) => texts(k, f)); };
  const asks = (n) => TEST.test(src(n));
  const w = (n, asked) => { if (/^(Import|Export(All|Named)Declaration$)/.test(n.type) && !n.declaration) return;
    if (n.type === 'JSXAttribute' && /^(className|id|key|style|k)$/.test(n.name.name)) return;
    const t = lit(n); if (t) { if (UNREAD.test(t)) says++; else if (NONE.test(t) && !asked && !/[?]$/.test(t)) bare.push(t.slice(0, 80)); }
    if (n.type === 'ConditionalExpression' || n.type === 'IfStatement') { const side = unreadSide(src(n.test)), b = side && n[side]; if (b) { const direct = b.type === 'ConditionalExpression' ? null : b; if (direct) texts(direct, (x) => { if (NONE.test(x) && !UNREAD.test(x)) early.push(x.slice(0, 80)); }); }
      const y = asked || asks(n.test); w(n.test, asked); w(n.consequent, y); if (n.alternate) w(n.alternate, y); return; }
    if (n.type === 'LogicalExpression') { w(n.left, asked); w(n.right, asked || asks(n.left)); return; }
    if (n.type === 'Property' && /^(loading|unknown|unread|missing|failed)$/.test(n.key?.name ?? '')) texts(n.value, (x) => { if (NONE.test(x) && !UNREAD.test(x)) early.push(x.slice(0, 80)); });
    if (n.type === 'BlockStatement' || n.type === 'Program') { let y = asked; for (const s of n.body) { w(s, y); if (s.type === 'IfStatement' && !s.alternate && /ReturnStatement|ContinueStatement/.test(s.consequent.type + (s.consequent.body?.at?.(-1)?.type ?? '')) && asks(s.test)) y = true; if (s.type === 'VariableDeclaration' && s.declarations.some((d) => d.init && !/Function/.test(d.init.type) && ASK.test(src(d.init)))) y = asked || y; ASK.lastIndex = 0; } return; }
    kids(n).forEach((k) => w(k, asked)); };
  w(r.program, false); return { early, bare, says, asks: (code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(ASK) ?? []).length, cut: [...code.matchAll(/\b(?:cash|makes|gets|costs|usd|booked|priced|price|pct|percent|many|size|exact|money|dollars|listed|short|num)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.(?:slice|substring)\(|\b(?:cash|makes|gets|costs|usd|booked|priced|price|pct|percent|many|size|exact|money|dollars|listed|short|num)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.replace\(\/\\d|\b(?:cash|makes|gets|costs|usd|booked|priced|many|size|exact|money|pct|price|percent)\((?:\w+, )?round\([^;\n]{1,80}?, 0, '/g)].map((m) => m[0].slice(0, 60)), zero: [...code.matchAll(/(['"`>])[+−-]?\$0(?:\.00)?['"`<]/g)].map((m) => m[0]), fall: [...code.matchAll(/\?\? '0'/g)].length }; }
const clean = new Map();
export const parts = {};
export function judge(file, code) {
  if (!clean.has(file)) { const c = readFileSync(`${app}/${file}`, 'utf8'); clean.set(file, { units: new Set(units(file, c).map((x) => x.replace(/:\d+/, ''))), map: asMap(pairs(file, c, how)), words: asMap(pairs(file, c, {})), two: asMap(pairs2(file, c)), st: states(file, c) }); }
  const was = clean.get(file), out = []; const now = states(file, code); if (!now) return [];
  for (const [l, s] of pairs2(file, code) ?? []) if (was.two.has(l) && !was.two.get(l).has(s)) out.push(`two “${l}” ← ${s}`);
  const count = (a, b) => { const m = new Map(); for (const x of b) m.set(x, (m.get(x) ?? 0) + 1); return a.filter((x) => { const k = m.get(x) ?? 0; m.set(x, k - 1); return k <= 0; }); };
  for (const x of units(file, code)) if (!was.units.has(x.replace(/:\d+/, ''))) out.push('unit ' + x);
  for (const [l, s] of pairs(file, code, {}) ?? []) if (was.words.has(l) && !was.words.get(l).has(s)) out.push(`words “${l}” ← ${s}`);
  for (const [l, s] of pairs(file, code, how) ?? []) if (was.map.has(l) && !was.map.get(l).has(s)) out.push(`source “${l}” ← ${s}`);
  for (const x of count(now.early, was.st.early)) out.push('early ' + x); for (const x of count(now.bare, was.st.bare)) out.push('bare ' + x);
  if (now.cut.length > was.st.cut.length) out.push('cut'); if (now.zero.length > was.st.zero.length) out.push('zero'); if (now.fall > was.st.fall) out.push('fall');
  if (now.says < was.st.says) out.push('says'); if (now.asks < was.st.asks) out.push('asks'); return out; }
