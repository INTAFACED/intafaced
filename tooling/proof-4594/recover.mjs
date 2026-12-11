
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
const P = process.argv[2];
const run = promisify(execFile);
const data = JSON.parse(readFileSync(P + '/catches.json'));
const A = JSON.parse(readFileSync(P + '/attr.json'));
const wanted = new Set(Object.values(A.whole).flat().map((c) => c.run));
const jobs = data.testJobs.filter((j) => wanted.has(j.run));
console.log('logs wanted', jobs.length);
mkdirSync(P + '/logs', { recursive: true });
let i = 0, stop = null;
await Promise.all([0,1,2,3].map(async () => { while (i < jobs.length && !stop) { const j = jobs[i++]; const f = P + '/logs/' + j.job; if (existsSync(f)) continue;
  try { const { stdout } = await run('gh', ['api', '--allow-escape-sequences', 'repos/INTAFACED/intafaced/actions/jobs/' + j.job + '/logs'], { maxBuffer: 1 << 28 });
    writeFileSync(f, stdout.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => /\sRUN\s+v|\bFAIL\s/.test(l)).join('\n')); }
  catch (e) { const m = String(e.stderr ?? e.message); if (/HTTP 403|HTTP 429|rate limit/i.test(m)) stop = m.split('\n')[0]; else writeFileSync(f, ''); } } }));
if (stop) { console.log('STOPPED', stop); process.exit(1); }
const out = {};
for (const j of jobs) { let dir = null; for (const raw of readFileSync(P + '/logs/' + j.job, 'utf8').split('\n')) {
  let m = /\sRUN\s+v\S+\s+\S*?\/intafaced\/intafaced\/(\S+)/.exec(raw); if (m) { dir = m[1]; continue; }
  m = /\bFAIL\s+(?:\|[^|]*\|\s+)?(\S+\.(?:test|spec)\.[cm]?[jt]sx?)\s+(.*)$/.exec(raw); if (!m || !dir) continue;
  const f = m[1].startsWith(dir) ? m[1] : dir + '/' + m[1]; const k = j.run + ' ' + f;
  out[k] ??= { names: [], load: false };
  if (m[2].startsWith('> ')) out[k].names.push(m[2].slice(2).replace(/\s+\d+m?s$/, '').trim()); else if (m[2].startsWith('[')) out[k].load = true;
} }
writeFileSync(P + '/recovered.json', JSON.stringify(out));
console.log(Object.keys(out).length);
