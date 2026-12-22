// Plants one mistake at a time in both versions and says which of their tests notices it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { related } from './related.mjs';
const [, , list, oldTree, newTree, shard, out] = process.argv;
const [i, n] = shard.split('/').map(Number);
const all = (await import(path.resolve(list))).default;
const order = [...all].sort((a, b) => a.file.localeCompare(b.file));
const mine = order.filter((_, k) => k % n === i - 1);
const DROP = /^(GITHUB_|JOURNEYS_TARGET|RUNNER_|ACTIONS_)/;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROP.test(k)));
const alone = (tree, f) =>
  fs
    .readFileSync(path.join(tree, f), 'utf8')
    .split('\n', 12)
    .some((l) => l.startsWith('// tooling-tests: alone.'));
const names = (o) => [...o.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((x) => x[1]).filter((x, k, l) => l.indexOf(x) === k);
const live = new Set();
function one(tree, f, ms) {
  return new Promise((done) => {
    const t0 = Date.now();
    const c = spawn(process.execPath, ['--test', '--test-reporter=tap', f], {
      cwd: tree,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    live.add(c);
    let o = '';
    let late = false;
    c.stdout.on('data', (d) => (o += d));
    c.stderr.on('data', (d) => (o += d));
    const kill = () => {
      try {
        process.kill(-c.pid, 'SIGKILL');
      } catch {}
    };
    c.stop = kill;
    const t = setTimeout(() => {
      late = true;
      kill();
    }, ms);
    c.on('close', (code) => {
      clearTimeout(t);
      kill();
      live.delete(c);
      done({ f, ok: code === 0, late, stopped: c.halted, ms: Date.now() - t0, names: names(o), o });
    });
  });
}
async function many(tree, files, limit, stopAtFirst) {
  const res = [];
  let halt = false;
  const q = files.filter((f) => !alone(tree, f));
  const solo = files.filter((f) => alone(tree, f));
  const go = async (f) => {
    if (halt) return;
    const r = await one(tree, f, limit(f));
    if (r.stopped) return;
    res.push(r);
    if (!r.ok && stopAtFirst) {
      halt = true;
      for (const c of live) {
        c.halted = true;
        c.stop();
      }
    }
  };
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (q.length && !halt) await go(q.shift());
    }),
  );
  for (const f of solo) await go(f);
  return res;
}
const files = [...new Set(mine.map((m) => m.file))];
const rel = { old: related(oldTree, files), new: related(newTree, files) };
const base = { old: {}, new: {} };
const report = { baseline: {}, rows: [] };
for (const [k, tree] of [
  ['old', oldTree],
  ['new', newTree],
]) {
  const want = [...new Set(Object.values(rel[k]).flat())];
  for (const r of await many(tree, want, () => 180_000, false)) base[k][r.f] = r;
  report.baseline[k] = Object.values(base[k])
    .filter((r) => !r.ok)
    .map((r) => ({ f: r.f, late: r.late, names: r.names.slice(0, 4) }));
  console.log(
    k,
    'baseline:',
    want.length,
    'files,',
    report.baseline[k].length,
    'fail before any mistake',
    JSON.stringify(report.baseline[k]),
  );
}
const save = () => fs.writeFileSync(out, JSON.stringify(report, null, 1));
for (const m of mine) {
  const row = { id: m.id, hurt: m.hurt, file: m.file, what: m.what };
  const t0 = Date.now();
  for (const [k, tree] of [
    ['old', oldTree],
    ['new', newTree],
  ]) {
    if (k === 'new' && !row.old.caught) {
      row.new = { caught: false, same: true };
      continue;
    }
    const p = path.join(tree, m.file);
    const was = fs.readFileSync(p, 'utf8');
    let s = was;
    for (const [a, b] of m.edits) {
      if (s.split(a).length !== 2) throw new Error(`${m.id}: ${a} is not there once`);
      s = s.replace(a, () => b);
    }
    fs.writeFileSync(p, s);
    try {
      if (p.endsWith('.mjs') || p.endsWith('.js')) {
        const c = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
        if (c.status !== 0) {
          row.old ??= { caught: false };
          row.invalid = c.stderr.slice(0, 300);
          break;
        }
      }
      const usable = rel[k][m.file].filter((f) => base[k][f]?.ok);
      const own = path.basename(m.file, '.mjs');
      usable.sort((a, b) => b.includes(own) - a.includes(own) || base[k][a].ms - base[k][b].ms);
      const limit = (f) => Math.max(45_000, base[k][f].ms * 4);
      let res = await many(tree, usable, limit, true);
      let bad = res.filter((r) => !r.ok);
      row[k] = { caught: bad.length > 0, by: bad.map((r) => ({ f: r.f, late: r.late, names: r.names.slice(0, 6) })), ran: res.length };
      if (k === 'new' && !row.new.caught) row.lost = true;
    } finally {
      fs.writeFileSync(p, was);
    }
  }
  if (row.lost) {
    const p = path.join(oldTree, m.file);
    const was = fs.readFileSync(p, 'utf8');
    let s = was;
    for (const [a, b] of m.edits) s = s.replace(a, () => b);
    fs.writeFileSync(p, s);
    try {
      const usable = rel.old[m.file].filter((f) => base.old[f]?.ok);
      const bad = (await many(oldTree, usable, (f) => Math.max(45_000, base.old[f].ms * 4), false)).filter((r) => !r.ok);
      row.oldAll = bad.map((r) => ({ f: r.f, late: r.late, names: r.names }));
    } finally {
      fs.writeFileSync(p, was);
    }
  }
  report.rows.push(row);
  save();
  console.log(
    `${row.id} ${row.invalid ? 'INVALID' : row.lost ? 'LOST' : row.old.caught ? 'kept' : 'never caught'} ${Math.round((Date.now() - t0) / 1000)}s ${m.what}${row.lost ? ` <- ${JSON.stringify(row.oldAll)}` : row.new?.by ? ` <- ${row.new.by.map((b) => path.basename(b.f)).join()}` : ''}`,
  );
}
save();
