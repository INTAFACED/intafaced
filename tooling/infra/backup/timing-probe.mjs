// TEMPORARY PROBE (never merged)
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, readFileSync } from 'node:fs';
const T0 = Date.now(),
  log = [`node started ${Math.round(performance.now())}ms before`];
const SAMPLE = `for i in $(seq 26); do echo "t=$(( $(date +%s%3N) - START )) $(grep -E '^(Dirty|Writeback):' /proc/meminfo | tr -s ' ' | tr '\n' ' ') $(awk '$3=="sda"||$3=="nvme0n1"{print $3" wr_sectors="$10" inflight="$12}' /proc/diskstats | tr '\n' ' ')"; for p in $(pgrep -x dockerd) $(pgrep -x containerd) $(pgrep -x runc); do for t in /proc/$p/task/*; do s=$(sudo -n cat $t/stack 2>/dev/null | grep -oE '(fsync|sync_file|syncfs|sync_fs|jbd2_log_wait|jbd2_complete|wait_on_page|folio_wait|writeback|umount|overlay|mount)[a-z_]*' | sort -u | tr '\n' ','); [ -n "$s" ] && echo "   $(cat /proc/$p/comm) $s"; done; done | sort | uniq -c; sleep 0.5; done`;
cp.exec(SAMPLE.replace('START', String(T0)), { shell: '/bin/bash', maxBuffer: 1e7 }, (_, o) =>
  log.push(...o.split('\n').map((l) => `S ${l}`)),
);
cp.exec(
  'findmnt -no SOURCE,FSTYPE,OPTIONS /; findmnt -no SOURCE,SIZE,AVAIL /dev/shm; free -m | head -2; podman --version; podman info -f "{{.Host.Security.Rootless}} {{.Store.GraphDriverName}}"; sysctl kernel.apparmor_restrict_unprivileged_userns; docker image ls --format "{{.Repository}}:{{.Tag}} {{.Size}}"; which bwrap crun runc',
  { shell: '/bin/bash' },
  (_, o, e) => log.push(...(o + e).split('\n').map((l) => `H ${l}`)),
);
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
  log.push(`STDERR ${a.join(' ').slice(0, 300)}`);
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
