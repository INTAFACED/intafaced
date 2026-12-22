// Temporary: turns one decision at a time and records which kept, else which old, tests notice.
import { fork, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { beside } from './overlay.mjs';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  job = JSON.parse(process.env.PM_JOB);
mkdirSync(OUT, { recursive: true });
const gz = (f) => JSON.parse(gunzipSync(readFileSync(join(PM, f))));
const { files, ms, base, turns } = gz(job.turns);
const mine = turns.filter((_, n) => n % job.of === job.nr);
beside(PM, ROOT);
console.log(spawnSync('node', [join(PM, 'plant.cjs')], { encoding: 'utf8', cwd: ROOT }).stdout);
const known = new Set(base),
  norm = (s) => s.replaceAll(' > ', ' ');
const results = [],
  t0 = Date.now(),
  stopAt = t0 + (job.min ?? 150) * 60000;
let next = 0,
  saved = Date.now();
const save = () => writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
class Child {
  constructor(n, app) {
    this.n = n;
    this.app = app;
  }
  async up() {
    this.runs = 0;
    this.p = fork(join(PM, 'turn-child.mjs'), [], {
      cwd: join(ROOT, this.app),
      env: { ...process.env, PM_ROOT: ROOT, PM_SWITCH: `/tmp/pm-switch-${this.n}` },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let err = '';
    this.p.stderr.on('data', (d) => (err = (err + d).slice(-1500)));
    const r = await this.wait(120000);
    if (!r.up) console.log('PMCHILD did not start', JSON.stringify(r), err);
  }
  wait(limit) {
    return new Promise((done) => {
      const end = (r) => {
        clearTimeout(t);
        this.p.removeAllListeners('message');
        this.p.removeAllListeners('exit');
        done(r);
      };
      const t = setTimeout(() => end({ timeout: true }), limit);
      this.p.once('message', end);
      this.p.once('exit', () => end({ died: true }));
    });
  }
  async run(i, way, list) {
    if (!this.p || this.runs > 250) {
      this.p?.kill('SIGKILL');
      await this.up();
    }
    this.runs++;
    const limit = 25000 + 4 * list.reduce((n, f) => n + (ms[f] ?? 3000), 0);
    const got = this.wait(limit);
    this.p.send({ i, way, files: list.map((f) => files[f]) });
    const r = await got;
    if (r.timeout || r.died) {
      this.p.kill('SIGKILL');
      this.p = null;
      return { kill: list.length === 1 ? [[files[list[0]], '(hung)', '']] : [], hung: true };
    }
    if (r.error) return { kill: [], error: r.error };
    return { kill: r.failed.filter(([f, t]) => !known.has(f + '\t' + norm(t))), errs: r.errs };
  }
  // Runs the files in small groups, cheapest first, until one notices; a failure counts only when it fails again.
  async judge(i, way, list, group) {
    let n = 0,
      errs = 0;
    const problems = [];
    for (let a = 0; a < list.length; a += group) {
      const part = list.slice(a, a + group);
      n += part.length;
      let r = await this.run(i, way, part);
      errs += r.errs ?? 0;
      if (r.error) problems.push(r.error);
      if (r.hung && part.length > 1) {
        const k = [];
        for (const f of part) k.push(...(await this.run(i, way, [f])).kill);
        r = { kill: k };
      }
      if (!r.kill.length) continue;
      const bad = [...new Set(r.kill.map((k) => k[0]))],
        again = await this.run(
          i,
          way,
          bad.map((f) => files.indexOf(f)),
        );
      const sure = again.hung ? r.kill : r.kill.filter((k) => again.kill.some((x) => x[0] === k[0] && x[1] === k[1]));
      if (sure.length) return { n, by: sure.slice(0, 40), errs };
    }
    return { n, by: [], errs, problems: problems.length ? problems.slice(0, 2) : undefined };
  }
}
// The kept versions of shortened files stand beside the old ones: each must pass before it may judge.
const first = files.map((f, n) => n).filter((n) => files[n].includes('.pmkept.'));
const apps = ['apps/customer', 'apps/admin'];
const pools = [0, 1, 2, 3].map((n) => Object.fromEntries(apps.map((a) => [a, new Child(`${n}-${a.slice(5)}`, a)])));
await Promise.all(
  pools.map(async (c, n) => {
    for (const f of first.filter((_, k) => k % 4 === n)) {
      const r = await c[apps.find((a) => files[f].startsWith(a))].run(-1, 'F', [f]);
      for (const [file, t, m] of r.kill) {
        known.add(file + '\t' + norm(t));
        console.log('PMBASE fails beside the old one:', file, t, m);
      }
      if (r.error) console.log('PMBASE', files[f], r.error);
    }
  }),
);
await Promise.all(
  pools.map(async (c) => {
    while (next < mine.length && Date.now() < stopAt) {
      const t = mine[next++],
        s = Date.now(),
        app = files[t.kept[0] ?? t.old[0]].split('/').slice(0, 2).join('/'),
        child = c[app];
      // Round 2: the removed tests first; only what they notice needs an answer from the kept ones.
      const o = await child.judge(t.i, t.way, t.old, 3);
      const k = o.by.length && t.kept.length ? await child.judge(t.i, t.way, t.kept, 4) : { n: 0, by: [] };
      results.push({ i: t.i, way: t.way, kept: k, old: o, sec: Math.round((Date.now() - s) / 100) / 10 });
      if (Date.now() - saved > 20000) {
        saved = Date.now();
        save();
        console.log(
          new Date().toISOString(),
          results.length,
          'of',
          mine.length,
          'removed noticed',
          results.filter((x) => x.old.by.length).length,
          'kept too',
          results.filter((x) => x.kept.by.length).length,
        );
      }
    }
    for (const x of Object.values(c)) x.p?.kill('SIGKILL');
  }),
);
save();
console.log(
  'PMRESULT',
  JSON.stringify({
    job: job.name,
    done: results.length,
    of: mine.length,
    kept: results.filter((x) => x.kept.by.length).length,
    old: results.filter((x) => x.old?.by.length).length,
    problems: results.filter((x) => x.kept.problems || x.old?.problems).length,
    some: results.filter((x) => x.kept.problems || x.old?.problems).slice(0, 2),
    min: Math.round((Date.now() - t0) / 60000),
  }),
);
process.exit(0);
