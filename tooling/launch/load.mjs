// How many people one machine carries: a real browser's minute at the desk is written down, and a growing crowd repeats it until
// an order takes longer than a second for one in twenty. The crowd works on the same machine, so its own share is told apart.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { exchange, pause, run } from './stack.mjs';
import { stranger } from './stranger.mjs';

const STAGES = [60];
const DIRS = ['trade', 'reads', 'edge'].map((one) => `launch-pictures/${one}`);
const byName = () => { const m = new Map(); for (const l of run('ps', ['-eo', 'cputimes=,comm='], { quiet: true }).stdout.trim().split('\n')) { const [, t, n] = /^\s*(\d+)\s+(.*)$/.exec(l); m.set(n, (m.get(n) ?? 0) + Number(t)); } return m; };
const LOOK_MS = 45_000;
const kilobytes = (bytes) => `${Math.round(bytes / 1000)} kB`;
/** Seconds of processor the whole machine and this rehearsal have used so far. */
const used = () => {
  const { user, system } = process.cpuUsage();
  const busy = cpus().reduce((all, { times }) => all + times.user + times.nice + times.sys + times.irq, 0);
  return { machine: busy / 1000, crowd: (user + system) / 1e6 };
};

/** Seconds of processor each container has used so far, by its short name. */
const each = () =>
  new Map(
    run('docker', ['ps', '--no-trunc', '--format', '{{.ID}} {{.Names}}'], { quiet: true })
      .stdout.trim()
      .split('\n')
      .map((line) => line.split(' '))
      .map(([id, name]) => [
        name.replace(/^intafaced-/, ''),
        Number(/usage_usec (\d+)/.exec(readFileSync(`/sys/fs/cgroup/system.slice/docker-${id}.scope/cpu.stat`, 'utf8'))[1]) / 1e6,
      ]),
  );

export async function load({ note, fail, ca }) {
  const desk = await stranger({ note, fail, stay: true });
  if (!desk.calls) return fail('nobody got to the desk, so there is no minute to repeat');
  note(
    `a desk that is open and left alone asks ${desk.calls.length} things a minute, takes ${kilobytes(Object.values(desk.bytes).reduce((all, one) => all + one, 0))} for them and keeps ${desk.streams.length} streams and ${desk.sockets.length} sockets open`,
  );
  const asks = Map.groupBy(desk.calls, ({ path }) => path.split('?')[0]);
  for (const [path, all] of [...asks].sort((a, b) => b[1].length - a[1].length))
    console.log(`  ${all.length} ${path} ${kilobytes(desk.bytes[path] ?? 0)}`);
  await exchange('/test/switches', { weightBudgetPerMinute: 1_000_000_000 });
  const crowds = [];
  const out = [];
  let seen = [];
  /** Each group that comes gets a thread of its own, so that the crowd isn't what is slow. */
  const come = (people) =>
    new Promise((yes, no) => {
      const crowd = new Worker(new URL('./crowd.mjs', import.meta.url), {
        workerData: { ca, desk, people, tag: randomBytes(3).toString('hex') },
      });
      crowds.push(crowd);
      crowd.on('error', no);
      crowd.on('message', (one) => (one.here ? yes() : one.stayedOut ? out.push(one.stayedOut) : seen.push(one)));
    });
  let carried = 0;
  let before = 0;
  for (const people of STAGES) {
    await come(people - before);
    before = people;
    seen = [];
    const start = used();
    const usedBefore = each();
    const psBefore = byName();
    await pause(LOOK_MS);
    const end = used();
    const usedNow = each();
    const psNow = byName();
    console.log('PS ' + [...psNow].map(([n, t]) => [n, (t - (psBefore.get(n) ?? 0)) / 45]).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([n, t]) => `${n} ${t.toFixed(2)}`).join(', '));
    console.log('ALL ' + [...usedNow].map(([n, t]) => [n, (t - (usedBefore.get(n) ?? 0)) / 45]).sort((a, b) => b[1] - a[1]).map(([n, t]) => `${n} ${t.toFixed(3)}`).join(', '));
    const cores = (what) => ((end[what] - start[what]) * 1000) / LOOK_MS;
    const presses = seen.filter((one) => one.pressed !== undefined);
    const took = presses.map((one) => one.pressed).sort((a, b) => a - b);
    const of = (share) => took[Math.min(took.length - 1, Math.floor(took.length * share))] ?? Infinity;
    const no = presses.filter((one) => one.no);
    const failed = seen.filter((one) => one.failed !== undefined);
    const logs = Number(run('sudo', ['du', '-sb', '/var/lib/docker/containers'], { quiet: true, allow: true }).stdout.split('\t')[0]) / 1e6;
    const busiest = [...usedNow]
      .map(([name, seconds]) => [name, ((seconds - (usedBefore.get(name) ?? 0)) * 1000) / LOOK_MS])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, share]) => `${name} ${share.toFixed(2)}`)
      .join(', ');
    note(
      `${people} people: half of the orders took under ${of(0.5)} ms, 19 of 20 under ${of(0.95)} ms, the slowest ${took.at(-1)} ms (${presses.length} orders, ${no.length} refused, ${failed.length} reads failed, ${out.length} people never got in); ${(cores('machine') - cores('crowd')).toFixed(1)} processor cores of ${cpus().length} for the platform and ${cores('crowd').toFixed(1)} for the crowd itself; busiest, in cores: ${busiest}; the logs are ${logs.toFixed(0)} MB by now`,
    );
    for (const words of new Set([...no.map((one) => one.no), ...failed.map((one) => `${one.failed} ${one.path}`), ...out]))
      console.log(`  ${words}`);
    if (of(0.95) > 1_000 || presses.length < people / 2) break;
    carried = people;
  }
  note(`one machine of this size carries ${carried} people before one order in twenty takes longer than a second`);
  for (const crowd of crowds) await crowd.terminate();
  run('docker', ['stop', '-t', '60', 'intafaced-svc-edge', 'intafaced-svc-trade-reads', 'intafaced-svc-trade'], { allow: true });
  run('sudo', ['chmod', '-R', 'a+rX', 'launch-pictures']);
}
