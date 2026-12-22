// Temporary: marks every refusal in a service's code, runs its tests once and records which refusals fired, and in which test file. Never merged.
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  HITS = '/tmp/pm-hits';
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const all = JSON.parse(gunzipSync(readFileSync(join(PM, 'refusals.json.gz'))).toString());
const dirOf = (svc) => ['crates', 'services', 'packages'].map((d) => `${d}/${svc}`).find((d) => existsSync(d));
const results = [];
const PROBE_RS = `
#[doc(hidden)]
pub fn pm_hit(id: &str, v: bool) -> bool {
    if v {
        use std::io::Write as _;
        let t = std::thread::current();
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(format!("${HITS}/{}.txt", std::process::id())) {
            let _ = f.write_all(format!("{id}\\t{}\\n", t.name().unwrap_or("")).as_bytes());
        }
    }
    v
}
`;
const probeTs = (id, c) =>
  `if (((v: any) => { if (v) { try { const g = globalThis as any; const t = g.__vitest_worker__?.filepath ?? ''; const k = '${id}\\t' + t; g.__pms ??= new Set(); if (!g.__pms.has(k)) { g.__pms.add(k); (process as any).getBuiltinModule('node:fs').appendFileSync('${HITS}/' + process.pid + '.txt', k + '\\n'); } } catch {} } return v; })(${c}))`;
for (const item of job.items) {
  const dir = dirOf(item.svc);
  const rust = dir.startsWith('crates/');
  rmSync(HITS, { recursive: true, force: true });
  mkdirSync(HITS, { recursive: true });
  const byFile = new Map();
  for (const [id, svc, file, find, at] of all) if (svc === item.svc) byFile.set(file, [...(byFile.get(file) ?? []), { id, find, at }]);
  let planted = 0;
  for (const [file, list] of byFile) {
    if (!existsSync(file)) continue;
    const src = readFileSync(file, 'utf8');
    const spots = list
      .map((x) => ({ ...x, i: src.indexOf(x.find) }))
      .filter((x) => x.i >= 0)
      .map((x) => ({ id: x.id, a: x.i + x.at, b: x.i + x.find.length }))
      .sort((x, y) => y.a - x.a);
    let text = src;
    let min = Infinity;
    for (const s of spots) {
      if (s.b > min) continue;
      const piece = src.slice(s.a, s.b);
      const c = rust ? piece.replace(/^if /, '').trimEnd() : piece.replace(/^if \(/, '').replace(/\)$/, '');
      text = text.slice(0, s.a) + (rust ? `if crate::pm_hit("${s.id}", ${c}) ` : probeTs(s.id, c)) + text.slice(s.b);
      min = s.a;
      planted++;
    }
    writeFileSync(file, text);
  }
  if (rust) writeFileSync(`${dir}/src/lib.rs`, readFileSync(`${dir}/src/lib.rs`, 'utf8') + PROBE_RS);
  const t = Date.now();
  let failed;
  let total;
  let tail;
  if (rust) {
    const r = spawnSync('cargo', ['test', '-p', item.svc, '--locked', '--no-fail-fast'], { encoding: 'utf8', maxBuffer: 1 << 29 });
    const text = r.stdout + r.stderr;
    failed = [...text.matchAll(/^test (.+?) \.\.\. FAILED/gm)].map((m) => m[1]);
    total = [...text.matchAll(/^test .+? \.\.\. ok/gm)].length;
    tail = /error(\[E\d+\])?:/.test(text) ? text.match(/error(\[E\d+\])?:[^\n]*(\n[^\n]*){8}/)?.[0] : undefined;
  } else {
    const out = join(OUT, 'v.json');
    rmSync(out, { force: true });
    const r = spawnSync('pnpm', ['exec', 'vitest', 'run', '--reporter=json', `--outputFile=${out}`], {
      cwd: join(ROOT, dir),
      encoding: 'utf8',
      maxBuffer: 1 << 29,
    });
    if (existsSync(out)) {
      const j = JSON.parse(readFileSync(out, 'utf8'));
      failed = j.testResults.filter((f) => f.status !== 'passed').map((f) => relative(join(ROOT, dir), f.name));
      total = j.testResults.length;
    } else tail = (r.stdout + r.stderr).slice(-1500);
  }
  const hits = {};
  for (const f of readdirSync(HITS))
    for (const l of readFileSync(join(HITS, f), 'utf8').split('\n').filter(Boolean)) {
      const [id, by] = l.split('\t');
      (hits[id] ??= new Set()).add(rust ? by : by ? relative(join(ROOT, dir), by) : '');
    }
  const o = { svc: item.svc, set: job.set, planted, sec: Math.round((Date.now() - t) / 1000), total, failed, tail };
  console.log('PMRESULT ' + JSON.stringify({ ...o, fired: Object.keys(hits).length }));
  results.push({ ...o, hits: Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, [...v]])) });
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
  spawnSync('git', ['checkout', '--', dir]);
}
