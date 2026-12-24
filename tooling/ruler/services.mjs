#!/usr/bin/env node
/** RULER (branch only, never merged). Where the stack's own processor goes: a profile of each busy service. services.mjs <folder> <name> [seconds] */
import fs from 'node:fs';
import path from 'node:path';
import { localStackState, stackPids, stackRecords } from '../scripts/local-test-facts.mjs';

const [folder, name, seconds = '20', most = '2'] = process.argv.slice(2);
fs.mkdirSync(folder, { recursive: true });
const STATE = localStackState();
const names = new Map(Object.entries(stackRecords(STATE)).map(([one, r]) => [r?.pid, one]));
const cpu = (pid) => {
  const own = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(own[11]) + Number(own[12])) / 100;
};
const isNode = (pid) => /node/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0]);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const before = new Map(stackPids(STATE).map((pid) => [pid, cpu(pid)]));
await wait(5_000);
const busy = [...before].map(([pid, was]) => [pid, (cpu(pid) - was) / 5]).sort((a, b) => b[1] - a[1]);
console.log(name, busy.slice(0, 6).map(([pid, share]) => `${names.get(pid) ?? pid} ${(100 * share).toFixed(1)}%`).join(', ')); // prettier-ignore
for (const [pid] of busy.filter(([pid, share]) => share > 0.02 && isNode(pid)).slice(0, Number(most))) {
  process.kill(pid, 'SIGUSR1');
  await wait(1_500);
  const [door] = await (await fetch('http://127.0.0.1:9229/json/list')).json();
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
  // the next one opens the same door
  await send('Runtime.evaluate', { expression: "process.mainModule?.require('inspector').close()", includeCommandLineAPI: true }).catch(() => undefined); // prettier-ignore
  socket.close();
  await wait(500);
  if (busy.filter(([, share]) => share > 0.02).length > 1) console.log('profiled', names.get(pid) ?? pid);
}
process.exit(0);
