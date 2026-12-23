// Temporary: plants one mistake at a time and records which tests of the app notice it. Never merged.
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, relative, dirname, basename } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd();
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const all = new Map(JSON.parse(readFileSync(join(PM, 'mistakes.json'), 'utf8')).map((m) => [m.id, m]));
const results = [];
const keep = (o) => {
  results.push(o);
  console.log('PMRESULT ' + JSON.stringify(o));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
};
const sh = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 29, timeout: (opts.min ?? 15) * 60000, killSignal: 'SIGKILL', ...opts });
const rootOf = (file) => file.split('/').slice(0, 2).join('/');
function vitest(dir, { files, related, bail }, min) {
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const t = Date.now();
  const r = sh(
    'pnpm',
    [
      'exec',
      'vitest',
      ...(related
        ? [
            'related',
            '--run',
            ...related,
            ...(process.env.PM_SKIP ?? '')
              .split(' ')
              .filter(Boolean)
              .flatMap((f) => ['--exclude', f]),
          ]
        : ['run', ...(files ?? [])]),
      ...(bail ? [`--bail=${bail}`] : []),
      '--passWithNoTests',
      '--reporter=json',
      `--outputFile=${out}`,
    ],
    { cwd: join(ROOT, dir), min },
  );
  const sec = Math.round((Date.now() - t) / 1000);
  if (!existsSync(out))
    return { sec, noReport: true, timedOut: r.error?.code === 'ETIMEDOUT', tail: (r.stdout + r.stderr).slice(-1200), failed: [], total: 0 };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const failed = j.testResults
    .filter((f) => f.status !== 'passed' && (f.assertionResults.some((a) => a.status === 'failed') || f.message))
    .map((f) => ({
      file: relative(join(ROOT, dir), f.name),
      tests: f.assertionResults
        .filter((a) => a.status === 'failed')
        .map((a) => a.fullName.slice(0, 200))
        .slice(0, 4),
      msg: (f.assertionResults.find((a) => a.status === 'failed')?.failureMessages?.[0] ?? f.message ?? '').slice(0, 260),
    }));
  return { sec, failed, total: j.testResults.length };
}
const tests = (dir) =>
  execFileSync('git', ['ls-files', dir], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.test\.tsx?$/.test(f) && existsSync(f));
function near(m, dir) {
  const stem = basename(m.file).replace(/\.tsx?$/, '');
  const own = tests(dir);
  const name = new RegExp(`/${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.js)?['"]`);
  const naming = own.filter((f) => name.test(readFileSync(f, 'utf8')));
  const beside = own.filter((f) => dirname(f) === dirname(m.file));
  return [...new Set([...naming, ...beside])].slice(0, 90).map((f) => relative(dir, f));
}
function plant(ms) {
  const before = new Map();
  for (const m of ms) {
    const src = readFileSync(m.file, 'utf8');
    if (!before.has(m.file)) before.set(m.file, src);
    const n = src.split(m.find).length - 1;
    if (n !== 1) {
      for (const [f, s] of before) writeFileSync(f, s);
      throw new Error(`${m.id}: find occurs ${n} times`);
    }
    writeFileSync(
      m.file,
      src.replace(m.find, () => m.repl),
    );
  }
  return () => {
    for (const [f, s] of before) writeFileSync(f, s);
  };
}
const pkgBuild = (dir) => {
  const r = sh('pnpm', ['turbo', 'run', 'build', `--filter=@intafaced/${basename(dir)}`, '--output-logs=errors-only']);
  return r.status === 0 ? null : (r.stdout + r.stderr).slice(-900);
};
// A failure counts only when the same file passes once the mistake is out again.
function real(dir, failed, most = 8) {
  if (!failed.length) return [];
  // Another file's mock reaches a test in a shared worker now and then: that failure is not the mistake's.
  failed = failed.filter((f) => !/export is defined on the .* mock/.test(f.msg));
  if (!failed.length) return [];
  const few = [...failed].sort((a, b) => a.file.length - b.file.length).slice(0, most);
  const clean = vitest(dir, { files: few.map((f) => f.file) }, 12);
  const bad = new Set(clean.failed.map((f) => f.file));
  if (bad.size) console.log('PMCLEAN these fail with nothing planted:', JSON.stringify(clean.failed).slice(0, 1500));
  return few.filter((f) => !bad.has(f.file) && !clean.noReport);
}
function attempt(m, dir, how) {
  let undo, r;
  const pkg = dir !== rootOf(m.file);
  try {
    undo = plant([m]);
    if (pkg) {
      const broken = pkgBuild(rootOf(m.file));
      if (broken) return { broken };
    }
    r = vitest(dir, how, 14);
  } finally {
    undo?.();
    if (pkg) pkgBuild(rootOf(m.file));
  }
  return { sec: r.sec, total: r.total, noReport: r.noReport, tail: r.tail, nFailed: r.failed.length, caught: real(dir, r.failed) };
}
// The new test reads the date and is not on the app's list of those yet: the list entry is added in this checkout only.
if (job.dated) {
  const LIST = 'apps/customer/scripts/clock-readers.json';
  const list = JSON.parse(readFileSync(LIST, 'utf8'));
  list.files = [...new Set([...list.files, ...job.dated])].sort();
  writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
}
const missed = [];
if (job.group) for (const id of job.ids) missed.push(all.get(id));
for (const id of job.group ? [] : job.ids) {
  const m = all.get(id);
  try {
    const dir = rootOf(m.file);
    const steps = [];
    const beside = near(m, dir);
    if (beside.length) steps.push([dir, 'near', { files: beside }]);
    // For the app, the last step (everything missed, against every test) covers the related tests, so they are not run twice.
    if (!dir.startsWith('apps/')) steps.push([dir, 'related', { related: [relative(dir, m.file)] }]);
    if (!steps.length) {
      missed.push(m);
      keep({ id, set: job.set, caught: false, by: [], seen: [] });
      continue;
    }
    if (dir.startsWith('packages/')) {
      const users = tests('apps/customer').filter((f) => readFileSync(f, 'utf8').includes(`@intafaced/${basename(dir)}`));
      if (users.length) steps.push(['apps/customer', 'app', { files: users.map((f) => relative('apps/customer', f)).slice(0, 120) }]);
    }
    let last;
    const seen = [];
    for (const [d, how, opt] of steps) {
      last = attempt(m, d, opt);
      seen.push({
        how,
        sec: last.sec,
        total: last.total,
        nFailed: last.nFailed,
        ...(last.noReport ? { noReport: true, tail: last.tail } : {}),
        ...(last.broken ? { broken: last.broken } : {}),
      });
      if (last.caught?.length) {
        last.how = how;
        last.dir = d;
        break;
      }
    }
    const caught = Boolean(last.caught?.length);
    if (!caught) missed.push(m);
    keep({ id, set: job.set, caught, how: last.how, by: (last.caught ?? []).map((f) => ({ ...f, file: `${last.dir}/${f.file}` })), seen });
  } catch (e) {
    keep({ id, set: job.set, error: String(e).slice(0, 400) });
  }
}
// What nothing noticed: all of them planted together, then every test of the app once. Only when something fails is each tried alone.
const byRoot = Map.groupBy(
  missed.filter((m) => m.file.startsWith('apps/')),
  (m) => rootOf(m.file),
);
for (const [dir, ms] of byRoot) {
  let left = ms;
  while (left.length) {
    // Two mistakes on the same line can't be in at once: the second waits for the next round.
    const now = [],
      later = [];
    let undoAll = [];
    for (const m of left) {
      try {
        undoAll.push(plant([m]));
        now.push(m);
      } catch {
        later.push(m);
      }
    }
    const undo = () => {
      for (const u of undoAll.reverse()) u();
      undoAll = [];
    };
    try {
      if (!now.length) {
        keep({ group: later.map((m) => m.id), set: job.set, dir, error: 'could not be planted together' });
        break;
      }
      const r = vitest(dir, { files: job.files?.[dir] }, 40);
      undo();
      const c = real(dir, r.failed, 60);
      keep({
        group: now.map((m) => m.id),
        set: job.set,
        dir,
        sec: r.sec,
        total: r.total,
        noReport: r.noReport,
        tail: r.tail,
        nFailed: r.failed.length,
        by: c,
      });
      if (c.length)
        for (const m of now) {
          const x = attempt(m, dir, { files: c.map((f) => f.file) });
          if (x.caught?.length)
            keep({ id: m.id, set: job.set, caught: true, how: 'all', by: x.caught.map((f) => ({ ...f, file: `${dir}/${f.file}` })) });
        }
    } catch (e) {
      keep({ group: now.map((m) => m.id), set: job.set, dir, error: String(e).slice(0, 400) });
    } finally {
      undo();
    }
    left = later;
  }
}
