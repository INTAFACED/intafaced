
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
const [W, P, base] = process.argv.slice(2);
const A = JSON.parse(readFileSync(P + '/attr.json'));
const memo = new Map(); const lost = { journey: 0, caught: 0, regression: 0, fix: 0, samples: [] };
let protectedN = 0;
for (const [f, list] of Object.entries(A.main)) for (const c of list) {
  if (!c.why || c.why.endsWith('-touched')) continue; protectedN++;
  let m = memo.get(f); if (!m) memo.set(f, m = [execFileSync('git', ['-C', W, 'show', base + ':' + f], { encoding: 'utf8', maxBuffer: 1<<27 }), existsSync(W + '/' + f) ? readFileSync(W + '/' + f, 'utf8') : '']);
  const baseSrc = m[0];
  const body = baseSrc.slice(c.start, c.end);
  const head = m[1];
  if (!head.includes(body)) { lost[c.why.split('-')[0]]++; if (lost.samples.length < 5) lost.samples.push(f + ' :: ' + c.title); }
}
const u = {}; const seen = new Set();
for (const [f, n, why] of A.unmatched) { const k = f + '|' + n; if (seen.has(k)) continue; seen.add(k); u[why] = (u[why] ?? 0) + 1; }
console.log({ protectedN, lost, unmatchedUnique: seen.size, u });
