// Temporary (project-state#5207): plants one mistake at a time in a TypeScript service and records which of its tests notice. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR;
const OUT = process.env.PM_OUT;
const ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const exam = JSON.parse(readFileSync(join(PM, 'exam.json'), 'utf8')).filter((m) => !m.rust && job.ids.includes(m.id));
const dirOf = (s) => ['services', 'packages', 'apps'].map((d) => `${d}/${s}`).find((d) => existsSync(d));
const results = [];
const keep = (o) => {
  results.push({ job: job.name, set: job.set, ...o });
  console.log('PMRESULT ' + JSON.stringify(o).slice(0, 1800));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
};
function vitest(svc, args, min = 40) {
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const t = Date.now();
  const r = spawnSync('pnpm', ['exec', 'vitest', ...args, '--reporter=json', `--outputFile=${out}`], {
    cwd: join(ROOT, dirOf(svc)),
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    timeout: min * 60000,
    killSignal: 'SIGKILL',
  });
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out)) return { sec, noReport: true, tail: (r.stdout + r.stderr).slice(-1500), failed: [], total: 0 };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const failed = [];
  for (const f of j.testResults) {
    const file = relative(join(ROOT, dirOf(svc)), f.name);
    const bad = f.assertionResults.filter((a) => a.status === 'failed');
    for (const a of bad)
      failed.push({
        f: file,
        n: [...a.ancestorTitles, a.title].join(' > ').slice(0, 220),
        m: (a.failureMessages?.[0] ?? '').slice(0, 220),
      });
    if (f.status !== 'passed' && !bad.length) failed.push({ f: file, n: '(the file)', m: (f.message ?? '').slice(0, 300) });
  }
  return { sec, failed, total: j.testResults.reduce((n, f) => n + f.assertionResults.length, 0), files: j.testResults.length };
}
const build = (p) =>
  spawnSync('pnpm', ['turbo', 'run', 'build', `--filter=@intafaced/${p}`, '--output-logs=errors-only'], { encoding: 'utf8' }).status;
const key = (x) => x.f + '\t' + x.n;
for (const svc of job.svcs) {
  const ms = exam.filter((m) => (m.svcs ?? [m.svc]).includes(svc));
  const base = vitest(svc, ['run'], 60);
  keep({ svc, baseline: true, ...base, failed: base.failed.slice(0, 40) });
  if (base.noReport) continue;
  const known = new Set(base.failed.map(key));
  const flakyFiles = new Set(base.failed.map((x) => x.f));
  for (const m of ms) {
    if (!existsSync(m.file)) {
      keep({ id: m.id, svc, gone: 'the file is not there' });
      continue;
    }
    const src = readFileSync(m.file, 'utf8');
    const n = src.split(m.find).length - 1;
    if (n < 1 || (n > 1 && !m.first)) {
      keep({ id: m.id, svc, gone: `the code is there ${n} times` });
      continue;
    }
    const i = src.indexOf(m.find);
    writeFileSync(m.file, src.slice(0, i) + m.repl + src.slice(i + m.find.length));
    const pkg = m.file.startsWith('packages/') && m.file.split('/')[1] !== svc ? m.file.split('/')[1] : null;
    try {
      if (pkg && build(pkg)) {
        keep({ id: m.id, svc, broken: 'the package does not build' });
        continue;
      }
      const fresh = (r) => r.failed.filter((x) => !known.has(key(x)) && !(flakyFiles.has(x.f) && x.n === '(the file)'));
      let how = 'related';
      let r = pkg ? { failed: [], sec: 0 } : vitest(svc, ['related', '--run', relative(dirOf(svc), m.file)], 30);
      if (!fresh(r).length) {
        how = 'all';
        r = vitest(svc, ['run'], 60);
      }
      let by = fresh(r);
      // A failure counts only when it fails again with the mistake still in.
      if (by.length) {
        const files = [...new Set(by.map((x) => x.f))].slice(0, 8);
        const again = new Set(vitest(svc, ['run', ...files], 25).failed.map(key));
        by = by.filter((x) => again.has(key(x)) || !files.includes(x.f));
        if (!by.some((x) => again.has(key(x)))) by = [];
      }
      keep({ id: m.id, svc, how, sec: r.sec, total: r.total, n: by.length, noReport: r.noReport, tail: r.tail, by: by.slice(0, 20) });
    } finally {
      writeFileSync(m.file, src);
      if (pkg) build(pkg);
    }
  }
}
