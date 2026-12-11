
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const W = process.argv[2], P = process.argv[3];
const require = createRequire(W + '/package.json');
const { parseSync } = require('oxc-parser');
const { renamesOf } = await import(W + '/tooling/ci/test-catches.mjs');
const { titleMatches, isMoneyTest } = await import(W + '/tooling/ci/test-diff-guard.mjs');
const git = (a) => execFileSync('git', ['-C', W, '-c', 'core.quotePath=false', ...a], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['pipe','pipe','ignore'] });
const data = JSON.parse(readFileSync(P + '/catches.json'));
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$|\/__tests__\//;
const SCOPE = (f) => /^(apps|services|packages|sdks|sites|plugins)\//.test(f) && TEST.test(f) && !/\.pw\.mjs$|(^|\/)tests\/real-app\//.test(f);
const JOURNEY = /\bJ-[a-z0-9-]+ #\d+/;
const ROOTS = new Set(['it','test','describe','suite']);
export function cases(file, src) {
  const r = parseSync(file, src, { sourceType: 'module' });
  if (r.errors.length) return [];
  const lineAt = (() => { const s=[0]; for (let i=0;i<src.length;i++) if (src[i]==='\n') s.push(i+1); return (o)=>{ let a=0,b=s.length-1; while(a<b){const m=(a+b+1)>>1; if(s[m]<=o)a=m; else b=m-1;} return a+1; }; })();
  const out = [];
  const walk = (n, path) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const c of n) walk(c, path); return; }
    if (n.type === 'CallExpression') {
      let c = n.callee, dyn = false;
      if (c.type === 'CallExpression' || c.type === 'TaggedTemplateExpression') { dyn = true; c = c.callee ?? c.tag; }
      while (c.type === 'MemberExpression') { if (c.property?.name === 'each' || c.property?.name === 'for') dyn = true; c = c.object; }
      const fn = n.arguments.find((x) => x.type === 'ArrowFunctionExpression' || x.type === 'FunctionExpression');
      if (c.type === 'Identifier' && ROOTS.has(c.name) && n.arguments.length >= 1 && (fn || n.arguments.length >= 2)) {
        const a = n.arguments[0];
        const title = a?.type === 'Literal' && typeof a.value === 'string' ? a.value : a?.type === 'TemplateLiteral' ? (a.expressions.length ? null : a.quasis[0].value.cooked) : null;
        const text = title ?? src.slice(a.start, a.end);
        if (c.name === 'describe' || c.name === 'suite') { walk(fn?.body, [...path, text]); return; }
        out.push({ title: text, path: [...path, text], dyn: dyn || title === null, from: lineAt(n.start), to: lineAt(n.end - 1), start: n.start, end: n.end });
        return;
      }
    }
    for (const [k, v] of Object.entries(n)) if (k !== 'parent' && v && typeof v === 'object') walk(v, path);
  };
  walk(r.program, []);
  return out;
}
const tracked = git(['ls-files']).split('\n').filter(SCOPE);
const renames = renamesOf(git(['log','--reverse','-M','--diff-filter=R','--name-status','--format=','--since=' + data.since, 'HEAD']));
const memo = new Map(); const now = (f) => { let v = memo.get(f); if (v !== undefined) return v; v = f; for (const [a,b] of renames) if (a === v) v = b; memo.set(f, v); return v; };
const main = new Map(tracked.map((f) => [f, cases(f, readFileSync(W+'/'+f,'utf8')).map((c) => ({ ...c, why: JOURNEY.test(c.path.join(' > ')) ? 'journey' : null }))]));
const whole = new Map(); // file -> reason: a catch that names no case
const unmatched = [];
const mark = (f, name, why) => {
  const list = main.get(f); if (!list) return;
  const leaf = name.split(' > ').pop();
  let hit = list.filter((c) => c.path.join(' > ') === name);
  if (!hit.length) hit = list.filter((c) => c.title === name || c.title === leaf);
  if (!hit.length) hit = list.filter((c) => c.dyn && (titleMatches(c.path.join(' > '), name) || titleMatches(c.title, leaf)));
  if (!hit.length) { unmatched.push([f, name, why]); return; }
  for (const c of hit) c.why ??= why;
};
// 1. caught by CI
data.raw.forEach((c, i) => {
  if (c.kind !== 'caught') return;
  const f = now(c.file), cs = data.rawCases[i].cases;
  if (!main.has(f)) return;
  if (cs === null) { if (!whole.has(f)) whole.set(f, []); whole.get(f).push(c); }
  else for (const n of cs) mark(f, n, 'caught');
});
const rec = JSON.parse(readFileSync(P + '/recovered.json'));
const reasons = { recovered: 0, load: 0, nolog: 0 };
for (const [f, list] of whole) {
  const got = list.map((c) => rec[c.run + ' ' + c.file]);
  if (got.every((g) => g && g.names.length && !g.load)) { for (const g of got) for (const n of g.names) mark(f, n, 'caught'); whole.delete(f); reasons.recovered++; }
  else if (got.some((g) => g?.load)) reasons.load++; else reasons.nolog++;
}
console.log(reasons);
// 2. cases a fix added or changed: bug-closing PRs, fix-titled commits, fix/ branches
const PURGE = /delete \d+ tests|test files? that caught no bug|90-day rule|Theo's rule|test purge/i;
const FIX = /^(fix|revert)\b|\bregress|\bbug\b/i, TAG = /^[A-Z][A-Z0-9-]{2,}:/;
const bugPr = new Set(data.mergedList.filter((p) => p.bugs.length).map((p) => p.number));
const fixBranch = new Set(data.mergedList.filter((p) => /^fix\//.test(p.branch)).map((p) => p.number));
const commits = git(['log','--first-parent','--format=%H %s','--since=' + data.since,'HEAD']).split('\n').filter(Boolean).map((l) => { const s = l.slice(41); const n = /\(#(\d+)\)$/.exec(s); return { sha: l.slice(0,40), s, pr: n ? Number(n[1]) : null }; });
const kindOf = new Map();
for (const k of commits) {
  const kind = bugPr.has(k.pr) ? 'regression' : !PURGE.test(k.s) && (FIX.test(k.s) || TAG.test(k.s) || fixBranch.has(k.pr)) ? 'fixcommit' : null;
  if (kind) kindOf.set(k.sha, kind);
}
const nfix = kindOf.size;
const log = git(['log','--first-parent','--since=' + data.since,'--format=@@@%H','-M','-U0','-p','HEAD','--','*.test.*','*.spec.*','*__tests__*']);
const edits = []; let sha = null, old = null, cur = null;
for (const l of log.split('\n')) {
  let m;
  if (l.startsWith('@@@')) { sha = l.slice(3); cur = null; continue; }
  if (!kindOf.has(sha)) continue;
  if (l.startsWith('diff --git ')) { old = null; cur = null; continue; }
  if ((m = /^--- (?:a\/(.+)|\/dev\/null)$/.exec(l))) { old = m[1] ?? null; continue; }
  if ((m = /^\+\+\+ b\/(.+)$/.exec(l))) { cur = { sha, file: m[1], old, ranges: [] }; edits.push(cur); continue; }
  if (cur && (m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l))) { const a = Number(m[1]), n = m[2] === undefined ? 1 : Number(m[2]); if (n) cur.ranges.push([a, a+n-1]); }
}
const live = edits.filter((e) => e.ranges.length && main.has(now(e.file)));
const specs = live.flatMap((e) => [e.sha + ':' + e.file, e.old ? e.sha + '^:' + e.old : 'none:none']);
const buf = execFileSync('git', ['-C', W, 'cat-file', '--batch'], { input: specs.join('\n') + '\n', maxBuffer: 2 ** 31 - 1 });
let off = 0; const blobs = specs.map(() => { const nl = buf.indexOf(10, off); const head = buf.toString('utf8', off, nl); off = nl + 1; const m = / blob (\d+)$/.exec(head); if (!m) return null; const t = buf.toString('utf8', off, off + Number(m[1])); off += Number(m[1]) + 1; return t; });
const ASSERT = /\bexpect\b|\bassert\w*\b|\.to[A-Z]\w*\(|\.(resolves|rejects|not)\b/;
const evidence = [];
live.forEach((e, i) => {
  const src = blobs[2*i], before = blobs[2*i+1]; if (src === null) return;
  const had = new Set(before === null ? [] : cases(e.old, before).map((c) => c.title));
  const lines = src.split('\n');
  for (const c of cases(e.file, src)) {
    const hit = e.ranges.filter(([a,b]) => a <= c.to && b >= c.from);
    if (!hit.length) continue;
    const how = !had.has(c.title) ? 'added' : hit.some(([a,b]) => lines.slice(Math.max(a,c.from)-1, Math.min(b,c.to)).some((x) => ASSERT.test(x))) ? 'assert' : 'touched';
    evidence.push({ file: now(e.file), name: c.path.join(' > '), why: kindOf.get(e.sha) + '-' + how });
  }
});
const rank = ['regression-added','regression-assert','fixcommit-added','fixcommit-assert','regression-touched','fixcommit-touched'];
evidence.sort((a,b) => rank.indexOf(a.why) - rank.indexOf(b.why));
for (const e of evidence) mark(e.file, e.name, e.why);
const tally = {}; let total = 0;
const add = (k) => { tally[k] = (tally[k] ?? 0) + 1; total++; };
for (const [f, list] of main) for (const c of list) add(c.why ?? (whole.has(f) ? 'unnamed-catch-file' : 'free'));
const moneyless = {};
writeFileSync(P + '/attr.json', JSON.stringify({ main: Object.fromEntries([...main].map(([f,l]) => [f, l.map(({path,title,dyn,why,start,end}) => ({path,title,dyn,why,start,end}))])), whole: Object.fromEntries(whole), unmatched }));
console.log({ files: main.size, total, fixCommits: nfix, tally, wholeFiles: whole.size, unmatched: unmatched.length });
