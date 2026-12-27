// run 2
// TEMPORARY PROBE (never merged)
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, readFileSync } from 'node:fs';
const T0 = Date.now(),
  log = [`node started ${Math.round(performance.now())}ms before`];

const f0 = globalThis.fetch;
let nf = 0;
globalThis.fetch = async (u, o) => {
  const t = Date.now(),
    k = ++nf;
  const r = await f0(u, o);
  const h = Date.now();
  let n = 0;
  const body = r.body.pipeThrough(
    new TransformStream({
      transform(c, x) {
        n += c.length;
        x.enqueue(c);
      },
      flush() {
        log.push(`F${k} ${t - T0} head +${h - t} end +${Date.now() - t}ms ${n} bytes`);
      },
    }),
  );
  return new Response(body, r);
};
let last = null;
const cpu = () => {
  const l = readFileSync('/proc/stat', 'utf8').split('\n');
  const a = l[0].trim().split(/\s+/).slice(1).map(Number);
  const run = /procs_running (\d+)/.exec(l.join('\n'))[1];
  if (last) {
    const d = a.map((x, i) => x - last[i]);
    const tot = d.reduce((x, y) => x + y, 0) || 1;
    log.push(
      `C ${Date.now() - T0} busy ${Math.round(100 * (1 - (d[3] + d[4]) / tot))}% iowait ${Math.round((100 * d[4]) / tot)}% steal ${Math.round((100 * d[7]) / tot)}% runnable ${run} loop ${Math.round(performance.eventLoopUtilization().utilization * 100)}%`,
    );
  }
  last = a;
};
setInterval(cpu, 500).unref();
const note = (a, t) =>
  log.push(
    `${String(t - T0).padStart(6)} +${Date.now() - t}ms ${a
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/-[eH] \S+ (Bearer \S+ )?/g, '')
      .replace(/Bearer \S+/g, '')
      .replace(/Accept: .*json /, '')
      .slice(0, 120)}`,
  );
for (const k of ['execFileSync', 'spawnSync']) {
  const f = cp[k];
  cp[k] = (c, a, o) => {
    const t = Date.now();
    try {
      return f(c, a, o);
    } finally {
      note([c, ...a], t);
    }
  };
}
const sp = cp.spawn;
cp.spawn = (c, a, o) => {
  const t = Date.now();
  const p = sp(c, a, o);
  p.on('close', () => note([c, ...a], t));
  return p;
};
const ef = cp.execFile;
const w = (c, a, o, cb) => {
  const t = Date.now();
  return ef(c, a, o, (...r) => {
    note([c, ...a], t);
    cb(...r);
  });
};
w[Symbol.for('nodejs.util.promisify.custom')] = (c, a, o) =>
  new Promise((y, n) => w(c, a, o, (e, stdout, stderr) => (e ? n(e) : y({ stdout, stderr }))));
cp.execFile = w;
syncBuiltinESMExports();
const ce = console.error;
console.error = (...a) => {
  log.push(
    `STDERR ${a
      .join(' ')
      .replace(/--(root|runroot|tmpdir) \S+ /g, '')
      .slice(0, 300)}`,
  );
  ce(...a);
};
process.on('exit', () => {
  log.push(`end ${Date.now() - T0}ms`);
  let pid = process.pid;
  while (pid > 1 && !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('tooling-tests.mjs'))
    pid = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]);
  const out = log.map((l) => `PROBE ${l}\n`).join('');
  if (pid > 1) appendFileSync(`/proc/${pid}/fd/1`, out);
  else console.log(out);
});
