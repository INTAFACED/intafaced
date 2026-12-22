// Temporary: switches one refusal off at a time and records, test by test, which of the named files notice. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const guards = JSON.parse(readFileSync(join(PM, job.guards ?? 'guards.json'), 'utf8'));
const dirOf = (svc) => ['crates', 'services', 'packages'].map((d) => `${d}/${svc}`).find((d) => existsSync(d));
const results = [];
const keep = (o) => {
  results.push(o);
  console.log('PMRESULT ' + JSON.stringify(o).slice(0, 1500));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
};
function vitest(svc, files) {
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const t = Date.now();
  const r = spawnSync('pnpm', ['exec', 'vitest', 'run', ...files, '--reporter=json', `--outputFile=${out}`], {
    cwd: join(ROOT, dirOf(svc)),
    encoding: 'utf8',
    maxBuffer: 1 << 29,
    timeout: 15 * 60000,
    killSignal: 'SIGKILL',
  });
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out)) return { sec, noReport: true, tail: (r.stdout + r.stderr).slice(-1200), failed: [], total: 0 };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const failed = [];
  for (const f of j.testResults) {
    const file = relative(join(ROOT, dirOf(svc)), f.name);
    const bad = f.assertionResults.filter((a) => a.status === 'failed');
    for (const a of bad) failed.push(file + '\t' + [...a.ancestorTitles, a.title].join(' > '));
    if (f.status !== 'passed' && !bad.length) failed.push(file + '\t');
  }
  return { sec, failed, total: j.testResults.reduce((n, f) => n + f.assertionResults.length, 0), files: j.testResults.length };
}
for (const item of job.items) {
  const list = guards[item.svc].filter((_, i) => i % item.of === item.nr);
  const union = [...new Set(list.flatMap((g) => g.files))];
  const base = vitest(item.svc, union);
  keep({ svc: item.svc, set: job.set, baseline: true, ...base });
  const known = new Set(base.failed);
  for (const g of list) {
    const src = readFileSync(g.file, 'utf8');
    const i = src.indexOf(g.find);
    if (i < 0) {
      keep({ id: g.id, svc: item.svc, set: job.set, error: 'the refusal is not there' });
      continue;
    }
    writeFileSync(g.file, src.slice(0, i) + g.repl + src.slice(i + g.find.length));
    let r = vitest(item.svc, g.files);
    let fresh = r.failed.filter((f) => !known.has(f));
    if (!fresh.length && job.widen) {
      r = vitest(item.svc, []);
      fresh = r.failed.filter((f) => !known.has(f));
    }
    writeFileSync(g.file, src);
    keep({ id: g.id, svc: item.svc, set: job.set, sec: r.sec, total: r.total, noReport: r.noReport, tail: r.tail, by: fresh });
  }
}
