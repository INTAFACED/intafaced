// How many people one machine carries: a real browser's minute at the desk is written down, and a growing crowd repeats it until
// an order takes longer than a second for one in twenty. The exchange's own limit for one address is counted on the way.
import { randomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { exchange, pause, run } from './stack.mjs';
import { stranger } from './stranger.mjs';

const STAGES = [10, 25, 50, 75, 100, 150, 200, 300];
const LOOK_MS = 45_000;
const HYPERLIQUID_A_MINUTE = 1_200;

export async function load({ note, fail, ca }) {
  const desk = await stranger({ note, fail, stay: true });
  if (!desk.calls) return fail('nobody got to the desk, so there is no minute to repeat');
  note(
    `a desk that is open and left alone asks ${desk.calls.length} things a minute and keeps ${desk.streams.length} streams and ${desk.sockets.length} sockets open`,
  );
  await exchange('/test/switches', { weightBudgetPerMinute: 1_000_000_000 });
  const crowd = new Worker(new URL('./crowd.mjs', import.meta.url), { workerData: { ca, desk, tag: randomBytes(3).toString('hex') } });
  let seen = [];
  let arrived;
  crowd.on('error', (err) => fail(`the crowd broke: ${err.message}`));
  crowd.on('message', (one) => (one.here === undefined ? seen.push(one) : arrived(one.here)));
  let carried = 0;
  let before = 0;
  for (const people of STAGES) {
    await new Promise((yes) => ((arrived = yes), crowd.postMessage(people - before)));
    before = people;
    seen = [];
    await pause(LOOK_MS);
    const presses = seen.filter((one) => one.pressed !== undefined);
    const took = presses.map((one) => one.pressed).sort((a, b) => a - b);
    const of = (share) => took[Math.min(took.length - 1, Math.floor(took.length * share))] ?? Infinity;
    const no = presses.filter((one) => one.no);
    const failed = seen.filter((one) => one.failed !== undefined);
    const use = run('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}} {{.MemUsage}}'], { quiet: true })
      .stdout.trim()
      .split('\n')
      .map((line) => line.split(' '));
    const cores = use.filter(([name]) => !/outside/.test(name)).reduce((all, [, cpu]) => all + parseFloat(cpu), 0) / 100;
    const busiest = use
      .sort((a, b) => parseFloat(b[1]) - parseFloat(a[1]))
      .slice(0, 4)
      .map(([name, cpu, memory]) => `${name.replace('intafaced-', '')} ${cpu} ${memory}`)
      .join(', ');
    const { appWeightMinute } = await exchange('/test/switches', {});
    note(
      `${people} people: half of the orders took under ${of(0.5)} ms, 19 of 20 under ${of(0.95)} ms, the slowest ${took.at(-1)} ms (${presses.length} orders, ${no.length} refused, ${failed.length} reads failed); ${cores.toFixed(1)} processor cores; busiest: ${busiest}; asked of the exchange this minute so far: ${appWeightMinute.spent} of ${HYPERLIQUID_A_MINUTE} that Hyperliquid gives one address`,
    );
    for (const words of new Set(
      [
        ...no.map((one) => one.no),
        ...failed.map((one) => `${one.failed} ${one.path}`),
        ...seen.filter((one) => one.stayedOut).map((one) => one.stayedOut),
      ].slice(0, 200),
    ))
      console.log(`  ${words}`);
    if (of(0.95) > 1_000 || presses.length < people / 2) break;
    carried = people;
  }
  note(`one machine of this size carries ${carried} people before one order in twenty takes longer than a second`);
  await crowd.terminate();
}
