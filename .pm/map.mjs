// Temporary: which test file runs which decision, and which way it went.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { overlay } from './overlay.mjs';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  job = JSON.parse(process.env.PM_JOB);
mkdirSync(OUT, { recursive: true });
if (job.set === 'kept') overlay(PM, ROOT);
console.log(spawnSync('node', [join(PM, 'plant.cjs')], { encoding: 'utf8', cwd: ROOT }).stdout);
const all = [];
for (const it of job.items) {
  const dir = join(ROOT, it.app),
    hits = '/tmp/pm-hits',
    out = '/tmp/v.json';
  rmSync(hits, { recursive: true, force: true });
  mkdirSync(hits);
  rmSync(out, { force: true });
  const t = Date.now();
  const r = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', ...(it.shard ? [`--shard=${it.shard}`] : []), '--reporter=json', `--outputFile=${out}`],
    { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 29, env: { ...process.env, PM_HITS: hits }, timeout: 40 * 60000 },
  );
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out)) {
    console.log('PMRESULT no report', (r.stdout + r.stderr).slice(-3000));
    process.exitCode = 1;
    continue;
  }
  const j = JSON.parse(readFileSync(out, 'utf8')),
    failed = [],
    secs = {},
    tests = {};
  for (const f of j.testResults) {
    const file = relative(ROOT, f.name);
    secs[file] = Math.round(f.endTime - f.startTime);
    tests[file] = f.assertionResults.length;
    if (f.status !== 'passed' && !f.assertionResults.some((a) => a.status === 'failed'))
      failed.push([file, '', String(f.message).slice(0, 300)]);
    for (const a of f.assertionResults)
      if (a.status === 'failed') failed.push([file, a.fullName, String(a.failureMessages?.[0]).slice(0, 220)]);
  }
  const m = {};
  for (const f of readdirSync(hits))
    for (const l of readFileSync(join(hits, f), 'utf8').split('\n')) {
      if (!l) continue;
      const [p, k] = l.split('\t');
      const s = (m[relative(ROOT, p)] ??= new Set());
      for (const x of k.split(',')) s.add(Number(x));
    }
  const map = Object.fromEntries(
    Object.entries(m).map(([k, s]) => {
      let last = 0;
      return [
        k,
        [...s]
          .sort((a, b) => a - b)
          .map((x) => {
            const d = x - last;
            last = x;
            return d;
          }),
      ];
    }),
  );
  console.log(
    'PMRESULT',
    JSON.stringify({ app: it.app, shard: it.shard, sec, files: j.testResults.length, failed: failed.length, some: failed.slice(0, 12) }),
  );
  all.push({ app: it.app, set: job.set, sec, secs, tests, failed, map });
}
writeFileSync(join(OUT, 'results.json.gz'), gzipSync(JSON.stringify(all)));
if (job.table) writeFileSync(join(OUT, 'table.json.gz'), gzipSync(readFileSync('/tmp/pm-table.json')));
