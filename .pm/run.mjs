// Temporary: plants one mistake at a time and records which of a service's own tests fail. Never merged.
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const all = new Map(JSON.parse(readFileSync(join(PM, 'mistakes.json'), 'utf8')).map((m) => [m.id, m]));
const keptFiles = new Set(
  (job.skipFiles && existsSync(join(PM, job.skipFiles)) ? readFileSync(join(PM, job.skipFiles), 'utf8') : '').split('\n').filter(Boolean),
);
const RUST = new Set(['svc-ledger', 'service-kit', 'svc-bank', 'svc-matching', 'svc-tax', 'svc-agents', 'svc-academy']);
const isRust = (m) => m.file.startsWith('crates/');
const dirOf = (svc) => (existsSync(`services/${svc}`) ? `services/${svc}` : `packages/${svc}`);
const say = (o) => console.log('PMRESULT ' + JSON.stringify(o));
const results = [];
const keep = (o) => {
  results.push(o);
  say(o);
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
};
const sh = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 29, timeout: (opts.min ?? 25) * 60000, killSignal: 'SIGKILL', ...opts });

function vitest(svc, files, min, related) {
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const args = [
    'exec',
    'vitest',
    ...(related ? ['related', '--run', related] : ['run', ...files]),
    '--reporter=json',
    `--outputFile=${out}`,
  ];
  const t = Date.now();
  const r = sh('pnpm', args, { cwd: join(ROOT, dirOf(svc)), min });
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out))
    return { sec, timedOut: r.error?.code === 'ETIMEDOUT', noReport: true, tail: (r.stdout + r.stderr).slice(-1500), failed: [], total: 0 };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const failed = j.testResults
    .filter((f) => f.status !== 'passed')
    .map((f) => ({
      file: relative(join(ROOT, dirOf(svc)), f.name),
      tests: f.assertionResults
        .filter((a) => a.status === 'failed')
        .map((a) => ({ n: a.fullName.slice(0, 200), m: (a.failureMessages?.[0] ?? '').slice(0, 260) }))
        .slice(0, 4),
      msg: f.assertionResults.some((a) => a.status === 'failed') ? undefined : (f.message ?? '').slice(0, 400),
    }));
  return { sec, exit: r.status, failed, total: j.testResults.length };
}
function cargo(svc, extra, min = 35) {
  const t = Date.now();
  const r = sh('cargo', ['test', '-p', svc, '--locked', '--no-fail-fast', ...extra], { min });
  const text = r.stdout + r.stderr;
  const sec = Math.round((Date.now() - t) / 1000);
  if (/error: could not compile|error\[E\d+\]/.test(text))
    return { sec, broken: text.match(/error(\[E\d+\])?:[^\n]*\n[^\n]*\n[^\n]*/)?.[0], failed: [], total: 0 };
  const failed = [];
  let bin = '';
  let total = 0;
  for (const line of text.split('\n')) {
    const b = line.match(/^\s*Running (?:unittests )?(\S+)/);
    if (b) bin = b[1];
    const f = line.match(/^test (.+?)(?: - should panic)? \.\.\. (ok|FAILED)/);
    if (f) {
      total++;
      if (f[2] === 'FAILED') failed.push({ file: bin, tests: [{ n: f[1] }] });
    }
  }
  return {
    sec,
    exit: r.status,
    timedOut: r.error?.code === 'ETIMEDOUT',
    failed,
    total,
    tail: r.status && !failed.length ? text.slice(-1500) : undefined,
  };
}
const keyOf = (f, rust) => (rust ? f.file + '::' + f.tests[0].n : f.file);
function apply(m) {
  const src = readFileSync(m.file, 'utf8');
  const n = src.split(m.find).length - 1;
  if (n !== 1 && !(n > 1 && m.first)) throw new Error(`${m.id}: find occurs ${n} times`);
  const i = src.indexOf(m.find);
  writeFileSync(m.file, src.slice(0, i) + m.repl + src.slice(i + m.find.length));
  return () => writeFileSync(m.file, src);
}
function build(svc) {
  const r = sh('pnpm', ['turbo', 'run', 'build', `--filter=@intafaced/${svc}`, '--output-logs=errors-only']);
  return r.status === 0 ? null : (r.stdout + r.stderr).slice(-900);
}

function oldFiles(svc) {
  return execFileSync('git', ['ls-files', dirOf(svc)], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.test\.tsx?$/.test(f) && !keptFiles.has(f))
    .map((f) => relative(dirOf(svc), f));
}
for (const item of job.items) {
  const rust = RUST.has(item.svc) && isRust(all.get(item.ids[0]));
  const files = job.set === 'old' && !rust ? oldFiles(item.svc) : (item.files ?? []);
  const base = rust ? cargo(item.svc, []) : vitest(item.svc, files, 45);
  keep({
    svc: item.svc,
    set: job.set,
    baseline: true,
    sec: base.sec,
    total: base.total,
    failed: base.failed,
    broken: base.broken,
    tail: base.tail,
    noReport: base.noReport,
  });
  const known = new Set(base.failed.map((f) => keyOf(f, rust)));
  if (base.broken || base.noReport) continue;
  for (const id of item.ids) {
    const m = all.get(id);
    let undo;
    try {
      undo = apply(m);
      let built = null;
      let r;
      const pkg = m.file.startsWith('packages/') && m.svc !== item.svc;
      if (pkg) built = build(m.svc);
      if (built) {
        keep({ id, svc: item.svc, set: job.set, broken: built });
        continue;
      }
      const same = new Set([...keptFiles].map((f) => relative(dirOf(item.svc), f)));
      let how = 'all';
      if (rust) r = cargo(item.svc, []);
      else if (job.set === 'old' && !pkg) {
        // The kept tests already missed it: first the tests that import the changed file, then, when none fails, every test the draft cut or shortened.
        r = vitest(item.svc, [], 45, relative(dirOf(item.svc), m.file));
        how = 'related';
        if (!r.failed.some((f) => !known.has(f.file) && !same.has(f.file))) {
          r = vitest(item.svc, files, 45);
          how = 'all';
        }
      } else r = vitest(item.svc, files, 25);
      let fresh = r.failed.filter((f) => !known.has(keyOf(f, rust)) && !(job.set === 'old' && !rust && same.has(f.file)));
      // A failure counts only when it fails again with the mistake still in.
      const again = [];
      if (fresh.length) {
        const few = [...fresh].sort((a, b) => a.file.length - b.file.length).slice(0, job.set === 'old' ? 12 : 4);
        if (rust) {
          for (const f of few.slice(0, 4)) {
            const c = cargo(item.svc, ['--', f.tests[0].n]);
            if (c.failed.length) again.push(keyOf(f, true));
          }
        } else {
          const c = vitest(
            item.svc,
            few.map((f) => f.file),
            20,
          );
          for (const f of c.failed) if (!known.has(f.file)) again.push(f.file);
        }
      }
      const size = (f) => {
        try {
          return readFileSync(join(dirOf(item.svc), f), 'utf8').split('\n').length;
        } catch {
          return null;
        }
      };
      keep({
        id,
        svc: item.svc,
        set: job.set,
        how,
        sec: r.sec,
        total: r.total,
        exit: r.exit,
        timedOut: r.timedOut,
        broken: r.broken,
        noReport: r.noReport,
        tail: r.tail,
        caught: again.length > 0 || (!!r.timedOut && !fresh.length ? 'timeout' : false),
        again,
        failed: fresh.map((f) => ({ ...f, lines: rust ? null : size(f.file) })).slice(0, 25),
        nFailed: fresh.length,
      });
    } catch (e) {
      keep({ id, svc: item.svc, set: job.set, error: String(e).slice(0, 500) });
    } finally {
      undo?.();
      if (m.file.startsWith('packages/') && m.svc !== item.svc) build(m.svc);
    }
  }
}
