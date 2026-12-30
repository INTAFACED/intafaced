// how often changes that landed would have been told of it, with the test's own reader
import { execFileSync } from 'node:child_process'; import { core } from './core.mjs';
const app = `${process.env.REPO}/apps/customer`; const { read, ELSE, SCREENS } = await core(`${app}/src/next/laws-source.test.ts`); const n = process.env.N ?? '200';
const git = (...a) => execFileSync('git', a, { cwd: app, encoding: 'utf8', maxBuffer: 1e9 });
const raw = git('log', `-${n}`, '--no-renames', '--relative', '--raw', '--abbrev=40', '--format=#%h %s', 'HEAD', '--', 'src/next').trim().split('\n'); const jobs = [], commits = []; let c = '';
for (const l of raw) { if (l[0] === '#') { c = l.slice(1); commits.push(c); } const m = /^:\d+ \d+ (\w+) (\w+) M\tsrc\/next\/(.*)$/.exec(l); if (m && SCREENS.test(m[3])) jobs.push([c, m[3], m[1], m[2]]); }
const figs = new Set(); for (const f of git('ls-files', 'src/next').split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) for (const [, x] of git('show', `HEAD:./${f}`).matchAll(/\b(\w\w+)\??: (?:null \| )?Dec\b/g)) if (!ELSE.has(x)) figs.add(x);
const show = (id) => git('cat-file', 'blob', id); const red = {}, lines = {}, ex = []; const all = new Set(); const add = (k, c, n, why) => { if (!n) return; (red[k] ??= new Set()).add(c); all.add(c); lines[k] = (lines[k] ?? 0) + n; ex.push(`[${k}] ${c.slice(0, 62)} | ${why}`); };
for (const [c, f, a, b] of jobs) { const A = read(show(a), f, figs), B = read(show(b), f, figs); const other = []; for (const [w, now] of B.told) { const was = A.told.get(w); if (was) for (const x of now.keys()) if (!was.has(x)) other.push(`${f} “${w}” ${x} (${[...was.keys()].slice(0, 3).join(' | ')})`); }
  add('told', c, other.length, other.slice(0, 2).join(' ;; ')); add('asks', c, Math.max(0, A.asks - B.asks), `${f} ${A.asks} > ${B.asks}`); add('says', c, Math.max(0, A.says - B.says), `${f} ${A.says} > ${B.says}`);
  for (const k of ['mixed', 'cut', 'byHand', 'early']) { const o = A[k].map((x) => x.replace(/:\d+/, '')); const x = B[k].filter((y) => !o.includes(y.replace(/:\d+/, ''))); add(k, c, x.length, x.join(' ;; ')); } }
console.log(commits.length, 'commits', jobs.length, 'changed files, red in any way:', all.size); for (const k in red) console.log(k, 'red commits', red[k].size, 'lines', lines[k]); console.log(ex.join('\n'));
