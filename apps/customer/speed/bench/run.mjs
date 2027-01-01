// Measures every build in turns on this one machine. Reads plan.json, writes lines of JSON to out/.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
const plan = JSON.parse(fs.readFileSync(new URL('plan.json', import.meta.url), 'utf8'));
const what = process.argv[2];
fs.mkdirSync('out', { recursive: true });
const cpu = os.cpus()[0].model;
console.log(cpu, os.cpus().length);
const names = Object.keys(plan.builds);
const node = (...args) => {
  const r = spawnSync('node', args, { encoding: 'utf8', maxBuffer: 1e8 });
  if (r.stderr) console.log(r.stderr.slice(-1500));
  return r.stdout;
};
const keep = (line) => fs.appendFileSync(`out/${what}.jsonl`, JSON.stringify({ cpu, ...line }) + '\n');
for (let round = 0; round < plan.rounds; round++)
  for (const build of round % 2 ? names.toReversed() : names) {
    const dist = `dists/${build}`;
    console.log(`--- round ${round} ${build}`);
    if (['presses', 'live', 'hand'].includes(what)) {
      if (what === 'hand') process.env.HAND_MS = '400';
      for (const only of plan.only ?? ['laptop home', 'laptop desk', 'phone home']) {
        const text = node(
          'apps/customer/speed/time.mjs',
          '--dist',
          dist,
          '--presses',
          '--unlit',
          '--runs',
          '3',
          '--case',
          what === 'presses' ? 'settled' : 'live',
          '--only',
          only,
        );
        console.log(text);
        for (const line of text.split('\n')) {
          const at = /^(\w+ \w+): (.+?)\s{2,}/.exec(line);
          if (!at) continue;
          const pairs = line.includes('FAIL')
            ? line
                .split('FAIL')[1]
                .split('|')
                .map((s) => s.trim())
            : line.slice(34).split('   ').at(-1).trim().split(' ');
          for (const pair of pairs) {
            const p = /^(\d+)\/(\d+)$/.exec(pair);
            keep({ build, round, screen: at[1], press: at[2], ...(p ? { answers: +p[1], stands: +p[2] } : { fault: pair }) });
          }
        }
      }
    } else if (what === 'visit') {
      for (const only of ['laptop first visit', 'laptop desk', 'laptop home', 'phone home']) {
        const text = node('apps/customer/speed/time.mjs', '--dist', dist, '--unlit', '--runs', '5', '--only', only);
        console.log(text);
        const line = text.split('\n').find((l) => l.startsWith(only));
        if (!line) continue;
        const n = line.slice(18).trim().split(/\s+/).map(Number);
        keep({
          build,
          round,
          screen: only,
          stands: n[0],
          there: n[1],
          paint: n[2],
          largest: n[3],
          files: n[4],
          code: n[5],
          running: n[6],
          gc: n[7],
          style: n[8],
          answers: n[9],
          nothing: n[10],
        });
      }
    } else if (what === 'open') {
      for (const only of ['laptop desk', 'laptop home', 'phone home'])
        for (const quiet of [false, true]) {
          const text = node(
            'apps/customer/speed/bench/open.mjs',
            '--dist',
            dist,
            '--only',
            only,
            '--seconds',
            '30',
            ...(quiet ? ['--quiet'] : []),
          );
          console.log(text.trim());
          if (text.startsWith('{')) keep({ build, round, ...JSON.parse(text) });
        }
    }
  }
if (what === 'profile') {
  // Named functions: only to find causes, never to time.
  for (const build of names) {
    for (const only of ['laptop desk', 'laptop home', 'phone home']) {
      console.log(
        node(
          'apps/customer/speed/bench/open.mjs',
          '--dist',
          `dists/${build}-named`,
          '--only',
          only,
          '--seconds',
          '30',
          '--profile',
          `out/${build}`,
        ),
      );
      console.log(node('apps/customer/speed/bench/pressprof.mjs', `dists/${build}-named`, only, `out/${build}`, '4'));
    }
  }
}
if (what === 'trace')
  for (const build of names)
    for (const only of ['laptop desk', 'laptop home', 'phone home'])
      for (const [mode, gap] of [
        ['live', '0'],
        ['live', '700'],
        ['settled', '700'],
      ])
        console.log(node('apps/customer/speed/bench/trace.mjs', `dists/${build}-named`, only, `out/${build}`, '3', mode, gap));
if (what === 'style')
  for (const build of names)
    for (const only of ['laptop desk', 'laptop home', 'phone home'])
      console.log(node('apps/customer/speed/bench/why-style.mjs', `dists/${build}`, only, `out/${build}`));
if (what === 'film')
  for (const build of names) {
    const film = (...args) =>
      console.log(node('apps/customer/speed/bench/film.mjs', `dists/${build}`, args[0], `out/${build}`, ...args.slice(1)));
    film('laptop home', 'a coin', 'Close the coin', 'the desk');
    film('laptop desk', 'half of a trade', 'Close the review', 'Home');
    film('phone home', 'a trade', 'Close the trade', 'Add', 'Close Add', 'Search');
  }

// What is asked after what: with slow answers every step of the chain stands apart.
if (what === 'chain')
  for (const build of names)
    for (const only of ['laptop home', 'laptop desk', 'phone home'])
      for (const answer of ['40', '400'])
        console.log(
          only, answer,
          node('apps/customer/speed/time.mjs', '--dist', `dists/${build}`, '--unlit', '--runs', '1', '--only', only, '--answer', answer, '--files'),
        );
