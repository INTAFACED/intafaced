// Temporary: builds a Rust service once with every picked refusal behind a switch, then turns one off at a time and records which tests notice. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT;
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const guards = JSON.parse(readFileSync(join(PM, job.guards ?? 'guards-rust.json'), 'utf8'));
const results = [];
const keep = (o) => {
  results.push(o);
  console.log('PMRESULT ' + JSON.stringify(o).slice(0, 1500));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
};
const SWITCH = `
#[doc(hidden)]
pub fn pm_on(id: &str) -> bool {
    static OFF: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    OFF.get_or_init(|| std::env::var("PM_OFF").unwrap_or_default()) != id
}
`;
function cargo(svc, args, off) {
  const t = Date.now();
  const r = spawnSync('cargo', ['test', '-p', svc, '--locked', '--no-fail-fast', ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 29,
    timeout: 45 * 60000,
    killSignal: 'SIGKILL',
    env: { ...process.env, ...(off ? { PM_OFF: off } : {}) },
  });
  const text = r.stdout + r.stderr;
  const failed = [...new Set([...text.matchAll(/^test (.+?)(?: - should panic)? \.\.\. FAILED/gm)].map((m) => m[1]))];
  const total = [...text.matchAll(/^test .+? \.\.\. (ok|FAILED)/gm)].length;
  return {
    sec: Math.round((Date.now() - t) / 1000),
    exit: r.status,
    failed,
    total,
    tail: r.status && !failed.length ? text.slice(-2500) : undefined,
  };
}
for (const item of job.items) {
  const list = guards[item.svc].filter((g) => !item.ids || item.ids.includes(g.id));
  const byFile = new Map();
  for (const g of list) byFile.set(g.file, [...(byFile.get(g.file) ?? []), g]);
  const planted = new Set();
  for (const [file, gs] of byFile) {
    if (!existsSync(file)) continue;
    const src = readFileSync(file, 'utf8');
    const spots = gs
      .map((g) => ({ g, i: src.indexOf(g.find) }))
      .filter((x) => x.i >= 0)
      .map((x) => ({ id: x.g.id, a: x.i + x.g.at, b: x.i + x.g.find.length }))
      .sort((x, y) => y.a - x.a);
    let text = src;
    let min = Infinity;
    for (const s of spots) {
      if (s.b > min) continue;
      const c = src.slice(s.a, s.b).replace(/^if /, '').trimEnd();
      text = text.slice(0, s.a) + `if crate::pm_on("${s.id}") && (${c}) ` + text.slice(s.b);
      min = s.a;
      planted.add(s.id);
    }
    writeFileSync(file, text);
  }
  const lib = `crates/${item.svc}/src/lib.rs`;
  writeFileSync(lib, readFileSync(lib, 'utf8') + SWITCH);
  const union = [...new Set(list.flatMap((g) => g.tests ?? []))];
  const base = cargo(item.svc, item.all ? [] : ['--', '--exact', ...union]);
  keep({ svc: item.svc, set: job.set, baseline: true, planted: planted.size, ...base });
  if (!base.total) continue;
  const known = new Set(base.failed);
  for (const g of list) {
    if (!planted.has(g.id)) {
      keep({ id: g.id, svc: item.svc, set: job.set, error: 'the refusal is not there' });
      continue;
    }
    let r = { failed: [], total: 0 };
    if (g.tests?.length) r = cargo(item.svc, ['--', '--exact', ...g.tests], g.id);
    let by = r.failed.filter((f) => !known.has(f));
    let how = 'named';
    if (!by.length && item.widen) {
      r = cargo(item.svc, [], g.id);
      by = r.failed.filter((f) => !known.has(f));
      how = 'all';
    }
    keep({ id: g.id, svc: item.svc, set: job.set, how, sec: r.sec, total: r.total, exit: r.exit, by, tail: r.tail?.slice(-600) });
  }
}
