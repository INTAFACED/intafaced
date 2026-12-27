// Two practice exchanges beside each other on the same real market: from the built files, and put together in one. A last pair of the same kind shows the noise.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { topOf } from './profile.mjs';
const REPO = process.cwd();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const app = (file) => import(pathToFileURL(path.resolve(REPO, file)).href);
const { fastEmitProjects, listWorkspacePackageDirs } = await app('tooling/scripts/fast-emit-ts.mjs');
const one = await app('tooling/scripts/one-file.mjs');
const servers = ['edge', 'identity', 'trade', 'notify', 'support', 'ops', 'protocol', 'indexer', 'ws'].map((n) => `services/svc-${n}`);
await fastEmitProjects(REPO, [...listWorkspacePackageDirs(REPO), ...servers]);
const built = [...servers, 'packages/venue-practice'].map((d) => path.join(REPO, d, 'dist', 'index.js'));
const key = one.oneFileKey(REPO, ['x']);
console.log('made', await one.makeOneFiles({ repo: REPO, key, built }));
let port = 9100;
const pair = async (names, minutes, profiles) => {
  const all = [];
  for (const name of names) {
    const dir = path.join(process.env.RUNNER_TEMP ?? '/tmp', `exchange-${port}`);
    const child = fork(path.join(HERE, 'exchange-one.mjs'), [String(port++), dir], {
      execArgv: ['--max-semi-space-size=2', '--max-old-space-size=1536'],
      env: { ...process.env, APP_ENV: 'dev', LOCAL_STACK_LIVE_TEST_NETWORK: 'on', ...(name === 'one file' ? { LOCAL_STACK_ONE_FILE_KEY: key } : {}) },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const row = { name, child, said: [] };
    child.on('message', (m) => (m.profiled ? (row.profiled = m.profiled) : row.said.push(m)));
    all.push(row);
    await wait(12_000);
  }
  await wait((minutes + 1) * 60_000 + 5000);
  for (const { name, said } of all) {
    console.log(`\n${name}: coins ${said.at(-1)?.coins} subscriptions ${said.at(-1)?.subscriptions} away ${said.map((s) => s.away)} restarts ${said.at(-1)?.restarts} rss ${said.at(-1)?.rss.toFixed(0)} MB`);
    said.slice(1).forEach((s, i) => {
      const m = (s.at - said[i].at) / 60_000;
      const [cpu, n] = [(s.cpu - said[i].cpu) / m, (s.messages - said[i].messages) / m];
      console.log(`  processor ms/min ${cpu.toFixed(0)}  messages/min ${n.toFixed(0)}  ms per 1,000 messages ${((cpu / n) * 1000).toFixed(1)}`);
    });
  }
  if (profiles) {
    all.forEach((r, i) => r.child.send({ profile: path.join(process.env.RUNNER_TEMP ?? '/tmp', `exchange-${i}.cpuprofile`) }));
    while (all.some((r) => !r.profiled)) await wait(500);
    for (const r of all) console.log(`\n#### ${r.name}\n`, topOf(r.profiled, REPO, 45));
  }
  for (const r of all) r.child.kill('SIGKILL');
  await wait(65_000);
};
await pair(['built files', 'one file'], 3, true);
await pair(['one file', 'built files'], 3, true);
await pair(['built files', 'built files'], 2, false);
