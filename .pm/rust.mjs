// Temporary (project-state#5207): builds a crate once with every mistake behind a switch, turns one on at a time and records which tests notice. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const PM = process.env.PM_DIR;
const OUT = process.env.PM_OUT;
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const exam = JSON.parse(readFileSync(join(PM, 'exam.json'), 'utf8')).filter((m) => m.rust && job.ids.includes(m.id));
const results = [];
const keep = (o) => {
  results.push({ job: job.name, set: job.set, ...o });
  console.log('PMRESULT ' + JSON.stringify(o).slice(0, 1800));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
};
const SWITCH = `
#[doc(hidden)]
pub fn pm_on(id: &str) -> bool {
    static ON: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ON.get_or_init(|| std::env::var("PM_ON").unwrap_or_default()) == id
}
`;
const pristine = new Map();
const read = (f) => {
  if (!pristine.has(f)) pristine.set(f, readFileSync(f, 'utf8'));
  return pristine.get(f);
};
const out = new Set();
function plant() {
  for (const [f, s] of pristine) writeFileSync(f, s);
  const now = new Map();
  for (const m of exam) {
    if (out.has(m.id)) continue;
    if (!existsSync(m.file)) {
      out.add(m.id);
      keep({ id: m.id, gone: 'the file is not there' });
      continue;
    }
    const src = now.get(m.file) ?? read(m.file);
    const n = src.split(m.find).length - 1;
    if (n < 1 || (n > 1 && !m.first)) {
      out.add(m.id);
      keep({ id: m.id, gone: `the code is there ${n} times` });
      continue;
    }
    const i = src.indexOf(m.find);
    now.set(m.file, src.slice(0, i) + m.repl.replaceAll('@@', `crate::pm_on("${m.id}")`) + src.slice(i + m.find.length));
  }
  for (const c of new Set(exam.map((m) => m.file.split('/')[1]))) {
    const lib = `crates/${c}/src/lib.rs`;
    now.set(lib, (now.get(lib) ?? read(lib)) + SWITCH);
  }
  for (const [f, s] of now) writeFileSync(f, s);
}
const pk = job.svcs.flatMap((s) => ['-p', s]);
const sh = (args, env = {}, min = 40) =>
  spawnSync('cargo', args, {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    timeout: min * 60000,
    killSignal: 'SIGKILL',
    env: { ...process.env, ...env },
  });
// A mistake that does not compile is named and taken out, so the others still run.
for (let round = 0; round < 6; round++) {
  plant();
  const r = sh(['check', ...pk, '--locked', '--message-format=json']);
  if (r.status === 0) break;
  let named = 0;
  for (const l of r.stdout.split('\n').filter((x) => x.startsWith('{'))) {
    const j = JSON.parse(l);
    if (j.reason !== 'compiler-message' || j.message.level !== 'error') continue;
    for (const s of j.message.spans.filter((x) => x.is_primary)) {
      const lines = existsSync(s.file_name) ? readFileSync(s.file_name, 'utf8').split('\n') : [];
      let best;
      lines.forEach((t, k) => {
        const id = t.match(/pm_on\("([^"]+)"\)/)?.[1];
        if (id && Math.abs(k + 1 - s.line_start) <= 12 && (!best || Math.abs(k + 1 - s.line_start) < best.d))
          best = { id, d: Math.abs(k + 1 - s.line_start) };
      });
      if (best && !out.has(best.id)) {
        out.add(best.id);
        named++;
        keep({ id: best.id, broken: j.message.rendered.slice(0, 900) });
      }
    }
  }
  if (!named) {
    keep({ broken: r.stderr.slice(-2500), all: true });
    process.exit(1);
  }
}
function run(id) {
  const t = Date.now();
  const r = sh(['test', ...pk, '--locked', '--no-fail-fast', ...(job.args ?? [])], { PM_ON: id }, 45);
  const text = r.stdout + r.stderr;
  return {
    sec: Math.round((Date.now() - t) / 1000),
    exit: r.status,
    total: [...text.matchAll(/^test .+? \.\.\. (ok|FAILED)/gm)].length,
    failed: [...new Set([...text.matchAll(/^test (.+?)(?: - should panic)? \.\.\. FAILED/gm)].map((m) => m[1]))],
    tail: r.status ? text.slice(-1500) : undefined,
  };
}
const base = run('');
keep({ baseline: true, ...base, tail: base.total ? undefined : base.tail });
if (!base.total) process.exit(1);
const known = new Set(base.failed);
for (const m of exam) {
  if (out.has(m.id)) continue;
  let r = run(m.id);
  let by = r.failed.filter((f) => !known.has(f));
  // A run that stopped early without naming a test is a catch only when it does so again.
  if (!by.length && r.exit) r = run(m.id);
  by = r.failed.filter((f) => !known.has(f));
  keep({
    id: m.id,
    sec: r.sec,
    total: r.total,
    exit: r.exit,
    n: by.length,
    by: by.slice(0, 25),
    tail: by.length || !r.exit ? undefined : r.tail.slice(-700),
  });
}
