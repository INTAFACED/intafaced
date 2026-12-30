// what the laws that read the code say of many planted faults: lab.mjs <sites.json> <out.json>, with the test's own reader and the code as it is for a list
import { readFileSync, writeFileSync } from 'node:fs'; import { execSync } from 'node:child_process'; import { core } from './core.mjs';
const [sites, out] = process.argv.slice(2), app = `${process.env.REPO}/apps/customer`; const { read, ELSE } = await core(`${app}/src/next/laws-source.test.ts`);
const figs = new Set(); for (const f of execSync('git ls-files src/next', { cwd: app, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) for (const [, x] of readFileSync(`${app}/${f}`, 'utf8').matchAll(/\b(\w\w+)\??: (?:null \| )?Dec\b/g)) if (!ELSE.has(x)) figs.add(x);
const same = (A, B) => { const out = []; for (const [w, now] of B) { const was = A.get(w); if (!was) continue; const left = [...was].some(([y, s]) => (now.get(y)?.times ?? 0) < s.times); for (const [y, s] of now) if (!was.has(y) || (left && s.times > was.get(y).times)) out.push(`told “${w}” ${y}`); } return out; };
const clean = new Map(); const done = [];
for (const x of JSON.parse(readFileSync(sites, 'utf8'))) { const code = readFileSync(`${app}/${x.file}`, 'utf8'), f = x.file.slice(9); if (!clean.has(f)) clean.set(f, read(code, f, figs)); const A = clean.get(f), said = []; let B; try { B = read(code.slice(0, x.a) + x.to + code.slice(x.b), f, figs); } catch (e) { done.push({ ...x, said: ['syntax ' + e.message], caught: true }); continue; }
  const said2 = same(A.told, B.told); said.push(...said2); if (B.told.size >= A.told.size) for (const k of ['asks', 'says']) if (B[k] < A[k]) said.push(k); for (const k of ['mixed', 'cut', 'byHand', 'early']) if (B[k].length > A[k].length) said.push(k);
  done.push({ ...x, said, caught: said.length > 0 }); }
writeFileSync(out, JSON.stringify(done)); console.log(done.filter((x) => x.caught).length, 'of', done.length);
