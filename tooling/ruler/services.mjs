#!/usr/bin/env node
/** RULER (branch only, never merged). Where the stack's own processor goes: a profile of each busy service. services.mjs <folder> <name> [seconds] */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { localStackState, stackPids, stackRecords } from '../scripts/local-test-facts.mjs';

const [folder, name, seconds = '20', most = '2'] = process.argv.slice(2);
fs.mkdirSync(folder, { recursive: true });
const STATE = localStackState();
const names = new Map(Object.entries(stackRecords(STATE)).map(([one, r]) => [r?.pid, one]));
const cpu = (pid) => {
  const own = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(own[11]) + Number(own[12])) / 100;
};
const doors = (pid) =>
  execFileSync('ss', ['-ltnpH'], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`pid=${pid},`)).map((line) => /:(\d+)\s/.exec(line)?.[1]); // prettier-ignore
const isNode = (pid) => /node/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0]);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const h2 = execFileSync('pgrep', ['-f', 'ruler/h2.mjs'], { encoding: 'utf8' }).trim().split('\n').map(Number); // the ruler's own front
for (const pid of h2) names.set(pid, 'ruler-h2');
const before = new Map([...stackPids(STATE), ...h2].map((pid) => [pid, cpu(pid)]));
await wait(5_000);
const busy = [...before].map(([pid, was]) => [pid, (cpu(pid) - was) / 5]).sort((a, b) => b[1] - a[1]);
console.log(name, busy.slice(0, 6).map(([pid, share]) => `${names.get(pid) ?? pid} ${(100 * share).toFixed(1)}%`).join(', ')); // prettier-ignore
for (const [pid] of busy.filter(([pid, share]) => share > 0.02 && isNode(pid)).slice(0, Number(most))) {
  const was = doors(pid);
  process.kill(pid, 'SIGUSR1');
  await wait(1_500);
  // each opens a door of its own (`--inspect-port=0`): with one door for all, every profile was the first one's
  let door = null;
  for (const port of doors(pid).sort((a, b) => was.includes(a) - was.includes(b))) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_000) }).then((r) => r.json()).catch(() => null); // prettier-ignore
    if ((door = Array.isArray(list) ? list[0] : null)) break;
  }
  if (!door?.webSocketDebuggerUrl) {
    console.log('no door at', names.get(pid) ?? pid);
    continue;
  }
  const socket = new WebSocket(door.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((socket.onopen = ok), (socket.onerror = no)));
  let last = 0;
  const waits = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result } = JSON.parse(data);
    waits.get(id)?.(result);
  };
  const send = (method, params = {}) =>
    new Promise((ok) => (waits.set(++last, ok), socket.send(JSON.stringify({ id: last, method, params }))));
  await send('Profiler.enable');
  await send('Profiler.setSamplingInterval', { interval: 250 });
  await send('Profiler.start');
  await wait(Number(seconds) * 1000);
  const { profile } = await send('Profiler.stop');
  fs.writeFileSync(path.join(folder, `${name}-${names.get(pid) ?? pid}.cpuprofile`), JSON.stringify(profile));
  // it closes the line it is asked over, so no answer comes
  const shut = new Promise((ok) => (socket.onclose = ok));
  void send('Runtime.evaluate', { expression: "process.getBuiltinModule('inspector').close()", includeCommandLineAPI: true }); // prettier-ignore
  await Promise.race([shut, wait(1_000)]);
  socket.close();
  await wait(500);
  if (busy.filter(([, share]) => share > 0.02).length > 1) console.log('profiled', names.get(pid) ?? pid);
}
process.exit(0);
