// Temporary: puts one hand-written mistake at a time into the code and records which kept, else which old, tests notice.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beside } from './overlay.mjs';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  job = JSON.parse(process.env.PM_JOB);
mkdirSync(OUT, { recursive: true });
beside(PM, ROOT);
const { files, base } = JSON.parse(gunzipSync(readFileSync(join(PM, 'turns.json.gz'))));
const known = new Set(base);
function run(app, list) {
  const out = '/tmp/h.json';
  rmSync(out, { force: true });
  const r = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', ...list.map((f) => f.slice(app.length + 1)), '--reporter=json', `--outputFile=${out}`],
    {
      cwd: join(ROOT, app),
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      timeout: 240000,
      killSignal: 'SIGKILL',
    },
  );
  if (!existsSync(out)) return { failed: [], problem: r.error?.code === 'ETIMEDOUT' ? 'hung' : (r.stdout + r.stderr).slice(-500) };
  const failed = [];
  for (const f of JSON.parse(readFileSync(out, 'utf8')).testResults) {
    const file = f.name.slice(ROOT.length + 1),
      bad = f.assertionResults.filter((a) => a.status === 'failed');
    for (const a of bad)
      if (!known.has(file + '\t' + a.fullName)) failed.push([file, a.fullName, String(a.failureMessages?.[0]).slice(0, 160)]);
    if (!bad.length && f.status !== 'passed' && !known.has(file + '\t')) failed.push([file, '', String(f.message).slice(0, 160)]);
  }
  return { failed };
}
// A failure counts only when it fails again with the mistake still in.
function judge(app, list) {
  if (!list.length) return { n: 0, by: [] };
  let problem;
  for (let a = 0; a < list.length; a += 12) {
    const r = run(app, list.slice(a, a + 12));
    problem ??= r.problem;
    if (!r.failed.length) continue;
    const again = run(app, [...new Set(r.failed.map((f) => f[0]))]).failed.map((f) => f[0] + '\t' + f[1]);
    const sure = r.failed.filter((f) => again.includes(f[0] + '\t' + f[1]));
    if (sure.length) return { n: a + 12, by: sure.slice(0, 30) };
  }
  return { n: list.length, by: [], problem };
}
const results = [];
const all = JSON.parse(readFileSync(join(PM, 'hand.json'), 'utf8')).filter((m) => m.kept.length || m.old.length);
for (const m of all.filter((_, n) => n % job.of === job.nr)) {
  const path = join(ROOT, m.file),
    src = readFileSync(path, 'utf8'),
    at = src.indexOf(m.find),
    app = m.file.split('/').slice(0, 2).join('/');
  if (at < 0) throw new Error(`${m.id} does not fit`);
  writeFileSync(path, src.slice(0, at) + m.repl + src.slice(at + m.find.length));
  const kept = judge(app, m.kept),
    old = kept.by.length ? null : judge(app, m.old);
  writeFileSync(path, src);
  results.push({ id: m.id, why: m.why, kept, old });
  console.log(
    'PMHAND',
    m.id,
    kept.by.length ? 'kept' : old.by.length ? 'ONLY OLD' : 'neither',
    kept.problem ?? old?.problem ?? '',
    '|',
    m.why,
  );
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
}
console.log(
  'PMRESULT',
  files.length,
  results.length,
  'kept',
  results.filter((r) => r.kept.by.length).length,
  'only old',
  results.filter((r) => r.old?.by.length).length,
);
