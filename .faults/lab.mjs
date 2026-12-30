// what the laws that read the code say of many planted faults: lab.mjs <sites.json> <out.json>, with the test's own reader and the code as it is for a list
import { readFileSync, writeFileSync } from 'node:fs'; import { execSync } from 'node:child_process'; import { core } from './core.mjs';
const [sites, out] = process.argv.slice(2), app = `${process.env.REPO}/apps/customer`; const { read, ELSE } = await core(`${app}/src/next/laws-source.test.ts`);
const figs = new Set(); for (const f of execSync('git ls-files src/next', { cwd: app, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) for (const [, x] of readFileSync(`${app}/${f}`, 'utf8').matchAll(/\b(\w\w+)\??: (?:null \| )?Dec\b/g)) if (!ELSE.has(x)) figs.add(x);
const clean = new Map(); const done = [];
for (const x of JSON.parse(readFileSync(sites, 'utf8'))) { const code = readFileSync(`${app}/${x.file}`, 'utf8'), f = x.file.slice(9); if (!clean.has(f)) clean.set(f, read(code, f, figs)); const A = clean.get(f), said = []; let B; try { B = read(code.slice(0, x.a) + x.to + code.slice(x.b), f, figs); } catch (e) { done.push({ ...x, said: ['syntax ' + e.message], caught: true }); continue; }
  for (const [w, now] of B.told) { const was = A.told.get(w); if (was) for (const y of now.keys()) if (!was.has(y)) said.push(`told “${w}” ${y}`); }
  for (const [w, was] of A.told) { const now = B.told.get(w); if (now) for (const y of was.keys()) if (/^(add|sub|neg)#/.test(y) && !now.has(y)) said.push(`gone “${w}” ${y}`); }
  const kept = [...A.told.keys()].filter((w) => !B.told.has(w)).length < 3; for (const k of ['asks', 'says']) if (kept && B[k] < A[k]) said.push(k); for (const k of ['mixed', 'cut', 'byHand', 'early']) if (B[k].length > A[k].length) said.push(k + ' ' + B[k].length);
  done.push({ ...x, said, caught: said.length > 0 }); }
writeFileSync(out, JSON.stringify(done)); console.log(done.filter((x) => x.caught).length, 'of', done.length);
