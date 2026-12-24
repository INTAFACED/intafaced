// How many people one machine carries: a real browser's minute at the desk is written down, and a growing crowd repeats it until
// an order takes longer than a second for one in twenty. The crowd works on the same machine, so its own share is told apart.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { exchange, newVersion, pause, run } from './stack.mjs';
import { stranger } from './stranger.mjs';

const STAGES = [50, 100, 150, 200, 300, 400, 500];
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
  const parts = desk.calls.flatMap(({ path }) => new URLSearchParams(path.split('?')[1]).getAll('ask').map((one) => one.split('?')[0]));
  for (const [path, all] of [...Map.groupBy(parts, (one) => one)].sort((a, b) => b[1].length - a[1].length))
    console.log(`  ${all.length} ${path}, gathered`);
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
    await pause(LOOK_MS);
    const end = used();
    const usedNow = each();
    const cores = (what) => ((end[what] - start[what]) * 1000) / LOOK_MS;
    const presses = seen.filter((one) => one.pressed !== undefined);
    const took = presses.map((one) => one.pressed).sort((a, b) => a - b);
    const of = (share) => took[Math.min(took.length - 1, Math.floor(took.length * share))] ?? Infinity;
    const no = presses.filter((one) => one.no);
    const looked = seen.flatMap((one) => (one.reviewed === undefined ? [] : [one.reviewed])).sort((a, b) => a - b);
    const failed = seen.filter((one) => one.failed !== undefined);
    const logs = Number(run('sudo', ['du', '-sb', '/var/lib/docker/containers'], { quiet: true, allow: true }).stdout.split('\t')[0]) / 1e6;
    const busiest = [...usedNow]
      .map(([name, seconds]) => [name, ((seconds - (usedBefore.get(name) ?? 0)) * 1000) / LOOK_MS])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, share]) => `${name} ${share.toFixed(2)}`)
      .join(', ');
    note(
      `${people} people: half of the orders took under ${of(0.5)} ms, 19 of 20 under ${of(0.95)} ms, the slowest ${took.at(-1)} ms (${presses.length} orders, ${no.length} refused, ${failed.length} reads failed, ${out.length} people never got in), and 19 of 20 reviews before them under ${looked[Math.floor(looked.length * 0.95)]} ms; ${(cores('machine') - cores('crowd')).toFixed(1)} processor cores of ${cpus().length} for the platform and ${cores('crowd').toFixed(1)} for the crowd itself; busiest, in cores: ${busiest}; the logs are ${logs.toFixed(0)} MB by now`,
    );
    for (const words of new Set([...no.map((one) => one.no), ...failed.map((one) => `${one.failed} ${one.path}`), ...out]))
      console.log(`  ${words}`);
    if (of(0.95) > 1_000 || presses.length < people / 2) break;
    carried = people;
  }
  note(`one machine of this size carries ${carried} people before one order in twenty takes longer than a second`);
  if (carried > 0) {
    // A new version while they trade. Whoever was too many goes home first.
    if (before > carried) await crowds.pop().terminate();
    await pause(20_000);
    run('docker', ['build', '-q', '-t', 'intafaced/app:dev', '-'], { input: 'FROM intafaced/app:dev\nENV LAUNCH_VERSION=next\n' });
    seen = [];
    const from = Date.now();
    if (!newVersion()) fail('the new version did not go in while a crowd was there');
    const seconds = Math.round((Date.now() - from) / 1000);
    await pause(10_000);
    const took = seen.flatMap((one) => (one.pressed === undefined ? [] : [one.pressed]));
    note(
      `a new version went in under ${carried} people in ${seconds} s: the longest wait for one order was ${(Math.max(...took) / 1000).toFixed(1)} s, and ${took.filter((ms) => ms > 3_000).length} of ${took.length} orders took longer than 3 s`,
    );
  }
  for (const crowd of crowds) await crowd.terminate();
}
