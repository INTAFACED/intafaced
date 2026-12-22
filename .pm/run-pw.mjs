// Temporary: runs the app's own browser checks clean and with mistakes planted. Never merged.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT;
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const all = new Map(JSON.parse(readFileSync(join(PM, 'mistakes.json'), 'utf8')).map((m) => [m.id, m]));
const results = [];
const keep = (o) => {
  results.push(o);
  console.log('PMRESULT ' + JSON.stringify(o));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
};
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function walk(config, files, titles = []) {
  const t = Date.now();
  const out = join(OUT, 'pw.json');
  const r = spawnSync(
    'pnpm',
    [
      'exec',
      'playwright',
      'test',
      '--config',
      config,
      '--reporter=json',
      ...(titles.length ? ['-g', titles.map(esc).join('|')] : []),
      ...files,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 1 << 29,
      timeout: 25 * 60000,
      killSignal: 'SIGKILL',
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: out },
    },
  );
  const sec = Math.round((Date.now() - t) / 1000);
  const bad = new Map();
  let total = 0;
  let j;
  try {
    j = JSON.parse(readFileSync(out, 'utf8'));
  } catch {
    return { sec, total, bad, broken: (r.stdout + r.stderr).slice(-900) };
  }
  writeFileSync(out, '');
  const visit = (s) => {
    for (const spec of s.specs ?? []) {
      total++;
      if (!spec.ok)
        bad.set(
          `${spec.file} › ${spec.title}`.slice(0, 260),
          (spec.tests?.[0]?.results?.[0]?.error?.message ?? '').replace(/\[[0-9;]*m/g, '').slice(0, 300),
        );
    }
    for (const c of s.suites ?? []) visit(c);
  };
  for (const s of j.suites ?? []) visit(s);
  return { sec, total, bad, ...(total ? {} : { broken: JSON.stringify(j.errors ?? []).slice(0, 900) }) };
}
// All the mistakes at once against the whole configuration, then halves of them against only the files that failed,
// until each failure names its mistake.
const plant = (ids) => {
  const before = new Map(),
    left = [];
  for (const id of ids) {
    const m = all.get(id);
    const src = readFileSync(m.file, 'utf8');
    if (src.split(m.find).length !== 2) {
      left.push(id);
      continue;
    }
    if (!before.has(m.file)) before.set(m.file, src);
    writeFileSync(
      m.file,
      src.replace(m.find, () => m.repl),
    );
  }
  return {
    left,
    undo: () => {
      for (const [f, t] of before) writeFileSync(f, t);
    },
  };
};
for (const { config, shard, files = [], ids: own = job.ids } of job.configs) {
  if (shard) process.env.PERPS_FIT_SHARD = shard;
  else delete process.env.PERPS_FIT_SHARD;
  const clean = walk(config, files);
  keep({
    config,
    shard,
    set: job.set,
    clean: { sec: clean.sec, total: clean.total, failed: [...clean.bad.keys()], broken: clean.broken },
  });
  if (!clean.total) continue;
  const search = (ids, files, titles) => {
    const p = plant(ids);
    const now = ids.filter((id) => !p.left.includes(id));
    if (now.length) {
      const r = walk(config, files, titles);
      p.undo();
      const fresh = [...r.bad].filter(([k]) => !clean.bad.has(k));
      console.log('PMSTEP', config.split('/').pop(), now.length, 'planted', r.total, 'run', fresh.length, 'new failures', r.sec, 's');
      if (now.length === 1) {
        const by = fresh.map(([file, msg]) => ({ file, msg }));
        if (by.length || r.broken)
          keep({ id: now[0], set: job.set, how: 'browser', config, caught: by.length > 0, by: by.slice(0, 8), broken: r.broken });
      } else if (fresh.length || r.broken) {
        // A failing file is run whole again, without the shard, so it is named by its path.
        delete process.env.PERPS_FIT_SHARD;
        const next = r.broken ? files : [...new Set(fresh.map(([k]) => k.split(' › ')[0].split('/').pop()))];
        const names = r.broken || fresh.length > 40 ? titles : fresh.map(([k]) => k.split(' › ').slice(1).join(' › ').slice(0, 150));
        const half = Math.ceil(now.length / 2);
        search(now.slice(0, half), next, names);
        search(now.slice(half), next, names);
        if (shard) process.env.PERPS_FIT_SHARD = shard;
      }
    } else {
      p.undo();
      for (const id of ids) keep({ id, set: job.set, config, error: 'not one place' });
      return;
    }
    if (p.left.length) search(p.left, files, titles);
  };
  search(own, files);
  keep({ config, shard, set: job.set, done: true, ids: own });
}
