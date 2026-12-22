// Temporary: switches one refusal off at a time on a repaired draft and records which kept tests notice: first the files that noticed in the old set, then every test that reaches the changed file. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const guards = JSON.parse(readFileSync(join(PM, 'guards2.json'), 'utf8'));
const dirOf = (svc) => ['services', 'packages'].map((d) => `${d}/${svc}`).find((d) => existsSync(d));
const results = [];
const keep = (o) => {
  results.push(o);
  console.log('PMRESULT ' + JSON.stringify(o).slice(0, 1500));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
};
function vitest(svc, args) {
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const t = Date.now();
  const r = spawnSync('pnpm', ['exec', 'vitest', ...args, '--reporter=json', `--outputFile=${out}`], {
    cwd: join(ROOT, dirOf(svc)),
    encoding: 'utf8',
    maxBuffer: 1 << 29,
    timeout: 15 * 60000,
    killSignal: 'SIGKILL',
  });
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out)) return { sec, noReport: true, tail: (r.stdout + r.stderr).slice(-1200), failed: [], total: 0 };
  const failed = [];
  let total = 0;
  for (const f of JSON.parse(readFileSync(out, 'utf8')).testResults) {
    const file = relative(join(ROOT, dirOf(svc)), f.name);
    const bad = f.assertionResults.filter((a) => a.status === 'failed');
    total += f.assertionResults.length;
    for (const a of bad) failed.push(file + '\t' + [...a.ancestorTitles, a.title].join(' > '));
    if (f.status !== 'passed' && !bad.length) failed.push(file + '\t');
  }
  return { sec, failed, total };
}
for (const item of job.items) {
  const list = guards[item.svc].filter((_, i) => i % item.of === item.nr);
  const base = vitest(item.svc, ['run']);
  keep({ svc: item.svc, set: job.set, baseline: true, ...base });
  const known = new Set(base.failed);
  for (const g of list) {
    const src = existsSync(g.file) ? readFileSync(g.file, 'utf8') : '';
    const i = src.indexOf(g.find);
    if (i < 0) {
      keep({ id: g.id, svc: item.svc, set: job.set, error: src ? 'the refusal is not there' : 'the file is gone' });
      continue;
    }
    writeFileSync(g.file, src.slice(0, i) + g.repl + src.slice(i + g.find.length));
    const files = g.files.filter((f) => existsSync(join(dirOf(item.svc), f)));
    let r = files.length ? vitest(item.svc, ['run', ...files]) : { failed: [], total: 0, sec: 0 };
    let fresh = r.failed.filter((f) => !known.has(f));
    let how = 'named';
    if (!fresh.length) {
      r = vitest(item.svc, ['related', '--run', relative(dirOf(item.svc), g.file)]);
      fresh = r.failed.filter((f) => !known.has(f));
      how = 'related';
    }
    writeFileSync(g.file, src);
    keep({ id: g.id, svc: item.svc, set: job.set, how, sec: r.sec, total: r.total, noReport: r.noReport, tail: r.tail, by: fresh });
  }
}
