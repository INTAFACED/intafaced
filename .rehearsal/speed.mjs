// our own speed number, the same on every machine and without any website: the work INTAFACED's services do (JSON, sorting,
// maps, hashing, big whole numbers). One core, best and middle of 15 rounds, then four at once. About 25 seconds.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import os from 'node:os';
const rows = Array.from({ length: 4000 }, (_, i) => ({ id: i, px: ((i * 7919) % 100003) / 100, sym: 'S' + (i % 37), side: i % 2 ? 'buy' : 'sell' }));
function round() {
  let n = 0; const end = performance.now() + 900, t0 = performance.now();
  while (performance.now() < end) {
    const a = JSON.parse(JSON.stringify(rows)); a.sort((x, y) => x.px - y.px || x.id - y.id);
    const m = new Map(); for (const r of a) m.set(r.sym, (m.get(r.sym) ?? 0n) + BigInt(r.id) * 1000003n);
    createHash('sha256').update(JSON.stringify([...m].map(([k, v]) => [k, String(v)]))).digest(); n++;
  }
  return (n / (performance.now() - t0)) * 1000;
}
if (!isMainThread) { round(); const s = []; for (let i = 0; i < 5; i++) s.push(round()); parentPort.postMessage(s.reduce((a, b) => a + b) / 5); }
else {
  round(); const s = Array.from({ length: 15 }, round).sort((a, b) => a - b);
  const four = await Promise.all([1, 2, 3, 4].map(() => new Promise((ok, no) => new Worker(new URL(import.meta.url)).once('message', ok).once('error', no))));
  console.log(JSON.stringify({ cpu: os.cpus()[0].model.trim(), node: process.version, one_core_best: Math.round(s.at(-1)), one_core_middle: Math.round(s[7]), four_together: Math.round(four.reduce((a, b) => a + b)) }));
}
